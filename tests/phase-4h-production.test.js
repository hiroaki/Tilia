import { TRACK_STYLE_PRESETS } from "../src/map/track-style-presets.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { documentFixture, Element, byClass, settle } from "./helpers/scoped-dom.js";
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
import { Polyline, Marker, Popup } from "leaflet";
import { builtinPluginCatalog } from "../src/builtins.js";
import gpxPlugin from "../src/plugins/domains/gpx.js";
import { createApplicationComposition } from "../src/application-composition.js";
import { gpxQueryServiceKey } from "../src/plugins/contracts/gpx-query.js";
import { cloneAndFreezePlainData } from "../src/domains/immutable.js";
import { gpxDomainKey } from "../src/domains/keys.js";
import * as gpxQueries from "../src/gpx/queries.js";
import layersPlugin from "../src/plugins/ui/layers-control.js";
import { clearSelectionHiddenByGpxCheckbox } from "../src/gpx/visibility.js";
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

describe("Phase 4H typed GPX queries and captured Photo estimates", () => {
  it("separates recorded/gap track distance from route distance, retains null samples and resets between tracks", async () => {
    const f = await fixture();
    const entry = await f.app.domains.gpx.create({ tracks: [{ segments: [{ points: [p(0, 0, 0), p(1)] }, { points: [] }, { points: [p(2), p(3)] }] }, { segments: [{ points: [p(50)] }] }, { segments: [] }], routes: [{ points: [p(60), p(80)] }] });
    const gpx = f.app.domains.gpx;
    expect(gpx.getDocument(entry.id).document).toBe(gpx.get(entry.id).snapshot.data);
    const distance = gpx.getDistance(entry.id);
    expect(distance.recordedMeters).toBeCloseTo(222389.85328911748);
    expect(distance.inferredGapMeters).toBeCloseTo(111194.92664455874);
    expect(distance.totalMeters).toBeCloseTo(333584.7799336762);
    expect(gpx.getDistance(entry.id, { target: { kind: "route", routeIndex: 0 } }).totalMeters).toBeGreaterThan(distance.totalMeters);
    const profiles = gpx.getElevationProfile(entry.id).profiles;
    expect(profiles).toHaveLength(4);
    expect(profiles[0].samples.map((s) => [s.elevation, s.edgeKind])).toEqual([[0, "start"], [null, "recorded"], [null, "inferred-gap"], [null, "recorded"]]);
    expect(profiles[1].samples[0].distanceMeters).toBe(0);
    expect(profiles[2].samples).toEqual([]);
    expect(gpx.getExtent(entry.id).bounds).toEqual({ southWest: { lat: 0, lon: 0 }, northEast: { lat: 80, lon: 0 } });
    expect(Object.isFrozen(profiles[0].samples[0].locator)).toBe(true);
  });
  it("uses approved query options with document defaults and explicit path targets", async () => {
    const f = await fixture(), gpx = f.app.domains.gpx;
    const entry = await gpx.create({ tracks: [{ segments: [{ points: [p(0, 0, 0), p(1, 1000, 10)] }] }], routes: [{ points: [p(60, null, 20), p(80, null, 30)] }] });
    for (const method of ["getExtent", "getDistance", "getElevationProfile"]) {
      const result = gpx[method](entry.id);
      expect(gpx[method](entry.id, {})).toEqual(result);
      expect(gpx[method](entry.id, { target: undefined })).toEqual(result);
      expect(gpx[method](entry.id, { target: { kind: "document" } })).toEqual(result);
    }
    const target = { kind: "route", routeIndex: 0 };
    expect(gpx.getExtent(entry.id, { target }).bounds).toEqual({ southWest: { lat: 60, lon: 0 }, northEast: { lat: 80, lon: 0 } });
    expect(gpx.getElevationProfile(entry.id, { target }).profiles[0].samples.map((sample) => sample.elevation)).toEqual([20, 30]);
    expect(gpx.getDistance(entry.id, { target }).totalMeters).toBeGreaterThan(gpx.getDistance(entry.id).totalMeters);
    expect(gpx.getNearestPoint(entry.id, { target, coordinate: { lat: 79, lon: 0 } }).match.target.pointIndex).toBe(1);
    const segment = { kind: "segment", trackIndex: 0, segmentIndex: 0 };
    expect(gpx.getDistance(entry.id, { target: segment })).toMatchObject({ totalMeters: gpx.getDistance(entry.id).totalMeters });
    expect(gpx.getExtent(entry.id, { target: segment }).bounds.northEast.lat).toBe(1);
  });
  it("rejects invalid query options and unapproved bare targets with semantic input errors", async () => {
    const f = await fixture(), gpx = f.app.domains.gpx;
    const entry = await gpx.create({ routes: [{ points: [p(0)] }] });
    const target = { kind: "route", routeIndex: 0 };
    const invalid = (call) => expect(call).toThrow(expect.objectContaining({ code: "SEMANTIC_INPUT_INVALID" }));
    for (const method of ["getExtent", "getDistance", "getElevationProfile"]) {
      for (const options of [null, [], 1, target, { target: null }, { target: { kind: "route", routeIndex: 1 } }, { target: { ...target, revision: 0 } }]) {
        invalid(() => gpx[method](entry.id, options));
      }
    }
    for (const options of [undefined, {}, target, { target }, { coordinate: { lat: 0, lon: 0 } }, { target, coordinate: { lat: NaN, lon: 0 } }, { target: { kind: "document" }, coordinate: { lat: 0, lon: 0 } }]) {
      invalid(() => gpx.getNearestPoint(entry.id, options));
    }
    invalid(() => gpx.getNearestPoint(entry.id, target, { lat: 0, lon: 0 }));
    expect(() => gpx.getExtent("missing", {})).toThrow(expect.objectContaining({ code: "ENTRY_NOT_FOUND" }));
  });
  it("preserves empty query results through approved options", async () => {
    const f = await fixture(), gpx = f.app.domains.gpx;
    const entry = await gpx.create({});
    for (const options of [undefined, {}, { target: { kind: "document" } }]) {
      expect(gpx.getExtent(entry.id, options).bounds).toBeNull();
      expect(gpx.getDistance(entry.id, options)).toMatchObject({ recordedMeters: 0, inferredGapMeters: 0, totalMeters: 0 });
      expect(gpx.getElevationProfile(entry.id, options).profiles).toEqual([]);
    }
    const paths = await gpx.create({ tracks: [{ segments: [{ points: [] }] }], routes: [{ points: [] }] });
    for (const target of [{ kind: "track", trackIndex: 0 }, { kind: "segment", trackIndex: 0, segmentIndex: 0 }, { kind: "route", routeIndex: 0 }]) {
      expect(gpx.getExtent(paths.id, { target }).bounds).toBeNull();
      expect(gpx.getDistance(paths.id, { target }).totalMeters).toBe(0);
      expect(gpx.getNearestPoint(paths.id, { target, coordinate: { lat: 0, lon: 0 } }).match).toBeNull();
    }
  });
  it("keeps valid antipodal distances finite despite geographic floating-point roundoff", async () => {
    const f = await fixture();
    const entry = await f.app.domains.gpx.create({ tracks: [{ segments: [{ points: [
      { lat: -85.5000000000002, lon: 0 }, { lat: 85.5000000000002, lon: 180 },
    ] }] }] });
    const expected = Math.PI * 6371000;
    expect(f.app.domains.gpx.getDistance(entry.id).totalMeters).toBeCloseTo(expected);
    expect(f.app.domains.gpx.getElevationProfile(entry.id).profiles[0].samples[1].distanceMeters).toBeCloseTo(expected);
  });
  it("distinguishes empty results from invalid targets, selects canonical first ties, and includes hidden geometry", async () => {
    const f = await fixture(), gpx = f.app.domains.gpx;
    const entry = await gpx.create({ tracks: [{ segments: [] }], routes: [{ points: [p(0), p(2)] }] });
    expect(gpx.getNearestPoint(entry.id, { target: { kind: "track", trackIndex: 0 }, coordinate: { lat: 1, lon: 0 } }).match).toBeNull();
    expect(gpx.getNearestPoint(entry.id, { target: { kind: "route", routeIndex: 0 }, coordinate: { lat: 1, lon: 0 } }).match.target.pointIndex).toBe(0);
    await gpx.setCategoryVisibility(entry.id, { category: "routes", visible: false }, { expectedRevision: 1 });
    expect(gpx.getExtent(entry.id).bounds.northEast.lat).toBe(2);
    expect(() => gpx.getDistance(entry.id, { target: { kind: "route", routeIndex: 1 } })).toThrow();
    expect(() => gpx.getExtent(entry.id, { target: { kind: "route", routeIndex: 0, revision: 1 } })).toThrow();
    const empty = await gpx.create({});
    expect(gpx.getExtent(empty.id).bounds).toBeNull();
    expect(gpx.getDistance(empty.id).totalMeters).toBe(0);
    expect(gpx.getElevationProfile(empty.id).profiles).toEqual([]);
  });
  it("captures duplicates/exact/final/singletons in committed insertion and traversal order independent of visibility", async () => {
    const f = await fixture();
    const a = await f.app.domains.gpx.create({ tracks: [{ segments: [{ points: [p(1, 0), p(2, 0)] }, { points: [p(3, 10)] }] }], routes: [{ points: [p(9, 5)] }] });
    const b = await f.app.domains.gpx.create({ tracks: [{ segments: [{ points: [p(4, 0)] }] }] });
    await f.app.entries.setVisible(a.id, false);
    const service = f.context.services.require(gpxQueryServiceKey), captured = service.captureTimeline();
    expect(captured.points.map((point) => point.lat)).toEqual([1, 2, 4, 3]);
    const zero = gpxQueries.lookupTimestamp(captured, 0);
    expect(zero.exact).toHaveLength(3); expect(zero.before.lat).toBe(4); expect(zero.after.lat).toBe(3);
    expect(gpxQueries.lookupTimestamp(captured, 10)).toMatchObject({ after: null, before: { lat: 3 } });
    await f.app.entries.remove(a.id); await f.app.entries.remove(b.id); await f.app.unuse("tilia-gpx-domain");
    expect(captured.points).toHaveLength(4);
    expect(() => service.captureTimeline()).toThrow();
    expect(f.context.services.optional(gpxQueryServiceKey)).toBeNull();
  });
  it("orders duplicate evidence by committed creation rather than requested ID/order", async () => {
    let release; const gate = new Promise((r) => { release = r; });
    const f = await fixture([], {}, null, ({ value }) => value.name === "first.gpx" ? gate : undefined);
    const first = f.app.domains.gpx.create({ name: "first.gpx", tracks: [{ segments: [{ points: [p(1, 0)] }] }] });
    await settle();
    const second = await f.app.domains.gpx.create({ name: "second.gpx", tracks: [{ segments: [{ points: [p(2, 0)] }] }] });
    release(); const completed = await first;
    expect(completed.id).toBeLessThan(second.id);
    expect(f.context.services.require(gpxQueryServiceKey).captureTimeline().points.map((p) => p.lat)).toEqual([2, 1]);
  });
  it("interpolates once, preserves preview on semantic work, and survives GPX update/delete/withdrawal without Photo work", async () => {
    const f = await fixture(); const track = await f.app.domains.gpx.create(evidence()); const image = await photo(f);
    const saved = effective(f, image.id), preview = f.app.domains.photo.getPreview(image.id);
    expect(saved.snapshot.data.coordinate).toBeNull();
    expect(saved.snapshot.derived).toEqual({ resolvedTimeMode: "local", inferredTimestamp: 5000, inferredLocation: { lat: 5, lon: 0 }, locationSource: "gpx-time-inference" });
    await f.app.domains.gpx.replaceData(track.id, { tracks: [] }, { expectedRevision: 1 });
    await f.app.entries.remove(track.id); await f.app.unuse("tilia-gpx-domain");
    expect(effective(f, image.id).snapshot).toBe(saved.snapshot); expect(effective(f, image.id).revision).toBe(1);
    await expect(f.app.domains.photo.recomputeDerived(image.id, undefined, { expectedRevision: 1 })).rejects.toThrow(/GPX timeline/);
    await expect(f.app.domains.photo.setRequestedTimeMode(image.id, "utc", { expectedRevision: 1 })).rejects.toThrow(/GPX timeline/);
    expect(effective(f, image.id).snapshot).toBe(saved.snapshot); expect(preview.isCurrent()).toBe(true); expect(f.revoke).not.toHaveBeenCalled();
    await f.app.use("tilia-gpx-domain"); await f.app.domains.gpx.create({ tracks: [{ segments: [{ points: [p(0, -86400000), p(20, 86400000)] }] }] });
    await f.app.domains.photo.setRequestedTimeMode(image.id, "utc", { expectedRevision: 1 });
    expect(effective(f, image.id).revision).toBe(2); expect(preview.isCurrent()).toBe(true);
  });
  it("infers within one committed track independently of presentation mode and preserves EXIF GPS", async () => {
    const f = await fixture();
    const gpx = f.app.domains.gpx;
    const track = points => ({ segments: points.map(point => ({ points: [point] })) });
    const source = await gpx.create({ tracks: [track([p(80, 4000)]), track([p(81, 6000)])] });
    await gpx.create({ tracks: [track([p(85, 4500)])] });
    const document = gpx.getDocument(source.id).document;
    const create = coordinate => f.app.domains.photo.create({
      data: { capturedAt: 5000, coordinate }, preferences: { requestedTimeMode: "local" },
    });
    const unmatched = await create(null);
    expect(effective(f, unmatched.id).snapshot.derived.inferredLocation).toBeNull();
    const valid = await gpx.create({ tracks: [track([p(0, 0), p(10, 10000)]), track([p(60, 4000), p(70, 6000)])] });
    const saved = await create(null);
    const old = effective(f, saved.id);
    expect(old.snapshot.derived.inferredLocation).toEqual({ lat: 65, lon: 0 });
    const gps = { lat: 35, lon: 135 };
    const exif = await create(gps);
    await gpx.setPresentationMode("segment");
    expect(effective(f, saved.id)).toMatchObject({ revision: old.revision });
    expect(effective(f, saved.id).snapshot).toBe(old.snapshot);
    const later = await create(null);
    expect(effective(f, later.id).snapshot.derived).toEqual(old.snapshot.derived);
    expect(effective(f, exif.id).snapshot).toMatchObject({
      data: { coordinate: gps, hasGps: true }, derived: { inferredLocation: null, locationSource: "exif-gps" },
    });
    expect(gpx.getDocument(source.id).document).toBe(document);
    expect(gpx.getDocument(valid.id).document.tracks[0].segments).toHaveLength(2);
  });
  it.each(["missing", "empty", "outside"])("permits unlocated mode preference without usable evidence: %s", async (kind) => {
    const f = await fixture();
    if (kind === "missing") await f.app.unuse("tilia-gpx-domain");
    if (kind === "outside") await f.app.domains.gpx.create(evidence());
    const image = await photo(f, 20000);
    for (const [mode, revision] of [["utc", 2], ["local", 3], ["auto", 4]]) {
      await f.app.domains.photo.setRequestedTimeMode(image.id, mode, { expectedRevision: revision - 1 });
      expect(effective(f, image.id)).toMatchObject({ revision, snapshot: { preferences: { requestedTimeMode: mode }, derived: { resolvedTimeMode: mode === "auto" ? null : mode, inferredLocation: null, inferredTimestamp: null, locationSource: null } } });
    }
    const snapshot = effective(f, image.id).snapshot;
    await f.app.domains.photo.setRequestedTimeMode(image.id, "auto", { expectedRevision: 4 });
    expect(effective(f, image.id).snapshot).toBe(snapshot);
    await expect(f.app.domains.photo.recomputeDerived(image.id, undefined, { expectedRevision: 4 })).rejects.toThrow();
    expect(effective(f, image.id).revision).toBe(4);
  });
  it("retains estimates for metadata and resource-only replacement, but invalidates on material own data changes; own GPS wins", async () => {
    const f = await fixture(); const track = await f.app.domains.gpx.create(evidence()); const image = await photo(f);
    const old = effective(f, image.id);
    await f.app.entries.remove(track.id);
    await f.app.domains.photo.replaceData(image.id, { ...old.snapshot.data, name: "renamed" }, { expectedRevision: 1 });
    const renamed = effective(f, image.id); expect(renamed.snapshot.derived).toEqual(old.snapshot.derived);
    await f.app.domains.photo.replaceData(image.id, { ...renamed.snapshot.data, blob: new Blob(["new"]) }, { expectedRevision: 2 });
    expect(effective(f, image.id).snapshot).toBe(renamed.snapshot); expect(effective(f, image.id).revision).toBe(2);
    expect(f.revoke).toHaveBeenCalledTimes(1);
    await f.app.domains.photo.replaceData(image.id, { ...renamed.snapshot.data, capturedAt: 6000 }, { expectedRevision: 2 });
    expect(effective(f, image.id).snapshot.derived.inferredLocation).toBeNull();
    await f.app.domains.photo.replaceData(image.id, { ...effective(f, image.id).snapshot.data, coordinate: { lat: 30, lon: 40 } }, { expectedRevision: 3 });
    expect(effective(f, image.id).snapshot.derived).toMatchObject({ inferredLocation: null, locationSource: "exif-gps" });
  });
  it.each([[1, 2], ["external-A", "external-B"]])("recovers matching evidence through captureTimeline for entry ID %s", async (entryId, otherId) => {
    const f = await fixture();
    await f.app.unuse("tilia-gpx-domain");
    const sample = (lat, timestamp, entryId) => ({
      ...p(lat, timestamp), locator: { entryId, trackIndex: 0, segmentIndex: 0 },
    });
    await f.app.use({ id: "x-legacy-gpx-query", setup(context) {
      context.services.provide(gpxQueryServiceKey, {
        captureTimeline: () => ({ points: [sample(0, 0, entryId), sample(30, 1000, otherId), sample(10, 2000, entryId)] }),
      });
    } });
    for (const [capturedAt, lat] of [[0, 0], [1200, 6]]) {
      const image = await photo(f, capturedAt);
      expect(effective(f, image.id).snapshot.derived).toMatchObject({
        inferredLocation: { lat, lon: 0 }, locationSource: "gpx-time-inference",
      });
    }
  });
  it("rejects unexpected inference errors and invalid commands without preference-only success", async () => {
    const f = await fixture(); await f.app.unuse("tilia-gpx-domain"); const image = await photo(f);
    await f.app.use({ id: "x-broken-query", setup(context) { context.services.provide(gpxQueryServiceKey, { captureTimeline() { throw new Error("unexpected evidence failure"); } }); } });
    const saved = effective(f, image.id);
    await expect(f.app.domains.photo.setRequestedTimeMode(image.id, "utc", { expectedRevision: 1 })).rejects.toThrow("unexpected evidence failure");
    await expect(f.app.domains.photo.setRequestedTimeMode(image.id, "custom", { expectedRevision: 1 })).rejects.toMatchObject({ code: "SEMANTIC_INPUT_INVALID" });
    expect(effective(f, image.id).snapshot).toBe(saved.snapshot); expect(f.revoke).not.toHaveBeenCalled();
  });
  it("commits a captured estimate after its GPX changes/deletes and its service disappears before Photo commit", async () => {
    let release; const gate = new Promise((r) => { release = r; });
    const f = await fixture([], { prepareGate: gate });
    const track = await f.app.domains.gpx.create(evidence());
    const pending = photo(f); await settle();
    expect(f.app.entries.list()).toHaveLength(1);
    await f.app.domains.gpx.replaceData(track.id, {}, { expectedRevision: 1 });
    await f.app.entries.remove(track.id); await f.app.unuse("tilia-gpx-domain");
    release(); const image = await pending;
    expect(effective(f, image.id).snapshot.derived.inferredLocation).toEqual({ lat: 5, lon: 0 });
    expect(effective(f, image.id).revision).toBe(1); expect(f.revoke).not.toHaveBeenCalled();
  });
  it("cancels captured Photo creation before publication and revokes its candidate preview", async () => {
    let release; const gate = new Promise((r) => { release = r; });
    const f = await fixture([], { prepareGate: gate }); await f.app.domains.gpx.create(evidence());
    const abort = new AbortController();
    const pending = f.app.domains.photo.create({ data: { capturedAt: 5000 }, blob: new Blob(["candidate"]) }, { signal: abort.signal }).catch((e) => e);
    await settle(); abort.abort("cancel inference publication"); release();
    expect(await pending).toMatchObject({ code: "ENTRY_CREATION_ABORTED", committed: false });
    expect(f.app.entries.list()).toHaveLength(1); expect(f.revoke).toHaveBeenCalledTimes(1);
  });
  it("does no Photo work when GPX appears after Photo import; explicit retry restores inference", async () => {
    const f = await fixture(); const image = await photo(f); const old = effective(f, image.id).snapshot;
    await f.app.domains.gpx.create(evidence());
    expect(effective(f, image.id).snapshot).toBe(old);
    await f.app.domains.photo.recomputeDerived(image.id, undefined, { expectedRevision: 1 });
    expect(effective(f, image.id).snapshot.derived.inferredLocation).toEqual({ lat: 5, lon: 0 });
    expect(effective(f, image.id).revision).toBe(2);
    const current = effective(f, image.id).snapshot;
    await f.app.domains.photo.recomputeDerived(image.id, undefined, { expectedRevision: 2 });
    expect(effective(f, image.id).snapshot).toBe(current); expect(f.revoke).not.toHaveBeenCalled();
  });
  it("serializes own-Photo deletion behind pending mutation and cleans both preview resources", async () => {
    let release; const gate = new Promise((r) => { release = r; });
    const f = await fixture([], { mutationGate: gate }); await f.app.domains.gpx.create(evidence());
    const image = await photo(f), old = effective(f, image.id);
    const pending = f.app.domains.photo.replaceData(image.id, { ...old.snapshot.data, capturedAt: 6000, blob: new Blob(["next"]) }, { expectedRevision: 1 }).catch((e) => e);
    await settle(); const removal = f.app.entries.remove(image.id); await settle();
    expect(f.app.entries.get(image.id)).not.toBeNull(); release();
    expect(await pending).not.toBeInstanceOf(Error); await removal; expect(f.app.entries.get(image.id)).toBeNull();
    expect(f.revoke).toHaveBeenCalledTimes(2);
  });
  it("saved Photo remains unchanged while individual GPX removal physical cleanup is pending", async () => {
    let release; const gate = new Promise((r) => { release = r; });
    const f = await fixture(["tilia-gpx-renderer"], {}, () => gate); const track = await f.app.domains.gpx.create(evidence()); await settle();
    const image = await photo(f), old = effective(f, image.id).snapshot;
    const events = []; f.app.entries.subscribe((e) => events.push(e.type), { emitCurrent: false });
    const pending = f.app.entries.remove(track.id); let settled = false; pending.then(() => { settled = true; }); await settle();
    expect(f.app.entries.get(track.id)).toBeNull(); expect(f.context.services.require(gpxQueryServiceKey).captureTimeline().points).toEqual([]);
    expect(settled).toBe(false); expect(events).not.toContain("removed"); expect(effective(f, image.id).snapshot).toBe(old);
    release(); await pending; expect(events).toContain("removed"); expect(effective(f, image.id).snapshot).toBe(old);
  });

});

describe("Phase 4H production rendering and independent presentation", () => {
  it("owns recorded lines and noninteractive inferred gaps within tracks, route dash/numbered markers and waypoint markers", async () => {
    const f = await fixture(["tilia-gpx-renderer"]);
    const entry = await f.app.domains.gpx.create({ tracks: [{ segments: [{ points: [p(0), p(1)] }, { points: [p(2)] }] }, { segments: [{ points: [p(20), p(21)] }] }], routes: [{ points: [p(30), p(31)] }], waypoints: [p(40)] }); await settle();
    const lines = [...f.map.layers].filter((l) => l instanceof Polyline);
    expect(lines.map((l) => l.point)).toEqual([[{ lat: 0, lng: 0 }, { lat: 1, lng: 0 }], [{ lat: 1, lng: 0 }, { lat: 2, lng: 0 }], [{ lat: 20, lng: 0 }, { lat: 21, lng: 0 }], [{ lat: 30, lng: 0 }, { lat: 31, lng: 0 }]]);
    expect(lines[1].options).toMatchObject({ lineCap: "round", interactive: false });
    const [dot, space] = lines[1].options.dashArray.split(" ").map(Number);
    expect(dot).toBeLessThan(space);
    expect(lines[1].options.dashArray).not.toBe(lines[3].options.dashArray);
    expect(lines[3].options).toMatchObject({ dashArray: "8 6", weight: 4, color: "#0099cc" });
    const markers = [...f.map.layers].filter((l) => l instanceof Marker);
    expect(markers).toHaveLength(3); expect(markers.slice(0, 2).map((m) => m.options.icon.options.html)).toEqual(["1", "2"]);
    lines[0].fire("click", { latlng: { lat: 1.9, lng: 0 } }); await settle();
    expect(f.app.selection.getCurrent()).toMatchObject({ entryId: entry.id, ref: { kind: "track-point", trackIndex: 0, segmentIndex: 0, pointIndex: 1 } });
    markers[0].fire("click"); await settle();
    expect(f.app.selection.getCurrent().ref).toMatchObject({ kind: "route-point", pointIndex: 0 });
    markers[2].fire("click"); await settle(); expect(f.app.selection.getCurrent().ref.kind).toBe("waypoint");
  });
  it("highlights recorded segments and isolated points before and after a mode switch", async () => {
    const f = await fixture(["tilia-gpx-renderer"]), gpx = f.app.domains.gpx;
    const { id } = await gpx.create({ tracks: [
      { segments: [{ points: [p(1), p(2)] }, { points: [] }, { points: [p(4), p(5)] }, { points: [p(7)] }] },
      { segments: [{ points: [p(10), p(11)] }] },
    ] });
    const coordinates = (...latitudes) => latitudes.map(lat => ({ lat, lng: 0 }));
    for (const mode of ["track", "segment"]) {
      await gpx.setPresentationMode(mode); await settle();
      const describe = ref => f.context.presentation.resolve(id, ref).highlightDescriptor;
      expect(describe({ kind: "track", trackIndex: 0 })).toEqual({
        kind: "geometry", lines: [coordinates(1, 2), coordinates(4, 5)], points: coordinates(7),
      });
      expect(describe({ kind: "document" })).toEqual({
        kind: "geometry", lines: [coordinates(1, 2), coordinates(4, 5), coordinates(10, 11)], points: coordinates(7),
      });
      expect(describe({ kind: "segment", trackIndex: 0, segmentIndex: 2 })).toEqual({
        kind: "geometry", lines: [coordinates(4, 5)], points: [],
      });
    }
  });
  it("uses style fallback, revokes old interaction and handles singleton/empty geometry without cross-track highlight", async () => {
    const f = await fixture(["tilia-gpx-renderer", "tilia-gpx-ui", "tilia-map-selection-presenter"]);
    const entry = await f.app.domains.gpx.create({ tracks: [{ segments: [{ points: [p(1)] }] }, { segments: [] }], waypoints: [p(20), p(40)] }); await settle();
    await f.app.selection.request(f.app.domains.gpx.selection.createCandidate(entry.id, { kind: "document" })); await settle();
    expect([...f.map.layers].filter((l) => l instanceof Polyline)).toHaveLength(0);
    expect([...f.map.layers].filter((l) => l.options.radius === 18)).toHaveLength(3);
    const old = f.context.presentation.resolve(entry.id, { kind: "document" });
    const marker = [...f.map.layers].find((l) => l instanceof Marker);
    await f.app.domains.gpx.setStylePreset(entry.id, "unknown", { expectedRevision: 1 }); await settle();
    expect(old.signal.aborted).toBe(true); expect(old.isCurrent()).toBe(false);
    expect([...f.map.layers].find((l) => l.options.radius === 6).options).toMatchObject({
      fillColor: "#0099cc", color: "#fff", weight: 2, opacity: 1, fillOpacity: 1,
    });
    marker.fire("click"); await settle(); expect(f.app.selection.getCurrent().ref.kind).toBe("document");
    await f.app.entries.setVisible(entry.id, false); await settle();
    expect(f.app.selection.getCurrent()).not.toBeNull(); expect(f.ownedLayers()).toHaveLength(0);
    await f.app.entries.setVisible(entry.id, true); await settle();
    const popup = [...f.map.layers].find((l) => l instanceof Popup); popup.remove(); await settle();
    expect([...f.map.layers].filter((l) => l.options.radius === 18)).toHaveLength(3);
    await f.app.unuse("tilia-gpx-renderer"); await settle(); expect(f.ownedLayers()).toHaveLength(0); expect(f.app.selection.getCurrent()).not.toBeNull();
  });
  it("withdraws presentation for a selected hidden track while retaining semantic selection and query/timeline evidence", async () => {
    const f = await fixture(["tilia-gpx-renderer", "tilia-gpx-ui", "tilia-map-selection-presenter"]);
    const entry = await f.app.domains.gpx.create(evidence()); await settle();
    await f.app.selection.request(f.app.domains.gpx.selection.createCandidate(entry.id, { kind: "track", trackIndex: 0 })); await settle();
    const old = f.context.presentation.resolve(entry.id, f.app.selection.getCurrent().ref);
    await f.app.domains.gpx.setTrackVisibility(entry.id, { trackIndex: 0, visible: false }, { expectedRevision: 1 }); await settle();
    expect(old.signal.aborted).toBe(true); expect(f.ownedLayers()).toHaveLength(0);
    expect(f.app.selection.getCurrent().ref.revision).toBe(2);
    const hidden = f.context.presentation.resolve(entry.id, f.app.selection.getCurrent().ref);
    expect(hidden.anchor).toBeNull(); expect(hidden.bounds).toBeNull();
    expect(f.app.domains.gpx.getExtent(entry.id).bounds).not.toBeNull();
    expect(f.context.services.require(gpxQueryServiceKey).captureTimeline().points).toHaveLength(2);
    await f.app.domains.gpx.setCategoryVisibility(entry.id, { category: "tracks", visible: false }, { expectedRevision: 2 }); await settle();
    expect(f.ownedLayers()).toHaveLength(0); expect(f.app.selection.getCurrent().ref.revision).toBe(3);
    await f.app.domains.gpx.setCategoryVisibility(entry.id, { category: "tracks", visible: true }, { expectedRevision: 3 });
    await f.app.domains.gpx.setTrackVisibility(entry.id, { trackIndex: 0, visible: true }, { expectedRevision: 4 }); await settle();
    expect(f.ownedLayers().length).toBeGreaterThan(0);
  });
  it("withdraws stale render/presentation on newer-revision render failure and recovers after reinstall", async () => {
    const f = await fixture(["tilia-gpx-renderer", "tilia-gpx-ui", "tilia-map-selection-presenter"]);
    const entry = await f.app.domains.gpx.create(evidence()); await settle();
    await f.app.selection.request(f.app.domains.gpx.selection.createCandidate(entry.id, { kind: "track", trackIndex: 0 })); await settle();
    const handle = f.context.presentation.resolve(entry.id, f.app.selection.getCurrent().ref);
    const spy = vi.spyOn(Polyline.prototype, "addTo").mockImplementation(() => { throw new Error("attachment failed"); });
    await f.app.domains.gpx.setStylePreset(entry.id, "indigo", { expectedRevision: 1 }); await settle();
    expect(f.app.rendering.getStatus(entry.id).state).toBe("failed"); expect(handle.signal.aborted).toBe(true); expect(f.ownedLayers()).toHaveLength(0);
    expect(f.app.selection.getCurrent().ref.revision).toBe(2);
    spy.mockRestore(); await f.app.unuse("tilia-gpx-renderer"); await f.app.use("tilia-gpx-renderer"); await settle();
    expect(f.app.rendering.getStatus(entry.id).state).toBe("active");
    expect([...f.map.layers].find((l) => l instanceof Polyline && l.options.interactive !== false).options.color).toBe("#5c6bc0");
  });
  it("mounts the Layers hierarchy and preserves revisioned visibility and style without Settings", async () => {
    const f = await fixture(["tilia-gpx-renderer", "tilia-gpx-ui", "tilia-map-selection-presenter", "tilia-layers"]);
    const entry = await f.app.domains.gpx.create(evidence()); await settle();
    byClass(f.map.container, "tilia-control-button")[0].click(); await settle();
    expect(byClass(f.map.container, "tilia-gpx-segment")).toHaveLength(1);
    const toggle = byClass(f.map.container, "tilia-gpx-category-visible").find(n => n.attributes["aria-label"].endsWith(" tracks")); toggle.checked = false; toggle.dispatchEvent(new Event("change")); await settle();
    expect(f.app.domains.gpx.get(entry.id).revision).toBe(2); expect(f.ownedLayers()).toHaveLength(0);
    await f.app.domains.gpx.setStylePreset(entry.id, "amber", { expectedRevision: 2 }); await settle();
    expect(f.app.domains.gpx.get(entry.id).snapshot.preferences.stylePresetId).toBe("amber");
    await f.app.unuse("tilia-gpx-ui"); await settle(); expect(byClass(f.map.container, "tilia-gpx-tree")).toHaveLength(0);
    toggle.checked = true; toggle.dispatchEvent(new Event("change")); await settle(); expect(f.app.domains.gpx.get(entry.id).revision).toBe(3);
    await f.app.use("tilia-gpx-ui"); await settle(); expect(byClass(f.map.container, "tilia-gpx-tree")).toHaveLength(1);
  });
  it.each(["unknown", "malformed"])("handles %s independent descriptors without semantic rollback or partial highlights", async (kind) => {
    const f = await fixture(["tilia-map-selection-presenter"]);
    await f.app.use({ id: "x-descriptor", setup(context) { context.renderers.register(gpxDomainKey, { planChange: () => "replace", build() {
      return { presentation: { anchor: () => ({ lat: 0, lng: 0 }), highlightDescriptor: () => cloneAndFreezePlainData(kind === "unknown"
        ? { kind: "future" } : { kind: "geometry", lines: [[{ lat: 0, lng: 0 }, { lat: 1, lng: 0 }]], points: [{ lat: null, lng: 0 }] }) } };
    } }); } });
    const entry = await f.app.domains.gpx.create(evidence()); await settle();
    await f.app.selection.request(f.app.domains.gpx.selection.createCandidate(entry.id, { kind: "document" })); await settle();
    expect(f.app.selection.getCurrent().entryId).toBe(entry.id); expect(f.ownedLayers()).toHaveLength(0);
    expect(f.app.rendering.getStatus(entry.id).state).toBe("active");
  });

});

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

describe("Phase A GPX selection and popup UX", () => {
  it.each([
    ["waypoint", { kind: "waypoint", waypointIndex: 0 }, 7],
    ["track-point", pointTarget, 1],
    ["route-point", { kind: "route-point", routeIndex: 0, pointIndex: 1 }, 6],
  ])("uses an owned centered noninteractive X only for %s", async (_, target, lat) => {
    const f = await fixture(phaseAPlugins), entry = await f.app.domains.gpx.create(phaseAData()); await settle();
    await selectIn(f, entry, target); await settle();
    const [crosshair] = crosshairsIn(f);
    expect(crosshairsIn(f)).toHaveLength(1);
    expect(crosshair.point).toEqual({ lat, lng: 0 });
    expect(crosshair.options).toMatchObject({ interactive: false, keyboard: false });
    expect(crosshair.options.icon.options).toMatchObject({ iconSize: [36, 36], iconAnchor: [18, 18] });
    expect(f.map.panes.get(crosshair.options.pane).dataset.tiliaMapBand).toBe("selection");
    expect([...f.map.layers].filter((layer) => layer.options.radius === 18)).toHaveLength(0);
    expect(popupIn(f)).toBeDefined();
    await f.app.selection.clear(); await settle(); expect(crosshairsIn(f)).toHaveLength(0); expect(popupIn(f)).toBeUndefined();
  });

  it("retains ring/line indicators for logical geometry and Photo", async () => {
    const f = await fixture([...phaseAPlugins, "tilia-photo-renderer", "tilia-photo-ui"]);
    const entry = await f.app.domains.gpx.create({ tracks: [{ segments: [{ points: [p(1)] }] }], routes: [{ points: [p(2), p(3)] }] }); await settle();
    for (const target of [{ kind: "track", trackIndex: 0 }, { kind: "segment", trackIndex: 0, segmentIndex: 0 }, { kind: "route", routeIndex: 0 }]) {
      await selectIn(f, entry, target); await settle();
      expect(crosshairsIn(f)).toHaveLength(0);
      expect([...f.map.layers].some((layer) => layer.options.radius === 18 || layer.options.weight === 9)).toBe(true);
    }
    const image = await f.app.domains.photo.create({ data: { coordinate: { lat: 35, lon: 135 } }, blob: new Blob(["photo"]) }); await settle();
    await f.app.selection.request(f.app.domains.photo.selection.createCandidate(image.id)); await settle();
    expect(crosshairsIn(f)).toHaveLength(0); expect([...f.map.layers].filter((layer) => layer.options.radius === 18)).toHaveLength(1);
  });

  it("reopens a manually dismissed popup on repeated object clicks without changing selection", async () => {
    const f = await fixture(phaseAPlugins), entry = await f.app.domains.gpx.create(phaseAData()); await settle();
    const marker = [...f.map.layers].find((layer) => layer.options.title === "Waypoint A");
    marker.fire("click"); await settle(); const selected = f.app.selection.getCurrent(), popup = popupIn(f), [crosshair] = crosshairsIn(f);
    expect(popup.options.autoPan).toBe(true);
    popup.remove(); await settle(); expect(f.app.selection.getCurrent()).toBe(selected); expect(crosshairsIn(f)).toEqual([crosshair]);
    const stateChanges = vi.fn(); f.app.selection.subscribe(stateChanges);
    marker.fire("click"); await settle(); expect(popupIn(f)).toBeDefined(); expect(f.app.selection.getCurrent()).toBe(selected);
    marker.fire("click"); await settle(); expect([...f.map.layers].filter((layer) => layer instanceof Popup)).toHaveLength(1);
    expect(stateChanges).not.toHaveBeenCalled(); expect(crosshairsIn(f)).toEqual([crosshair]);
    await selectIn(f, entry); await settle();
    popup.fire("remove"); expect(popupIn(f)).toBeDefined(); expect(f.app.selection.getCurrent().ref.kind).toBe("track-point");
  });

  it.each([true, false])("preserves popup visibility intent (%s) across generation replacement and API hiding", async (open) => {
    const f = await fixture(phaseAPlugins), entry = await f.app.domains.gpx.create(phaseAData()); await settle();
    const selected = await selectIn(f, entry); await settle(); const old = popupIn(f);
    if (!open) old.remove();
    await f.app.domains.gpx.setStylePreset(entry.id, "magenta", { expectedRevision: 1 }); await settle();
    expect(!!popupIn(f)).toBe(open); if (open) expect(popupIn(f).options.autoPan).toBe(false);
    await f.app.selection.clear({ ifCurrent: selected }); expect(f.app.selection.getCurrent()).not.toBeNull();
    await f.app.entries.setVisible(entry.id, false); await settle(); expect(popupIn(f)).toBeUndefined(); expect(f.app.selection.getCurrent()).not.toBeNull();
    await f.app.entries.setVisible(entry.id, true); await settle(); expect(!!popupIn(f)).toBe(open);
    if (open) expect(popupIn(f).options.autoPan).toBe(false);
  });

  it("toggles Layers names and keeps point and track Fit independent of selection", async () => {
    const f = await fixture(phaseAPlugins), entry = await f.app.domains.gpx.create(phaseAData()); await settle(); launch(f, "Layers"); await settle();
    const name = byClass(f.map.container, "tilia-gpx-node").find((node) => node.textContent === "Waypoint A");
    name.click(); await settle(); expect(f.app.selection.getCurrent().ref.kind).toBe("waypoint"); expect(popupIn(f)).toBeDefined();
    name.click(); await settle(); expect(f.app.selection.getCurrent()).toBeNull(); expect(popupIn(f)).toBeUndefined(); expect(name.attributes["aria-pressed"]).toBe("false");
    name.click(); await settle();
    byClass(f.map.container, "tilia-gpx-node").find((node) => node.textContent === "Track A").click(); await settle();
    expect(f.app.selection.getCurrent().ref).toMatchObject({ kind: "track", trackIndex: 0 });
    expect(byClass(f.map.container, "tilia-gpx-reveal")).toHaveLength(0);
    byClass(f.map.container, "tilia-gpx-fit").find((node) => node.attributes["aria-label"] === "Fit Waypoint A").click();
    expect(f.map.fitBounds).toHaveBeenLastCalledWith([[7, 0], [7, 0]], { padding: [20, 20], maxZoom: 18 });
    expect(f.app.selection.getCurrent().ref.kind).toBe("track");
    byClass(f.map.container, "tilia-gpx-fit").find((node) => node.attributes["aria-label"] === "Fit Track A").click(); await settle(); expect(f.map.fitBounds).toHaveBeenCalled();
    expect(f.app.selection.getCurrent().entryId).toBe(entry.id);
  });

  it("Layers visibility checkboxes clear only affected selections without requests or navigation", async () => {
    const f = await fixture(phaseAPlugins), entry = await f.app.domains.gpx.create(phaseAData()); await settle(); launch(f, "Layers"); await settle();
    const trackToggles = () => byClass(f.map.container, "tilia-gpx-track-visible");
    const requests = vi.fn(); f.app.selection.subscribeRequests(requests);
    changeCheckbox(trackToggles()[1], false); await settle(); expect(f.app.selection.getCurrent()).toBeNull(); expect(popupIn(f)).toBeUndefined();
    await selectIn(f, entry); await settle(); popupIn(f).remove(); requests.mockClear();
    changeCheckbox(trackToggles()[1], true); await settle(); expect(f.app.selection.getCurrent().ref.trackIndex).toBe(0); expect(popupIn(f)).toBeUndefined();
    changeCheckbox(trackToggles()[0], false); await settle(); expect(f.app.selection.getCurrent()).toBeNull(); expect(crosshairsIn(f)).toHaveLength(0);
    changeCheckbox(trackToggles()[0], true); await settle(); expect(f.app.selection.getCurrent()).toBeNull(); expect(popupIn(f)).toBeUndefined();
    expect(requests).not.toHaveBeenCalled(); expect(f.map.panTo).not.toHaveBeenCalled(); expect(f.map.fitBounds).not.toHaveBeenCalled();
  });

  it.each([
    ["tracks", { kind: "segment", trackIndex: 0, segmentIndex: 0 }],
    ["routes", { kind: "route", routeIndex: 0 }],
    ["routes", { kind: "route-point", routeIndex: 0, pointIndex: 0 }],
    ["waypoints", { kind: "waypoint", waypointIndex: 0 }],
  ])("category %s hides its selected %j", async (category, target) => {
    const f = await fixture(phaseAPlugins), entry = await f.app.domains.gpx.create(phaseAData()); await settle(); launch(f, "Layers"); await settle();
    await selectIn(f, entry, target); await settle();
    const checkbox = byClass(f.map.container, "tilia-gpx-category-visible").find((node) => node.attributes["aria-label"].endsWith(` ${category}`));
    changeCheckbox(checkbox, false); await settle(); expect(f.app.selection.getCurrent()).toBeNull(); expect(popupIn(f)).toBeUndefined();
  });

  it("entry checkbox hides the current selection while public visibility APIs preserve it", async () => {
    const f = await fixture(phaseAPlugins), entry = await f.app.domains.gpx.create(phaseAData()); await settle(); launch(f, "Layers"); await settle();
    await selectIn(f, entry); await settle();
    await f.app.entries.setVisible(entry.id, false); await settle(); expect(f.app.selection.getCurrent()).not.toBeNull();
    await f.app.entries.setVisible(entry.id, true); await settle();
    changeCheckbox(byClass(f.map.container, "tilia-layer-visible")[0], false); await settle();
    expect(f.app.selection.getCurrent()).toBeNull(); expect(popupIn(f)).toBeUndefined(); expect(crosshairsIn(f)).toHaveLength(0);
  });

  it("failed Layers visibility operations preserve selection and popup", async () => {
    const f = await fixture(phaseAPlugins, {}, null, null, () => { throw new Error("visibility rejected"); });
    const entry = await f.app.domains.gpx.create(phaseAData()); await settle(); launch(f, "Layers"); await settle();
    const selected = await selectIn(f, entry); await settle(); const popup = popupIn(f);
    const toggle = byClass(f.map.container, "tilia-gpx-track-visible")[0];
    changeCheckbox(toggle, false); await settle();
    expect(f.app.selection.getCurrent()).toBe(selected); expect(popupIn(f)).toBe(popup); expect(toggle.checked).toBe(true); expect(toggle.disabled).toBe(false);
  });

  it("an older async hide preserves a newer unrelated selection", async () => {
    let release; const gate = new Promise((resolve) => { release = resolve; });
    const f = await fixture(phaseAPlugins, {}, null, null, () => gate), entry = await f.app.domains.gpx.create(phaseAData()); await settle(); launch(f, "Layers"); await settle();
    await selectIn(f, entry); await settle(); changeCheckbox(byClass(f.map.container, "tilia-gpx-track-visible")[0], false); await settle();
    await selectIn(f, entry, { ...pointTarget, trackIndex: 1 }); await settle(); release(); await settle();
    expect(f.app.selection.getCurrent().ref.trackIndex).toBe(1); expect(popupIn(f)).toBeDefined(); expect(popupIn(f).options.autoPan).toBe(false);
    expect(f.map.panTo).not.toHaveBeenCalled();
  });

  it("queued entry hiding preserves a newer selection in another entry", async () => {
    let release; const gate = new Promise((resolve) => { release = resolve; });
    const f = await fixture(phaseAPlugins, {}, null, null, () => gate);
    const entry = await f.app.domains.gpx.create(phaseAData()), other = await f.app.domains.gpx.create(phaseAData()); await settle(); launch(f, "Layers"); await settle();
    await selectIn(f, entry); await settle();
    const updating = f.app.domains.gpx.setStylePreset(entry.id, "indigo", { expectedRevision: 1 }); await settle();
    changeCheckbox(byClass(f.map.container, "tilia-layer-visible")[0], false); await settle();
    const newer = await selectIn(f, other); release(); await updating; await settle();
    expect(f.app.entries.get(entry.id).visible).toBe(false); expect(f.app.selection.getCurrent()).toBe(newer); expect(popupIn(f)).toBeDefined();
  });

  it.each(["other-track", "ancestor"])("checkbox completion does not clear selection hidden by a public API (%s)", async (hiddenBy) => {
    const f = await fixture(phaseAPlugins), entry = await f.app.domains.gpx.create(phaseAData()); await settle();
    const before = f.app.domains.gpx.get(entry.id);
    await f.app.domains.gpx.setTrackVisibility(entry.id, { trackIndex: 0, visible: false }, { expectedRevision: 1 });
    if (hiddenBy === "other-track") await f.app.domains.gpx.setTrackVisibility(entry.id, { trackIndex: 1, visible: false }, { expectedRevision: 2 });
    else await f.app.domains.gpx.setCategoryVisibility(entry.id, { category: "tracks", visible: false }, { expectedRevision: 2 });
    const selected = await selectIn(f, entry, { ...pointTarget, trackIndex: hiddenBy === "other-track" ? 1 : 0 }); await settle();
    await clearSelectionHiddenByGpxCheckbox({ scope: f.context.scope, entry, entries: f.context.entries,
      gpx: f.context.domains.require(gpxDomainKey), selection: f.context.selection }, before, { trackIndex: 0, visible: false });
    expect(f.app.selection.getCurrent()).toBe(selected);
  });

  it("a pending checkbox does not clear after its panel scope is disposed", async () => {
    let release; const gate = new Promise((resolve) => { release = resolve; });
    const f = await fixture(phaseAPlugins, {}, null, null, () => gate), entry = await f.app.domains.gpx.create(phaseAData()); await settle(); launch(f, "Layers"); await settle();
    await selectIn(f, entry); await settle(); popupIn(f).remove();
    changeCheckbox(byClass(f.map.container, "tilia-gpx-track-visible")[0], false); await settle(); launch(f, "Layers"); await settle();
    release(); await settle();
    expect(f.app.domains.gpx.get(entry.id).snapshot.preferences.trackVisibility[0]).toBe(false);
    expect(f.app.selection.getCurrent()).not.toBeNull(); expect(popupIn(f)).toBeUndefined();
  });

  it("a reentrant popup contributor cannot attach an obsolete popup or indicator", async () => {
    const f = await fixture(["tilia-gpx-renderer", "tilia-map-selection-presenter"]), entry = await f.app.domains.gpx.create(phaseAData()); await settle();
    await selectIn(f, entry, { kind: "waypoint", waypointIndex: 0 }); await settle();
    let reentered;
    await f.app.use({ id: "x-reentrant-popup", requires: ["tilia-gpx-domain"], setup(context) {
      const gpx = context.domains.require(gpxDomainKey);
      context.contributions.popup.register(gpxDomainKey, { mount({ container, selection }) {
        container.textContent = selection.ref.kind;
        if (selection.ref.kind === "waypoint") reentered = context.selection.request(gpx.selection.createCandidate(entry.id, pointTarget));
      } });
    } });
    await reentered; await settle();
    expect(f.app.selection.getCurrent().ref.kind).toBe("track-point");
    expect([...f.map.layers].filter((layer) => layer instanceof Popup)).toHaveLength(1);
    expect(popupIn(f).content.textContent).toBe("track-point"); expect(crosshairsIn(f).map((layer) => layer.point)).toEqual([{ lat: 1, lng: 0 }]);
    await f.app.entries.remove(entry.id); await settle(); expect(popupIn(f)).toBeUndefined(); expect(crosshairsIn(f)).toHaveLength(0);
  });

  it.each([true, false])("temporary suppression and render failure preserve popup intent=%s", async (open) => {
    const f = await fixture(phaseAPlugins), entry = await f.app.domains.gpx.create(phaseAData()); await settle();
    await selectIn(f, entry); await settle(); if (!open) popupIn(f).remove();
    const scope = f.context.scope.child();
    const lease = f.context.rendering.suppress({ entryId: entry.id, domain: gpxDomainKey, target: { kind: "track", trackIndex: 0 }, expectedRevision: 1, scope }); await settle();
    expect(popupIn(f)).toBeUndefined(); expect(crosshairsIn(f)).toHaveLength(0); expect(f.app.selection.getCurrent()).not.toBeNull();
    await lease.dispose(); await scope.dispose(); await settle();
    expect(!!popupIn(f)).toBe(open); if (open) expect(popupIn(f).options.autoPan).toBe(false);
    const failing = vi.spyOn(Polyline.prototype, "addTo").mockImplementation(() => { throw new Error("render failed"); });
    await f.app.domains.gpx.setStylePreset(entry.id, "indigo", { expectedRevision: 1 }); await settle();
    expect(f.app.rendering.getStatus(entry.id).state).toBe("failed"); expect(popupIn(f)).toBeUndefined(); expect(f.app.selection.getCurrent()).not.toBeNull();
    failing.mockRestore(); await f.app.unuse("tilia-gpx-renderer"); await f.app.use("tilia-gpx-renderer"); await settle();
    expect(!!popupIn(f)).toBe(open); if (open) expect(popupIn(f).options.autoPan).toBe(false);
  });

  it("does not clear an already-hidden selection or a partially visible document", async () => {
    const f = await fixture(phaseAPlugins), entry = await f.app.domains.gpx.create(phaseAData()); await settle(); launch(f, "Layers"); await settle();
    await f.app.domains.gpx.setCategoryVisibility(entry.id, { category: "tracks", visible: false }, { expectedRevision: 1 });
    await selectIn(f, entry); await settle();
    changeCheckbox(byClass(f.map.container, "tilia-gpx-track-visible")[0], false); await settle(); expect(f.app.selection.getCurrent()).not.toBeNull();
    await selectIn(f, entry, { kind: "document" }); await settle();
    changeCheckbox(byClass(f.map.container, "tilia-gpx-category-visible")[1], false); await settle(); expect(f.app.selection.getCurrent().ref.kind).toBe("document");
    changeCheckbox(byClass(f.map.container, "tilia-gpx-category-visible")[0], false); await settle(); expect(f.app.selection.getCurrent()).toBeNull();
  });

  it("respects object/modal/background priority and disposes presentation independently of background handling", async () => {
    const f = await fixture(phaseAPlugins), entry = await f.app.domains.gpx.create(phaseAData()); await settle();
    const line = [...f.map.layers].find((layer) => layer instanceof Polyline && layer.options.interactive !== false);
    const event = { originalEvent: { stopPropagation: vi.fn() }, latlng: { lat: 1, lng: 0 } };
    line.fire("click", event); f.map.fire("click", event); await settle(); expect(f.app.selection.getCurrent().ref.kind).toBe("track-point");
    expect(event.originalEvent.stopPropagation).toHaveBeenCalled();
    const modal = f.context.interactions.bind({ id: "test-modal", surface: f.context.interactions.mapSurface(), event: "click", tier: "modal", handle: () => ({ consume: true }) });
    f.map.fire("click"); await settle(); expect(f.app.selection.getCurrent()).not.toBeNull();
    await modal.dispose(); f.map.fire("click"); await settle(); expect(f.app.selection.getCurrent()).toBeNull(); expect(popupIn(f)).toBeUndefined();
    await selectIn(f, entry); await settle(); const popup = popupIn(f), crosshair = crosshairsIn(f)[0];
    await f.app.unuse("tilia-map-selection-presenter"); await settle();
    expect(f.map.listeners.get("click").size).toBe(1); expect(f.map.layers.has(popup)).toBe(false); expect(f.map.layers.has(crosshair)).toBe(false);
    await selectIn(f, entry); await settle(); expect(popupIn(f)).toBeUndefined(); expect(crosshairsIn(f)).toHaveLength(0);
    f.map.fire("click"); await settle(); expect(f.app.selection.getCurrent()).toBeNull();
    await selectIn(f, entry);
    await f.app.entries.remove(entry.id); await settle(); expect(f.app.selection.getCurrent()).toBeNull();
  });
});

describe("Phase B Layers hierarchy and deterministic renderer styling", () => {
  it.each([
    ["empty", {}, [], 0, 0, 0],
    ["waypoints only", { waypoints: [p(1)] }, ["waypoints"], 0, 0, 0],
    ["tracks only", { tracks: [{ name: "Empty track", segments: [] }] }, ["tracks"], 1, 0, 0],
    ["routes only", { routes: [{ name: "Empty route", points: [] }] }, ["routes"], 0, 0, 1],
    ["mixed empty children", { tracks: [{ segments: [{ points: [] }] }, { segments: [] }], routes: [{ points: [] }] }, ["routes", "tracks"], 2, 1, 1],
  ])("omits empty collections while preserving logical objects: %s", async (_, data, categories, tracks, segments, routes) => {
    const f = await fixture(["tilia-gpx-ui", "tilia-layers"]);
    await f.app.domains.gpx.create({ name: "collections.gpx", ...data });
    byClass(f.map.container, "tilia-control-button").find((n) => n.attributes["aria-label"] === "Layers").click(); await settle();
    const toggles = byClass(f.map.container, "tilia-gpx-category-visible");
    expect(toggles.map((n) => n.attributes["aria-label"].split(" ").at(-1))).toEqual(categories);
    for (const toggle of toggles) {
      expect(toggle.parentNode.children[0]).toBe(toggle);
      expect(toggle.parentNode.children[1].tagName).toBe("SPAN");
    }
    expect(byClass(f.map.container, "tilia-gpx-tree")).toHaveLength(categories.length ? 1 : 0);
    expect(byClass(f.map.container, "tilia-gpx-track")).toHaveLength(tracks);
    expect(byClass(f.map.container, "tilia-gpx-segment")).toHaveLength(segments);
    expect(byClass(f.map.container, "tilia-gpx-route")).toHaveLength(routes);
    for (const className of ["tilia-gpx-children", "tilia-gpx-segments", "tilia-gpx-route-points"]) {
      for (const list of byClass(f.map.container, className)) expect(list.children.length).toBeGreaterThan(0);
    }
  });
  it("projects GPX selection changes without querying Fit bounds", async () => {
    const f = await fixture(["tilia-gpx-ui", "tilia-layers"]);
    const { gpx } = f.app.domains;
    const large = await gpx.create({ name: "Large", tracks: [{ name: "Large track", segments: [{ points: [p(40), p(41)] }] }] });
    const data = {
      name: "Small",
      tracks: [{ name: "Small track", segments: [{ points: [p(1), p(2)] }] }],
      routes: [{ name: "Route", points: [{ ...p(3), name: "Route point" }] }],
      waypoints: [{ ...p(4), name: "Waypoint" }],
    };
    const small = await gpx.create(data);
    const query = vi.spyOn(gpxQueries, "queryGpx");
    const extents = () => query.mock.calls.filter(([, method]) => method === "extent");
    launch(f, "Layers");
    await settle();
    const [largeRow, smallRow] = byClass(f.map.container, "tilia-layer-item");
    const [largeTrack] = byClass(largeRow, "tilia-gpx-node");
    const [waypoint, route, point, track, segment] = byClass(smallRow, "tilia-gpx-node");
    const [documentName] = byClass(smallRow, "tilia-layer-name");
    const fitTrack = byClass(smallRow, "tilia-gpx-fit").find(node => node.attributes["aria-label"] === "Fit Small track");
    expect(extents().length).toBeGreaterThan(0);
    query.mockClear();

    const pressed = (row) => byClass(row, "tilia-gpx-selected").map(button => button.textContent);
    const unrelatedUpdate = vi.spyOn(largeTrack, "setAttribute");
    for (const button of [documentName, track, segment, route, point, waypoint]) {
      button.click();
      await settle();
      expect(pressed(smallRow)).toEqual([button.textContent]);
      expect(button.attributes["aria-pressed"]).toBe("true");
    }
    expect(extents()).toHaveLength(0);
    expect(unrelatedUpdate).not.toHaveBeenCalled();
    await selectIn(f, large, { kind: "track", trackIndex: 0 });
    expect(pressed(smallRow)).toEqual([]);
    expect(waypoint.attributes["aria-pressed"]).toBe("false");
    expect(pressed(largeRow)).toEqual(["Large track"]);
    await f.app.selection.clear();
    expect(pressed(largeRow)).toEqual([]);
    expect(extents()).toEqual([]);

    track.click();
    await settle();
    const replacement = { ...data, tracks: [{ name: "Moved track", segments: [{ points: [p(12), p(15)] }] }] };
    await gpx.replaceData(small.id, replacement, { expectedRevision: 1 });
    await settle();
    expect(pressed(smallRow)).toEqual([]);
    expect(track.attributes["aria-pressed"]).toBe("false");
    expect(byClass(smallRow, "tilia-gpx-node")[3]).toBe(track);
    expect(fitTrack.attributes["aria-label"]).toBe("Fit Moved track");
    expect(extents().map(([view, , target]) => [view.entry.id, target.kind])).toEqual(
      ["document", "waypoint", "route", "route-point", "track", "segment"].map(kind => [small.id, kind]),
    );
    fitTrack.click();
    expect(f.map.fitBounds).toHaveBeenCalledExactlyOnceWith([[12, 0], [15, 0]], { padding: [20, 20], maxZoom: 18 });

    byClass(f.map.container, "tilia-side-panel-close")[0].click();
    await settle();
    const detachedUpdate = vi.spyOn(track, "setAttribute");
    await selectIn(f, small, { kind: "track", trackIndex: 0 });
    expect(detachedUpdate).not.toHaveBeenCalled();
    launch(f, "Layers");
    await settle();
    const remountedTrack = byClass(f.map.container, "tilia-gpx-selected")[0];
    expect(remountedTrack).not.toBe(track);
    expect(remountedTrack.textContent).toBe("Moved track");
    expect(remountedTrack.attributes["aria-pressed"]).toBe("true");
  });
  it("updates categories on replacement and releases old tree listeners without replacing the entry row", async () => {
    const f = await fixture(["tilia-gpx-ui", "tilia-layers"]), gpx = f.app.domains.gpx;
    const entry = await gpx.create({ name: "replace.gpx", tracks: [{ segments: [] }] });
    byClass(f.map.container, "tilia-control-button").find((n) => n.attributes["aria-label"] === "Layers").click(); await settle();
    const row = byClass(f.map.container, "tilia-layer-item")[0], old = byClass(row, "tilia-gpx-category-visible")[0];
    await gpx.replaceData(entry.id, { name: "replace.gpx", routes: [{ points: [] }], waypoints: [p(1)] }, { expectedRevision: 1 }); await settle();
    expect(byClass(f.map.container, "tilia-layer-item")[0]).toBe(row);
    expect(byClass(row, "tilia-gpx-category-visible").map((n) => n.attributes["aria-label"])).toEqual(["replace.gpx waypoints", "replace.gpx routes"]);
    changeCheckbox(old, false); await settle(); expect(gpx.get(entry.id).revision).toBe(2);
    await gpx.replaceData(entry.id, {}, { expectedRevision: 2 }); await settle(); expect(byClass(row, "tilia-gpx-tree")).toHaveLength(0);
    await f.app.unuse("tilia-layers"); await settle();
    expect(byClass(f.map.container, "tilia-layer-item")).toHaveLength(0);
    changeCheckbox(old, true); await settle(); expect(gpx.get(entry.id).revision).toBe(3);
  });
  it("keeps default colors across hidden/empty logical objects, selection and generations; explicit presets remain uniform", async () => {
    const f = await fixture(["tilia-gpx-renderer"]), gpx = f.app.domains.gpx;
    const entry = await gpx.create({ tracks: [
      { segments: [{ points: [p(1), p(2)] }, { points: [p(3)] }] },
      { segments: [] }, { segments: [{ points: [p(4), p(5)] }] },
    ], routes: [{ points: [] }, { points: [p(6), p(7)] }] }); await settle();
    const lines = () => [...f.map.layers].filter((layer) => layer instanceof Polyline);
    expect(lines().map((layer) => layer.options.color)).toEqual(["#0099cc", "#0099cc", "#0099cc", "#0099cc"]);
    expect([...f.map.layers].filter((layer) => layer instanceof Marker).map((layer) => layer.options.icon.options.routeColor)).toEqual(["#0099cc", "#0099cc"]);
    await gpx.setTrackVisibility(entry.id, { trackIndex: 0, visible: false }, { expectedRevision: 1 }); await settle();
    expect(lines().map((layer) => layer.options.color)).toEqual(["#0099cc", "#0099cc"]);
    await f.app.selection.request(gpx.selection.createCandidate(entry.id, { kind: "route", routeIndex: 1 })); await settle();
    expect(lines().map((layer) => layer.options.color)).toEqual(["#0099cc", "#0099cc"]);
    await f.app.entries.setVisible(entry.id, false); await f.app.entries.setVisible(entry.id, true); await settle();
    expect(lines().map((layer) => layer.options.color)).toEqual(["#0099cc", "#0099cc"]);
    await gpx.setTrackVisibility(entry.id, { trackIndex: 0, visible: true }, { expectedRevision: 2 }); await settle();
    expect(lines().map((layer) => layer.options.color)).toEqual(["#0099cc", "#0099cc", "#0099cc", "#0099cc"]);
    for (const [preset, color] of [["forest", "#2a9d8f"], ["unknown", "#0099cc"]]) {
      await gpx.setStylePreset(entry.id, preset, { expectedRevision: gpx.get(entry.id).revision }); await settle();
      expect(lines().map((layer) => layer.options.color)).toEqual([color, color, color, color]);
      expect([...f.map.layers].filter((layer) => layer instanceof Marker).map((layer) => layer.options.icon.options.routeColor)).toEqual([color, color]);
    }
  });
});


describe("Phase B Layers host ordering", () => {
  it("moves only rows whose order changes and preserves ordinary updates, additions, removals and cleanup", async () => {
    const f = await fixture(["tilia-gpx-ui", "tilia-panel", "tilia-toolbar"]);
    let reversed = false;
    await f.app.use({ id: "x-phase-b-layers", setup(context) {
      layersPlugin.setup({ ...context, entries: { ...context.entries, list() {
        const entries = context.entries.list(); return reversed ? [...entries].reverse() : entries;
      } } });
    } });
    const a = await f.app.domains.gpx.create({ name: "A", tracks: [{ segments: [] }] });
    const b = await f.app.domains.gpx.create({ name: "B", waypoints: [p(1)] });
    byClass(f.map.container, "tilia-control-button").find((n) => n.attributes["aria-label"] === "Layers").click(); await settle();
    const list = byClass(f.map.container, "tilia-layer-list")[0], [rowA, rowB] = list.children;
    const treeA = byClass(rowA, "tilia-gpx-tree")[0];
    const append = vi.spyOn(list, "appendChild"), insert = vi.spyOn(list, "insertBefore");
    await f.app.entries.setVisible(a.id, false); await settle();
    await f.app.selection.request(f.app.domains.gpx.selection.createCandidate(b.id, { kind: "waypoint", waypointIndex: 0 })); await settle();
    expect(append).not.toHaveBeenCalled(); expect(insert).not.toHaveBeenCalled();
    expect(list.children).toEqual([rowA, rowB]); expect(byClass(rowA, "tilia-gpx-tree")[0]).toBe(treeA);
    reversed = true; await f.app.entries.setVisible(a.id, true); await settle();
    expect(list.children).toEqual([rowB, rowA]); expect(insert).toHaveBeenCalledTimes(1);
    const c = await f.app.domains.gpx.create({ name: "C" }); await settle();
    const rowC = list.children[0]; expect(list.children).toEqual([rowC, rowB, rowA]);
    await f.app.entries.remove(b.id); await settle(); expect(list.children).toEqual([rowC, rowA]);
    const stale = byClass(rowB, "tilia-layer-visible")[0]; changeCheckbox(stale, false); await settle();
    expect(f.app.entries.get(b.id)).toBeNull();
    await f.app.entries.remove(c.id); await f.app.entries.remove(a.id); await settle();
    const empty = list.children[0]; expect(empty.classList.contains("tilia-layer-empty")).toBe(true);
    await f.app.entries.clear(); await settle(); expect(list.children[0]).toBe(empty);
    await f.app.unuse("x-phase-b-layers"); await settle(); expect(byClass(f.map.container, "tilia-layer-list")).toHaveLength(0);
    changeCheckbox(byClass(rowA, "tilia-layer-visible")[0], false); await settle(); expect(f.app.entries.list()).toEqual([]);
  });
});

describe("GPX Layers expansion", () => {
  const disclosure = (f, name) => byClass(f.map.container, "tilia-layer-disclosure")
    .find(button => button.attributes["aria-label"] === `Toggle ${name}`);
  const close = (f) => byClass(f.map.container, "tilia-side-panel-close")[0].click();
  const expanded = (f, name) => disclosure(f, name).attributes["aria-expanded"] === "true";

  it("tracks bulk availability across empty GPX replacements and keeps the existing branch reset rules", async () => {
    const f = await fixture(["tilia-gpx-ui", "tilia-layers"]), { gpx } = f.app.domains;
    const data = phaseAData(), entry = await gpx.create({ name: data.name });
    const replacement = (doc) => gpx.replaceData(entry.id, doc, { expectedRevision: gpx.get(entry.id).revision });
    launch(f, "Layers"); await settle();
    const [collapse, expand] = byClass(f.map.container, "tilia-layer-bulk-disclosure");
    expect(expand.disabled).toBe(true);
    await replacement(data);
    expect(expand.disabled).toBe(false);
    expand.click();
    for (const name of [data.name, "Waypoints", "Routes", "Tracks", "Route A", "Track A"]) expect(expanded(f, name)).toBe(true);
    await replacement({ ...data, tracks: [...data.tracks].reverse() });
    for (const name of [data.name, "Waypoints", "Routes", "Tracks"]) expect(expanded(f, name)).toBe(true);
    expect(expanded(f, "Track A")).toBe(false);
    expect(expanded(f, "Route A")).toBe(false);
    collapse.click();
    disclosure(f, data.name).click();
    for (const name of ["Waypoints", "Routes", "Tracks", "Track A"]) expect(expanded(f, name)).toBe(false);
    await replacement({ name: data.name });
    expect(collapse.disabled).toBe(true);
    expect(expand.disabled).toBe(true);
  });

  it("preserves independent expansion across visibility, point edits, other entries and panel closure, and resets reordered branches", async () => {
    const f = await fixture(["tilia-gpx-ui", "tilia-layers"]), { gpx } = f.app.domains;
    const data = phaseAData();
    const entry = await gpx.create(data);
    const expectRevision = () => ({ expectedRevision: gpx.get(entry.id).revision });
    launch(f, "Layers"); await settle();
    expect(expanded(f, data.name)).toBe(true);
    for (const name of ["Waypoints", "Routes", "Tracks", "Route A", "Track A", "Track B"]) {
      expect(expanded(f, name)).toBe(false);
    }
    for (const name of ["Routes", "Route A", "Tracks", "Track A"]) disclosure(f, name).click();
    disclosure(f, data.name).click();
    expect(expanded(f, "Track A")).toBe(true);
    expect(gpx.get(entry.id).revision).toBe(1);
    expect(f.app.entries.get(entry.id).visible).toBe(true);
    await f.app.entries.setVisible(entry.id, false);
    await gpx.setCategoryVisibility(entry.id, { category: "tracks", visible: false }, expectRevision());
    await gpx.updatePoint(entry.id, { target: pointTarget, patch: { lat: 9 } }, expectRevision());
    const other = await gpx.create({ name: "Other", waypoints: [p(2)] });
    await f.app.entries.remove(other.id);
    close(f); await settle();
    launch(f, "Layers"); await settle();
    expect(expanded(f, data.name)).toBe(false);
    for (const name of ["Routes", "Route A", "Tracks", "Track A"]) expect(expanded(f, name)).toBe(true);

    const track = disclosure(f, "Track A");
    await gpx.replaceData(entry.id, { ...data, tracks: [...data.tracks].reverse() }, expectRevision());
    expect(disclosure(f, "Track B")).toBe(track);
    expect(expanded(f, "Track A")).toBe(false);
    expect(expanded(f, "Track B")).toBe(false);
    expect(expanded(f, "Route A")).toBe(false);
    expect(expanded(f, "Tracks")).toBe(true);
    expect(expanded(f, data.name)).toBe(false);
    disclosure(f, data.name).click();
    disclosure(f, "Route A").click();
    disclosure(f, "Track A").click();
    close(f); await settle();
    await gpx.replaceData(entry.id, { ...data, routes: [] }, expectRevision());
    await gpx.replaceData(entry.id, data, expectRevision());
    launch(f, "Layers"); await settle();
    expect(expanded(f, "Track A")).toBe(false);
    expect(expanded(f, "Tracks")).toBe(true);
    expect(expanded(f, "Routes")).toBe(false);
    expect(expanded(f, "Route A")).toBe(false);
  });

  it("expands only ancestors of new selections while mounted and allows the selected branch to close", async () => {
    const f = await fixture(["tilia-gpx-ui", "tilia-layers"]), { gpx } = f.app.domains;
    const entry = await gpx.create(phaseAData());
    launch(f, "Layers"); await settle();
    disclosure(f, "phase-a.gpx").click();
    await selectIn(f, entry, { kind: "document" });
    expect(expanded(f, "phase-a.gpx")).toBe(false);

    await selectIn(f, entry);
    for (const name of ["phase-a.gpx", "Tracks", "Track A"]) expect(expanded(f, name)).toBe(true);
    for (const name of ["Track B", "Routes", "Waypoints"]) expect(expanded(f, name)).toBe(false);
    expect(byClass(f.map.container, "tilia-gpx-selected")).toHaveLength(0);
    disclosure(f, "Track A").click();
    await selectIn(f, entry);
    await gpx.updatePoint(entry.id, { target: pointTarget, patch: { lat: 8 } }, { expectedRevision: 1 });
    expect(expanded(f, "Track A")).toBe(false);
    expect(f.app.selection.getCurrent().ref.revision).toBe(2);
    await f.app.selection.clear();
    expect(expanded(f, "Track A")).toBe(false);

    close(f); await settle();
    const point = { kind: "route-point", routeIndex: 0, pointIndex: 0 };
    await selectIn(f, entry, point);
    launch(f, "Layers"); await settle();
    expect(expanded(f, "Routes")).toBe(false);
    await selectIn(f, entry, point);
    expect(expanded(f, "Routes")).toBe(false);
    await f.app.selection.clear();
    await selectIn(f, entry, point);
    expect(expanded(f, "Routes")).toBe(true);
    expect(expanded(f, "Route A")).toBe(true);
    expect(expanded(f, "Track A")).toBe(false);
  });

  it.each(["tilia-layers", "tilia-gpx-ui"])("starts with fresh expansion on reinstalling %s", async plugin => {
    const f = await fixture(["tilia-gpx-ui", "tilia-layers"]), { gpx } = f.app.domains;
    await gpx.create(phaseAData());
    launch(f, "Layers"); await settle();
    disclosure(f, "Tracks").click();
    disclosure(f, "Track A").click();
    close(f); await settle();
    await f.app.unuse(plugin);
    await f.app.use(plugin);
    launch(f, "Layers"); await settle();
    expect(expanded(f, "Tracks")).toBe(false);
    expect(expanded(f, "Track A")).toBe(false);
  });
});

describe("Phase B update edge cases", () => {
  it("projects replacement names and coordinates without rebuilding unchanged collections", async () => {
    const f = await fixture(["tilia-gpx-ui", "tilia-layers"]), gpx = f.app.domains.gpx;
    const entry = await gpx.create({ name: "Before", tracks: [{ name: "Old track", segments: [{ points: [] }] }], routes: [{ name: "Old route", points: [{ ...p(1), name: "Old point" }] }], waypoints: [{ ...p(2), name: "Old waypoint" }] });
    byClass(f.map.container, "tilia-control-button").find((n) => n.attributes["aria-label"] === "Layers").click(); await settle();
    const tree = byClass(f.map.container, "tilia-gpx-tree")[0], names = byClass(tree, "tilia-gpx-node"), toggle = byClass(tree, "tilia-gpx-category-visible")[0];
    await gpx.replaceData(entry.id, { name: "After", tracks: [{ segments: [{ points: [p(3)] }] }], routes: [{ points: [p(4)] }], waypoints: [p(5)] }, { expectedRevision: 1 }); await settle();
    expect(byClass(f.map.container, "tilia-gpx-tree")[0]).toBe(tree);
    expect(byClass(tree, "tilia-gpx-node")).toEqual(names);
    expect(names.map((n) => n.textContent)).toEqual(["Waypoint #1", "Route #1", "Point #1", "Track #1", "Segment #1 (1 points)"]);
    expect(toggle.attributes["aria-label"]).toBe("After waypoints");
    names[0].click(); await settle(); expect(f.app.selection.getCurrent().ref).toMatchObject({ kind: "waypoint", revision: 2 });
    changeCheckbox(toggle, false); await settle(); expect(gpx.get(entry.id).snapshot.preferences.waypointsVisible).toBe(false);
  });
  it("retains active checkbox focusability while pending, rejects duplicate commands and releases controls on disposal", async () => {
    let release, admissions = 0;
    const gate = new Promise((resolve) => { release = resolve; });
    const f = await fixture(["tilia-gpx-ui", "tilia-layers"], {}, null, null, () => { admissions++; return gate; });
    const entry = await f.app.domains.gpx.create(phaseAData());
    byClass(f.map.container, "tilia-control-button").find((n) => n.attributes["aria-label"] === "Layers").click(); await settle();
    const [active, other] = byClass(f.map.container, "tilia-gpx-track-visible"); active.focus();
    changeCheckbox(active, false); await settle();
    expect(active.disabled).not.toBe(true); expect(other.disabled).toBe(true); expect(f.doc.activeElement).toBe(active);
    changeCheckbox(active, true); await settle(); expect(admissions).toBe(1); expect(active.checked).toBe(true);
    release(); await settle(); expect(active.checked).toBe(false); expect(other.disabled).toBe(false);
    expect(f.app.domains.gpx.get(entry.id).revision).toBe(2);
    await f.app.unuse("tilia-gpx-ui"); await settle(); changeCheckbox(active, true); await settle();
    expect(admissions).toBe(1); expect(f.app.domains.gpx.get(entry.id).revision).toBe(2);
  });
  it("cycles the built-in palette across entries and keeps allocations local to the app", async () => {
    const first = await fixture(["tilia-gpx-renderer"]), second = await fixture(["tilia-gpx-renderer"]);
    const gpx = first.app.domains.gpx;
    const data = { tracks: [{ segments: [{ points: [p(1), p(2)] }] }] };
    const firstEntry = await gpx.create(data);
    const explicit = await gpx.create({ data, preferences: { stylePresetId: "forest" } });
    await gpx.setStylePreset(explicit.id, "default", { expectedRevision: 1 });
    await first.app.entries.remove(firstEntry.id);
    await gpx.replaceData(explicit.id, { ...data, name: "Renamed" }, { expectedRevision: 2 });
    await first.app.entries.setVisible(explicit.id, false);
    await first.app.entries.setVisible(explicit.id, true);
    for (let i = 2; i <= TRACK_STYLE_PRESETS.length; i++) await gpx.create(data);
    await second.app.domains.gpx.create(data);
    await settle();
    const colors = (f) => [...f.map.layers].filter(layer => layer instanceof Polyline).map(layer => layer.options.color);
    const palette = TRACK_STYLE_PRESETS.map(preset => preset.color);
    expect(colors(first)).toEqual([...palette.slice(1), palette[0]]);
    expect(colors(second)).toEqual([palette[0]]);
  });
});

const routeVisibilityData = () => ({ name: "routes.gpx", tracks: [{ segments: [{ points: [p(1), p(2)] }] }], routes: [
  { name: "Route A", points: [p(10), p(11)] }, { name: "Route B", points: [p(20)] }, { name: "Empty route", points: [] },
], waypoints: [p(30)] });
describe("Issue 55 per-route visibility", () => {
  it("updates and returns revisioned domain views, emits changes only for stored preference changes and preserves track contracts", async () => {
    const f = await fixture(), gpx = f.app.domains.gpx, entry = await gpx.create(routeVisibilityData());
    const events = []; f.app.entries.subscribe((event) => events.push(event), { emitCurrent: false });
    const hidden = await gpx.setRouteVisibility(entry.id, { routeIndex: 0, visible: false }, { expectedRevision: 1 });
    expect(hidden).toEqual(gpx.get(entry.id)); expect(hidden.revision).toBe(2); expect(hidden.snapshot.preferences.routeVisibility).toEqual({ 0: false });
    const count = events.length; expect(count).toBe(1); expect(events[0].change.type).toBe("set-route-visibility");
    expect(await gpx.setRouteVisibility(entry.id, { routeIndex: 0, visible: false }, { expectedRevision: 2 })).toEqual(hidden);
    expect(events).toHaveLength(count);
    const shown = await gpx.setRouteVisibility(entry.id, { routeIndex: 0, visible: true }, { expectedRevision: 2 }); expect(shown.revision).toBe(3);
    const track = await gpx.setTrackVisibility(entry.id, { trackIndex: 0, visible: false }, { expectedRevision: 3 });
    expect(track.snapshot.preferences).toMatchObject({ trackVisibility: { 0: false }, routeVisibility: { 0: true } });
    expect(await gpx.setTrackVisibility(entry.id, { trackIndex: 0, visible: false }, { expectedRevision: 4 })).toEqual(track);
    await expect(gpx.setRouteVisibility(entry.id, { routeIndex: 0, visible: false }, { expectedRevision: 1 })).rejects.toMatchObject({ code: "ENTRY_STALE_REVISION" });
    await expect(gpx.setRouteVisibility("missing", { routeIndex: 0, visible: false }, { expectedRevision: 1 })).rejects.toMatchObject({ code: "ENTRY_NOT_FOUND" });
    const image = await photo(f);
    await expect(gpx.setRouteVisibility(image.id, { routeIndex: 0, visible: false }, { expectedRevision: 1 })).rejects.toMatchObject({ code: "ENTRY_DOMAIN_MISMATCH" });
  });
  it.each([
    { routeIndex: -1, visible: false }, { routeIndex: 3, visible: false }, { routeIndex: 0.5, visible: false },
    { routeIndex: "0", visible: false }, { routeIndex: null, visible: false }, { visible: false },
    { routeIndex: NaN, visible: false }, { routeIndex: Infinity, visible: false },
    { routeIndex: 0, visible: "false" }, { routeIndex: 0, visible: null }, { routeIndex: 0, visible: 0 }, { routeIndex: 0 },
  ])("rejects invalid mutation %j without changing state", async (value) => {
    const f = await fixture(), gpx = f.app.domains.gpx, entry = await gpx.create(routeVisibilityData()), before = gpx.get(entry.id);
    await expect(gpx.setRouteVisibility(entry.id, value, { expectedRevision: 1 })).rejects.toMatchObject({ code: "SEMANTIC_INPUT_INVALID" });
    expect(gpx.get(entry.id)).toEqual(before); expect(gpx.get(entry.id).snapshot).toBe(before.snapshot);
  });
  it("hides complete multi/single/empty routes, composes category/entry gates and preserves colors across rebuilds", async () => {
    const f = await fixture(["tilia-gpx-renderer"]), gpx = f.app.domains.gpx, entry = await gpx.create(routeVisibilityData()); await settle();
    const lines = () => [...f.map.layers].filter((l) => l instanceof Polyline);
    const routeMarkers = () => [...f.map.layers].filter((l) => l instanceof Marker && l.options.icon?.options.className === "tilia-route-point-marker");
    const colors = () => routeMarkers().map((m) => [m.options.icon.options.html, m.options.icon.options.routeColor]);
    expect(lines()).toHaveLength(2); expect(colors()).toEqual([["1", "#0099cc"], ["2", "#0099cc"], ["1", "#0099cc"]]);
    const oldMarker = routeMarkers()[0];
    const hide = async (index, visible) => { await gpx.setRouteVisibility(entry.id, { routeIndex: index, visible }, { expectedRevision: gpx.get(entry.id).revision }); await settle(); };
    await hide(0, false); expect(lines()).toHaveLength(1); expect(colors()).toEqual([["1", "#0099cc"]]);
    expect([...f.map.layers].filter((l) => l instanceof Marker && l.options.icon?.options.className === "tilia-waypoint-pin")).toHaveLength(1);
    oldMarker.fire("click"); await settle(); expect(f.app.selection.getCurrent()).toBeNull();
    const hiddenPresentation = f.context.presentation.resolve(entry.id, { kind: "route", routeIndex: 0, revision: 2 });
    expect(hiddenPresentation.anchor).toBeNull(); expect(hiddenPresentation.highlightDescriptor).toBeNull();
    await hide(1, false); expect(routeMarkers()).toHaveLength(0); await hide(2, false); expect(lines()).toHaveLength(1);
    await gpx.setCategoryVisibility(entry.id, { category: "routes", visible: false }, { expectedRevision: gpx.get(entry.id).revision });
    await gpx.setCategoryVisibility(entry.id, { category: "routes", visible: true }, { expectedRevision: gpx.get(entry.id).revision }); await settle(); expect(routeMarkers()).toHaveLength(0);
    await f.app.entries.setVisible(entry.id, false); await f.app.entries.setVisible(entry.id, true); await settle(); expect(routeMarkers()).toHaveLength(0);
    await hide(0, true); await hide(1, true); expect(colors()).toEqual([["1", "#0099cc"], ["2", "#0099cc"], ["1", "#0099cc"]]);
    await gpx.setStylePreset(entry.id, "forest", { expectedRevision: gpx.get(entry.id).revision }); await settle();
    expect(colors().map(([, color]) => color)).toEqual(["#2a9d8f", "#2a9d8f", "#2a9d8f"]);
    await hide(0, false); expect(colors()).toEqual([["1", "#2a9d8f"]]);
    await gpx.replaceData(entry.id, routeVisibilityData(), { expectedRevision: gpx.get(entry.id).revision }); await settle(); expect(colors()).toEqual([["1", "#2a9d8f"]]);
    await f.app.entries.remove(entry.id); await settle(); expect(f.ownedLayers()).toHaveLength(0);
  });
  it.each([{ kind: "route", routeIndex: 0 }, { kind: "route-point", routeIndex: 0, pointIndex: 0 }])("UI hide clears selected %j while public APIs retain it", async (target) => {
    const f = await fixture(phaseAPlugins), gpx = f.app.domains.gpx, entry = await gpx.create(routeVisibilityData()); await settle(); launch(f, "Layers"); await settle();
    await selectIn(f, entry, target); await settle();
    await gpx.setRouteVisibility(entry.id, { routeIndex: 0, visible: false }, { expectedRevision: 1 }); await settle();
    expect(f.app.selection.getCurrent().ref).toMatchObject({ ...target, revision: 2 }); expect(popupIn(f)).toBeUndefined();
    await gpx.setRouteVisibility(entry.id, { routeIndex: 0, visible: true }, { expectedRevision: 2 }); await settle(); expect(popupIn(f)).toBeDefined();
    const requests = vi.fn(); f.app.selection.subscribeRequests(requests);
    changeCheckbox(byClass(f.map.container, "tilia-gpx-route-visible")[0], false); await settle();
    expect(f.app.selection.getCurrent()).toBeNull(); expect(popupIn(f)).toBeUndefined(); expect(crosshairsIn(f)).toHaveLength(0);
    expect(requests).not.toHaveBeenCalled(); expect(f.map.panTo).not.toHaveBeenCalled(); expect(f.map.fitBounds).not.toHaveBeenCalled();
  });
  it("late checkbox completion preserves a newer unrelated route selection and closed popup intent", async () => {
    let release; const gate = new Promise((resolve) => { release = resolve; });
    const f = await fixture(phaseAPlugins, {}, null, null, () => gate), entry = await f.app.domains.gpx.create(routeVisibilityData()); await settle(); launch(f, "Layers"); await settle();
    await selectIn(f, entry, { kind: "route", routeIndex: 0 }); await settle();
    changeCheckbox(byClass(f.map.container, "tilia-gpx-route-visible")[0], false); await settle();
    await selectIn(f, entry, { kind: "route-point", routeIndex: 1, pointIndex: 0 }); await settle(); popupIn(f).remove();
    release(); await settle(); expect(f.app.selection.getCurrent().ref).toMatchObject({ kind: "route-point", routeIndex: 1 }); expect(popupIn(f)).toBeUndefined();
  });
  it("a failed route checkbox restores state and disposed listeners cannot mutate after tree replacement or plugin shutdown", async () => {
    let reject = true;
    const f = await fixture(phaseAPlugins, {}, null, null, () => { if (reject) throw new Error("rejected"); });
    const gpx = f.app.domains.gpx, entry = await gpx.create(routeVisibilityData()); await settle(); launch(f, "Layers"); await settle();
    const toggle = byClass(f.map.container, "tilia-gpx-route-visible")[0];
    const selected = await selectIn(f, entry, { kind: "route", routeIndex: 0 }); await settle();
    changeCheckbox(toggle, false); await settle(); expect(toggle.checked).toBe(true); expect(f.app.selection.getCurrent()).toBe(selected); expect(popupIn(f)).toBeDefined();
    reject = false; await gpx.replaceData(entry.id, { routes: [{ points: [] }] }, { expectedRevision: 1 }); await settle();
    changeCheckbox(toggle, false); await settle(); expect(gpx.get(entry.id).revision).toBe(2);
    const latest = byClass(f.map.container, "tilia-gpx-route-visible")[0]; await f.app.unuse("tilia-gpx-ui"); await settle();
    changeCheckbox(latest, false); await settle(); expect(gpx.get(entry.id).revision).toBe(2);
  });
  it("ignores no-op hides and hides beneath an already hidden category; clears document only when its last visible logical route is hidden", async () => {
    const f = await fixture(phaseAPlugins), gpx = f.app.domains.gpx, entry = await gpx.create({ routes: [{ points: [] }, { points: [] }] }); await settle(); launch(f, "Layers"); await settle();
    await selectIn(f, entry, { kind: "document" }); await settle();
    const [a, b] = byClass(f.map.container, "tilia-gpx-route-visible"); changeCheckbox(a, false); await settle(); expect(f.app.selection.getCurrent().ref.kind).toBe("document");
    changeCheckbox(b, false); await settle(); expect(f.app.selection.getCurrent()).toBeNull();
    await selectIn(f, entry, { kind: "route", routeIndex: 0 }); await settle(); changeCheckbox(a, false); await settle(); expect(f.app.selection.getCurrent().ref.routeIndex).toBe(0);
    await gpx.setRouteVisibility(entry.id, { routeIndex: 0, visible: true }, { expectedRevision: gpx.get(entry.id).revision });
    await gpx.setCategoryVisibility(entry.id, { category: "routes", visible: false }, { expectedRevision: gpx.get(entry.id).revision }); await settle();
    changeCheckbox(a, false); await settle(); expect(f.app.selection.getCurrent().ref.routeIndex).toBe(0);
  });
});
