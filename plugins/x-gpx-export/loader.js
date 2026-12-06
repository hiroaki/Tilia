import { createOwnedPanelOpener } from "../../src/ui/panel-mount.js";
import { serializeGpxSource } from "../../src/gpx/serialize.js";
import { gpxDomainKey } from "../../src/domains/index.js";
import { panelServiceKey } from "../../src/plugins/contracts/panel.js";
import { statusServiceKey } from "../../src/plugins/contracts/status.js";
import { listen, node, reportError } from "../../src/ui/scoped-dom.js";
import { registerLauncher } from "../../src/ui/toolbar-launcher.js";
import { makeFileName } from "./helpers.js";

const exportTypes = [
  ["waypoints", "Waypoints"],
  ["routes", "Routes"],
  ["tracks", "Tracks"],
];

function selectExportData(document, excludedTypes) {
  if (!excludedTypes.size) return document;
  const source = { ...document };
  for (const type of excludedTypes) source[type] = [];
  return source;
}

export const gpxExportPlugin = Object.freeze({
  id: "x-gpx-export",
  requires: ["tilia-gpx-domain", "tilia-panel", "tilia-toolbar"],
  setup(context, options = {}) {
    const gpx = context.domains.require(gpxDomainKey);
    const panel = context.services.require(panelServiceKey);
    const status = context.services.optional(statusServiceKey);
    const creator = options.creator ?? "Tilia";
    context.styles.use({ id: "x-gpx-export", href: new URL("./styles.css", import.meta.url).href });
    let selectedEntryId = null;
    // Keep the user's choices across panel mounts and when a type is temporarily unavailable.
    const excludedTypes = new Set();
    const report = error => reportError(context, error);
    const openPanel = createOwnedPanelOpener(context.scope, panel, report);

    function download(container, name, text) {
      const scope = context.scope.child({ label: "gpx-download" });
      let url, anchor, timer;
      scope.defer(() => { if (url !== undefined) URL.revokeObjectURL(url); }, { label: "download-url", retry: "safe" });
      scope.defer(() => anchor?.remove(), { label: "download-anchor", retry: "safe" });
      scope.defer(() => { if (timer !== undefined) clearTimeout(timer); }, { label: "download-timer", retry: "safe" });
      try {
        url = URL.createObjectURL(new Blob([text], { type: "application/gpx+xml" }));
        scope.assertAlive();
        anchor = node(container, "a", "tilia-gpx-export-download");
        anchor.href = url; anchor.download = name; anchor.style.display = "none";
        anchor.click();
        if (scope.alive) timer = setTimeout(() => { void scope.dispose().catch(report); }, 0);
      } catch (error) {
        void scope.dispose().catch(report);
        throw error;
      }
    }

    function mount({ container, scope }) {
      const root = node(container, "div", "tilia-gpx-export-panel");
      node(root, "p", "tilia-gpx-export-intro", "Export any GPX layer to a local .gpx file.");
      const label = node(root, "label", "tilia-gpx-export-label", "Layer");
      const select = node(label, "select", "tilia-control-select tilia-gpx-export-select");
      const include = node(root, "fieldset", "tilia-gpx-export-types");
      node(include, "legend", "tilia-gpx-export-label", "Include");
      const button = node(root, "button", "tilia-control-button tilia-gpx-export-action", "Export GPX"); button.type = "button";
      const feedback = node(root, "div", "tilia-gpx-export-feedback");
      const availability = node(feedback, "p", "tilia-gpx-export-availability");
      const message = node(feedback, "p", "tilia-gpx-export-message");
      availability.setAttribute("aria-live", "polite");
      message.setAttribute("aria-live", "polite");

      const controls = exportTypes.map(([type, name]) => {
        const label = node(include, "label", "tilia-gpx-export-type");
        const input = node(label, "input", "tilia-gpx-export-type-input");
        input.type = "checkbox";
        const caption = node(label, "span", "");
        listen(scope, input, "change", () => {
          if (!context.scope.alive || input.disabled) return;
          if (input.checked) excludedTypes.delete(type);
          else excludedTypes.add(type);
          message.textContent = "";
        }, report);
        return { type, name, input, caption };
      });
      let ids = [];

      function readSelectedDocument() {
        if (selectedEntryId === null || !context.entries.get(selectedEntryId)) return null;
        return gpx.getDocument(selectedEntryId);
      }

      function selectEntry(id) {
        if (id === selectedEntryId) return;
        selectedEntryId = id;
        message.textContent = "";
      }

      function renderDocument(document) {
        for (const { type, name, input, caption } of controls) {
          const count = document?.[type].length ?? 0;
          const text = `${name} (${count})`;
          if (caption.textContent !== text) caption.textContent = text;
          input.disabled = count === 0;
          input.checked = count === 0 || !excludedTypes.has(type);
        }
        button.disabled = !document;
        const notice = document ? "" : "No GPX document is available.";
        if (availability.textContent !== notice) availability.textContent = notice;
      }

      const render = () => {
        if (!scope.alive || !context.scope.alive) return;
        const entries = context.entries.list().filter(entry => entry.domain === gpxDomainKey);
        ids = entries.map(entry => entry.id);
        if (!ids.includes(selectedEntryId)) selectEntry(ids[0] ?? null);
        let selectedDocument;
        entries.forEach((entry, index) => {
          const { document } = gpx.getDocument(entry.id);
          const item = select.children[index] ?? node(select, "option", "");
          item.value = String(index);
          const name = document.name || `Layer ${entry.id}`;
          if (item.textContent !== name) item.textContent = name;
          if (entry.id === selectedEntryId) selectedDocument = document;
        });
        while (select.children.length > ids.length) select.children[ids.length].remove();
        const value = selectedEntryId === null ? "" : String(ids.indexOf(selectedEntryId));
        if (select.value !== value) select.value = value;
        select.disabled = ids.length === 0;
        renderDocument(selectedDocument);
      };
      const subscription = context.entries.subscribe(render, { emitCurrent: false });
      scope.defer(() => subscription.unsubscribe(), { retry: "safe" });
      listen(scope, select, "change", () => {
        if (!context.scope.alive) return;
        selectEntry(ids[select.value] ?? null);
        renderDocument(readSelectedDocument()?.document);
      }, report);
      listen(scope, button, "click", () => {
        if (!context.scope.alive) return;
        try {
          const captured = readSelectedDocument();
          if (!captured) {
            message.textContent = "";
            renderDocument();
            return;
          }
          const source = selectExportData(captured.document, excludedTypes);
          const text = serializeGpxSource(source, { creator, includeBounds: true });
          const name = makeFileName(captured.document.name || `track-${captured.entryId}`);
          download(root, name, text);
          if (scope.alive && context.scope.alive) {
            message.textContent = `Downloaded ${name}`;
            status?.set(`GPX export: downloaded ${name}`);
          }
        } catch (error) {
          if (scope.alive && context.scope.alive) message.textContent = error.message;
          report(error);
        }
      }, report);
      render();
    }
    registerLauncher(context, options, { kind: "action",
      label: "GPX export", iconText: "G", className: "tilia-gpx-export-control", activate() {
        if (panel.isOpen("gpx-export")) return panel.close("gpx-export");
        return openPanel({ id: "gpx-export", title: "GPX Export", mount });
      } });
  },
});
export default gpxExportPlugin;
