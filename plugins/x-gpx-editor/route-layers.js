import { Marker, Polyline } from "leaflet";
import { createRoutePointIcon } from "../../src/gpx/route-point-icon.js";
import { getTrackStylePreset } from "../../src/map/track-style-presets.js";
import { scopeIsOperational } from "../../src/ownership/scope.js";
import { withdrawLayerOnAbort } from "./layer-withdrawal.js";
import { waypointPosition } from "./waypoint-placement.js";

const position = point => [point.lat, point.lon];
const matchesPosition = (latlng, point) => latlng.lat === point.lat && latlng.lng === point.lon;

export function createRouteLayers({ map, pane, scope, getRoute, resolveSymbol, isCurrent, onSelect, onEdit, onMove, report }) {
  const records = new Map();
  const { color, weight, opacity } = getTrackStylePreset(0);
  const lineWeight = Math.max(1, weight - 2);
  let activeRouteId = null;
  let selectedPointId = null;
  let allowDrag = false;
  let pointerScope = null;
  let pointer = null;
  let dragging = null;

  const alive = owner => isCurrent() && scopeIsOperational(owner);
  const canDrag = (route, item) => alive(item.scope) && allowDrag &&
    route.id === activeRouteId && item.id === selectedPointId;

  function restoreGesture({ route, item }) {
    if (!alive(item.scope)) return;
    const draftRoute = getRoute(route.id);
    const point = draftRoute?.points.find(point => point.id === item.id);
    if (!point) return;
    if (!matchesPosition(item.marker.getLatLng(), point)) item.marker.setLatLng(position(point));
    if (alive(item.scope)) syncLine(route, draftRoute.points);
  }

  function cancelDrag() {
    const gesture = dragging ?? pointer;
    pointer = dragging = null;
    if (!gesture) return;
    const { route, item } = gesture;
    // Revoke the gesture before disabling Leaflet. Native termination can
    // synchronously invoke callbacks, including a delayed dragend.
    item.marker.dragging?.disable();
    restoreGesture(gesture);
    if (canDrag(route, item)) item.marker.dragging?.enable();
  }

  function listenForDragPointers(owner) {
    const container = map.getContainer();
    function listenPointer(type, handler) {
      const guarded = owner.guard(handler);
      withdrawLayerOnAbort(owner, () => container.removeEventListener(type, guarded, true),
        { label: `draft-route-${type}-listener`, retry: "safe" }, report);
      container.addEventListener(type, guarded, true);
    }
    listenPointer("pointerdown", event => {
      const touch = event.pointerType === "touch";
      if ((pointer ?? dragging?.pointer)?.touch && touch && !event.isPrimary) {
        cancelDrag();
        return;
      }
      // Mouse and touch can each have a primary pointer. Keep the one that started this gesture.
      if (pointer || dragging || !event.isPrimary || (!touch && event.button !== 0)) return;
      const route = records.get(activeRouteId);
      const item = route?.points.get(selectedPointId);
      if (item && canDrag(route, item) &&
          event.target.closest?.("[data-route-point-id]") === item.marker.getElement()) {
        pointer = { id: event.pointerId, touch, route, item, released: false };
      }
    });
    listenPointer("pointerup", event => {
      if (pointer?.id === event.pointerId) pointer = null;
      if (dragging?.pointer?.id === event.pointerId) dragging.pointer.released = true;
    });
    function cancelUnreleasedPointer(event) {
      const contact = pointer ?? dragging?.pointer;
      if (contact?.id === event.pointerId && !contact.released) cancelDrag();
    }
    listenPointer("pointercancel", cancelUnreleasedPointer);
    listenPointer("lostpointercapture", cancelUnreleasedPointer);
  }

  function syncPointerListeners() {
    if (allowDrag && selectedPointId !== null) {
      if (!pointerScope) {
        pointerScope = scope.child({ label: "draft-route-pointer-input" });
        listenForDragPointers(pointerScope);
      }
    } else if (pointerScope) {
      const old = pointerScope;
      pointer = pointerScope = null;
      void old.dispose().catch(report);
    }
  }

  function presentMarker(route, point) {
    if (!alive(point.scope)) return;
    const { marker, id, index } = point;
    const element = marker.getElement();
    if (!element) return;
    const active = route.id === activeRouteId;
    element.dataset.routeId = route.id;
    element.dataset.routePointId = id;
    element.classList.toggle("leaflet-interactive", active);
    element.classList.toggle("tilia-route-point-active", active);
    element.classList.toggle("tilia-route-point-selected", active && id === selectedPointId);
    marker.options.interactive = active;
    if (active) {
      marker.addInteractiveTarget(element);
      element.tabIndex = 0;
      element.setAttribute("role", "button");
      element.setAttribute("aria-label", `Route Point ${index + 1}`);
      element.setAttribute("aria-pressed", String(id === selectedPointId));
    } else {
      marker.removeInteractiveTarget(element);
      element.removeAttribute("tabindex");
      element.removeAttribute("role");
      element.removeAttribute("aria-label");
      element.removeAttribute("aria-pressed");
    }
    if (canDrag(route, point)) marker.dragging?.enable();
    else marker.dragging?.disable();
  }

  function addMarker(route, point, index) {
    const owner = route.scope.child({ label: `draft-route-point:${point.id}` });
    const icon = createRoutePointIcon(index, color, resolveSymbol(point.symbol));
    const marker = new Marker(position(point), {
      // Leaflet constructs its public dragging handler on the initial mount.
      // presentMarker then makes inactive markers passive.
      pane, interactive: true, keyboard: false, autoPanOnFocus: false,
      bubblingPointerEvents: false, icon,
    });
    const item = { id: point.id, scope: owner, marker, icon, index };
    route.points.set(point.id, item);
    const select = owner.guard(event => {
      if (!alive(owner) || route.id !== activeRouteId) return;
      if (event.type === "keydown") {
        const key = event.originalEvent;
        if (key.repeat || (key.key !== "Enter" && key.key !== " ")) return;
        key.preventDefault();
        key.stopPropagation();
      }
      onSelect(route.id, point.id);
    });
    const handlers = {
      click: select, keydown: select, add: () => presentMarker(route, item),
      dblclick: owner.guard(event => {
        if (!alive(owner) || route.id !== activeRouteId || dragging || pointer) return;
        event.originalEvent?.preventDefault();
        onEdit(route.id, item.id, marker.getElement());
      }),
      dragstart: owner.guard(() => {
        if (canDrag(route, item)) dragging = { route, item, pointer: pointer?.item === item ? pointer : null };
      }),
      drag: owner.guard(() => {
        if (dragging?.item !== item || !canDrag(route, item)) return;
        const draftRoute = getRoute(route.id);
        if (!draftRoute || !route.line) return;
        const { lat, lng } = marker.getLatLng();
        route.line.layer.setLatLngs(draftRoute.points.map(point => point.id === item.id ? [lat, lng] : position(point)));
      }),
      dragend: owner.guard(event => {
        if (dragging?.item !== item) return;
        const gesture = dragging;
        dragging = pointer = null;
        if (canDrag(route, item) && !event.noInertia && (!gesture.pointer || gesture.pointer.released)) {
          const next = waypointPosition(marker.getLatLng());
          if (next) onMove(route.id, item.id, next);
        }
        restoreGesture(gesture);
      }),
    };
    for (const [type, handler] of Object.entries(handlers)) {
      owner.defer(() => marker.off(type, handler), { retry: "safe" });
      marker.on(type, handler);
    }
    owner.signal.addEventListener("abort", () => {
      if (dragging?.item === item) dragging = pointer = null;
      if (pointer?.item === item) pointer = null;
    }, { once: true });
    withdrawLayerOnAbort(owner, () => marker.remove(), { label: "draft-route-marker", retry: "safe" }, report);
    marker.addTo(map);
  }

  function syncLine(route, points) {
    const current = route.line;
    if (points.length < 2) {
      if (current) {
        route.line = null;
        void current.scope.dispose().catch(report);
      }
      return;
    }
    if (current) {
      const coordinates = current.layer.getLatLngs();
      if (coordinates.length !== points.length || points.some((point, index) => !matchesPosition(coordinates[index], point))) {
        current.layer.setLatLngs(points.map(position));
      }
      return;
    }
    const owner = route.scope.child({ label: "draft-route-line" });
    const layer = new Polyline(points.map(position), {
      pane, interactive: false, color, opacity, dashArray: "8 6",
      weight: lineWeight + (route.id === activeRouteId ? 2 : 0),
      className: "tilia-gpx-editor-draft-route",
    });
    route.line = { scope: owner, layer };
    withdrawLayerOnAbort(owner, () => layer.remove(), { label: "draft-route-polyline", retry: "safe" }, report);
    // Leaflet can publish a pane renderer synchronously from Path.beforeAdd.
    // Resolve it before registering the path with the map, so abort never has
    // to remove a pending path whose renderer has not been assigned.
    map.getRenderer(layer);
    if (alive(owner)) layer.addTo(map);
  }

  function sync(id, draftRoute) {
    if (!alive(scope)) return;
    let route = records.get(id);
    if (!draftRoute) {
      if (route) {
        records.delete(id);
        void route.scope.dispose().catch(report);
      }
      return;
    }
    if (!route) {
      route = { id, scope: scope.child({ label: `draft-route:${id}` }), points: new Map(), line: null };
      records.set(id, route);
    }

    const points = draftRoute.points;
    const ids = new Set(points.map(point => point.id));
    for (const [pointId, item] of route.points) {
      if (ids.has(pointId)) continue;
      route.points.delete(pointId);
      void item.scope.dispose().catch(report);
      if (!alive(route.scope)) return;
    }
    if (!alive(route.scope)) return;
    syncLine(route, points);
    for (const [index, point] of points.entries()) {
      if (!alive(route.scope)) return;
      const item = route.points.get(point.id);
      if (!item) {
        addMarker(route, point, index);
        continue;
      }
      if (!alive(item.scope)) return;
      if (!matchesPosition(item.marker.getLatLng(), point)) item.marker.setLatLng(position(point));
      if (!alive(item.scope)) return;
      item.icon.setSymbol(item.marker.getElement(), resolveSymbol(point.symbol));
      if (item.index !== index && alive(item.scope)) {
        // The loader cancels any active gesture before structural edits reach sync.
        item.index = index;
        const element = item.marker.getElement();
        item.icon.setNumber(element, index);
        if (alive(item.scope) && element && route.id === activeRouteId) {
          element.setAttribute("aria-label", `Route Point ${index + 1}`);
        }
      }
    }
  }

  function presentRoute(id) {
    const route = records.get(id);
    if (!route || !alive(route.scope)) return;
    route.line?.layer.setStyle({ weight: lineWeight + (id === activeRouteId ? 2 : 0) });
    for (const item of route.points.values()) {
      if (!alive(route.scope)) return;
      presentMarker(route, item);
    }
  }

  return {
    sync,
    cancelDrag,
    refreshSymbols(routeId) {
      for (const route of records.values()) {
        if (routeId !== undefined && route.id !== routeId) continue;
        if (!alive(route.scope)) return;
        for (const point of getRoute(route.id)?.points ?? []) {
          const item = route.points.get(point.id);
          if (item && alive(item.scope)) item.icon.setSymbol(item.marker.getElement(), resolveSymbol(point.symbol));
        }
      }
    },
    updateMode({ routeId, pointId, active, allowDrag: enabled }) {
      if (!alive(scope)) return;
      const previousRoute = activeRouteId;
      const previousPoint = selectedPointId;
      const previousDrag = allowDrag;
      activeRouteId = active ? routeId : null;
      selectedPointId = active ? pointId : null;
      allowDrag = active && enabled;
      const gesture = dragging ?? pointer;
      if (gesture && !canDrag(gesture.route, gesture.item)) cancelDrag();
      if (!alive(scope)) return;
      syncPointerListeners();
      if (previousRoute !== activeRouteId) {
        presentRoute(previousRoute);
        presentRoute(activeRouteId);
      } else if (previousPoint !== selectedPointId || previousDrag !== allowDrag) {
        const route = records.get(activeRouteId);
        for (const id of new Set([previousPoint, selectedPointId])) {
          const item = route?.points.get(id);
          if (item) presentMarker(route, item);
        }
      }
    },
  };
}
