import { CircleMarker, LatLng, Polyline } from "leaflet";
import { PartiallyEditablePolyline } from "./vendor/leaflet-partially-editable-polyline.js";
import { withdrawLayerOnAbort } from "./layer-withdrawal.js";
import {
  createInsertedDraftPoint,
  findDraftPoint,
  findDraftTrack,
  toDraftCoordinates,
} from "./draft.js";
import {
  createDeleteOperation,
  createInsertOperation,
  createPointPatchOperation,
} from "./track-operations.js";

function getPointAt(segment, index) {
  return segment?.points[index] || null;
}

export function createDraftTrackLayers({
  map,
  scope,
  report = () => {},
  draft,
  initialTrack,
  editable = true,
  onOperation,
  onPointSelect,
  onLocalEditingRequest,
  onLocalEditingEnd,
  onLayersChanged,
  options = {},
}) {
  const trackId = initialTrack.id;
  let layerRecords = [];
  let building = false;

  function selectPoint(segmentId, pointId) {
    const point = findDraftPoint(draft, trackId, segmentId, pointId);
    if (!point) {
      onPointSelect?.(null);
      return;
    }
    onPointSelect?.({ trackId, segmentId, pointId: point.id, point });
  }

  function clear() {
    const old = layerRecords; layerRecords = [];
    const work = Promise.all(old.map(record => record.scope.dispose()));
    void work.catch(report);
    return work;
  }

  function build(track = findDraftTrack(draft, trackId)) {
    if (!scope.alive) return;
    building = true;
    try { buildLayers(track); }
    finally { building = false; }
    restoreMarkerOrder();
  }

  function buildLayers(track) {
    clear();
    if (!track) {
      return;
    }

    for (const segment of track.segments) {
      if (!scope.alive) return;
      if (segment.points.length === 0) {
        continue;
      }
      const child = scope.child({ label: `draft-segment:${segment.id}` });
      const SegmentLayer = editable ? PartiallyEditablePolyline : Polyline;
      const layer = new SegmentLayer(toDraftCoordinates(segment), {
        ...options, interactive: editable, className: "tilia-track-editor-draft",
      });
      let terminated = false;
      if (editable) {
        let terminationError = null;
        const terminate = () => {
          if (terminated) return;
          terminated = true;
          try { layer.disableEditing(); } catch (error) { terminationError = error; }
        };
        // Vendor onRemove/helper cleanup has no verified safe retry after failure.
        child.defer(() => { terminate(); if (terminationError) throw terminationError; }, { label: "vendor-edit-termination", retry: "never" });
        child.signal.addEventListener("abort", terminate, { once: true });
        child.defer(() => child.signal.removeEventListener("abort", terminate), { retry: "safe" });
      }
      withdrawLayerOnAbort(child, () => layer.remove(), {
        label: editable ? "vendor-composite-remove" : "draft-segment-remove",
        retry: editable ? "never" : "safe",
      }, report);
      const bind = (type, callback, target = layer) => {
        const guarded = child.guard(callback);
        child.defer(() => target.off(type, guarded), { retry: "safe" });
        target.on(type, guarded);
      };
      let singlePointMarker = null;
      let editing = false;
      let attached = false;
      const requestEditing = event => onLocalEditingRequest?.({
        trackId, segmentId: segment.id, layer, latlng: event.latlng,
      });
      function syncSinglePointMarker() {
        if (!child.alive || terminated) return;
        if (!attached || editing || segment.points.length !== 1) {
          singlePointMarker?.remove();
          return;
        }
        const point = segment.points[0];
        if (!singlePointMarker) {
          // Share the draft renderer to keep singleton and line ordering consistent.
          singlePointMarker = new CircleMarker([point.lat, point.lon], {
            pane: options.pane,
            radius: 6, fillColor: layer.options.color, fillOpacity: 1,
            color: "#fff", weight: 2, opacity: 1,
            interactive: editable, bubblingPointerEvents: false,
            className: "tilia-track-editor-single-point",
          });
          const marker = singlePointMarker;
          withdrawLayerOnAbort(child, () => marker.remove(), { label: "single-point-marker", retry: "safe" }, report);
          if (editable) bind("click", requestEditing, marker);
        }
        singlePointMarker.setLatLng([point.lat, point.lon]);
        singlePointMarker.addTo(map);
      }
      const record = { segmentId: segment.id, layer, scope: child,
        raiseSinglePoint: () => singlePointMarker?.bringToFront() };
      layerRecords.push(record);

      bind("add", () => {
        attached = true;
        syncSinglePointMarker();
        if (!building) restoreMarkerOrder();
      });
      bind("remove", () => {
        attached = false;
        singlePointMarker?.remove();
      });
      if (!editable) {
        layer.addTo(map);
        continue;
      }
      bind("click", requestEditing);
      bind("editingstart", ({ index }) => {
        editing = true;
        syncSinglePointMarker();
        const point = getPointAt(segment, index);
        if (point) {
          if (notifySelectionOnEditingStart) {
            selectPoint(segment.id, point.id);
          }
        }
      });
      bind("editingend", () => {
        editing = false;
        syncSinglePointMarker();
        onLocalEditingEnd?.({ trackId, segmentId: segment.id, layer });
      });
      bind("pointchange", ({ index, latlng }) => {
        const point = getPointAt(segment, index);
        const operation = point && createPointPatchOperation(draft, {
          trackId,
          segmentId: segment.id,
          pointId: point.id,
          patch: { lat: latlng.lat, lon: latlng.lng },
        });
        if (!operation) {
          return;
        }
        onOperation(operation, {
          type: "pointchange",
          trackId,
          segmentId: segment.id,
          pointId: point.id,
          range: layer.getEditablePointRange(),
        });
      });
      bind("pointinsert", ({ index, latlng }) => {
        const range = layer.getEditablePointRange();
        const point = createInsertedDraftPoint(draft, latlng);
        const operation = createInsertOperation({ trackId, segmentId: segment.id, index, point });
        onOperation(operation, {
          type: "pointinsert",
          index,
          trackId,
          segmentId: segment.id,
          pointId: point.id,
          range,
        });
      });
      bind("pointdelete", ({ index }) => {
        const range = layer.getEditablePointRange();
        const point = getPointAt(segment, index);
        const operation = point && createDeleteOperation(draft, {
          trackId,
          segmentId: segment.id,
          pointId: point.id,
        });
        if (!operation) {
          return;
        }
        const applied = onOperation(operation, {
          type: "pointdelete",
          index,
          trackId,
          segmentId: segment.id,
          pointId: point.id,
          range,
        });
        if (applied) syncSinglePointMarker();
      });
      bind("pointclick", ({ index }) => {
        const point = getPointAt(segment, index);
        if (point) {
          selectPoint(segment.id, point.id);
        }
      });
      layer.addTo(map);
    }
  }

  function restoreMarkerOrder() {
    if (onLayersChanged) onLayersChanged(bringSinglePointsToFront);
    else bringSinglePointsToFront();
  }

  function bringSinglePointsToFront() {
    for (const record of layerRecords) record.raiseSinglePoint();
  }

  function sync(track) {
    build(track);
  }

  function setEditable(value, track) {
    if (editable === value) return;
    editable = value;
    build(track);
  }

  let notifySelectionOnEditingStart = true;

  function startRecordEditing(record, center, { selectPoint = true, editablePointRadius } = {}) {
    const previousNotification = notifySelectionOnEditingStart;
    notifySelectionOnEditingStart = selectPoint;
    try {
      record.layer.startEditing(center, { editablePointRadius });
    } finally {
      notifySelectionOnEditingStart = previousNotification;
    }
    if (!record.scope.alive || !record.layer.getEditablePointRange()) return null;
    return { trackId, segmentId: record.segmentId, layer: record.layer };
  }

  function startEditingPoint(pointId, options) {
    if (!editable) return null;
    for (const record of layerRecords) {
      if (!record.scope.alive) continue;
      const point = findDraftPoint(draft, trackId, record.segmentId, pointId);
      if (point) return startRecordEditing(record, new LatLng(point.lat, point.lon), options);
    }
    return null;
  }

  function startEditingAt(segmentId, index, editablePointRadius) {
    if (!editable) return null;
    const record = layerRecords.find(record => record.segmentId === segmentId && record.scope.alive);
    return record ? startRecordEditing(record, index, { selectPoint: false, editablePointRadius }) : null;
  }

  build(initialTrack);
  return {
    dispose: () => scope.dispose(),
    sync, setEditable, startEditingPoint, startEditingAt, bringSinglePointsToFront,
    findLayer: segmentId => layerRecords.find(record => record.segmentId === segmentId && record.scope.alive)?.layer,
  };
}
