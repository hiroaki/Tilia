import { fixture, p, photo, phaseAPlugins, phaseAData, pointTarget, popupIn, crosshairsIn, selectIn, launch, changeCheckbox } from "./helpers/gpx-photo-fixture.js";
import { TRACK_STYLE_PRESETS } from "../src/map/track-style-presets.js";
import { describe, expect, it, vi } from "vitest";
import { byClass, settle } from "./helpers/scoped-dom.js";
import { Polyline, Marker } from "leaflet";
import * as gpxQueries from "../src/gpx/queries.js";
import layersPlugin from "../src/plugins/ui/layers-control.js";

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
