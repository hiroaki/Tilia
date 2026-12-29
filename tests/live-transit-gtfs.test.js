import { expect, it } from "vitest";
import { fixture } from "./helpers/transit-gtfs.js";

it("keeps agencies, original codes, aligned visit metadata and every live trip after cloning", () => {
  const data = fixture();
  expect(data.routes.map(route => [route.id, route.agencyName])).toEqual([["r","One"],["s","Two"],["t",undefined]]);
  expect(data.stopDirectory[0]).toMatchObject({locationType:"0", platformCode:"03", parent:"p"});
  expect(data.trips.size).toBe(7);
  expect(data.patterns).toHaveLength(6);
  const [a,b,c,d] = data.tripPatterns.values();
  expect(a).toBe(b);
  expect(a.visits).toBe(c.visits);
  expect([...a.visits]).toEqual([10,0,20,1,30,0]);
  expect(c.pickup).toEqual(["3","1","1"]);
  expect(d.headsign.map(index => data.signs[index])).toEqual(["West","",""]);
  expect(data.shapes.size).toBe(0);
});
