import { fixture, p, evidence, photo, phaseAPlugins, phaseAData, pointTarget, popupIn, crosshairsIn, selectIn, launch, changeCheckbox } from "./helpers/gpx-photo-fixture.js";
import { describe, expect, it, vi } from "vitest";
import { byClass, settle } from "./helpers/scoped-dom.js";
import { Polyline, Marker, Popup } from "leaflet";
import { gpxQueryServiceKey } from "../src/plugins/contracts/gpx-query.js";
import { cloneAndFreezePlainData } from "../src/domains/immutable.js";
import { gpxDomainKey } from "../src/domains/keys.js";
import { clearSelectionHiddenByGpxCheckbox } from "../src/gpx/visibility.js";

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
