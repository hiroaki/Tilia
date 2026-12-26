import { expect, it } from "vitest";
import { fixture } from "./helpers/transit-gtfs.js";
import { boardingVisit, initialExploration, startComparison, switchRole } from "../plugins/x-live-transit/exploration.js";
import { boardingChoices, locationKey, registerStopPaths, relatedStops, searchCapabilities, searchStops, visitedStops, tripPath }
  from "../plugins/x-live-transit/stop-search.js";

const feed = {staticUrl:"a"}, other = {staticUrl:"b"};

it("distinguishes loops, signs, restrictions, branches, agencies, arrivals and one-stop trips", () => {
  const data = fixture();
  const datasets = [[feed, data], [other, data]];
  const locations = relatedStops(data.stopDirectory[0], feed, datasets);
  expect(locations.map(x => [x.stop.stopId,x.group])).toEqual([
    ["x",1],["y",2],["x",3],["z",4],["y",5],
  ]);
  const {departures, arrivals} = boardingChoices(locations, datasets);
  expect(departures.filter(c => c.feed === feed).map(c =>
    [c.route.id,c.headsign,c.stop.pickupType,c.checkPickup,c.next.stopId])).toEqual([
    ["r","Loop","2",true,"y"],["r","Loop","3",true,"y"],["r","West","2",true,"y"],
    ["s","Loop","2",true,"y"],["r","East","",false,"z"],
  ]);
  expect(arrivals.filter(c => c.feed === feed).map(c => c.visitIndex)).toEqual([2,2,2,2,1,0]);
  expect(new Set([...departures,...arrivals].map(c => c.key)).size).toBe(21);
});

it("searches visited locations by child or parent, without promoting entrances and stations", () => {
  const data = fixture();
  const datasets = [[feed,data]];
  expect(visitedStops(data).map(s => s.stopId)).toEqual(["x","y","z"]);
  expect(searchStops(" a　b ",datasets)[0].stop.stopId).toBe("x");
  expect(searchStops("stat",datasets)).toHaveLength(3);
  expect(searchStops("",datasets)).toEqual([]);
  expect(searchStops("Door",datasets)).toEqual([]);
  const old = {routes:[{variants:[{signature:"old",stops:data.stopDirectory}]}]};
  expect(visitedStops(old).map(s => s.stopId)).toEqual(["x","y","z"]);
});

it("derives a limited view lazily from v2 without modifying records or guessing pickup", () => {
  const data = fixture();
  delete data.patterns;
  delete data.signs;
  delete data.tripPatterns;
  const before = structuredClone(data);
  expect(searchCapabilities(data)).toEqual({limited:true, representativeOnly:false});
  const datasets = [[feed,data]];
  const {departures} = boardingChoices(relatedStops(data.stopDirectory[0],feed,datasets),datasets);
  expect(departures).toHaveLength(3);
  expect(departures.every(c => c.checkPickup && c.stop.stopId === "x")).toBe(true);
  expect(data).toEqual(before);
  const old = {routes:data.routes};
  expect(searchCapabilities(old)).toEqual({limited:true, representativeOnly:true});
  expect(boardingChoices([{feed,stop:data.stopDirectory[0]}],[[feed,old]]).departures).toHaveLength(2);
});

it("matches exhaustive per-trip keys including visits that differ only by pickup or headsign", () => {
  const data = fixture();
  const expected = new Set();
  for (const [id, signature] of data.trips) {
    const pattern = data.tripPatterns.get(id);
    const visits = data.tripVisits.get(id);
    const rows = pattern.pickup.map((pickup, i) =>
      [visits[i*2], data.stopDirectory[visits[i*2+1]].stopId, pickup, data.signs[pattern.headsign[i]]]);
    rows.forEach((row,i) => {
      const end = i === rows.length - 1;
      if (end || row[2] !== "1") expected.add(JSON.stringify([signature,rows,i,end]));
    });
  }
  const result = boardingChoices(visitedStops(data).map(stop => ({feed,stop})),[[feed,data]]);
  const actual = [...result.departures,...result.arrivals].map(c => JSON.stringify([c.variant.signature,
    c.stops.map(s => [s.sequence,s.stopId,s.pickupType,s.stopHeadsign]),c.visitIndex,!c.next]));
  expect(actual).toHaveLength(expected.size);
  expect(new Set(actual)).toEqual(expected);
});

it("ranks exact, prefix and partial matches across feeds and keeps distant names searchable", () => {
  const data = {routes:[{variants:[{signature:"r",stops:["ABC","BA","A","A"].map((name,i) =>
    ({name,stopId:String(i),point:[i,0]}))}]}]};
  const datasets = [[other,data],[feed,data]];
  expect(searchStops("a",datasets,[3,0]).map(c => c.feed.staticUrl + c.stop.stopId))
    .toEqual(["a3","b3","a2","b2","a0","b0","a1","b1"]);
});


it("resolves vehicle trips to their own static branches in current and prior v2 data", () => {
  const data = fixture();
  for (const dataset of [data, {...data,patterns:undefined,tripPatterns:undefined}]) {
    expect(tripPath(dataset,"A").stops.map(stop => stop.stopId)).toEqual(["x","y","x"]);
    expect(tripPath(dataset,"E").stops.map(stop => stop.stopId)).toEqual(["x","z"]);
    expect(tripPath(dataset,"missing")).toBeUndefined();
  }
});

it("registers both sides in physical order across feeds and preserves loop visits and patterns", () => {
  const data = fixture();
  const datasets = [[other,data],[feed,data]];
  const [x,y] = data.stopDirectory;
  const related = [{feed,stop:y},{feed,stop:x},{feed:other,stop:x}];
  const registry = new Map();
  const lists = registerStopPaths(related,datasets,c => {
    registry.set(c.key,c);
    return c.key;
  });
  expect(registry.size).toBe(lists.departures.length+lists.arrivals.length);
  const arrivals = lists.arrivals.map(k => registry.get(k));
  expect(arrivals.map(c => [c.feed.staticUrl,c.stop.stopId])).toEqual([
    ["a","y"], ...Array(4).fill(["a","x"]), ...Array(4).fill(["b","x"]),
  ]);
  expect(arrivals[0].visitIndex).toBe(0);
  expect(arrivals.every(c => c.visitIndex === c.stops.length-1 &&
    !("next" in c) && !("checkPickup" in c))).toBe(true);
  expect(lists.departures.map(k => registry.get(k).feed.staticUrl)).toEqual([
    ...Array(5).fill("a"),...Array(5).fill("b"),
  ]);
  const departure = registry.get(lists.departures[0]);
  const end = arrivals.find(c => c.feed === feed && c.stops === departure.stops);
  expect(end.stop.pickupType).toBe("1");
  expect(end.stops.map(s => s.stopId)).toEqual(["x","y","x"]);
  expect(end.key).not.toBe(departure.key);
  expect(end.visitIndex).toBe(2);
  const initial = startComparison(initialExploration(),{kind:"stop",id:locationKey(feed,x),...lists});
  expect(boardingVisit(initial.current,departure)).toBe(0);
  expect(boardingVisit(initial.current,end)).toBeNull();
  const terminal = switchRole(initial,"terminal");
  expect(terminal.current.paths).toEqual(lists.arrivals);
  expect(boardingVisit(terminal.current,end)).toBeNull();
  expect(boardingVisit(terminal.current,arrivals[0])).toBeNull();
  expect(boardingVisit(terminal.current,departure)).toBeNull();
});

it("never promotes an intermediate pickup restriction to terminal, even without next coordinates", () => {
  const data = {routes:[{variants:[{signature:"only",stops:[
    {stopId:"start",name:"Start"},{stopId:"middle",name:"Restricted",pickupType:"1"},
    {stopId:"last",name:"Last",point:null,pickupType:"1"},
  ]}]}]};
  const results = visitedStops(data).map(stop =>
    registerStopPaths([{feed,stop}],[[feed,data]],c=>c.key));
  expect(results.map(r=>[r.departures.length,r.arrivals.length])).toEqual([[1,0],[0,0],[0,1]]);
});
