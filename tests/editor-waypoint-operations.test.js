import { expect, it } from "vitest";
import { normalizeGpxDocument } from "../src/gpx/document.js";
import { createDraftDocument, toGpxSource } from "../plugins/x-track-editor/draft.js";
import { createHistory } from "../plugins/x-track-editor/history.js";
import {
  applyWaypointOperation,
  createWaypointDeleteOperation,
  createWaypointPatchOperation,
  findDraftWaypoint,
} from "../plugins/x-track-editor/waypoint-operations.js";

it("restores exact waypoint attributes and order without sharing draft, history, or save objects", () => {
  const source = normalizeGpxDocument({ waypoints: [
    { lat: 1.123456789, lon: 180, name: "Bridge", timestamp: 737, description: "Original" },
    { lat: 3, lon: 4 },
  ] });
  const draft = createDraftDocument(source);
  const initial = draft.waypoints[0];
  const { id } = initial;
  const apply = (operation, direction) => applyWaypointOperation(draft, operation, direction);
  const history = createHistory(apply);
  const edit = operation => {
    apply(operation, "forward");
    history.record(operation);
  };

  expect(createWaypointPatchOperation(draft, id, { name: "Bridge", symbol: undefined })).toBeNull();
  const patch = createWaypointPatchOperation(draft, id, { description: undefined, symbol: "Crossing" });
  edit(patch);
  const edited = findDraftWaypoint(draft, id);
  expect(edited).not.toHaveProperty("description");
  expect(edited).not.toBe(patch.after);
  expect(edited).toEqual({ id, lat: 1.123456789, lon: 180, name: "Bridge", elevation: null, timestamp: 737, symbol: "Crossing" });

  const deletion = createWaypointDeleteOperation(draft, id);
  edit(deletion);
  expect(draft.waypoints).toHaveLength(1);
  history.undo();
  expect(draft.waypoints[0]).toEqual(edited);
  expect(draft.waypoints[0]).not.toBe(deletion.point);
  history.undo();
  expect(draft.waypoints[0]).toEqual(initial);
  expect(draft.waypoints[0]).not.toBe(patch.before);
  history.redo();
  const saved = toGpxSource(draft);
  saved.waypoints[0].name = "Changed elsewhere";
  expect(draft.waypoints[0].name).toBe("Bridge");
  expect(source.waypoints[0].description).toBe("Original");
});
