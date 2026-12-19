import { expect, it } from "vitest";
import { fixture } from "./helpers/transit-gtfs.js";
import { boardingChoices, relatedStops, searchCapabilities, searchStops, visitedStops, tripPath }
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
