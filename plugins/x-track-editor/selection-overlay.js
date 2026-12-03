import { DivIcon, Marker } from "leaflet";
import { withdrawLayerOnAbort } from "./layer-withdrawal.js";
const selectionIcon = new DivIcon({ className: "tilia-track-editor-selection-ring", iconSize: [18,18], iconAnchor: [9,9] });
const focusedSelectionIcon = new DivIcon({ className: "tilia-track-editor-selection-ring tilia-track-editor-selection-ring-focused", iconSize: [20,20], iconAnchor: [10,10] });
export function createSelectionOverlay({ context, scope, report = () => {} }) {
  let current;
  return {
    sync(selectedPoints, { focusedPointId = null } = {}) {
      if (!scope.alive) return;
      const old = current;
      const child = scope.child({ label: "selection-rings" });
      const markers = new Map();
      child.defer(() => markers.clear(), { label: "selection-ring-index", retry: "safe" });
      const rendered = { scope: child, markers, focusedPointId };
      current = rendered;
      void old?.scope.dispose().catch(report);
      for (const { pointId, point } of selectedPoints) {
        if (!child.alive) return;
        const marker = new Marker([point.lat, point.lon], {
          icon: pointId === rendered.focusedPointId ? focusedSelectionIcon : selectionIcon,
          interactive: false, keyboard: false, bubblingPointerEvents: false,
        });
        markers.set(pointId, marker);
        let lease;
        withdrawLayerOnAbort(child, () => lease?.dispose(), { label: "selection-ring", retry: "safe" }, report);
        lease = context.map.attachLayer(marker, { band: "selection" });
        if (!child.alive) lease.dispose();
      }
    },
    focus(pointId) {
      const rendered = current;
      if (!rendered?.scope.alive || rendered.focusedPointId === pointId) return;
      const previous = rendered.focusedPointId;
      rendered.focusedPointId = pointId;
      rendered.markers.get(previous)?.setIcon(selectionIcon);
      if (rendered === current && rendered.scope.alive) {
        rendered.markers.get(pointId)?.setIcon(focusedSelectionIcon);
      }
    },
    destroy() {
      const old = current;
      current = null;
      return old?.scope.dispose();
    },
  };
}
