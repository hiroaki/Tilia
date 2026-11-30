import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeGpxDocument } from "../src/gpx/document.js";
import { resolveAdvisoryLimits } from "../src/gpx/limits.js";
import { serializeGpxSource } from "../src/gpx/serialize.js";
import { createScopeController } from "../src/ownership/index.js";
import { createSemanticFoundation } from "../src/semantic-foundation.js";
import { createApplicationSemanticApi, createSemanticCapabilityFactories } from "../src/semantic-capabilities.js";
import { createPluginRuntime } from "../src/plugins/runtime/index.js";
import { toGpxSource } from "../plugins/x-track-editor/draft.js";
import { createEditorSession } from "../plugins/x-track-editor/session.js";
import { getRouteAdditionError, getRoutePointAdditionError, prepareRouteOperation } from "../plugins/x-track-editor/route-operations.js";
import { createTrackInsertOperation } from "../plugins/x-track-editor/track-operations.js";
import { createWaypointInsertOperation } from "../plugins/x-track-editor/waypoint-operations.js";

const position = { lat: 35, lon: 139 };
const timestamp = Date.parse("2025-01-01T00:00:00.737Z");
const richPoint = { lat: 12.3456789, lon: 180, elevation: 19.25, timestamp, name: "First", description: "View", symbol: "Flag" };
const point = name => ({ ...position, name });
const fixedRoute = { name: "Original", description: "Route description", points: [richPoint, point("Second"), point("Third"), point("Fourth")] };
const owners = [];
afterEach(async () => {
  while (owners.length) await owners.pop().close();
});

function fixture(input = {}, options = {}) {
  const owner = createScopeController();
  owners.push(owner);
  const source = normalizeGpxDocument(input);
  const session = createEditorSession({
    scope: owner.scope,
    source,
    advisoryLimits: resolveAdvisoryLimits(options.limits),
    createEntry: options.createEntry,
    report: error => { throw error; },
    ...options.session,
  });
  const { draft, history } = session;
  const edit = (type, values) => session.editRoute({ type, ...values });
  return { session, source, draft, history, edit };
}

function expectApplied(result) {
  expect(result.applied).toBe(true);
  return result;
}

const noChange = { applied: false, error: null };

describe("route operations", () => {
  it("creates one named route and one named point with one undo step and stable IDs", () => {
    const { draft, edit, history } = fixture({ routes: [{ points: [] }] });
    const input = { ...position, name: "Ignored", elevation: 50 };
    const { routeId, pointId } = expectApplied(edit("route-insert", { position: input }));
    const expected = {
      id: routeId, name: "Route #2",
      points: [{ id: pointId, ...position, name: "Route Point #1", elevation: null, timestamp: null }],
    };
    input.lat = 0;
    expect(draft.routes[1]).toEqual(expected);
    expect(history.undo().type).toBe("route-insert");
    expect(draft.routes).toHaveLength(1);
    expect(history.canUndo()).toBe(false);
    const inserted = history.redo();
    expect(draft.routes[1]).toEqual(expected);
    expect(draft.routes[1]).not.toBe(inserted.route);
    expect(draft.routes[1].points[0]).not.toBe(inserted.route.points[0]);
    history.undo();
    const replacement = expectApplied(edit("route-insert", { position }));
    expect(replacement.routeId).not.toBe(routeId);
    expect(replacement.pointId).not.toBe(pointId);
    expect(draft.routes[1].name).toBe("Route #2");
    expect(history.canRedo()).toBe(false);
  });

  it.each([
    ["populated middle route", [{ points: [] }, fixedRoute, { points: [] }], 1],
    ["empty middle route", [fixedRoute, { name: "Empty", points: [] }, fixedRoute], 1],
    ["last remaining route", [fixedRoute], 0],
  ])("deletes a %s and restores its complete subtree at the same position", (_label, routes, index) => {
    const { draft, edit, history, session } = fixture({ routes });
    const before = structuredClone(draft.routes);
    const routeId = draft.routes[index].id;
    expectApplied(edit("route-delete", { routeId }));
    expect(draft.routes.map(route => route.id)).toEqual(before.filter((_, i) => i !== index).map(route => route.id));
    expect(session.scope.alive).toBe(true);
    const deletion = history.undo();
    expect(draft.routes).toEqual(before);
    expect(draft.routes[index]).not.toBe(deletion.route);
    expect(draft.routes[index].points).not.toBe(deletion.route.points);
    for (const [i, restored] of draft.routes[index].points.entries()) expect(restored).not.toBe(deletion.route.points[i]);
    history.redo();
    expect(draft.routes).toEqual(before.filter((_, i) => i !== index));
  });

  it("patches route name and description atomically and removes empty optional text", () => {
    const { draft, edit, history } = fixture({ routes: [fixedRoute] });
    const route = draft.routes[0], routeId = route.id;
    const points = route.points;
    expect(edit("route-patch", { routeId, patch: { name: " Original ", description: "Route description" } })).toEqual(noChange);
    const patch = { name: " Revised ", description: " Second description " };
    expectApplied(edit("route-patch", { routeId, patch }));
    patch.description = "unrelated mutation";
    expect(route).toMatchObject({ name: "Revised", description: "Second description" });
    const change = history.undo();
    expect(change.before).toEqual({ name: "Original", description: "Route description" });
    expect(route).toMatchObject(fixedRoute);
    expect(history.canUndo()).toBe(false);
    history.redo();
    expect(route).toMatchObject({ name: "Revised", description: "Second description" });
    expectApplied(edit("route-patch", { routeId, patch: { name: "  ", description: null } }));
    expect(route).toEqual({ id: routeId, points });
    expect(route.points).toBe(points);
    expect(edit("route-patch", { routeId, patch: { name: "", description: undefined } })).toEqual(noChange);
    history.undo();
    expect(route).toMatchObject({ name: "Revised", description: "Second description" });
    history.redo();
    expect(route).toEqual({ id: routeId, points });
  });
});

describe("route point operations", () => {
  it.each([
    ["an empty route", []],
    ["a populated route", [point("One"), point("Two")]],
  ])("appends to %s with the next point name", (_label, points) => {
    const { draft, edit, history } = fixture({ routes: [{ points }] });
    const route = draft.routes[0], routeId = route.id;
    const { pointId } = expectApplied(edit("route-point-insert", { routeId, position }));
    const inserted = { id: pointId, ...position, name: `Route Point #${points.length + 1}`, elevation: null, timestamp: null };
    expect(route.points.at(-1)).toEqual(inserted);
    history.undo();
    expect(route.points).toHaveLength(points.length);
    const operation = history.redo();
    expect(route.points.at(-1)).toEqual(inserted);
    expect(route.points.at(-1)).not.toBe(operation.point);
  });

  it.each([0, 1, 3])("deletes point at index %i and restores its original index and values", index => {
    const { draft, edit, history } = fixture({ routes: [fixedRoute] });
    const route = draft.routes[0];
    const before = structuredClone(route.points);
    expectApplied(edit("route-point-delete", { routeId: route.id, pointId: before[index].id }));
    const remaining = before.filter((_, i) => i !== index);
    expect(route.points).toEqual(remaining);
    const deletion = history.undo();
    expect(route.points).toEqual(before);
    expect(route.points[index]).not.toBe(deletion.point);
    history.redo();
    expect(route.points).toEqual(remaining);
  });

  it("keeps the route when deleting its last point and preserves the empty route in the payload", () => {
    const { draft, edit, history } = fixture({ routes: [{ name: "Kept", points: [richPoint] }] });
    const route = draft.routes[0], before = structuredClone(route);
    expectApplied(edit("route-point-delete", { routeId: route.id, pointId: route.points[0].id }));
    expect(draft.routes).toEqual([{ id: route.id, name: "Kept", points: [] }]);
    expect(toGpxSource(draft).routes).toEqual([{ name: "Kept", points: [] }]);
    history.undo();
    expect(route).toEqual(before);
    history.redo();
    expect(route.points).toEqual([]);
  });

  it("edits all seven fields in one delta, then clears optional attributes canonically", () => {
    const { draft, edit, history } = fixture({ routes: [fixedRoute] });
    const route = draft.routes[0], target = route.points[0];
    const ids = { routeId: route.id, pointId: target.id };
    const patch = { lat: -90, lon: -180, elevation: -12, timestamp: timestamp + 121, name: "New", description: "Changed", symbol: "Crossing" };
    expectApplied(edit("route-point-patch", { ...ids, patch }));
    expect(target).toEqual({ id: ids.pointId, ...patch });
    history.undo();
    expect(target).toEqual({ id: ids.pointId, ...richPoint });
    expect(history.canUndo()).toBe(false);
    history.redo();
    expect(target).toEqual({ id: ids.pointId, ...patch });

    expectApplied(edit("route-point-patch", { ...ids, patch: {
      elevation: undefined, timestamp: null, name: "", description: null, symbol: "  ",
    } }));
    const cleared = { id: ids.pointId, lat: -90, lon: -180, elevation: null, timestamp: null, name: "" };
    expect(target).toEqual(cleared);
    history.undo();
    expect(target).toEqual({ id: ids.pointId, ...patch });
    history.redo();
    expect(target).toEqual(cleared);
  });

  it("keeps existing longitude 180, millisecond timestamps and missing optional text when another field changes", () => {
    const { draft, edit, history } = fixture({ routes: [fixedRoute] });
    const route = draft.routes[0], target = route.points[0];
    const ids = { routeId: route.id, pointId: target.id };
    expectApplied(edit("route-point-patch", { ...ids, patch: { name: "Renamed", lon: 180, timestamp } }));
    expect(target).toEqual({ id: ids.pointId, ...richPoint, name: "Renamed" });
    const change = history.undo();
    expect(change.after).toEqual({ name: "Renamed" });
    history.redo();
    const other = route.points[1];
    expectApplied(edit("route-point-patch", { routeId: route.id, pointId: other.id, patch: { lat: 90 } }));
    expect(other).toEqual({ id: other.id, ...point("Second"), lat: 90, elevation: null, timestamp: null });
  });

  it.each([
    ["lat", 90.0001], ["lat", -90.0001], ["lat", NaN], ["lon", 180],
    ["lon", -180.01], ["lon", Infinity], ["lon", "30"], ["lat", null],
  ])("validates changed and new coordinates (%s = %s) before any mutation", (field, value) => {
    const { draft, edit, history } = fixture({ routes: [{ points: [point("Original")] }] });
    const route = draft.routes[0], original = structuredClone(route);
    const invalid = { ...position, [field]: value };
    const rejected = { applied: false, error: { code: "invalid-coordinate", field } };
    expect(edit("route-insert", { position: invalid })).toEqual(rejected);
    expect(edit("route-point-insert", { routeId: route.id, position: invalid })).toEqual(rejected);
    expect(edit("route-point-patch", { routeId: route.id, pointId: route.points[0].id, patch: { name: "Also rejected", [field]: value } })).toEqual(rejected);
    expect(draft.routes).toEqual([original]);
    expect(history.canUndo()).toBe(false);
  });

  it("moves across multiple indexes in both directions, preserves IDs and exactly replays multiple moves", () => {
    const { draft, edit, history } = fixture({ routes: [fixedRoute] });
    const route = draft.routes[0], existing = [...route.points];
    const move = (from, toIndex) => edit("route-point-move", { routeId: route.id, pointId: existing[from].id, toIndex });
    expect(move(1, 1)).toEqual(noChange);
    expect(history.canUndo()).toBe(false);
    const order = () => route.points.map(point => existing.indexOf(point));
    expectApplied(move(0, 3));
    expect(order()).toEqual([1, 2, 3, 0]);
    expectApplied(move(3, 0));
    expect(order()).toEqual([3, 1, 2, 0]);
    history.undo();
    expect(order()).toEqual([1, 2, 3, 0]);
    history.undo();
    expect(route.points).toEqual(existing);
    history.redo();
    history.redo();
    expect(order()).toEqual([3, 1, 2, 0]);
    expect(existing[0]).toMatchObject(richPoint);
  });

  it("rejects unknown targets, attributes and invalid final indexes with no history entry", () => {
    const { draft, edit, history, session } = fixture({ routes: [fixedRoute, { points: [point("Other")] }] });
    const [route, other] = draft.routes;
    const target = { routeId: route.id, pointId: route.points[0].id };
    const before = toGpxSource(draft);
    for (const toIndex of [-1, 4, 1.2, "1", NaN, Infinity]) {
      expect(edit("route-point-move", { ...target, toIndex }).error.code).toBe("invalid-index");
    }
    expect(edit("route-point-move", { ...target, pointId: other.points[0].id, toIndex: 1 }).error.code).toBe("route-point-not-found");
    expect(edit("route-point-delete", { ...target, pointId: "missing" }).error.code).toBe("route-point-not-found");
    expect(edit("route-delete", { routeId: "missing" }).error.code).toBe("route-not-found");
    expect(edit("route-point-patch", { ...target, patch: { id: "unexpected" } }).error.code).toBe("invalid-patch");
    expect(edit("route-point-patch", { ...target, patch: { elevation: "25" } }).error.code).toBe("invalid-patch");
    expect(edit("route-patch", { routeId: route.id, patch: { points: [] } }).error.code).toBe("invalid-patch");
    expect(session.editRoute(null).error.code).toBe("invalid-operation");
    expect(toGpxSource(draft)).toEqual(before);
    expect(history.canUndo()).toBe(false);
  });
});

describe("Route Advisory Limits", () => {
  it.each([
    { maxRoutes: 0, maxRoutePointsPerRoute: null },
    { maxRoutes: null, maxRoutePointsPerRoute: 0 },
    { maxRoutes: null, maxRoutePointsPerRoute: 2 },
  ])("uses the same side-effect-free eligibility for UI and prepared commands (%j)", options => {
    const { draft, session, history } = fixture({ routes: [{ points: [point("Existing")] }] }, { limits: options });
    const [route] = draft.routes;
    const limits = resolveAdvisoryLimits(options);
    const createId = vi.spyOn(draft, "createId");
    const before = toGpxSource(draft);
    for (let repeat = 0; repeat < 4; repeat += 1) {
      expect(session.routeAdditionError()).toEqual(getRouteAdditionError(draft, limits));
      expect(session.routePointAdditionError(route)).toEqual(getRoutePointAdditionError(route, limits));
    }
    expect(createId).not.toHaveBeenCalled();
    expect(toGpxSource(draft)).toEqual(before);
    expect(history.canUndo()).toBe(false);
    expect(prepareRouteOperation(draft, { type: "route-insert", position }, limits).error)
      .toEqual(session.routeAdditionError());
    expect(prepareRouteOperation(draft, { type: "route-point-insert", position, routeId: route.id }, limits).error)
      .toEqual(session.routePointAdditionError(route));
  });

  const limitError = (field, limit, attemptedCount) => ({
    applied: false, error: expect.objectContaining({ code: "advisory-limit", field, limit, attemptedCount }),
  });
  it.each([
    ["default", undefined, 20, 100],
    ["tighter", { maxRoutes: 1, maxRoutePointsPerRoute: 2 }, 1, 2],
    ["looser", { maxRoutes: 21, maxRoutePointsPerRoute: 101 }, 21, 101],
  ])("accepts exact Route and Route Point limits and rejects one more (%s)", (_label, limits, routeLimit, pointLimit) => {
    const { draft, edit, history } = fixture({
      routes: Array.from({ length: routeLimit - 1 }, () => ({ points: [] })),
    }, { limits });
    const { routeId } = expectApplied(edit("route-insert", { position }));
    expect(draft.routes).toHaveLength(routeLimit);
    expect(edit("route-insert", { position })).toEqual(limitError("maxRoutes", routeLimit, routeLimit + 1));
    for (let i = 1; i < pointLimit; i += 1) expectApplied(edit("route-point-insert", { routeId, position }));
    expect(draft.routes.at(-1).points).toHaveLength(pointLimit);
    const before = toGpxSource(draft);
    expect(edit("route-point-insert", { routeId, position })).toEqual(limitError("maxRoutePointsPerRoute", pointLimit, pointLimit + 1));
    expect(toGpxSource(draft)).toEqual(before);
    expect(history.undo().type).toBe(pointLimit === 1 ? "route-insert" : "route-point-insert");
    expect(history.canRedo()).toBe(true);
  });

  it("honors individual nulls and both zero-valued limits", () => {
    const noRouteCap = fixture({ routes: Array.from({ length: 21 }, () => ({ points: [] })) },
      { limits: { maxRoutes: null, maxRoutePointsPerRoute: 0 } });
    const existing = noRouteCap.draft.routes[0].id;
    expect(noRouteCap.edit("route-insert", { position })).toEqual(limitError("maxRoutePointsPerRoute", 0, 1));
    expect(noRouteCap.edit("route-point-insert", { routeId: existing, position })).toEqual(limitError("maxRoutePointsPerRoute", 0, 1));
    expect(noRouteCap.history.canUndo()).toBe(false);
    const unlimitedRoutes = fixture({ routes: Array.from({ length: 21 }, () => ({ points: [] })) }, { limits: { maxRoutes: null } });
    expectApplied(unlimitedRoutes.edit("route-insert", { position }));
    expect(unlimitedRoutes.draft.routes).toHaveLength(22);

    const noPointCap = fixture({ routes: [{ points: Array.from({ length: 101 }, () => point("Existing")) }] },
      { limits: { maxRoutes: 0, maxRoutePointsPerRoute: null } });
    expect(noPointCap.edit("route-insert", { position })).toEqual(limitError("maxRoutes", 0, 2));
    expectApplied(noPointCap.edit("route-point-insert", { routeId: noPointCap.draft.routes[0].id, position }));
    expect(noPointCap.draft.routes[0].points).toHaveLength(102);
  });

  it("edits existing over-limit data and restores it without applying creation caps on replay", () => {
    const { draft, edit, history } = fixture({ routes: [fixedRoute, { points: [] }] },
      { limits: { maxRoutes: 0, maxRoutePointsPerRoute: 0 } });
    const routeId = draft.routes[0].id, pointId = draft.routes[0].points[0].id;
    const initial = structuredClone(draft.routes);
    expectApplied(edit("route-patch", { routeId, patch: { name: "Changed" } }));
    expectApplied(edit("route-point-patch", { routeId, pointId, patch: { symbol: "Other" } }));
    expectApplied(edit("route-point-move", { routeId, pointId, toIndex: 3 }));
    expectApplied(edit("route-point-delete", { routeId, pointId }));
    expectApplied(edit("route-delete", { routeId }));
    const latest = structuredClone(draft.routes);
    expect(history.undo().type).toBe("route-delete");
    expect(history.undo().type).toBe("route-point-delete");
    expect(draft.routes[0].points.at(-1)).toMatchObject({ id: pointId, symbol: "Other" });
    expect(edit("route-point-insert", { routeId, position })).toEqual(limitError("maxRoutePointsPerRoute", 0, 5));
    expect(history.canRedo()).toBe(true);
    for (let i = 0; i < 3; i += 1) history.undo();
    expect(draft.routes).toEqual(initial);
    for (let i = 0; i < 5; i += 1) history.redo();
    expect(draft.routes).toEqual(latest);
  });
});

describe("editor session integration", () => {
  it("notifies the presentation only after recording each applied Route edit", () => {
    const changes = [];
    const { draft, edit, history } = fixture({}, { limits: { maxRoutes: 1 }, session: {
      onRouteEdit(operation) {
        changes.push({ type: operation.type, routeId: operation.routeId, undo: history.canUndo(),
          routes: draft.routes.length });
      },
    } });
    const { routeId } = expectApplied(edit("route-insert", { position }));
    expect(edit("route-patch", { routeId, patch: { name: "Route #1" } })).toEqual(noChange);
    expect(edit("route-insert", { position }).error.code).toBe("advisory-limit");
    expect(changes).toEqual([{ type: "route-insert", routeId, undo: true, routes: 1 }]);
  });

  it("uses one history for Track, Waypoint and Route and invalidates redo only on a real edit", () => {
    const { session, draft, edit, history } = fixture();
    const route = expectApplied(edit("route-insert", { position }));
    expect(session.edit(createTrackInsertOperation(draft, [{ lat: 1, lng: 2 }, { lat: 3, lng: 4 }]))).toBe(true);
    expectApplied(edit("route-point-patch", { ...route, patch: { name: "Edited" } }));
    expect(session.edit(createWaypointInsertOperation(draft, position))).toBe(true);
    expectApplied(edit("route-point-insert", { routeId: route.routeId, position }));
    const final = toGpxSource(draft);
    const order = ["route-point-insert", "waypoint-insert", "route-point-patch", "track-insert", "route-insert"];
    expect(order.map(() => history.undo().type)).toEqual(order);
    expect(toGpxSource(draft)).toMatchObject({ routes: [], waypoints: [], tracks: [] });
    expect(order.map(() => history.redo().type)).toEqual([...order].reverse());
    expect(toGpxSource(draft)).toEqual(final);
    history.undo();
    expect(edit("route-point-move", { ...route, toIndex: 0 })).toEqual(noChange);
    expect(history.canRedo()).toBe(true);
    expectApplied(edit("route-patch", { routeId: route.routeId, patch: { description: "Different branch" } }));
    expect(history.canRedo()).toBe(false);
  });

  it("uses provider Advisory Limits and saves the exact Route order and supported attributes despite XML input limits", async () => {
    const foundation = await createSemanticFoundation();
    const runtime = createPluginRuntime({
      catalog: [{ id: "tilia-gpx-domain", requires: [], load: () => import("../src/plugins/domains/gpx.js") }],
      capabilityFactories: createSemanticCapabilityFactories(foundation),
    });
    const api = createApplicationSemanticApi(foundation);
    const dispose = async () => {
      await api.entries.clear();
      await runtime.unuse("tilia-gpx-domain");
    };
    await runtime.use("tilia-gpx-domain", {
      advisoryLimits: { maxRoutes: 3 },
      hardLimits: { maxTotalPoints: 1, maxXmlElements: 1, maxFileBytes: 1 },
    });
    const gpx = api.domains.gpx;
    try {
      const original = await gpx.create({ name: "mixed.gpx", routes: [fixedRoute, { name: "Empty", points: [] }] });
      const originalData = gpx.get(original.id).snapshot.data;
      const { session, draft, edit, history } = fixture(originalData, { session: {
        advisoryLimits: gpx.getAdvisoryLimits(),
        createEntry: (output, options) => gpx.create(output, options),
      } });
      const [route, empty] = draft.routes;
      expectApplied(edit("route-point-move", { routeId: route.id, pointId: route.points[0].id, toIndex: 2 }));
      expectApplied(edit("route-patch", { routeId: route.id, patch: { name: "Updated" } }));
      const one = expectApplied(edit("route-insert", { position }));
      expect(edit("route-insert", { position }).error).toMatchObject({ field: "maxRoutes", limit: 3 });

      const payload = toGpxSource(draft, "mixed (edited).gpx");
      expect(payload.routes).toEqual([
        { name: "Updated", description: "Route description", points: [point("Second"), point("Third"), richPoint, point("Fourth")].map(p => ({
          elevation: null, timestamp: null, ...p,
        })) },
        { name: empty.name, points: [] },
        { name: "Route #3", points: [{ ...position, name: "Route Point #1", elevation: null, timestamp: null }] },
      ]);
      expect(JSON.stringify(payload)).not.toContain('"id"');
      const saved = await session.saveCopy({ onSaved() {}, onError(error) { throw error; } });
      expect(gpx.get(saved.id).snapshot.data).toEqual(payload);
      const xml = serializeGpxSource(gpx.get(saved.id).snapshot.data);
      expect(Array.from(xml.matchAll(/<name>([^<]*)<\/name>/g), match => match[1])).toEqual([
        "Updated", "Second", "Third", "First", "Fourth", "Empty", "Route #3", "Route Point #1",
      ]);
      expect(gpx.get(original.id).snapshot.data).toEqual(originalData);
      expect(originalData.routes[0].points[0]).toEqual(richPoint);
      payload.routes[0].points[2].name = "Payload only";
      expect(route.points[2].name).toBe("First");
      expect(gpx.get(saved.id).snapshot.data.routes[0].points[2].name).toBe("First");
      expect(history.undo().routeId).toBe(one.routeId);
      expect(gpx.get(saved.id).snapshot.data.routes).toHaveLength(3);
    } finally {
      await dispose();
    }
  });

  it("can save an empty GPX after removing the last route", async () => {
    const { session, draft, edit } = fixture({ routes: [{ points: [] }] }, { createEntry: async output => output });
    expectApplied(edit("route-delete", { routeId: draft.routes[0].id }));
    await expect(session.saveCopy({ onSaved() {}, onError(error) { throw error; } }))
      .resolves.toMatchObject({ routes: [], tracks: [], waypoints: [] });
  });
});
