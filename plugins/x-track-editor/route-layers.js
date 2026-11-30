import { Marker, Polyline } from "leaflet";
import { createRoutePointIcon } from "../../src/gpx/route-point-icon.js";
import { getTrackStylePreset } from "../../src/map/track-style-presets.js";
import { scopeIsOperational } from "../../src/ownership/scope.js";
import { withdrawLayerOnAbort } from "./layer-withdrawal.js";

const position = point => [point.lat, point.lon];
const matchesPosition = (latlng, point) => latlng.lat === point.lat && latlng.lng === point.lon;

export function createRouteLayers({ map, pane, scope, isCurrent, onSelect, report }) {
  const records = new Map();
  const { color, weight, opacity } = getTrackStylePreset(0);
  const lineWeight = Math.max(1, weight - 2);
  let activeRouteId = null;
  let selectedPointId = null;

  const alive = owner => isCurrent() && scopeIsOperational(owner);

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
  }

  function addMarker(route, point, index) {
    const owner = route.scope.child({ label: `draft-route-point:${point.id}` });
    const marker = new Marker(position(point), {
      pane, interactive: false, keyboard: false, autoPanOnFocus: false,
      bubblingPointerEvents: false, icon: createRoutePointIcon(index, color),
    });
    const item = { id: point.id, scope: owner, marker, index };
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
    for (const [type, handler] of [["click", select], ["keydown", select], ["add", () => presentMarker(route, item)]]) {
      owner.defer(() => marker.off(type, handler), { retry: "safe" });
      marker.on(type, handler);
    }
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
      className: "tilia-track-editor-draft-route",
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
      if (item.index !== index) {
        item.index = index;
        item.marker.setIcon(createRoutePointIcon(index, color));
        presentMarker(route, item);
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
    updateMode({ routeId, pointId, active }) {
      if (!alive(scope)) return;
      const previousRoute = activeRouteId;
      const previousPoint = selectedPointId;
      activeRouteId = active ? routeId : null;
      selectedPointId = active ? pointId : null;
      if (previousRoute !== activeRouteId) {
        presentRoute(previousRoute);
        presentRoute(activeRouteId);
      } else if (previousPoint !== selectedPointId) {
        const route = records.get(activeRouteId);
        for (const id of [previousPoint, selectedPointId]) {
          const item = route?.points.get(id);
          if (item) presentMarker(route, item);
        }
      }
    },
  };
}
