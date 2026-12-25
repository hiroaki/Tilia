import { it, expect } from "vitest";
import { initialExploration, startComparison, selectStop, focusChoice, narrow, clear, restore, rememberPosition }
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
