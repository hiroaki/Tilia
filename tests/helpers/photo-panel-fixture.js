import { afterEach, vi } from "vitest";
import { documentFixture, Element, byClass, settle } from "./scoped-dom.js";
import { createApplicationComposition } from "../../src/application-composition.js";

// Import this module first so each isolated test file installs its Leaflet mock
// before loading the application and registers cleanup for its own fixtures.
vi.mock("leaflet", () => {
  class Layer {
    constructor(point, options = {}) { this.point = point; this.options = options; this.listeners = new Map(); }
    addTo(map) { this.map = map; map.layers.add(this); return this; }
    remove() { this.map?.layers.delete(this); this.fire("remove"); }
    on(type, fn) { if (!this.listeners.has(type)) this.listeners.set(type, new Set()); this.listeners.get(type).add(fn); return this; }
    off(type, fn) { this.listeners.get(type)?.delete(fn); return this; }
    fire(type, event = {}) { for (const fn of [...(this.listeners.get(type) ?? [])]) fn(event); }
  }
  class MockPopup extends Layer { setLatLng(point) { this.point = point; return this; } setContent(content) { this.content = content; return this; } getElement() { return this.content; } }
  class Control { constructor(options) { this.options = options; } addTo(map) { this.container = this.onAdd(map); map.container.appendChild(this.container); return this; } remove() { this.container?.remove(); } }
  return { Marker: Layer, CircleMarker: Layer, Popup: MockPopup, TileLayer: Layer, Map: class {}, Control,
    DomUtil: { create: (tag, className) => { const node = document.createElement(tag); node.className = className; return node; } },
    DomEvent: { disableClickPropagation() {}, disableScrollPropagation() {}, on() {}, stopPropagation() {}, preventDefault() {} } };
});

const fixtures = [];
afterEach(async () => {
  for (const f of fixtures.splice(0)) {
    for (const entry of f.app.entries.list()) await f.app.entries.remove(entry.id);
    for (const id of [...f.app.listPlugins()].reverse()) await f.app.unuse(id);
    await f.foundations.rendering.close();
  }
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});
async function fixture(plugins = ["tilia-photo-ui", "tilia-photo-renderer", "tilia-map-selection-presenter", "tilia-layers", "tilia-settings", "tilia-file-import"], providerOptions = {}) {
  const doc = documentFixture(); vi.stubGlobal("document", doc); vi.stubGlobal("HTMLElement", Element);
  doc.defaultView = { confirm: vi.fn(() => true) };
  const map = { container: doc.createElement("div"), layers: new Set(), panes: new Map(), on() {}, off() {},
    getContainer() { return this.container; }, getPane(name) { return this.panes.get(name); },
    createPane(name) { const pane = doc.createElement("div"); this.panes.set(name, pane); return pane; },
  };
  const revoke = vi.fn();
  let next = 0;
  const f = createApplicationComposition({ map, plugins: ["tilia-photo-domain", ...plugins.filter((id) => id !== "tilia-photo-domain")],
    pluginOptions: { "tilia-photo-domain": { createObjectURL: () => `blob:${++next}`, revokeObjectURL: revoke, ...providerOptions } } });
  await f.app.ready;
  let context;
  await f.app.use({ id: "x-observer", setup(value) { context = value; } });
  const value = { ...f, map, doc, revoke, context }; fixtures.push(value); return value;
}
async function photo(f, coordinate = { lat: 35, lon: 135 }) {
  const entry = await f.app.domains.photo.create({ data: { name: "photo.jpg", coordinate, capturedAt: 0 }, blob: new Blob(["photo"]) });
  await settle(); return entry;
}
function click(f, label) { const button = byClass(f.map.container, "tilia-control-button").find((n) => n.attributes["aria-label"] === label); button.click(); }

export { fixture, photo, click };
