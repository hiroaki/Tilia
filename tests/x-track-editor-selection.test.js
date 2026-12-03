import { describe, expect, it } from "vitest";
import { createDraftDocument } from "../plugins/x-track-editor/draft.js";
import {
  createEmptySelection,
  createPointSelection,
  createRangeSelection,
  projectPointPage,
  reconcileSelectionWithSegment,
  validatePointRange,
  reconcileSelection,
  resolveEditablePointDomain,
  resolveSelectedPoints,
} from "../plugins/x-track-editor/selection.js";
import { describePointSelection } from "../plugins/x-track-editor/form.js";

function createDraft() {
  return createDraftDocument({
    name: "selection.gpx",
    tracks: [{
      name: "Track",
      segments: [{
        points: Array.from({ length: 6 }, (_, index) => ({
          lat: 35 + index,
          lon: 135 + index,
          elevation: index,
          timestamp: index * 1000,
        })),
      }],
    }],
    routes: [],
    waypoints: [],
  });
}

describe("x-track-editor selection helpers", () => {
  it("resolves inclusive editable ranges, including truncated edge ranges", () => {
    const draft = createDraft();
    const track = draft.tracks[0];
    const segment = track.segments[0];

    expect(resolveEditablePointDomain(draft, {
      trackId: track.id,
      segmentId: segment.id,
    }, { startIndex: 1, endIndex: 3 }).points.map((point) => point.id)).toEqual(
      segment.points.slice(1, 4).map((point) => point.id),
    );
    expect(resolveEditablePointDomain(draft, {
      trackId: track.id,
      segmentId: segment.id,
    }, { startIndex: 0, endIndex: 1 }).points).toHaveLength(2);
    expect(resolveEditablePointDomain(draft, {
      trackId: track.id,
      segmentId: segment.id,
    }, { startIndex: 4, endIndex: 5 }).points).toHaveLength(2);
  });

  it("rejects null and invalid editable ranges", () => {
    const draft = createDraft();
    const track = draft.tracks[0];
    const segment = track.segments[0];
    const ref = { trackId: track.id, segmentId: segment.id };

    expect(resolveEditablePointDomain(draft, ref, null)).toBeNull();
    expect(resolveEditablePointDomain(draft, ref, { startIndex: -1, endIndex: 2 })).toBeNull();
    expect(resolveEditablePointDomain(draft, ref, { startIndex: 3, endIndex: 2 })).toBeNull();
    expect(resolveEditablePointDomain(draft, ref, { startIndex: 0, endIndex: 6 })).toBeNull();
    expect(resolveEditablePointDomain(draft, ref, { startIndex: 0.5, endIndex: 2 })).toBeNull();
  });

  it("intersects arbitrary-cardinality selections without selecting newly entered points", () => {
    const draft = createDraft();
    const track = draft.tracks[0];
    const segment = track.segments[0];
    const selection = createPointSelection({
      trackId: track.id,
      segmentId: segment.id,
      pointIds: [segment.points[0].id, segment.points[2].id, segment.points[4].id, "missing"],
    });
    const domain = resolveEditablePointDomain(draft, selection, { startIndex: 1, endIndex: 4 });
    const reconciled = reconcileSelection(selection, domain);

    expect([...reconciled.pointIds]).toEqual([segment.points[2].id, segment.points[4].id]);
    expect(reconciled.pointIds.has(segment.points[1].id)).toBe(false);
    expect(reconcileSelection(createEmptySelection(), domain)).toEqual(createEmptySelection());
  });

  it("resolves selected points in segment order and ignores stale IDs", () => {
    const draft = createDraft();
    const track = draft.tracks[0];
    const segment = track.segments[0];
    const selection = createPointSelection({
      trackId: track.id,
      segmentId: segment.id,
      pointIds: [segment.points[4].id, "missing", segment.points[1].id, segment.points[3].id],
    });

    expect(resolveSelectedPoints(draft, selection).map(({ pointId }) => pointId)).toEqual([
      segment.points[1].id,
      segment.points[3].id,
      segment.points[4].id,
    ]);
    expect(resolveSelectedPoints(draft, createEmptySelection())).toEqual([]);
  });

  it("describes empty, single, and arbitrary multiple selections", () => {
    expect(describePointSelection(0)).toEqual({
      kind: "empty", count: 0, label: "No editable point selected",
    });
    expect(describePointSelection(1)).toEqual({
      kind: "single", count: 1, label: "1 point selected",
    });
    expect(describePointSelection(3)).toEqual({
      kind: "multiple", count: 3, label: "3 points selected",
    });
  });
});

describe("Track Point range and page projection", () => {
  it.each([
    ["", "1", "start"], ["0", "1", "start"], ["-1", "1", "start"], ["1.5", "1", "start"],
    ["9007199254740992", "1", "start"], ["1", "", "count"], ["1", "1.1", "count"],
    ["1", "0", "count"], ["1", "9007199254740992", "count"], ["202", "1", "start"],
    ["201", "2", "count"],
  ])("rejects Start %s and Count %s", (start, count, field) => {
    expect(validatePointRange(201, start, count)).toMatchObject({ field });
  });

  it("validates without adding the two input integers together", () => {
    const max = Number.MAX_SAFE_INTEGER;
    expect(validatePointRange(max, String(max), "1")).toEqual({ start: max, count: 1 });
    expect(validatePointRange(max, String(max), "2")).toMatchObject({ field: "count" });
    expect(validatePointRange(0, "1", "1")).toMatchObject({ field: "start" });
  });

  it("uses stable IDs, preserves physical order and clamps to the last page", () => {
    const draft = createDraft();
    const [track] = draft.tracks;
    const [segment] = track.segments;
    segment.points = Array.from({ length: 202 }, (_, index) => ({ id: "point-" + index }));
    const selection = createRangeSelection(track.id, segment, validatePointRange(202, "2", "201"));
    const [unselected, ...selected] = segment.points;
    expect(projectPointPage(segment, selection.pointIds, 1)).toEqual({ points: selected.slice(100, 200), page: 1, count: 201 });
    segment.points = [selected[200], unselected, ...selected.slice(1, 200)];
    const reconciled = reconcileSelectionWithSegment(draft, selection);
    expect(reconciled.source).toBe("form");
    expect(reconciled.pointIds.has(selected[0].id)).toBe(false);
    expect(reconciled.pointIds.has(unselected.id)).toBe(false);
    expect(projectPointPage(segment, reconciled.pointIds, 2)).toEqual({ points: selected.slice(100, 200), page: 1, count: 200 });
    expect(projectPointPage(segment, new Set([...selection.pointIds].reverse()), 2)).toEqual({
      points: selected.slice(100, 200), page: 1, count: 200,
    });
    expect(projectPointPage(segment, reconciled.pointIds, 0).points[0]).toBe(selected[200]);
  });
});
