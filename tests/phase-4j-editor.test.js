import { afterEach, expect, it, vi } from "vitest";
vi.mock("leaflet", async () => ({ ...await import("./helpers/leaflet-ui.js"), LatLng: class { constructor(lat,lng) { this.lat=lat; this.lng=lng; } } }));
vi.mock("../plugins/x-track-editor/vendor/leaflet-partially-editable-polyline.js", async () => {
  const { Layer } = await import("./helpers/leaflet-ui.js");
  return { PartiallyEditablePolyline: class extends Layer {
    startEditing() { this.editing=true; this.fire("editingstart",{index:0}); return this; }
    endEditing() { if(this.editing) { this.editing=false; this.fire("editingend"); } return this; }
    disableEditing() { return this.endEditing(); }
    getEditablePointRange() { return {startIndex:0,endIndex:this.point.length-1}; }
  } };
});
import { uiFixture, byClass, settle } from "./helpers/production-ui.js";
import { builtinPluginCatalog } from "../src/builtins.js";
import gpxPlugin from "../src/plugins/domains/gpx.js";
import { Layer } from "./helpers/leaflet-ui.js";
import { gpxDomainKey } from "../src/domains/keys.js";
let f, release;
let expectedDestroyFailure = false;
afterEach(async()=>{ release?.(); release=null; if (expectedDestroyFailure) { await expect(f.app.destroy()).rejects.toMatchObject({ code: "APP_CLEANUP_FAILED" }); vi.unstubAllGlobals(); expectedDestroyFailure = false; } else await f?.close(); f=null; });
const source = { name:"initial.gpx", tracks:[{segments:[{points:[{lat:1,lon:2,elevation:0},{lat:3,lon:4}]}]}], routes:[{points:[{lat:5,lon:6}]}], waypoints:[{lat:7,lon:8}] };
const action = label => byClass(f.map.container,"tilia-track-editor-action").find(button=>(button.attributes["aria-label"] ?? button.textContent)===label).click();
async function start(options = {}, plugins = []) {
  f=await uiFixture(["x-track-editor", ...plugins],options);
  f.map.latLngToContainerPoint=value=>({x:value.lng??value[1],y:value.lat??value[0]});
  f.map.dragging={enabled:()=>true,enable(){},disable(){}};
  const entry=await f.app.domains.gpx.create(source); f.click("Track editor"); await settle(); action("Start Edit"); await settle();
  byClass(f.map.container, "tilia-track-editor-tab").find(button => button.textContent === "Tracks").click();
  return entry;
}
const draftLayer=()=>[...f.map.layers].find(layer=>layer.options.className==="tilia-track-editor-draft");
it("keeps detached edits/history and full Save Copy after source mutation/deletion; cancel never recreates the source",async()=>{
  const entry=await start(); const initial=f.app.domains.gpx.getDocument(entry.id).document; const old=draftLayer(); old.startEditing(); old.fire("pointchange",{index:0,latlng:{lat:9,lng:10}}); await settle();
  await f.app.domains.gpx.replaceData(entry.id,{...source,name:"external",metadata:{name:"Replacement"},routes:[],waypoints:[]},{expectedRevision:1}); await f.app.entries.remove(entry.id); await settle();
  action("Undo"); await settle(); action("Redo"); await settle(); action("Save Copy"); await settle();
  const saved=f.app.entries.list(); expect(saved).toHaveLength(1); expect(saved[0].id).not.toBe(entry.id);
  const document=f.app.domains.gpx.getDocument(saved[0].id).document; expect(document.name).toBe("initial (edited).gpx");
  expect(document.tracks[0].segments[0].points[0]).toMatchObject({lat:9,lon:10,elevation:0}); expect(document.routes).toEqual(initial.routes); expect(document.waypoints).toEqual(initial.waypoints);
  expect(document.metadata).toEqual(initial.metadata);
  action("Start Edit"); await settle(); await f.app.entries.remove(saved[0].id); action("Cancel"); await settle();
  expect(f.app.entries.list()).toEqual([]); expect(f.context.rendering.getSuppressionSnapshot()).toEqual([]);
  old.fire("pointchange",{index:0,latlng:{lat:11,lng:12}}); expect(f.app.entries.list()).toEqual([]);
});
it("retains draft after failed create, then uses caller cancellation as the precommit Save barrier",async()=>{
  let fail=true, held=false;
  const builtins=builtinPluginCatalog.map(item=>item.id!=="tilia-gpx-domain"?item:{...item,load:async()=>({default:{...gpxPlugin,setup(context){gpxPlugin.setup({...context,domains:{...context.domains,provide(key,provider){context.domains.provide(key,{...provider,async prepareCreate(input){
    if(input.value.name.includes("edited")) { if(fail) throw new Error("save rejected"); if(held) await new Promise(resolve=>release=resolve); }
    return provider.prepareCreate(input);
  }});}}});}}})});
  const entry = await start({ builtins });
  const gpx = f.app.domains.gpx;
  const original = gpx.getDocument(entry.id).document;
  f.map.getCenter = () => ({ lat: 13, lng: 14 });
  byClass(f.map.container, "tilia-track-editor-tab").find(button => button.textContent === "Routes").click();
  action("Add Point");
  action("Save Copy");
  await settle();
  expect(draftLayer()).toBeDefined();
  expect(f.app.entries.list()).toHaveLength(1);

  fail = false;
  held = true;
  action("Save Copy");
  await settle();
  expect(release).toBeTypeOf("function");
  action("Cancel");
  await settle();
  release();
  await settle();
  expect(f.app.entries.list().map(({ id }) => id)).toEqual([entry.id]);
  expect(gpx.getDocument(entry.id).document).toEqual(original);
  expect(draftLayer()).toBeUndefined();
  expect(f.context.rendering.getSuppressionSnapshot()).toEqual([]);
});
it("prevents duplicate saves and retains the full draft and history for retry after failure", async () => {
  const attempts = [];
  const customDomain = {
    ...gpxPlugin,
    setup(context) {
      gpxPlugin.setup({
        ...context,
        domains: {
          ...context.domains,
          provide(key, provider) {
            context.domains.provide(key, {
              ...provider,
              async prepareCreate(input) {
                if (input.value.name.includes("edited")) {
                  attempts.push(input.value);
                  if (attempts.length === 1) throw new Error("save rejected");
                }
                return provider.prepareCreate(input);
              },
            });
          },
        },
      });
    },
  };
  const builtins = builtinPluginCatalog.map(item => item.id === gpxPlugin.id
    ? { ...item, load: async () => ({ default: customDomain }) }
    : item);
  const entry = await start({ builtins }, ["tilia-gpx-renderer"]);
  const gpx = f.app.domains.gpx;
  const original = gpx.getDocument(entry.id).document;
  const tab = name => byClass(f.map.container, "tilia-track-editor-tab").find(button => button.textContent === name).click();
  f.map.getCenter = () => ({ lat: 13, lng: 14 });
  tab("Routes");
  action("Add Point");
  tab("Waypoints");
  action("Add Waypoint");
  tab("Tracks");
  const expected = structuredClone(original);
  expected.name = "initial (edited).gpx";
  expected.routes[0].points.push({ lat: 13, lon: 14, name: "Route Point #2", elevation: null, timestamp: null });
  expected.waypoints.push({ lat: 13, lon: 14, name: "Waypoint #2", elevation: null, timestamp: null });
  const layer = draftLayer();
  layer.startEditing();
  layer.fire("pointchange", { index: 0, latlng: { lat: 9, lng: 10 } });
  await settle();
  action("Undo");
  await settle();

  tab("Waypoints");
  action("Save Copy");
  action("Save Copy");
  await settle();
  expect(attempts).toHaveLength(1);
  expect(attempts[0]).toEqual(expected);
  expect(f.app.entries.list()).toHaveLength(1);
  expect(f.context.rendering.getSuppressionSnapshot()).toMatchObject([{ entryId: entry.id, ref: { kind: "document" } }]);
  expect(draftLayer()).toBeDefined();

  for (const label of ["Undo", "Undo", "Redo", "Redo", "Redo"]) {
    action(label);
    await settle();
  }
  action("Save Copy");
  await settle();
  expect(attempts).toHaveLength(2);
  const saved = f.app.entries.list().find(candidate => candidate.id !== entry.id);
  Object.assign(expected.tracks[0].segments[0].points[0], { lat: 9, lon: 10 });
  expect(attempts[1]).toEqual(expected);
  expect(gpx.getDocument(saved.id).document).toEqual(expected);
  expect(gpx.getDocument(entry.id).document).toEqual(original);
  await vi.waitFor(() => expect(f.context.rendering.getSuppressionSnapshot()).toEqual([]));
});

it("aborts start before adding any draft layer when source withdrawal fails", async () => {
  f = await uiFixture(["tilia-gpx-renderer", "x-track-editor"]);
  await f.app.domains.gpx.create(source);
  await settle();
  const original = [...f.map.layers].find(layer => Array.isArray(layer.point));
  const remove = vi.spyOn(original, "remove").mockImplementation(() => { throw new Error("source withdrawal failed"); });
  const add = vi.spyOn(Layer.prototype, "addTo");
  try {
    f.click("Track editor");
    action("Start Edit");
    await settle();
    expect(add).not.toHaveBeenCalled();
    expect(draftLayer()).toBeUndefined();
    await vi.waitFor(() => expect(f.context.rendering.getSuppressionSnapshot()).toEqual([]));
    expect(f.app.entries.list()).toHaveLength(1);
  } finally {
    remove.mockRestore();
    add.mockRestore();
    await f.foundations.rendering.retryCleanup();
  }
});

it("keeps photo interpolation on registered GPX values while the draft is edited", async () => {
  f = await uiFixture(["x-track-editor", "tilia-photo-domain"]);
  const { gpx, photo } = f.app.domains;
  const points = [{ lat: 1, lon: 2, timestamp: 1_000 }, { lat: 3, lon: 4, timestamp: 3_000 }];
  const entry = await gpx.create({ tracks: [{ segments: [{ points }] }] });
  f.click("Track editor"); action("Start Edit"); await settle();
  byClass(f.map.container, "tilia-track-editor-tab").find(button => button.textContent === "Tracks").click();
  const layer = draftLayer();
  layer.startEditing();
  layer.fire("pointchange", { index: 0, latlng: { lat: 9, lng: 10 } });
  await settle();

  const image = await photo.create({ data: { capturedAt: 2_000 }, preferences: { requestedTimeMode: "local" } });
  expect(photo.get(image.id).snapshot.derived).toMatchObject({
    locationSource: "gpx-time-inference",
    inferredLocation: { lat: 2, lon: 3 },
  });
  action("Save Copy"); await settle();
  const copy = f.app.entries.list().find(candidate => candidate.id !== entry.id && candidate.id !== image.id);
  expect(gpx.getDocument(copy.id).document.tracks[0].segments[0].points[0].lat).toBe(9);
  await f.app.entries.remove(entry.id);
  const later = await photo.create({ data: { capturedAt: 2_000 }, preferences: { requestedTimeMode: "local" } });
  expect(photo.get(later.id).snapshot.derived.inferredLocation).toMatchObject({ lat: 6, lon: 7 });
});

it("saves inserted and deleted track points in order with their surviving attributes", async () => {
  const sourceEntry = await start();
  const gpx = f.app.domains.gpx;
  const original = gpx.getDocument(sourceEntry.id).document;
  const layer = draftLayer();
  layer.startEditing();
  layer.fire("pointinsert", { index: 1, latlng: { lat: 2, lng: 3 } });
  layer.fire("pointdelete", { index: 2 });
  layer.fire("pointchange", { index: 0, latlng: { lat: 1.5, lng: 2.5 } });
  await settle();
  action("Save Copy");
  await settle();

  const saved = f.app.entries.list().find(entry => entry.id !== sourceEntry.id);
  const expected = structuredClone(original);
  expected.name = "initial (edited).gpx";
  expected.tracks[0].segments[0].points = [
    { ...original.tracks[0].segments[0].points[0], lat: 1.5, lon: 2.5 },
    { lat: 2, lon: 3, elevation: null, timestamp: null },
  ];
  expect(gpx.getDocument(saved.id).document).toEqual(expected);
  expect(gpx.getDocument(sourceEntry.id).document).toEqual(original);
});

it("preserves postcommit copy when cancellation is triggered by the created callback",async()=>{
  await start(); f.context.entries.subscribe(event=>{if(event.type==="created")action("Cancel");},{emitCurrent:false});
  action("Save Copy"); await settle(); expect(f.app.entries.list()).toHaveLength(2); expect(draftLayer()).toBeUndefined();
});
it("keeps unresolved vendor child cleanup quarantined and blocks reinstall without retrying unverified records",async()=>{
  await start(); const layer=draftLayer(); const removal=vi.spyOn(layer,"remove"); const terminate=vi.spyOn(layer,"disableEditing").mockImplementation(()=>{throw new Error("vendor helper residue");});
  let failure;try { await f.app.unuse("x-track-editor"); } catch(error) { failure=error; }
  expect(failure).toMatchObject({code:"PLUGIN_TEARDOWN_FAILED"});
  expect(failure.cause.errors.map(error=>error.message)).toContain("vendor helper residue");
  expect(failure.cause.report.failures.some(record=>record.label==="vendor-edit-termination"&&record.retry==="never")).toBe(true);
  expect(removal).toHaveBeenCalledOnce();
  expect(f.app.listPlugins()).not.toContain("x-track-editor");
  await expect(f.app.use("x-track-editor")).rejects.toMatchObject({code:"PLUGIN_QUARANTINED"});
  await expect(f.app.unuse("x-track-editor")).rejects.toMatchObject({code:"PLUGIN_TEARDOWN_FAILED"}); expect(terminate).toHaveBeenCalledOnce();
  // No invented recovery: terminal/non-retry-safe residual intentionally remains.
  expectedDestroyFailure = true;
});

it("keeps the active edit and undo/redo history across mode changes, and saves in the current mode", async () => {
  const entry = await start();
  const gpx = f.app.domains.gpx;
  const layer = draftLayer();
  layer.startEditing();
  layer.fire("pointchange", { index: 0, latlng: { lat: 9, lng: 10 } });
  await settle();

  await gpx.setPresentationMode("segment");
  expect(draftLayer()).toBe(layer);
  expect(layer.editing).toBe(true);
  expect(f.context.rendering.getSuppressionSnapshot()).toMatchObject([
    { entryId: entry.id, ref: { kind: "document" } },
  ]);
  action("Undo"); await settle();
  await gpx.setPresentationMode("track");
  action("Redo"); await settle();
  await gpx.setPresentationMode("segment");
  action("Save Copy"); await settle();

  const copy = f.app.entries.list().find(candidate => candidate.id !== entry.id);
  expect(gpx.get(copy.id).snapshot.derived.presentationMode).toBe("segment");
  expect(gpx.getDocument(copy.id).document.tracks[0].segments[0].points[0]).toMatchObject({ lat: 9, lon: 10 });
  expect(gpx.getDocument(entry.id).document.tracks[0].segments[0].points[0]).toMatchObject({ lat: 1, lon: 2 });
  await vi.waitFor(() => expect(f.context.rendering.getSuppressionSnapshot()).toEqual([]));

  action("Start Edit"); await settle();
  await gpx.setPresentationMode("track");
  action("Cancel"); await settle();
  expect(draftLayer()).toBeUndefined();
  await vi.waitFor(() => expect(f.context.rendering.getSuppressionSnapshot()).toEqual([]));
  expect(gpx.get(entry.id).snapshot.derived.presentationMode).toBe("track");
});

it("restores the source after one failed withdrawal so Start Edit can be retried", async () => {
  f = await uiFixture(["tilia-gpx-renderer", "x-track-editor"]);
  f.map.panes.set("mapPane", f.map.container);
  const entry = await f.app.domains.gpx.create(source);
  await settle();
  const original = [...f.map.layers].find(layer => Array.isArray(layer.point));
  const attempts = vi.spyOn(original, "remove").mockImplementationOnce(() => { throw new Error("transient withdrawal failure"); });
  const add = vi.spyOn(Layer.prototype, "addTo");
  try {
    f.click("Track editor");
    action("Start Edit");
    await settle();
    expect(attempts).toHaveBeenCalled();
    expect(add.mock.instances.some(layer => layer.options.className === "tilia-track-editor-draft")).toBe(false);
    expect(draftLayer()).toBeUndefined();
    await vi.waitFor(() => {
      expect(f.context.rendering.getSuppressionSnapshot()).toEqual([]);
      expect(f.app.rendering.getStatus(entry.id)).toMatchObject({ state: "active", currentRevision: 1, cleanupResidualCount: 0 });
    });
    expect([...f.map.layers].some(layer => layer.point?.lat === 7)).toBe(true);

    action("Start Edit");
    await vi.waitFor(() => expect(draftLayer()).toBeDefined());
    expect(f.context.rendering.getSuppressionSnapshot()).toMatchObject([{ entryId: entry.id, ref: { kind: "document" } }]);
    action("Cancel");
    await vi.waitFor(() => {
      expect(draftLayer()).toBeUndefined();
      expect([...f.map.layers].some(layer => layer.point?.lat === 7)).toBe(true);
      expect(f.context.rendering.getSuppressionSnapshot()).toEqual([]);
    });
  } finally {
    attempts.mockRestore();
    add.mockRestore();
  }
});

it("starts editing through a pre-existing renderer build failure with no drawing residue", async () => {
  f = await uiFixture(["x-track-editor"]);
  const build = vi.fn(() => { throw new Error("renderer build failed"); });
  await f.app.use({ id: "x-failing-gpx-renderer", setup(context) {
    context.renderers.register(gpxDomainKey, { build });
  } });
  const entry = await f.app.domains.gpx.create(source);
  await settle();
  expect(f.app.rendering.getStatus(entry.id)).toMatchObject({ state: "failed", cleanupResidualCount: 0 });
  f.click("Track editor");
  action("Start Edit");
  await vi.waitFor(() => expect(draftLayer()).toBeDefined());
  action("Cancel");
  await vi.waitFor(() => expect(f.context.rendering.getSuppressionSnapshot()).toEqual([]));
  expect(build).toHaveBeenCalledOnce();
});

it("keeps the draft off the map when withdrawal fails during a held renderer retry", async () => {
  f = await uiFixture(["x-track-editor"]);
  f.map.panes.set("mapPane", f.map.container);
  let finishBuild, original;
  let buildCount = 0;
  await f.app.use({ id: "x-held-gpx-renderer", setup(context) {
    context.renderers.register(gpxDomainKey, { build(input) {
      const layer = new Layer([1, 2]);
      input.resources.own(layer, value => value.remove());
      input.map.attachLayer(layer);
      if (buildCount++ === 0) {
        original = layer;
        return {};
      }
      return new Promise(resolve => { finishBuild = () => resolve({}); });
    } });
  } });
  const entry = await f.app.domains.gpx.create(source);
  await settle();
  let retry, originalAtRetry;
  const remove = vi.spyOn(original, "remove").mockImplementationOnce(() => {
    retry = f.app.rendering.retry(entry.id);
    originalAtRetry = f.map.layers.has(original);
    throw new Error("withdrawal failed after reentrant retry");
  });
  const published = [];
  const originalAdd = Layer.prototype.addTo;
  const add = vi.spyOn(Layer.prototype, "addTo").mockImplementation(function(map) {
    if (this.options.className === "tilia-track-editor-draft") {
      published.push({ originalStillMounted: map.layers.has(original) });
    }
    return originalAdd.call(this, map);
  });
  try {
    f.click("Track editor");
    action("Start Edit");
    await settle();
    expect(originalAtRetry).toBe(true);
    expect(finishBuild).toEqual(expect.any(Function));
    expect(f.app.rendering.getStatus(entry.id)).toMatchObject({ state: "building", pendingToken: retry.pendingToken });
    expect(published).toEqual([]);
    await vi.waitFor(() => expect(f.context.rendering.getSuppressionSnapshot()).toEqual([]));
    finishBuild();
    await vi.waitFor(() => expect(f.app.rendering.getStatus(entry.id)).toMatchObject({
      state: "active", currentToken: retry.pendingToken, cleanupResidualCount: 0,
    }));
    expect(f.map.layers.has(original)).toBe(false);
    action("Start Edit");
    await vi.waitFor(() => expect(published).toEqual([{ originalStillMounted: false }]));
    action("Cancel");
    await vi.waitFor(() => expect(f.context.rendering.getSuppressionSnapshot()).toEqual([]));
  } finally {
    remove.mockRestore();
    add.mockRestore();
    finishBuild?.();
  }
});
