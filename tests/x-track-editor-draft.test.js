import { describe, expect, it } from "vitest";
import {
  createDraftDocument,
  createInsertedDraftPoint,
  findDraftSegment,
  toGpxSource,
} from "../plugins/x-track-editor/draft.js";
import {
  applyOperation,
  createDeleteOperation,
  createInsertOperation,
  createPointPatchOperation,
  createSegmentDeleteOperation,
  createSegmentInsertOperation,
  createPointsDeleteOperation,
  createTrackDeleteOperation,
  createTrackInsertOperation,
  createTrackPatchOperation,
} from "../plugins/x-track-editor/track-operations.js";
import { createHistory } from "../plugins/x-track-editor/history.js";
import { normalizeGpxDocument } from "../src/gpx/document.js";

function createSource() {
  return normalizeGpxDocument({
    name: "original.gpx",
    metadata: { name: "Journey", description: "Field notes", timestamp: 0 },
    tracks: [
      { name: "A", description: "First track", segments: [{ points: [{ lat: 35, lon: 135, elevation: 10, timestamp: 1000, name: "Camp", description: "Camp notes", symbol: "Tent" }] }] },
      { name: "B", segments: [{ points: [{ lat: 36, lon: 136, elevation: 20, timestamp: 2000 }, { lat: 36.1, lon: 136.1, elevation: 21, timestamp: 3000 }] }] },
    ],
    routes: [
      { name: "Planned", description: "Route notes", points: [
        { lat: 34.9, lon: 134.9, name: "Route point", description: "Turn", symbol: "Crossing", elevation: 1, timestamp: 2 },
        { lat: 34.8, lon: 134.8 },
      ] },
      { name: "Empty route", points: [] },
    ],
    waypoints: [
      { lat: 35, lon: 135, name: "Waypoint", description: "Water stop", symbol: "Water", elevation: 3, timestamp: 4 },
      { lat: 36, lon: 136 },
    ],
  });
}

describe("x-track-editor draft and history", () => {
  it("replays track insertion and deletion with point edits, preserving IDs, order and attributes", () => {
    const original = createSource();
    const source = normalizeGpxDocument({
      ...original,
      tracks: [original.tracks[1], {
        ...original.tracks[0],
        segments: [...original.tracks[0].segments, { points: [] }, ...original.tracks[1].segments],
      }, { name: "Empty track", segments: [] }],
    });
    const draft = createDraftDocument(source);
    const apply = (operation, direction) => applyOperation(draft, operation, direction);
    const history = createHistory(apply);
    const states = [];
    const snapshot = () => ({ data: toGpxSource(draft), tracks: structuredClone(draft.tracks) });
    const edit = operation => {
      apply(operation, "forward");
      history.record(operation);
      states.push(snapshot());
    };
    states.push(snapshot());
    const originalTrackId = draft.tracks[1].id;
    const add = createTrackInsertOperation(draft, [{ lat: 12, lng: 13 }, { lat: 14, lng: 15 }]);
    edit(add);
    expect(toGpxSource(draft).tracks.at(-1)).toEqual({
      name: "Track #4",
      segments: [{ points: [
        { lat: 12, lon: 13, elevation: null, timestamp: null },
        { lat: 14, lon: 15, elevation: null, timestamp: null },
      ] }],
    });
    const { id: segmentId, points } = draft.tracks.at(-1).segments[0];
    edit(createPointPatchOperation(draft, { trackId: add.trackId, segmentId, pointId: points[0].id, patch: { lat: 16 } }));
    edit(createInsertOperation({ trackId: add.trackId, segmentId, index: 1, point: createInsertedDraftPoint(draft, { lat: 17, lng: 18 }) }));
    edit(createDeleteOperation(draft, { trackId: add.trackId, segmentId, pointId: points[1].id }));
    edit(createTrackDeleteOperation(draft, originalTrackId));
    edit(createTrackDeleteOperation(draft, add.trackId));
    expect(toGpxSource(draft)).toEqual({ ...source, tracks: [source.tracks[0], source.tracks[2]] });

    for (const expected of states.slice(0, -1).reverse()) {
      expect(history.undo()).not.toBeNull();
      expect(snapshot()).toEqual(expected);
    }
    expect(history.canUndo()).toBe(false);
    for (const expected of states.slice(1)) {
      expect(history.redo()).not.toBeNull();
      expect(snapshot()).toEqual(expected);
    }
    expect(history.canRedo()).toBe(false);
  });

  it("keeps a detached copy of the canonical GPX document and omits internal IDs on save", () => {
    const source = structuredClone(createSource());
    const expected = structuredClone(source);
    const draft = createDraftDocument(source);

    expect(toGpxSource(draft)).toEqual(expected);
    const ids = [
      ...draft.waypoints.map(point => point.id),
      ...draft.routes.flatMap(route => [route.id, ...route.points.map(point => point.id)]),
      ...draft.tracks.flatMap(track => [track.id, ...track.segments.flatMap(segment => [
        segment.id, ...segment.points.map(point => point.id),
      ])]),
    ];
    expect(ids.every(id => typeof id === "string")).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);

    source.metadata.name = "Changed externally";
    source.routes[0].points.reverse();
    source.waypoints[0].description = "Changed externally";
    draft.tracks[0].segments[0].points[0].lat = 35.5;
    expect(source.tracks[0].segments[0].points[0].lat).toBe(35);

    expected.tracks[0].segments[0].points[0].lat = 35.5;
    expected.name = "original (edited).gpx";
    const output = toGpxSource(draft, expected.name);
    expect(output).toEqual(expected);
    output.metadata.name = "Changed after saving";
    output.waypoints[0].symbol = "Changed after saving";
    output.routes[0].points[0].name = "Changed after saving";
    output.tracks[0].segments[0].points.length = 0;
    expect(toGpxSource(draft, expected.name)).toEqual(expected);
  });

  it.each([["tracks", 0], ["tracks and waypoints", 1], ["tracks and routes", 2]])("copies %s without requiring the other feature types", (_, index) => {
    const all = createSource();
    const source = normalizeGpxDocument({
      tracks: all.tracks,
      waypoints: index === 1 ? all.waypoints : [],
      routes: index === 2 ? all.routes : [],
    });
    expect(toGpxSource(createDraftDocument(source))).toEqual(source);
  });

  it("records point patches, inserts null metadata points, and invalidates redo after a new edit", () => {
    const draft = createDraftDocument(createSource());
    const history = createHistory((operation, direction) => applyOperation(draft, operation, direction));
    const track = draft.tracks[1];
    const segment = track.segments[0];
    const point = segment.points[0];
    const patch = createPointPatchOperation(draft, {
      trackId: track.id,
      segmentId: segment.id,
      pointId: point.id,
      patch: { lat: 36.5, elevation: null, timestamp: null },
    });
    applyOperation(draft, patch);
    history.record(patch);

    const inserted = createInsertedDraftPoint(draft, { lat: 36.6, lng: 136.6 });
    const insert = createInsertOperation({ trackId: track.id, segmentId: segment.id, index: 1, point: inserted });
    applyOperation(draft, insert);
    history.record(insert);

    expect(segment.points[1]).toMatchObject({ lat: 36.6, lon: 136.6, elevation: null, timestamp: null });
    history.undo();
    expect(segment.points).toHaveLength(2);
    history.undo();
    expect(point).toMatchObject({ lat: 36, elevation: 20, timestamp: 2000 });

    const nextPatch = createPointPatchOperation(draft, {
      trackId: track.id,
      segmentId: segment.id,
      pointId: point.id,
      patch: { lon: 136.5 },
    });
    applyOperation(draft, nextPatch);
    history.record(nextPatch);
    expect(history.canRedo()).toBe(false);
  });

  it("keeps the parent track and segment in place through deletion and undo", () => {
    const draft = createDraftDocument(createSource());
    const history = createHistory((operation, direction) => applyOperation(draft, operation, direction));
    const track = draft.tracks[0];
    const segment = track.segments[0];
    const originalTrack = structuredClone(track);
    const operation = createDeleteOperation(draft, {
      trackId: track.id,
      segmentId: segment.id,
      pointId: segment.points[0].id,
    });

    applyOperation(draft, operation);
    history.record(operation);
    expect(segment.points).toEqual([]);
    expect(draft.tracks[0].segments[0]).toBe(segment);

    history.undo();
    expect(draft.tracks.map((candidate) => candidate.name)).toEqual(["A", "B"]);
    expect(findDraftSegment(draft, track.id, segment.id)).toEqual(originalTrack.segments[0]);
    expect(draft.tracks[0]).toEqual(originalTrack);
    expect(draft.tracks[0]).toBe(track);
    expect(draft.tracks[0].segments[0].points[0]).not.toBe(operation.point);
    history.redo();
    expect(segment.points).toEqual([]);
    expect(draft.tracks[0].segments[0]).toBe(segment);
  });

  it("atomically deletes and restores multiple points in original order", () => {
    const draft = createDraftDocument(createSource());
    const history = createHistory((operation, direction) => applyOperation(draft, operation, direction));
    const track = draft.tracks[1];
    const segment = track.segments[0];
    const originalPoints = segment.points.map((point) => ({ ...point }));
    const { operation, error } = createPointsDeleteOperation(draft, {
      trackId: track.id,
      segmentId: segment.id,
      pointIds: [segment.points[1].id, segment.points[0].id],
    });

    expect(error).toBeNull();
    expect(operation.deletedPoints.map(({ point }) => point.id)).toEqual(
      originalPoints.map((point) => point.id),
    );
    applyOperation(draft, operation);
    history.record(operation);
    expect(findDraftSegment(draft, track.id, segment.id)).toMatchObject({ points: [] });
    expect(history.canUndo()).toBe(true);

    history.undo();
    expect(findDraftSegment(draft, track.id, segment.id).points).toEqual(originalPoints);
    expect(history.canUndo()).toBe(false);
    history.redo();
    expect(findDraftSegment(draft, track.id, segment.id)).toMatchObject({ points: [] });
    expect(history.canRedo()).toBe(false);
  });

  it.each([
    ["NaN", [0, NaN]],
    ["negative", [-1, 2]],
    ["fractional", [0, 1.5]],
    ["infinite", [0, Infinity]],
    ["out of range", [0, 4]],
    ["duplicate", [1, 1]],
    ["descending", [2, 0]],
    ["missing", [0, undefined]],
  ])("rejects a %s deletion index before writing to the draft", (_label, indexes) => {
    const draft = createDraftDocument(createSource());
    const track = draft.tracks[1];
    const [segment] = track.segments;
    const points = segment.points;
    const originalPoints = points.slice();
    const before = structuredClone(draft.tracks);
    const deletedPoints = indexes.map(index => ({
      index,
      point: { id: draft.createId("track-point"), lat: 35, lon: 135 },
    }));

    // Fail immediately if a regression attempts to resize or write to the array.
    Object.freeze(points);
    expect(applyOperation(draft, {
      type: "points-delete", trackId: track.id, segmentId: segment.id, deletedPoints,
    }, "reverse")).toBe(false);
    expect(draft.tracks).toStrictEqual(before);
    expect(segment.points).toBe(points);
    for (const [index, point] of originalPoints.entries()) expect(points[index]).toBe(point);
  });

  it.each(["surviving", "deleted"])("rejects a snapshot that repeats a %s Point ID", (source) => {
    const draft = createDraftDocument(createSource());
    const track = draft.tracks[1];
    const [segment] = track.segments;
    const points = segment.points;
    const [survivor] = points;
    const deleted = { ...survivor, id: draft.createId("track-point") };
    const repeated = source === "surviving" ? survivor : deleted;
    const deletedPoints = [{ index: 0, point: deleted }, { index: 1, point: repeated }];

    Object.freeze(points);
    expect(applyOperation(draft, {
      type: "points-delete", trackId: track.id, segmentId: segment.id, deletedPoints,
    }, "reverse")).toBe(false);
    expect(segment.points).toBe(points);
    expect(points[0]).toBe(survivor);
  });

  it.each([
    ["start", index => index < 5000],
    ["middle", index => index >= 2500 && index < 7500],
    ["end", index => index >= 5000],
    ["alternating", index => index % 2 === 0],
    ["all", () => true],
  ])("restores 10,000 points after deleting %s, with exact attributes and surviving references", (_label, shouldDelete) => {
    const draft = createDraftDocument(createSource());
    const [track] = draft.tracks;
    const [segment] = track.segments;
    segment.points = Array.from({ length: 10000 }, (_, index) => ({
      id: "point-" + index, lat: 35, lon: 135, elevation: index, timestamp: index * 101,
      name: "Name " + index, description: "Notes " + index, symbol: "Camp",
    }));
    const original = segment.points.slice();
    const expected = original.filter((_, index) => !shouldDelete(index));
    const { operation } = createPointsDeleteOperation(draft, {
      trackId: track.id, segmentId: segment.id,
      pointIds: original.filter((_, index) => shouldDelete(index)).map(point => point.id),
    });
    const history = createHistory((op, direction) => applyOperation(draft, op, direction));
    applyOperation(draft, operation);
    history.record(operation);
    expect(segment.points).toEqual(expected);
    const survivors = segment.points;
    history.undo();
    expect(segment.points).toBe(survivors);
    expect(segment.points).toEqual(original);
    for (let index = 0; index < original.length; index++) {
      expect(segment.points[index] === original[index]).toBe(!shouldDelete(index));
    }
    history.redo();
    expect(segment.points).toEqual(expected);
    expect(draft.tracks[0]).toBe(track);
    expect(track.segments[0]).toBe(segment);
  });

  it("preserves remaining point data and positions across partial bulk delete Undo and Redo", () => {
    const draft = createDraftDocument(normalizeGpxDocument({
      name: "partial.gpx",
      tracks: [{ segments: [{ points: [
        { lat: 1, lon: 11, elevation: 21, timestamp: 31 },
        { lat: 2, lon: 12, elevation: 22, timestamp: 32 },
        { lat: 3, lon: 13, elevation: 23, timestamp: 33 },
        { lat: 4, lon: 14, elevation: 24, timestamp: 34 },
      ] }] }],
      waypoints: [],
    }));
    const history = createHistory((operation, direction) => applyOperation(draft, operation, direction));
    const track = draft.tracks[0];
    const segment = track.segments[0];
    const originalPoints = segment.points.map((point) => ({ ...point }));
    const { operation } = createPointsDeleteOperation(draft, {
      trackId: track.id,
      segmentId: segment.id,
      pointIds: [originalPoints[2].id, originalPoints[0].id],
    });

    applyOperation(draft, operation);
    history.record(operation);
    expect(segment.points).toEqual([originalPoints[1], originalPoints[3]]);
    history.undo();
    expect(segment.points).toEqual(originalPoints);
    history.redo();
    expect(segment.points).toEqual([originalPoints[1], originalPoints[3]]);
  });

  it("keeps a track and its empty segment after atomic multiple-point deletion", () => {
    const draft = createDraftDocument(createSource());
    const history = createHistory((operation, direction) => applyOperation(draft, operation, direction));
    const track = draft.tracks[0];
    const segment = track.segments[0];
    const originalTrack = structuredClone(track);
    const { operation } = createPointsDeleteOperation(draft, {
      trackId: track.id,
      segmentId: segment.id,
      pointIds: segment.points.map((point) => point.id),
    });

    applyOperation(draft, operation);
    history.record(operation);
    expect(draft.tracks[0]).toBe(track);
    expect(track.segments[0]).toBe(segment);
    expect(segment.points).toEqual([]);
    history.undo();
    expect(draft.tracks.find((candidate) => candidate.id === track.id)).toEqual(originalTrack);
  });

  it("rejects unresolved selected IDs without mutating the draft or history", () => {
    const draft = createDraftDocument(createSource());
    const history = createHistory((operation, direction) => applyOperation(draft, operation, direction));
    const track = draft.tracks[1];
    const segment = track.segments[0];
    const before = structuredClone(draft.tracks);
    const result = createPointsDeleteOperation(draft, {
      trackId: track.id,
      segmentId: segment.id,
      pointIds: [segment.points[0].id, "missing-point"],
    });

    expect(result.operation).toBeNull();
    expect(result.error).toMatchObject({
      code: "inconsistent-selection",
      expectedCount: 2,
      resolvedCount: 1,
      trackFound: true,
      segmentFound: true,
    });
    expect(draft.tracks).toEqual(before);
    expect(history.canUndo()).toBe(false);
  });
  it("replays segment insertion and deletion with the original IDs, points, and order", () => {
    const draft = createDraftDocument(createSource());
    const history = createHistory((operation, direction) => applyOperation(draft, operation, direction));
    const track = draft.tracks[0];
    const initialSegment = structuredClone(track.segments[0]);
    const coordinates = [{ lat: 35, lng: 136 }, { lat: 36, lng: 137 }];
    const add = createSegmentInsertOperation(draft, track.id, coordinates);
    expect(applyOperation(draft, add)).toBe(true);
    history.record(add);
    expect(track.segments).toEqual([initialSegment, add.segment]);
    expect(add.segment.points[0]).toMatchObject({ lat: 35, lon: 136, elevation: null, timestamp: null });
    const remove = createSegmentDeleteOperation(draft, track.id, initialSegment.id);
    expect(applyOperation(draft, remove)).toBe(true);
    history.record(remove);
    expect(track.segments).toEqual([add.segment]);
    history.undo();
    history.undo();
    expect(track.segments).toEqual([initialSegment]);
    history.redo();
    history.redo();
    expect(track.segments).toEqual([add.segment]);
    expect(track.segments[0]).not.toBe(add.segment);
  });

  it("applies Track name and description together and restores absent attributes exactly", () => {
    const draft = createDraftDocument(createSource());
    const track = draft.tracks[1];
    const segments = track.segments;
    const operation = createTrackPatchOperation(draft, track.id, { name: " ", description: " Notes " });
    expect(applyOperation(draft, operation)).toBe(true);
    expect(track).not.toHaveProperty("name");
    expect(track.description).toBe("Notes");
    expect(createTrackPatchOperation(draft, track.id, { name: "", description: "Notes" })).toBeNull();
    applyOperation(draft, operation, "reverse");
    expect(track.name).toBe("B");
    expect(track).not.toHaveProperty("description");
    expect(track.segments).toBe(segments);
  });

});
