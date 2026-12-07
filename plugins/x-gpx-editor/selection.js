import { findDraftSegment } from "./draft.js";

export function createEmptySelection() {
  return {
    trackId: null,
    segmentId: null,
    pointIds: new Set(),
  };
}

export function createPointSelection({ trackId, segmentId, pointIds }) {
  const ids = new Set(pointIds || []);
  if (trackId == null || segmentId == null || ids.size === 0) {
    return createEmptySelection();
  }
  return { trackId, segmentId, pointIds: ids };
}

export const POINT_PAGE_SIZE = 100;

export function validatePointRange(total, start, count) {
  const first = Number(start);
  const length = Number(count);
  if (!/^\d+$/.test(start) || !Number.isSafeInteger(first) || first < 1) {
    return { field: "start", message: "Enter a positive whole number for Start." };
  }
  if (!/^\d+$/.test(count) || !Number.isSafeInteger(length) || length < 1) {
    return { field: "count", message: "Enter a positive whole number for Count." };
  }
  if (first > total) return { field: "start", message: "Start is outside this segment." };
  if (length > total - first + 1) return { field: "count", message: "Count exceeds the points remaining in this segment." };
  return { start: first, count: length };
}

export function createRangeSelection(trackId, segment, { start, count }) {
  const pointIds = new Set();
  const firstIndex = start - 1;
  const end = firstIndex + count;
  for (let index = firstIndex; index < end; index++) {
    pointIds.add(segment.points[index].id);
  }
  return { trackId, segmentId: segment.id, pointIds, source: "form" };
}

export function reconcileSelectionWithSegment(draft, selection) {
  if (selection.pointIds.size === 0) return selection;
  const segment = findDraftSegment(draft, selection.trackId, selection.segmentId);
  if (!segment) return createEmptySelection();
  let remaining = selection.pointIds.size;
  for (const point of segment.points) {
    if (selection.pointIds.has(point.id)) {
      remaining--;
      if (remaining === 0) return selection;
    }
  }
  const pointIds = new Set();
  for (const point of segment.points) {
    if (selection.pointIds.has(point.id)) pointIds.add(point.id);
  }
  return pointIds.size ? { ...selection, pointIds } : createEmptySelection();
}

export function projectPointPage(segment, pointIds, requestedPage) {
  const points = [];
  let count = 0;
  let page = 0;
  if (pointIds?.size && segment) {
    for (const point of segment.points) {
      if (!pointIds.has(point.id)) continue;
      const pointPage = Math.floor(count / POINT_PAGE_SIZE);
      count++;
      if (pointPage > requestedPage) continue;
      if (pointPage !== page) {
        // Keep the last available page if the requested page is beyond the selection.
        points.length = 0;
        page = pointPage;
      }
      points.push(point);
    }
  }
  return { points, page, count };
}

export function resolveEditablePointDomain(draft, { trackId, segmentId } = {}, range) {
  const segment = findDraftSegment(draft, trackId, segmentId);
  if (!segment || !range
    || !Number.isInteger(range.startIndex)
    || !Number.isInteger(range.endIndex)
    || range.startIndex < 0
    || range.endIndex < range.startIndex
    || range.endIndex >= segment.points.length) {
    return null;
  }

  return {
    trackId,
    segmentId,
    startIndex: range.startIndex,
    endIndex: range.endIndex,
    points: segment.points.slice(range.startIndex, range.endIndex + 1),
  };
}

export function reconcileSelection(selection, domain) {
  if (!selection || !domain
    || selection.trackId !== domain.trackId
    || selection.segmentId !== domain.segmentId) {
    return createEmptySelection();
  }

  const domainIds = new Set(domain.points.map((point) => point.id));
  return createPointSelection({
    trackId: selection.trackId,
    segmentId: selection.segmentId,
    pointIds: [...selection.pointIds].filter((pointId) => domainIds.has(pointId)),
  });
}

export function resolveSelectedPoints(draft, selection) {
  if (!selection || selection.pointIds.size === 0) {
    return [];
  }
  const segment = findDraftSegment(draft, selection.trackId, selection.segmentId);
  if (!segment) {
    return [];
  }
  return segment.points
    .filter((point) => selection.pointIds.has(point.id))
    .map((point) => ({
      trackId: selection.trackId,
      segmentId: selection.segmentId,
      pointId: point.id,
      point,
    }));
}
