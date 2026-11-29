import { Marker, Polyline } from "leaflet";
import { createRoutePointIcon } from "../../src/gpx/route-point-icon.js";
import { getTrackStylePreset } from "../../src/map/track-style-presets.js";
import { withdrawLayerOnAbort } from "./layer-withdrawal.js";

const position = point => [point.lat, point.lon];

export function mountDraftFeatureLayers({ draft, map, pane, scope, report }) {
  const passive = { pane, interactive: false, keyboard: false };
  const { color, weight, opacity } = getTrackStylePreset(0);
  function attach(layer) {
    withdrawLayerOnAbort(scope, () => layer.remove(), { label: "draft-feature-layer", retry: "safe" }, report);
    layer.addTo(map);
    if (!scope.alive) layer.remove();
  }
  for (const { points } of draft.routes) {
    if (!scope.alive) return;
    if (points.length > 1) {
      attach(new Polyline(points.map(position), {
        ...passive, color, opacity, weight: Math.max(1, weight - 2), dashArray: "8 6",
        className: "tilia-track-editor-draft-route",
      }));
    }
    for (const [index, point] of points.entries()) {
      if (!scope.alive) return;
      attach(new Marker(position(point), { ...passive, icon: createRoutePointIcon(index, color) }));
    }
  }
  for (const point of draft.waypoints) {
    if (!scope.alive) return;
    attach(new Marker(position(point), { ...passive, alt: "" }));
  }
}
