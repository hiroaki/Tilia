import { DivIcon, LayerGroup, Marker, Polyline } from "leaflet";

const PREVIEW_LINE_STYLE = {
  color: "#7c3aed",
  weight: 5,
  opacity: 0.9,
  dashArray: null,
  smoothFactor: 0,
  interactive: false,
  className: "tilia-route-preview-line",
};

function createInstructionIcon(index) {
  const label = String(index + 1);
  const width = Math.max(18, 10 + label.length * 6);
  return new DivIcon({
    className: "tilia-route-preview-point",
    html: label,
    iconSize: [width, 18],
    iconAnchor: [width / 2, 24],
  });
}

export function createRoutePreview(context) {
  let group, linePane, pointPane, lease;
  context.scope.defer(() => {
    group?.clearLayers();
    lease?.dispose();
  }, { retry: "safe" });

  function show(candidate, { fit = false } = {}) {
    group?.clearLayers();
    if (!candidate) return;
    linePane ??= context.map.createPane({ name: "route-preview-line", band: "geometry" });
    pointPane ??= context.map.createPane({ name: "route-preview-points", band: "markers" });
    group ??= new LayerGroup();
    lease ??= context.map.attachLayer(group);
    const positions = candidate.geometry.coordinates.map(({ lat, lon }) => [lat, lon]);
    const line = new Polyline(positions, { ...PREVIEW_LINE_STYLE, pane: linePane.name });
    try {
      group.addLayer(line);
      for (const [index, { coordinate }] of (candidate.instructions.items ?? []).entries()) {
        group.addLayer(new Marker([coordinate.lat, coordinate.lon], {
          icon: createInstructionIcon(index), pane: pointPane.name, interactive: false, keyboard: false,
        }));
      }
    } catch (error) {
      group.clearLayers();
      throw error;
    }
    if (fit) context.map.fitBounds(line.getBounds(), { padding: [24, 24], maxZoom: 17 });
  }
  return { show };
}
