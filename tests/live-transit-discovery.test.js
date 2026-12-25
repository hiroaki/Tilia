import { expect, it } from "vitest";
import { boardingPoint, departureLabel, terminalLabel } from "../plugins/x-live-transit/stop-discovery.js";

it("distinguishes a shortened trip and keeps codes separate from local labels", () => {
  const tr = j => j;
  const feed = {}, route = {id:"r"};
  const stops = ["A","B","C"].map(name => ({name,stopId:name}));
  const full = {feed,route,stop:stops[0],next:stops[1],visitIndex:0,stops,headsign:"D"};
  const short = {...full,stops:stops.slice(0,2)};
  expect(departureLabel(full,[full,short],tr).details).toContain("経由 C");
  expect(departureLabel(short,[full,short],tr).details).toContain("終点 B");
  expect(boardingPoint(full,26,tr)).toBe("地点AA");
  expect(boardingPoint({stop:{platformCode:"03"}},1,tr)).toBe("乗り場 03");
});

function labels(...paths) {
  const choices = paths.map(path => {
    const stops = path.split(" ").map(stopId => ({stopId,name:stopId.replace(/\d+$/, "")}));
    return {route:{id:"r"},variant:{},stop:stops[0],next:stops[1],visitIndex:0,stops,headsign:"東"};
  });
  return choices.map(c => departureLabel(c,choices,j=>j).details);
}

it("keeps comparing a shared branch until the shorter trip ends", () => {
  const [full,short,other] = labels("A B C D","A B C","A B X");
  expect(full).toContain("経由 D");
  expect(short).toContain("終点 C");
  expect(other).toContain("経由 X");
});

it("looks past same-name stops with different IDs including the next stop", () => {
  const [first,second,third] = labels("A B1 C1 追分 E","A B2 C2 五丁目 E","A B1 C1 追分 E");
  expect(first).toContain("経由 追分");
  expect(second).toContain("経由 五丁目");
  expect(third).toEqual(first);
});

it("identifies distinct same-name points if no later name distinguishes them", () => {
  const [first,second] = labels("A B C1 D","A B C2 D");
  expect(first.join(" ")).toContain("C1");
  expect(second.join(" ")).toContain("C2");
});

it("prefers known starts and numbers only the remaining geometry alternatives", () => {
  const stop = {name:"中央",stopId:"X"}, next = {name:"終着",stopId:"Y"};
  const choices = ["北","南","北"].map((name,i)=>({
    route:{id:"r"},variant:{shapeId:"internal"+i},stop,next,visitIndex:1,
    stops:[{name,stopId:name},stop,next],headsign:"終着",
  }));
  const details = choices.map(c=>departureLabel(c,choices,j=>j).details);
  expect(details).toEqual([
    ["次は終着","始発 北","経路違い 1"],["次は終着","始発 南"],["次は終着","始発 北","経路違い 2"],
  ]);
});

it("uses actual starts, branches, short workings and stable terminal pattern distinctions", () => {
  const feed = {}, route = {id:"r"};
  const choices = ["A B Z","A C Z","A Z","D C Z","A C Z","Z"].map((path,i) => {
    const stops = path.split(" ").map(name=>({name,stopId:name}));
    return {feed,route,stops,stop:stops.at(-1),key:String(i),visitIndex:stops.length-1};
  });
  const labels = choices.map(c=>terminalLabel(c,choices,j=>j));
  expect(labels[0]).toEqual({head:"A 発",details:["経由 B"]});
  expect(labels[1].details).toEqual(["経由 C","運行パターン 1"]);
  expect(labels[2].details).toEqual(["2停留所"]);
  expect(labels[3]).toEqual({head:"D 発",details:[]});
  expect(labels[4].details).toEqual(["経由 C","運行パターン 2"]);
  expect(labels[5]).toEqual({head:"1停留所のみ",details:[]});
  expect(JSON.stringify(labels)).not.toMatch(/乗車|次は|降車/);
});

it("distinguishes same-name starts without exposing stop IDs within the same provider", () => {
  const route = {id:"r"}, feed = {}, stop = {stopId:"Z",name:"終着"};
  const choices = ["A1","A2","A1"].map((stopId,i) => ({
    feed:i === 2 ? {} : feed, route, stop, stops:[{name:"中央",stopId},stop], visitIndex:1,
  }));
  expect(choices.map(c=>terminalLabel(c,choices,j=>j).details)).toEqual([
    ["運行パターン 1"],["運行パターン 2"],[],
  ]);
});

it("distinguishes terminal branches across route IDs sharing the same displayed sign", () => {
  const feed = {}, stop = {stopId:"z",name:"終着"};
  const choices = ["北","南"].map((name,i) => ({
    feed,route:{id:"internal"+i,label:"系統X"},stop,visitIndex:2,
    stops:[{name:"駅前",stopId:"a"},{name,stopId:String(i)},stop],
  }));
  expect(choices.map(c=>terminalLabel(c,choices,j=>j))).toEqual([
    {head:"駅前 発",details:["経由 北"]}, {head:"駅前 発",details:["経由 南"]},
  ]);
  const other = {...choices[0],route:{id:"other",label:"系統Y"}};
  expect(terminalLabel(other,[...choices,other],j=>j).details).toEqual([]);
});
