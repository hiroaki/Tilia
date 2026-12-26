import { expect, it } from "vitest";
import { candidateExtent, hasCoordinates, coverage, distance, insideBoxes, nearbyPaths, nearestPoint, searchBoxes }
  from "../plugins/x-live-transit/spatial.js";
import { relatedStops } from "../plugins/x-live-transit/stop-search.js";

const degrees = m => m / 6371000 * 180 / Math.PI;
const point = (x, y = 0) => [degrees(y), degrees(x)];
const line = y => [point(-200,y), point(200,y)];
const feed = {staticUrl:"a"};

it("projects onto segments, endpoints and zero-length edges with inclusive contact", () => {
  for (const m of [0,15,19.999,20,20.001,21]) {
    expect(!!nearestPoint(point(0),line(m),20)).toBe(m <= 20);
  }
  expect(nearestPoint(point(0),[point(20),point(20)],20)).toEqual(point(20));
  expect(nearestPoint(point(0),[point(20),point(100)],20)).toEqual(point(20));
  expect(nearestPoint(point(0),[point(0)])).toBeNull();
  expect(nearestPoint(point(0),undefined)).toBeNull();
  expect(nearestPoint(point(0),[point(30),point(10),point(2)])).toEqual(point(2));
});

it("separates owners, crossing and parallel lines from screen-only overlap regardless of zoom", () => {
  const shapes = new Map([["a",line(0)],["b",line(20)],["c",line(21)],
    ["d",[point(0,-100),point(0,100)]],["e",[point(0)]]]);
  const variants = ["a","a","b","c","d","e","missing"].map(shapeId => ({shapeId, stops:[]}));
  const data = {routes:[{variants}],shapes};
  expect(coverage(data)).toBe(coverage(data));
  const owners = variants.map((_,variantIndex) => ({feed,routeIndex:0,variantIndex}));
  for (const offset of [0,1,78]) {
    const click = point(0,offset);
    const result = nearbyPaths(click,line(0),owners.slice(0,2),new Map([[feed,data]]),owners.slice(0,4));
    expect(result.click).toEqual(click);
    expect(result.center).toEqual(point(0));
    expect(result.direct).toEqual(owners.slice(0,2));
    expect(result.nearby).toEqual([owners[2],owners[4]]);
    expect(result.overlap).toEqual([owners[3]]);
  }
});

it("does not lose dateline, polar or mean-latitude contacts", () => {
  const a = [0,179.9999], b = [0,-179.9999];
  expect(insideBoxes(b, searchBoxes(a, 23))).toBe(true);
  expect(nearestPoint([0,180],[a,b],0)).toBeTruthy();
  expect(nearestPoint([0,0],[a,b],20)).toBeNull();
  expect(searchBoxes([89.99,1],80)).toBeNull();
  const p = [80,0], q = [80.00001,0.004];
  expect(insideBoxes(q,searchBoxes(p,distance(p,q)))).toBe(true);
});

it("uses direct inclusive distances, retains distant parents and avoids transitive matches", () => {
  const origin = {name:"A",stopId:"a",parent:"p",point:point(0)};
  const stops = [origin];
  for (const [name,parent,m] of [["B","p",120],["A","",40],["A","",80],["B","",40]]) {
    for (const delta of [-0.001,0,0.001]) stops.push({name,parent,stopId:String(stops.length),point:point(m+delta)});
  }
  stops.push({...origin,stopId:"far",point:point(305)}, {...origin,stopId:"missing",point:null},
    {...origin,stopId:"chain",parent:"",point:point(100)});
  const data = {routes:[{variants:[{signature:"r",stops}]}]};
  const result = relatedStops(origin,feed,[[feed,data]]);
  expect(stops.map(stop => result.find(r => r.stop.stopId === stop.stopId)?.group))
    .toEqual([1,2,2,4,3,3,4,4,4,undefined,5,5,undefined,4,4,undefined]);
});

it("fits shapes and off-line stops across candidates, including partial coverage", () => {
  const paths = [
    {shape:[[35,139],[36,138],[NaN,0]], stops:[{point:[34,139]}]},
    {stops:[{point:[35,140]}]},
    {shape:[[Infinity,0],[91,45],[0,-181]], stops:[{point:null}]},
  ];
  expect(paths.map(hasCoordinates)).toEqual([true,true,false]);
  expect(candidateExtent(paths)).toEqual({bounds:[[34,138],[36,140]],missing:1,stopsOnly:1});
});

it("handles an empty selection, unavailable coordinates and a single location", () => {
  expect(candidateExtent([]).bounds).toBeNull();
  expect(candidateExtent([{stops:[{point:null}]}]).bounds).toBeNull();
  expect(candidateExtent([{stops:[{point:[0,0]}]}]).bounds).toEqual([[0,0],[0,0]]);
});
