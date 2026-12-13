import { expect, it, vi } from "vitest";
import { createScopeController } from "../src/ownership/scope.js";
import { gpxDomainKey } from "../src/domains/keys.js";
import { createRouteLineVisibility } from "../src/gpx/route-line-visibility.js";

it("keeps independent overrides, delivers ordered changes and releases removed entries and subscribers", async () => {
  const owner = createScopeController(), consumer = createScopeController();
  await owner.commit();
  await consumer.commit();
  let entryEvent;
  const entries = {
    get: id => ({ a: { domain: gpxDomainKey }, b: { domain: gpxDomainKey }, photo: { domain: "photo" } })[id],
    subscribe(listener) { entryEvent = listener; },
  };
  const service = createRouteLineVisibility({ entries, scope: owner.scope });
  const observe = vi.fn();
  service.subscribe(consumer.scope, ({ entryId }) => {
    if (entryId === "a") service.set("b", false);
  });
  service.subscribe(consumer.scope, observe);
  expect(service.get("a")).toBe(true);
  expect(service.set("a", true)).toBe(false);
  for (const id of ["missing", "photo"]) {
    expect(() => service.get(id)).toThrow();
    expect(() => service.set(id, false)).toThrow();
  }
  expect(() => service.set("a", 0)).toThrow();
  expect(service.set("a", false)).toBe(true);
  expect(service.set("a", false)).toBe(false);
  expect(observe.mock.calls.flat()).toEqual([{ entryId: "a", visible: false }, { entryId: "b", visible: false }]);
  entryEvent({ type: "domain-changed", entry: { id: "a" }, change: { type: "replace-data" } });
  expect(service.get("a")).toBe(false);
  entryEvent({ type: "removed", previous: { id: "a" } });
  expect(service.get("a")).toBe(true);
  expect(service.get("b")).toBe(false);
  entryEvent({ type: "cleared", removed: [{ id: "b" }] });
  expect(service.get("b")).toBe(true);
  await consumer.close();
  service.set("a", false);
  expect(observe).toHaveBeenCalledTimes(2);
  await owner.close();
});
