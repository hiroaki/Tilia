import { CircleMarker, DivIcon, Marker, Polyline, Popup } from "leaflet";
import { reportError } from "../../ui/scoped-dom.js";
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
    const mountPopup = (record, autoPan = false) => {
      const adapter = context.contributions.popup.get(record.selection.domain);
      if (record.adapter === adapter && record.popup) return;
      closePopup(record);
      record.adapter = adapter;
      if (!adapter || !popupOpen || !record.handle.anchor) return;
      const scope = record.scope.child({ label: "popup" });
      const container = document.createElement("div");
      const layer = new Popup({ className: "tilia-info-popup-window", autoPan }).setLatLng(record.handle.anchor).setContent(container);
      const popup = { scope, layer, attachment: null, dismiss() {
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
        }
      } catch (error) { closePopup(record); report(error); }
    };
    const reconcile = (autoPan = false) => {
      if (!context.scope.alive) return;
      const selection = context.selection.getCurrent();
      if (state && state.selection === selection && state.handle.isCurrent()) { mountPopup(state, autoPan); return; }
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
        mountPopup(record, autoPan);
      } catch (error) { close(record); report(error); }
    };
    context.selection.subscribe((event) => {
      if (event.reason === "requested" || !event.current) popupOpen = false;
      reconcile();
    });
    context.selection.subscribeRequests((requested) => {
      if (context.selection.getCurrent() !== requested) return;
      popupOpen = true;
      reconcile(true);
    });
    context.rendering.subscribe(() => reconcile(), { emitCurrent: false });
    context.contributions.popup.subscribe(() => reconcile(), { emitCurrent: false });
    const shutdown = () => { popupOpen = false; close(); };
    context.scope.signal.addEventListener("abort", shutdown, { once: true });
    context.scope.defer(() => { context.scope.signal.removeEventListener("abort", shutdown); shutdown(); }, { retry: "safe" });
    reconcile();
  },
});
