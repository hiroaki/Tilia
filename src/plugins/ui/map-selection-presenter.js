import { CircleMarker, DivIcon, Marker, Polyline, Popup } from "leaflet";
import { reportError } from "../../ui/scoped-dom.js";
import { subscribePresenter } from "../../selection/request-source.js";

// Read all three rectangles in the mounted layout before Leaflet makes its
// first pan. Keep its ordinary padding when the panel or popup cannot fit.
function placeLayersPopup(layer, source) {
  const panel = source?.closest(".tilia-side-panel");
  const popup = layer.getElement();
  const map = popup.closest(".leaflet-container");
  const padding = layer.options.autoPanPadding;
  if (panel && map?.contains(panel) && panel.dataset.tiliaPanelLayout === "side") {
    const bounds = map.getBoundingClientRect();
    const dock = panel.getBoundingClientRect();
    const box = popup.getBoundingClientRect();
    const [x, y] = padding;
    // Leaflet takes padding in map-container pixels. For scaled hosts or an
    // inset/floating panel with another usable side, retain stock placement.
    const left = bounds.left + map.clientLeft;
    const right = left + map.clientWidth;
    const unscaled = Math.abs(bounds.width - map.offsetWidth) < 1 && Math.abs(bounds.height - map.offsetHeight) < 1;
    const dockedRight = dock.right <= right && right - dock.right < box.width;
    const fitsLeft = dock.left - left >= box.width + 2 * x;
    // Test the resting rectangle under ordinary viewport padding. An offscreen
    // popup can cross into the panel during Leaflet's first correction.
    const top = bounds.top + map.clientTop;
    const bottomMargin = parseInt(getComputedStyle(popup).marginBottom, 10) || 0;
    const panHeight = popup.offsetHeight + bottomMargin;
    const stockLeft = Math.max(left + x, Math.min(box.left, right - x - popup.offsetWidth));
    const stockTop = Math.max(top + y, Math.min(box.top, top + map.clientHeight - y - panHeight));
    const overlaps = dock.left < stockLeft + box.width && stockLeft < dock.right &&
      dock.top < stockTop + box.height && stockTop < dock.bottom;
    if (unscaled && dock.width > 0 && dock.height > 0 && dockedRight && fitsLeft && overlaps &&
        panHeight + 2 * y <= map.clientHeight) {
      layer.options.autoPanPaddingBottomRight = [Math.ceil(right - dock.left + x), y];
    }
  }
  layer.options.autoPan = true;
  try { layer.update(); }
  finally { delete layer.options.autoPanPaddingBottomRight; }
}

export default Object.freeze({
  id: "tilia-map-selection-presenter",
  setup(context) {
    context.styles.use({ id: "tilia-selection-presentation", href: new URL("./selection-presentation.css", import.meta.url).href });
    const report = (error) => reportError(context, error);
    let state = null;
    // Visibility intent survives rendering records/handles, but is not selection authority.
    let popupOpen = false;
    const attempt = (cleanup) => { try { cleanup(); } catch (error) { report(error); } };
    const closePopup = (record) => {
      const popup = record.popup;
      if (!popup) return;
      record.popup = null;
      attempt(() => popup.layer.off("remove", popup.dismiss));
      attempt(() => popup.attachment?.dispose());
      // Leaflet fade-out delays DOM removal; this presenter owns the popup and
      // must withdraw its element immediately when authority is revoked.
      attempt(() => popup.layer.getElement()?.remove());
      void popup.scope.dispose().catch(report);
    };
    const close = (record = state) => {
      if (!record) return;
      if (state === record) state = null;
      record.handle.signal.removeEventListener("abort", record.abort);
      closePopup(record);
      for (const attachment of record.highlights) attempt(() => attachment.dispose());
      void record.scope.dispose().catch(report);
    };
    const mountPopup = (record, autoPan = false, panel) => {
      const adapter = context.contributions.popup.get(record.selection.domain);
      if (record.adapter === adapter && record.popup) {
        // A second explicit request may arrive before the first layout delivery.
        if (autoPan && record.popup.placement) record.popup.placement.source = panel;
        return;
      }
      closePopup(record);
      record.adapter = adapter;
      if (!adapter || !popupOpen || !record.handle.anchor) return;
      const scope = record.scope.child({ label: "popup" });
      const container = document.createElement("div");
      const layer = new Popup({ className: "tilia-info-popup-window", autoPan: autoPan && !panel }).setLatLng(record.handle.anchor).setContent(container);
      const popup = { scope, layer, placement: panel ? { source: panel } : null, attachment: null, dismiss() {
        if (state === record && record.popup === popup) {
          popupOpen = false; closePopup(record);
        }
      } };
      record.popup = popup;
      scope.defer(() => container.replaceChildren(), { retry: "safe" });
      try {
        adapter.mount({ container, scope, selection: record.selection, presentation: record.handle });
        if (state !== record || !record.handle.isCurrent() || !scope.alive) { closePopup(record); return; }
        layer.on("remove", popup.dismiss);
        scope.defer(() => layer.off("remove", popup.dismiss), { retry: "safe" });
        scope.defer(() => popup.attachment?.dispose(), { retry: "safe" });
        popup.attachment = context.map.attachLayer(layer);
        if (state !== record || !record.handle.isCurrent() || !scope.alive) {
          if (record.popup === popup) closePopup(record);
          attempt(() => popup.attachment.dispose());
          attempt(() => layer.getElement()?.remove());
        } else if (panel) {
          // Leaflet's initial content resize stops any pan already in progress.
          // Place once after that notification so an animated pan also finishes.
          const observer = new ResizeObserver(() => {
            observer.disconnect();
            const { source } = popup.placement;
            popup.placement = null;
            if (state === record && record.popup === popup && scope.alive) attempt(() => placeLayersPopup(layer, source));
          });
          scope.defer(() => observer.disconnect(), { retry: "safe" });
          observer.observe(container);
        }
      } catch (error) { closePopup(record); report(error); }
    };
    const reconcile = (autoPan = false, panel) => {
      if (!context.scope.alive) return;
      const selection = context.selection.getCurrent();
      if (state && state.selection === selection && state.handle.isCurrent()) { mountPopup(state, autoPan, panel); return; }
      close();
      if (!selection) { popupOpen = false; return; }
      const handle = context.presentation.resolve(selection.entryId, selection.ref);
      if (!handle?.anchor || !handle.isCurrent()) return;
      const scope = context.scope.child({ label: "selection-presentation" });
      const record = { scope, handle, selection, adapter: null, popup: null, highlights: [],
        abort: () => close(record) };
      state = record;
      handle.signal.addEventListener("abort", record.abort, { once: true });
      scope.defer(() => handle.signal.removeEventListener("abort", record.abort), { retry: "safe" });
      try {
        const descriptor = handle.highlightDescriptor;
        const point = (p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lng);
        let layers = [];
        const ring = (p) => new CircleMarker(p, { radius: 18, color: "#0f766e", weight: 3, fill: false, interactive: false });
        if (descriptor?.kind === "point") {
          if (!point(descriptor.point)) throw new TypeError("Invalid point highlight descriptor");
          layers = [descriptor.symbol === "crosshair" ? new Marker(descriptor.point, {
            icon: new DivIcon({ className: "tilia-selection-crosshair", html: "", iconSize: [36, 36], iconAnchor: [18, 18] }),
            interactive: false, keyboard: false,
          }) : ring(descriptor.point)];
        } else if (descriptor?.kind === "geometry") {
          if (!Array.isArray(descriptor.lines) || !Array.isArray(descriptor.points)
              || descriptor.lines.some((line) => !Array.isArray(line) || line.length < 2 || line.some((p) => !point(p)))
              || descriptor.points.some((p) => !point(p))) throw new TypeError("Invalid geometry highlight descriptor");
          layers = [...descriptor.lines.map((line) => new Polyline(line, { color: "#0f766e", weight: 9, opacity: 0.7, interactive: false })), ...descriptor.points.map(ring)];
        }
        for (const layer of layers) {
          if (state !== record || !handle.isCurrent() || !scope.alive) { close(record); return; }
          let attachment;
          scope.defer(() => attachment?.dispose(), { retry: "safe" });
          // Draw aggregate point rings with paths, beneath the numbered marker icons.
          const band = descriptor.kind === "geometry" && layer instanceof CircleMarker ? "geometry" : "selection";
          attachment = context.map.attachLayer(layer, { band });
          if (state !== record || !handle.isCurrent() || !scope.alive) {
            attachment.dispose(); close(record); return;
          }
          record.highlights.push(attachment);
        }
        if (state !== record || !handle.isCurrent()) { close(record); return; }
        mountPopup(record, autoPan, panel);
      } catch (error) { close(record); report(error); }
    };
    context.selection.subscribe((event) => {
      if (event.reason === "requested" || !event.current) popupOpen = false;
      reconcile();
    });
    subscribePresenter(context.selection, (requested, panel) => {
      if (context.selection.getCurrent() !== requested) return;
      popupOpen = true;
      reconcile(true, panel);
    });
    context.rendering.subscribe(() => reconcile(), { emitCurrent: false });
    context.contributions.popup.subscribe(() => reconcile(), { emitCurrent: false });
    const shutdown = () => { popupOpen = false; close(); };
    context.scope.signal.addEventListener("abort", shutdown, { once: true });
    context.scope.defer(() => { context.scope.signal.removeEventListener("abort", shutdown); shutdown(); }, { retry: "safe" });
    reconcile();
  },
});
