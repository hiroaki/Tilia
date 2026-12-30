import { afterEach, vi } from "vitest";
import { documentFixture, Element, byClass } from "./scoped-dom.js";
import { Popup } from "leaflet";
import { builtinPluginCatalog } from "../../src/builtins.js";
import gpxPlugin from "../../src/plugins/domains/gpx.js";
import { createApplicationComposition } from "../../src/application-composition.js";

// Import this module first so each isolated test file installs its Leaflet mock
// before loading the application and registers cleanup for its own fixtures.
vi.mock("leaflet", () => {
  class Layer {
    constructor(point, options = {}) { this.point = point; this.options = { ...options }; this.listeners = new Map(); }
    addTo(map) { this.map = map; map.layers.add(this); return this; }
    remove() { this.map?.layers.delete(this); this.fire("remove"); }
    on(type, fn) { if (!this.listeners.has(type)) this.listeners.set(type, new Set()); this.listeners.get(type).add(fn); return this; }
    off(type, fn) { this.listeners.get(type)?.delete(fn); return this; }
    fire(type, event = {}) { for (const fn of [...(this.listeners.get(type) ?? [])]) fn(event); }
  }
  class MockPolyline extends Layer {}
  class MockMarker extends Layer {}
  class MockCircleMarker extends Layer {}
  class MockDivIcon { constructor(options) { this.options = options; } createIcon() { const n = document.createElement("div"); n.style = { setProperty: vi.fn() }; return n; } }
  class MockPopup extends Layer { constructor(options) { super(null, options); } setLatLng(point) { this.point = point; return this; } setContent(content) { this.content = content; return this; } getElement() { return this.content; } }
  class MockControl { constructor(options) { this.options = options; } addTo(map) { this.container = this.onAdd(map); map.container.appendChild(this.container); return this; } remove() { this.container?.remove(); } }
  return { Marker: MockMarker, CircleMarker: MockCircleMarker, Polyline: MockPolyline, DivIcon: MockDivIcon, Popup: MockPopup, TileLayer: Layer, Map: class {}, Control: MockControl,
    DomUtil: { create: (tag, className) => { const node = document.createElement(tag); node.className = className; return node; } },
    DomEvent: { disableClickPropagation() {}, disableScrollPropagation() {}, on() {}, stopPropagation() {}, preventDefault() {} } };
});

const fixtures = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const f of fixtures.splice(0)) {
    for (const entry of f.app.entries.list()) await f.app.entries.remove(entry.id);
    for (const id of [...f.app.listPlugins()].reverse()) await f.app.unuse(id);
    await f.foundations.rendering.close();
  }
  vi.unstubAllGlobals();
});
async function fixture(plugins = [], photoOptions = {}, gpxDispose = null, gpxCreateGate = null, gpxMutationGate = null) {
  const doc = documentFixture(); vi.stubGlobal("document", doc); vi.stubGlobal("HTMLElement", Element);
  const map = { container: doc.createElement("div"), layers: new Set(), panes: new Map(), listeners: new Map(),
    on(type, fn) { if (!this.listeners.has(type)) this.listeners.set(type, new Set()); this.listeners.get(type).add(fn); },
    off(type, fn) { this.listeners.get(type)?.delete(fn); },
    fire(type, event = {}) { for (const fn of [...(this.listeners.get(type) ?? [])]) fn(event); }, fitBounds: vi.fn(), panTo: vi.fn(),
    getContainer() { return this.container; }, getPane(name) { return this.panes.get(name); },
    createPane(name) { const pane = doc.createElement("div"); this.panes.set(name, pane); return pane; } };
  let next = 0; const revoke = vi.fn();
  const catalog = gpxDispose || gpxCreateGate || gpxMutationGate ? builtinPluginCatalog.map((entry) => entry.id !== "tilia-gpx-domain" ? entry : { ...entry, load: async () => ({ default: { ...gpxPlugin, setup(context) {
    gpxPlugin.setup({ ...context, domains: { ...context.domains, provide(key, provider) {
      return context.domains.provide(key, { ...provider, async prepareCreate(input) { const prepared = await provider.prepareCreate(input); if (gpxCreateGate) await gpxCreateGate(input); return { ...prepared, ...(gpxDispose ? { dispose: gpxDispose } : {}) }; },
        async prepareMutation(input) { const prepared = await provider.prepareMutation(input); if (gpxMutationGate) await gpxMutationGate(input); return prepared; },
      });
    } } });
  } } }) }) : builtinPluginCatalog;
  const f = createApplicationComposition({ map, builtins: catalog, plugins: ["tilia-gpx-domain", "tilia-photo-domain", ...plugins],
    pluginOptions: { "tilia-photo-domain": { createObjectURL: () => `blob:${++next}`, revokeObjectURL: revoke, ...photoOptions } } });
  await f.app.ready;
  let context; await f.app.use({ id: "x-4h-observer", setup(value) { context = value; } });
  const background = new Set(map.layers);
  const value = { ...f, map, doc, context, revoke, ownedLayers: () => [...map.layers].filter((layer) => !background.has(layer)) }; fixtures.push(value); return value;
}
const p = (lat, timestamp = null, elevation = null) => ({ lat, lon: 0, timestamp, elevation });
const evidence = () => ({ name: "evidence.gpx", tracks: [{ segments: [{ points: [p(0, 0, 0), p(10, 10000)] }] }] });
const photo = (f, capturedAt = 5000, extras = {}) => f.app.domains.photo.create({ data: { name: "estimate.jpg", capturedAt, ...extras }, blob: new Blob(["photo"]) });
const effective = (f, id) => f.app.domains.photo.get(id);

const phaseAPlugins = ["tilia-gpx-renderer", "tilia-gpx-ui", "tilia-map-selection-presenter", "tilia-layers"];
const phaseAData = () => ({ name: "phase-a.gpx", tracks: [
  { name: "Track A", segments: [{ points: [p(1), p(2)] }] },
  { name: "Track B", segments: [{ points: [p(3), p(4)] }] },
], routes: [{ name: "Route A", points: [p(5), p(6)] }], waypoints: [{ ...p(7), name: "Waypoint A" }] });
const pointTarget = { kind: "track-point", trackIndex: 0, segmentIndex: 0, pointIndex: 0 };
const popupIn = (f) => [...f.map.layers].find((layer) => layer instanceof Popup);
const crosshairsIn = (f) => [...f.map.layers].filter((layer) => layer.options.icon?.options.className === "tilia-selection-crosshair");
const selectIn = (f, entry, target = pointTarget) => f.app.selection.request(f.app.domains.gpx.selection.createCandidate(entry.id, target));
const launch = (f, label) => byClass(f.map.container, "tilia-control-button").find((node) => node.attributes["aria-label"] === label).click();
const changeCheckbox = (node, checked) => { node.checked = checked; node.dispatchEvent(new Event("change")); };

export { fixture, p, evidence, photo, effective, phaseAPlugins, phaseAData, pointTarget, popupIn, crosshairsIn, selectIn, launch, changeCheckbox };
