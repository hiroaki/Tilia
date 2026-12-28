import { createWaypointIcon } from "../../src/gpx/symbol-icon.js";
import { Marker } from "leaflet";
import { scopeIsOperational } from "../../src/ownership/scope.js";
import { withdrawLayerOnAbort } from "./layer-withdrawal.js";
import { findDraftWaypoint } from "./waypoint-operations.js";
import { waypointPosition } from "./waypoint-placement.js";

const coordinates = point => [point.lat, point.lon];

export function createWaypointLayers({ draft, map, pane, scope, resolveSymbol, isActive, onSelect, onEdit, onMove, report }) {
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
      record.element?.removeEventListener("pointercancel", record.onPointerCancel, true);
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
    if (!owns(record) || !record.element) return;
    const { marker, id } = record;
    const selected = id === selectedId && interactive;
    record.element.classList.toggle("tilia-waypoint-selected", selected);
    record.element.classList.toggle("leaflet-interactive", interactive);
    marker.options.interactive = interactive;
    const enabled = selected && dragEnabled;
    if (enabled) marker.dragging?.enable();
    else {
      if (dragging === record) cancelDrag();
      else marker.dragging?.disable();
    }
  }

  function present(record) {
    record.icon.setSymbol(record.element, resolveSymbol(record.point.symbol));
    if (record.element) record.element.title = record.point.name ?? "";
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
      existing.point = point;
      present(existing);
      const previous = existing.marker.getLatLng();
      if (previous.lat !== point.lat || previous.lng !== point.lon) existing.marker.setLatLng(coordinates(point));
      return;
    }

    const child = scope.child({ label: "draft-waypoint" });
    // Leaflet creates its drag handler when first mounting an interactive icon.
    const icon = createWaypointIcon(resolveSymbol(point.symbol));
    const marker = new Marker(coordinates(point), {
      icon, pane, interactive: true, keyboard: false, alt: "", bubblingPointerEvents: false,
    });
    function cancelGesture() {
      if (dragging !== record) return;
      cancelDrag();
      update(record);
    }
    const record = {
      id, marker, icon, point, element: null, scope: child,
      onPointerCancel: cancelGesture,
      onAdditionalTouch(event) {
        if (event.pointerType === "touch" && !event.isPrimary) cancelGesture();
      },
    };
    let dragPointerType;
    const rememberPointerType = event => { if (event.isPrimary) dragPointerType = event.pointerType; };
    function detach() {
      if (dragging === record) endDrag();
      record.element?.removeEventListener("pointerdown", rememberPointerType, true);
      record.element = null;
      dragPointerType = undefined;
    }
    const canInteract = () => record.element && owns(record) && interactive && isActive();
    records.set(id, record);
    const handlers = {
      add() {
        if (!owns(record)) return;
        const element = marker.getElement();
        if (!element || element === record.element) return;
        detach();
        record.element = element;
        element.classList.add("tilia-waypoint-marker");
        element.dataset.waypointId = id;
        element.addEventListener("pointerdown", rememberPointerType, true);
        present(record);
        update(record);
      },
      remove() {
        detach();
        // Leaflet needs interactive=true at add time to recreate drag handling,
        // even if the previous mount was removed on an inactive tab.
        marker.options.interactive = true;
      },
      click: () => { if (canInteract()) onSelect(id); },
      dblclick: () => { if (canInteract()) onEdit(id); },
      dragstart: () => {
        if (!canInteract() || !dragEnabled || selectedId !== id) return;
        dragging = record;
        // Leaflet sends dragend on pointercancel too. Clear the preview first.
        record.element.addEventListener("pointercancel", record.onPointerCancel, true);
        // The second finger can land away from the marker. Cancel the draft
        // drag during capture so Leaflet can handle the pinch as usual.
        if (dragPointerType === "touch") mapContainer.addEventListener("pointerdown", record.onAdditionalTouch, true);
      },
      dragend: event => {
        if (dragging !== record) return;
        endDrag();
        // Disabling Leaflet dragging during removal also emits dragend.
        if (event.noInertia) {
          const point = findDraftWaypoint(draft, id);
          if (point && owns(record)) marker.setLatLng(coordinates(point));
          return;
        }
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
    child.signal.addEventListener("abort", detach, { once: true });
    withdrawLayerOnAbort(child, () => marker.remove(), { label: "draft-waypoint-marker", retry: "safe" }, report);
    marker.addTo(map);
    if (!scopeIsOperational(child)) marker.remove();
  }

  return {
    sync,
    refreshSymbols() {
      for (const record of records.values()) {
        if (owns(record)) record.icon.setSymbol(record.element, resolveSymbol(record.point.symbol));
      }
    },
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
