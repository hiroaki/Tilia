import { Marker } from "leaflet";
import { scopeIsOperational } from "../../src/ownership/scope.js";
import { withdrawLayerOnAbort } from "./layer-withdrawal.js";
import { findDraftWaypoint } from "./waypoint-operations.js";
import { waypointPosition } from "./waypoint-placement.js";

const coordinates = point => [point.lat, point.lon];

export function createWaypointLayers({ draft, map, pane, scope, isActive, onSelect, onEdit, onMove, report }) {
  const records = new Map();
  const mapContainer = map.getContainer();
  let selectedId = null;
  let interactive = false;
  let dragEnabled = false;
  let dragging = null;

  function endDrag() {
    const record = dragging;
    dragging = null;
    if (record) {
      record.marker.getElement()?.removeEventListener("pointercancel", record.onPointerCancel, true);
      mapContainer.removeEventListener("pointerdown", record.onAdditionalTouch, true);
    }
    return record;
  }

  function cancelDrag() {
    const record = endDrag();
    if (!record) return;
    record.marker.dragging.disable();
    const point = findDraftWaypoint(draft, record.id);
    if (point && owns(record)) record.marker.setLatLng(coordinates(point));
  }

  function owns(record) {
    return records.get(record.id) === record && scopeIsOperational(record.scope);
  }

  function update(record) {
    if (!owns(record)) return;
    const { marker, id } = record;
    const selected = id === selectedId && interactive;
    const icon = marker.getElement?.();
    icon?.classList.toggle("tilia-waypoint-selected", selected);
    icon?.classList.toggle("leaflet-interactive", interactive);
    marker.options.interactive = interactive;
    const enabled = selected && dragEnabled;
    if (enabled) marker.dragging?.enable();
    else {
      if (dragging === record) cancelDrag();
      else marker.dragging?.disable();
    }
  }

  function sync(id, point) {
    if (!scopeIsOperational(scope)) return;
    const existing = records.get(id);
    if (!point) {
      if (existing) {
        records.delete(id);
        void existing.scope.dispose().catch(report);
      }
      return;
    }
    if (existing) {
      const previous = existing.marker.getLatLng();
      if (previous.lat !== point.lat || previous.lng !== point.lon) existing.marker.setLatLng(coordinates(point));
      return;
    }

    const child = scope.child({ label: "draft-waypoint" });
    // Leaflet creates its drag handler when first mounting an interactive icon.
    const marker = new Marker(coordinates(point), {
      pane, interactive: true, keyboard: false, alt: "", bubblingPointerEvents: false,
    });
    function cancelGesture() {
      if (dragging !== record) return;
      cancelDrag();
      update(record);
    }
    const record = {
      id, marker, scope: child,
      onPointerCancel: cancelGesture,
      onAdditionalTouch(event) {
        if (event.pointerType === "touch" && !event.isPrimary) cancelGesture();
      },
    };
    let dragPointerType;
    const rememberPointerType = event => { if (event.isPrimary) dragPointerType = event.pointerType; };
    const canInteract = () => owns(record) && interactive && isActive();
    records.set(id, record);
    const handlers = {
      click: () => { if (canInteract()) onSelect(id); },
      dblclick: () => { if (canInteract()) onEdit(id); },
      dragstart: () => {
        if (!canInteract() || !dragEnabled || selectedId !== id) return;
        dragging = record;
        // Leaflet sends dragend on pointercancel too. Clear the preview first.
        marker.getElement()?.addEventListener("pointercancel", record.onPointerCancel, true);
        // The second finger can land away from the marker. Cancel the draft
        // drag during capture so Leaflet can handle the pinch as usual.
        if (dragPointerType === "touch") mapContainer.addEventListener("pointerdown", record.onAdditionalTouch, true);
      },
      dragend: () => {
        if (dragging !== record) return;
        endDrag();
        if (!canInteract() || !dragEnabled || selectedId !== id) return;
        const position = waypointPosition(marker.getLatLng());
        if (position) onMove(id, position);
        // Reset the preview if validation or rounding produced no change.
        if (canInteract()) sync(id, findDraftWaypoint(draft, id));
      },
    };
    for (const [type, handler] of Object.entries(handlers)) {
      marker.on(type, handler);
      child.defer(() => marker.off(type, handler), { retry: "safe" });
    }
    child.signal.addEventListener("abort", () => {
      if (dragging === record) endDrag();
    }, { once: true });
    withdrawLayerOnAbort(child, () => marker.remove(), { label: "draft-waypoint-marker", retry: "safe" }, report);
    marker.addTo(map);
    if (!scopeIsOperational(child)) {
      marker.remove();
      return;
    }
    const icon = marker.getElement?.();
    if (icon) {
      icon.classList.add("tilia-waypoint-marker");
      icon.dataset.waypointId = id;
      child.defer(() => icon.removeEventListener("pointerdown", rememberPointerType, true), { retry: "safe" });
      icon.addEventListener("pointerdown", rememberPointerType, true);
    }
    update(record);
  }

  return {
    sync,
    updateMode({ selected, active, allowDrag }) {
      const previous = selectedId;
      const activeChanged = interactive !== active;
      selectedId = selected;
      interactive = active;
      dragEnabled = allowDrag;
      if (activeChanged) {
        for (const record of records.values()) update(record);
      } else {
        if (records.has(previous) && previous !== selected) update(records.get(previous));
        if (records.has(selected)) update(records.get(selected));
      }
    },
    cancelDrag() {
      const record = dragging;
      cancelDrag();
      if (record) update(record);
    },
  };
}
