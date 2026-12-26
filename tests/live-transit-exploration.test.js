import { it, expect } from "vitest";
import { initialExploration, startComparison, switchRole, stopPaths, selectStop, focusChoice, narrow, clear, restore, rememberPosition }
  from "../plugins/x-live-transit/exploration.js";

const stops = (s,id) => startComparison(s,{kind:"stop",id},["a","b"]);

it("keeps focus and origin separate from confirmation, including revisits and narrowing", () => {
  const first = startComparison(initialExploration(),{kind:"line",id:"1"},["x","y"],"x");
  const checked = selectStop(first,"other",null);
  expect(checked.current.focus).toBe("x");
  expect(checked.history).toHaveLength(0);
  const boarding = stops(checked,"other");
  expect(boarding.current.focus).toBeNull();
  const chosen = focusChoice(boarding,"a",true,"station",7);
  const moved = rememberPosition(selectStop(chosen,"station",13),{key:"a",offset:8});
  expect(moved.current.origin.id).toBe("other");
  expect(stops(moved,"other")).toBe(moved);
  const single = narrow(moved,"a","station",13);
  expect(single.current.paths).toEqual(["a"]);
  expect(restore(single)).toEqual(moved);
  expect(restore(restore(stops(single,"next")))).toEqual(moved);
  expect(restore(moved)).toEqual(checked);
  expect(() => focusChoice(chosen,"unknown",false,null,null)).toThrow();
});

it("caps previous states at 50 even on repeated blank, then resumes or starts over", () => {
  let s = initialExploration();
  for (let i=0;i<=51;i++) {
    s = stops(s,String(i));
    expect(s.history).toHaveLength(Math.min(i,50));
  }
  expect(s.history[0].origin.id).toBe("1");
  const blank = clear(s);
  expect(blank.history).toHaveLength(50);
  expect(blank.history[0].origin.id).toBe("2");
  expect(clear(blank)).toBe(blank);
  expect(restore(blank).current).toEqual(s.current);
  expect(restore(restore(blank)).current.origin.id).toBe("50");
  expect(stops(blank,"new").history).toEqual([]);
  const point = selectStop(blank,"new",null);
  expect(point.history).toEqual([]);
  expect(restore(stops(point,"new"))).toEqual(point);
});

it("coalesces consecutive route settings and remembers the open detail independently", () => {
  const initial = stops(initialExploration(),"A");
  const route = (state,id) => startComparison(state,{kind:"route",id},[id],id);
  const next = route(route(initial,"x"),"y");
  expect(restore(next)).toEqual(initial);
  const pos = {key:"y",offset:4};
  const closed = focusChoice(rememberPosition(next,pos),"y",false,null,null);
  expect(rememberPosition(closed,null).current.detail).toEqual(pos);
  expect(initialExploration().history).toEqual([]);
});

it("keeps a natural single result distinct from a narrowed comparison across nested returns", () => {
  const origin = {kind:"stop",id:"X"};
  const natural = startComparison(initialExploration(),origin,["a"]);
  expect(natural.current).toMatchObject({single:false,expanded:false,focus:null});
  expect(startComparison(natural,origin,["a"])).toBe(natural);
  const compared = rememberPosition(focusChoice(stops(natural,"Y"),"a",true,"loop",null),
    {path:"a",visit:"12",offset:-8});
  const single = narrow(compared,"a","loop",null);
  expect(single.current).toMatchObject({single:true,visit:null,position:null,detail:null});
  const restarted = stops(single,"Y");
  expect(restarted.current.single).toBe(false);
  expect(restore(restarted)).toEqual(single);
  expect(restore(single)).toEqual(compared);
  expect(restore(compared)).toEqual(natural);
  expect(initialExploration().current.position).toBeNull();
});

const origin = {kind:"stop",id:"X",departures:["d","d2"],arrivals:["t","t2"]};

it("switches the visit set, shares only local point labels and undoes a direct switch", () => {
  const departure = rememberPosition(focusChoice(startComparison(initialExploration(),origin),"d",true,"X",0),
    {path:"d",visit:"5",offset:-3,control:"row"});
  const terminal = switchRole(departure,"terminal");
  expect(terminal.current).toMatchObject({role:"terminal",paths:["t","t2"],focus:null,point:"X",visit:null,
    expanded:false,single:false,position:null,detail:null});
  expect(terminal.current.origin).toBe(departure.current.origin);
  expect(terminal.current.pointIndices).toBe(departure.current.pointIndices);
  expect(departure.current.role).toBe("departure");
  expect(switchRole(terminal,"terminal")).toBe(terminal);
  expect(() => focusChoice(terminal,"d",true,"X",0)).toThrow();
  const checked = focusChoice(terminal,"t",true,"X",6);
  expect(switchRole(checked,"departure")).toEqual(departure);
  expect(restore(checked)).toEqual(departure);
  expect(startComparison(departure,origin)).toBe(departure);
  expect(() => switchRole(checked,"unknown")).toThrow();
  const road = startComparison(checked,{kind:"line",id:"road"},["road"]);
  expect(switchRole(road,"terminal")).toBe(road);
});

it("recovers both narrowed sides and the comparison anchors through a nested search", () => {
  const left = rememberPosition(focusChoice(startComparison(initialExploration(),origin),"d",true,"P",4),
    {path:"d",visit:"8",offset:7,control:"check"});
  const solo = narrow(left,"d","P",4);
  const right = rememberPosition(selectStop(focusChoice(switchRole(solo,"terminal"),"t",true,"X",6),"Y",2),
    {path:"t",visit:"1",offset:-4,control:"narrow"});
  const single = rememberPosition(narrow(right,"t","Y",2),{path:"t",visit:"3",offset:2});
  expect(switchRole(single,"terminal")).toBe(single);
  expect(stopPaths(single.current.origin,single.current.role)).toEqual(["t","t2"]);
  const again = switchRole(single,"departure");
  expect(again.current).toEqual(solo.current);
  expect(switchRole(again,"terminal")).toEqual(single);
  const elsewhere = stops(again,"Y");
  expect(restore(elsewhere)).toEqual(again);
  expect(restore(again)).toEqual(single);
  expect(restore(single)).toEqual(right);
  expect(restore(right)).toEqual(solo);
  expect(restore(solo)).toEqual(left);
  expect(restore(clear(single))).toEqual(single);
  expect(stops(clear(single),"new").history).toEqual([]);
});

it("starts a fresh departure even when searching the same point from its terminal side", () => {
  const original = startComparison(initialExploration(),origin);
  const checked = focusChoice(switchRole(original,"terminal"),"t",true,"X",3);
  const fresh = startComparison(checked,origin);
  expect(fresh.current.role).toBe("departure");
  expect(fresh.current.pointIndices).not.toBe(checked.current.pointIndices);
  const newSide = switchRole(fresh,"terminal");
  expect(newSide.current.focus).toBeNull();
  expect(restore(newSide)).toEqual(fresh);
  expect(restore(fresh)).toEqual(checked);
});

it("keeps empty and natural single results unselected, including a terminal at visit zero", () => {
  for (const [departures,arrivals] of [[[],[]],[["a"],[]],[[],["b"]]]) {
    const start = startComparison(initialExploration(),{...origin,departures,arrivals});
    const end = switchRole(start,"terminal");
    for (const s of [start,end]) {
      const keys = s === start ? departures : arrivals;
      expect(s.current).toMatchObject({paths:keys,focus:null,single:false,expanded:false});
      if (keys.length) {
        const focused = focusChoice(s,keys[0],true,"X",0);
        expect(focused.current.visit).toBe(0);
        expect(narrow(focused,keys[0],"X",0)).toBe(focused);
      }
    }
    expect(restore(end)).toEqual(start);
  }
});

it("bounds mixed role and new-origin history in one generation", () => {
  let state = initialExploration();
  for (let i=0; i<27; i++) {
    state = switchRole(startComparison(state,{...origin,id:String(i)}),"terminal");
  }
  expect(state.history).toHaveLength(50);
  expect(state.history[0]).toMatchObject({role:"terminal",origin:{id:"1"}});
  expect(restore(state).current).toMatchObject({role:"departure",origin:{id:"26"}});
  const reset = initialExploration();
  expect(restore(reset)).toBe(reset);
  expect(reset.current).toMatchObject({origin:null,role:null,paths:[],position:null,visit:null});
});

it("returns to an unresolved revisit on the terminal side after narrowing departures", () => {
  const base = startComparison(initialExploration(),origin);
  const end = switchRole(base,"terminal");
  const checked = rememberPosition(focusChoice(end,"t",true,"X",null),
    {path:"t",visit:"0",offset:1,control:"visit"});
  // A narrowed terminal frame lets us revisit the departure comparison.
  const terminalSolo = narrow(checked,"t","X",null);
  const departure = switchRole(terminalSolo,"departure");
  expect(departure.current).toEqual(base.current);
  const departureSolo = narrow(departure,"d","X",0);
  const returned = switchRole(departureSolo,"terminal");
  expect(returned.current).toEqual(terminalSolo.current);
  expect(returned.current.visit).toBeNull();
  expect(restore(returned)).toEqual(departureSolo);
  expect(restore(terminalSolo)).toEqual(checked);
});
