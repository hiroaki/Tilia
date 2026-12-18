import { afterEach, expect, it, vi } from "vitest";
import { snapshot } from "./helpers/live-transit.js";
import { decodeSnapshot } from "../plugins/x-live-transit/snapshot.js";
import { startPolling } from "../plugins/x-live-transit/poll.js";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("uses vehicle IDs, skips invalid coordinates and tolerates a nonzero byte offset", () => {
  const data = snapshot([["", 1, 2], ["A", 35, 139], ["B", 91, 0], ["C", 1, NaN], ["D", 5, 181]]);
  const view = new Uint8Array([0, ...data]).subarray(1);
  expect([...decodeSnapshot(view).positions]).toEqual([["A", [35, 139]]]);
});

it("rejects differential and truncated feeds instead of clearing good positions", () => {
  expect(() => decodeSnapshot(snapshot([], 10, 1))).toThrow();
  expect(() => decodeSnapshot(snapshot([["A", 1, 2]]).slice(0, -1))).toThrow();
});

it("does not overlap requests or apply delayed responses after stop", async () => {
  vi.useFakeTimers();
  let release;
  const fetch = vi.fn(() => new Promise(resolve => { release = resolve; }));
  vi.stubGlobal("fetch", fetch);
  const apply = vi.fn(), failed = vi.fn();
  const stop = startPolling("/feed", 1000, apply, failed);
  await vi.advanceTimersByTimeAsync(4000);
  expect(fetch).toHaveBeenCalledTimes(1);
  stop();
  expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
  release(new Response(snapshot([])));
  await vi.advanceTimersByTimeAsync(60000);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(apply).not.toHaveBeenCalled();
  expect(failed).not.toHaveBeenCalled();
});

it("retries without applying errors or older snapshots and accepts an empty full feed", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(new Response(snapshot([["A", 1, 2]], 20)))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(snapshot([], 10)))
    .mockResolvedValueOnce(new Response(snapshot([], 30))));
  const apply = vi.fn(), failed = vi.fn();
  const stop = startPolling("/feed", 30000, apply, failed);
  await vi.advanceTimersByTimeAsync(210010);
  stop();
  expect(apply.mock.calls.map(([s]) => s.positions.size)).toEqual([1, 0]);
  expect(failed).toHaveBeenCalledTimes(2);
});

it("waits for Retry-After and stops retrying a permanent HTTP failure", async () => {
  vi.useFakeTimers();
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "180" } }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  vi.stubGlobal("fetch", fetch);
  const failed = vi.fn();
  const stop = startPolling("/feed", 30000, vi.fn(), failed);
  await vi.advanceTimersByTimeAsync(179999);
  expect(fetch).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(300000);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(failed.mock.calls).toEqual([[false], [true]]);
  stop();
});

it("reads TripDescriptor schedule_relationship from field 4 and route_id from field 5", () => {
  const { vehicles } = decodeSnapshot(snapshot([
    ["bus", 35, 139, { trip: "T", route: "route-107", relationship: 2, sequence: 20, status: 2, stop: "S" }],
  ]));
  expect(vehicles.get("bus")).toMatchObject({ tripId: "T", routeId: "route-107", relationship: 2 });
});

it("relates only nearby same-named stops and excludes no-pickup visits", async () => {
  const {findBoardingPaths} = await import("../plugins/x-live-transit/stop-search.js");
  const a = {}, b = {};
  const origin = {stopId:"A", name:"中央", point:[35,139]};
  const far = {stopId:"A", name:"中央", point:[35.01,139]};
  const close = {stopId:"B", name:"中央", point:[35.0001,139]};
  const dataset = {
    stopDirectory:[origin,far,close],
    routes:[{variants:[{signature:"P", stops:[]}]}],
    trips:new Map([["a","P"],["f","P"],["c","P"],["x","P"]]),
    tripVisits:new Map([["a",Uint32Array.of(10,0,20,0)],["f",Uint32Array.of(1,1)],
      ["c",Uint32Array.of(8,2)],["x",Uint32Array.of(9,2)]]),
    noPickup:new Map([["x",new Set([9])]]),
  };
  expect(findBoardingPaths(origin,a,[[b,dataset]]).map(c=>[c.stop.stopId,c.stop.sequence]))
    .toEqual([["A",10],["B",8],["A",20]]);
});
