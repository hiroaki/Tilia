import {
  createInsertedDraftPoint,
  findDraftPoint,
  findDraftSegment,
  findDraftTrack,
} from "./draft.js";

function findIndex(items, id) {
  return items.findIndex((item) => item.id === id);
}

function setPoint(point, values) {
  Object.assign(point, values);
}

function createSegment(draft, coordinates) {
  return {
    id: draft.createId("segment"),
    points: coordinates.map(coordinate => createInsertedDraftPoint(draft, coordinate)),
  };
}

export function createTrackPatchOperation(draft, trackId, patch) {
  const track = findDraftTrack(draft, trackId);
  if (!track) return null;
  const before = {};
  const after = {};
  for (const key of ["name", "description"]) {
    if (!Object.hasOwn(patch, key)) continue;
    const value = patch[key]?.trim() || undefined;
    if (track[key] === value) continue;
    before[key] = track[key];
    after[key] = value;
  }
  return Object.keys(after).length ? { type: "track-patch", trackId, before, after } : null;
}

export function createSegmentInsertOperation(draft, trackId, coordinates) {
  const track = findDraftTrack(draft, trackId);
  if (!track) return null;
  const segment = createSegment(draft, coordinates);
  return { type: "segment-insert", trackId, segmentId: segment.id, index: track.segments.length, segment };
}

export function createSegmentDeleteOperation(draft, trackId, segmentId) {
  const track = findDraftTrack(draft, trackId);
  if (!track) return null;
  const index = findIndex(track.segments, segmentId);
  if (index < 0) return null;
  return { type: "segment-delete", trackId, segmentId, index, segment: structuredClone(track.segments[index]) };
}

export function createTrackInsertOperation(draft, coordinates) {
  const trackId = draft.createId("track");
  const index = draft.tracks.length;
  const track = {
    id: trackId,
    name: `Track #${index + 1}`,
    segments: [createSegment(draft, coordinates)],
  };
  return { type: "track-insert", trackId, index, track };
}

export function createTrackDeleteOperation(draft, trackId) {
  const index = findIndex(draft.tracks, trackId);
  if (index < 0) return null;
  return { type: "track-delete", trackId, index, track: structuredClone(draft.tracks[index]) };
}

function removePoints(segment, deletedPoints) {
  const ids = new Set(deletedPoints.map(({ point }) => point.id));
  const remaining = segment.points.filter(point => !ids.has(point.id));
  if (segment.points.length - remaining.length !== ids.size) return false;
  segment.points = remaining;
  return true;
}

function restoreDeletedPoints(segment, deletedPoints) {

  const existingIds = new Set(segment.points.map(point => point.id));
  if (deletedPoints.some(({ point }) => existingIds.has(point.id))) return false;

  for (const { index, point } of deletedPoints) {
    segment.points.splice(Math.min(index, segment.points.length), 0, { ...point });
  }
}

export function createPointPatchOperation(draft, { trackId, segmentId, pointId, patch }) {
  const point = findDraftPoint(draft, trackId, segmentId, pointId);
  if (!point) {
    return null;
  }
  const before = {};
  const after = {};
  for (const [key, value] of Object.entries(patch)) {
    if (Object.hasOwn(point, key) && !Object.is(point[key], value)) {
      before[key] = point[key];
      after[key] = value;
    }
  }
  if (Object.keys(after).length === 0) {
    return null;
  }
  return { type: "point-patch", trackId, segmentId, pointId, before, after };
}

export function createInsertOperation({ trackId, segmentId, index, point }) {
  return { type: "insert", trackId, segmentId, index, point: { ...point } };
}

export function createDeleteOperation(draft, { trackId, segmentId, pointId }) {
  const track = findDraftTrack(draft, trackId);
  const segment = findDraftSegment(draft, trackId, segmentId);
  const point = findDraftPoint(draft, trackId, segmentId, pointId);
  if (!track || !segment || !point) {
    return null;
  }
  return {
    type: "delete",
    trackId,
    segmentId,
    point: { ...point },
    pointIndex: findIndex(segment.points, pointId),
  };
}

export function createPointsDeleteOperation(draft, { trackId, segmentId, pointIds }) {
  const ids = new Set(pointIds || []);
  const track = findDraftTrack(draft, trackId);
  const segment = findDraftSegment(draft, trackId, segmentId);
  const resolved = segment?.points
    .map((point, index) => ({ index, point }))
    .filter(({ point }) => ids.has(point.id)) || [];

  if (!track || !segment || ids.size === 0 || resolved.length !== ids.size) {
    return {
      operation: null,
      error: {
        code: "inconsistent-selection",
        trackId,
        segmentId,
        expectedCount: ids.size,
        resolvedCount: resolved.length,
        trackFound: Boolean(track),
        segmentFound: Boolean(segment),
      },
    };
  }

  return {
    operation: {
      type: "points-delete",
      trackId,
      segmentId,
      deletedPoints: resolved.map(({ index, point }) => ({
        index,
        point: { ...point },
      })),
    },
    error: null,
  };
}

export function applyOperation(draft, operation, direction = "forward") {
  if (!operation) {
    return;
  }
  const forward = direction === "forward";
  if (operation.type === "track-insert" || operation.type === "track-delete") {
    const index = findIndex(draft.tracks, operation.trackId);
    if (forward === (operation.type === "track-insert")) {
      if (index < 0) draft.tracks.splice(operation.index, 0, structuredClone(operation.track));
    } else if (index >= 0) {
      draft.tracks.splice(index, 1);
    }
    return;
  }
  if (operation.type === "track-patch") {
    const track = findDraftTrack(draft, operation.trackId);
    if (!track) return false;
    for (const [key, value] of Object.entries(forward ? operation.after : operation.before)) {
      if (value === undefined) delete track[key];
      else track[key] = value;
    }
    return true;
  }
  if (operation.type === "segment-insert" || operation.type === "segment-delete") {
    const track = findDraftTrack(draft, operation.trackId);
    if (!track) return false;
    const index = findIndex(track.segments, operation.segmentId);
    if (forward === (operation.type === "segment-insert")) {
      if (index >= 0) return false;
      track.segments.splice(operation.index, 0, structuredClone(operation.segment));
    } else {
      if (index < 0) return false;
      track.segments.splice(index, 1);
    }
    return true;
  }
  if (operation.type === "point-patch") {
    const point = findDraftPoint(draft, operation.trackId, operation.segmentId, operation.pointId);
    if (point) {
      setPoint(point, forward ? operation.after : operation.before);
    }
    return;
  }

  if (operation.type === "insert") {
    const segment = findDraftSegment(draft, operation.trackId, operation.segmentId);
    if (!segment) {
      return;
    }
    if (forward) {
      if (findIndex(segment.points, operation.point.id) < 0) {
        segment.points.splice(operation.index, 0, { ...operation.point });
      }
    } else {
      const index = findIndex(segment.points, operation.point.id);
      if (index >= 0) {
        segment.points.splice(index, 1);
      }
    }
    return;
  }

  if (operation.type === "delete" || operation.type === "points-delete") {
    const segment = findDraftSegment(draft, operation.trackId, operation.segmentId);
    if (!segment) return false;
    const deleted = operation.deletedPoints ?? [{ index: operation.pointIndex, point: operation.point }];
    return forward ? removePoints(segment, deleted) : restoreDeletedPoints(segment, deleted);
  }
}
