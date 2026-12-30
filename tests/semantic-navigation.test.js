import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("leaflet", () => import("./helpers/leaflet-ui.js"));
import { uiFixture, byClass, settle } from "./helpers/production-ui.js";
import { gpxDomainKey } from "../src/domains/keys.js";

let f;
afterEach(async () => { await f?.close(); f = null; });
const data = () => ({
  name: "bounds.gpx",
  tracks: [
    { name: "A", segments: [
      { points: [{ lat: 1, lon: 10 }, { lat: 2, lon: 20 }] },
      { points: [{ lat: 3, lon: 30 }] },
    ] },
    { name: "B", segments: [{ points: [{ lat: 4, lon: 40 }] }] },
  ],
  routes: [{ name: "R", points: [{ lat: 5, lon: 50 }, { lat: 6, lon: 60 }] }],
  waypoints: [{ name: "W", lat: 7, lon: 70 }],
});
const fitOptions = { padding: [20, 20], maxZoom: 18 };
const createPhoto = (coordinate = { lat: 35, lon: 135 }) => f.app.domains.photo.create({
  data: { name: "photo.jpg", coordinate, capturedAt: 0 }, blob: new Blob(["photo"]),
});

describe("Phase 4I explicit semantic navigation", () => {
  it("fits document/track/segment/route extents when hidden and without a renderer", async () => {
    f = await uiFixture(["tilia-gpx-ui", "tilia-layers"]);
    const entry = await f.app.domains.gpx.create(data());
    await f.app.entries.setVisible(entry.id, false);
    await f.app.domains.gpx.setCategoryVisibility(entry.id, { category: "tracks", visible: false }, { expectedRevision: 1 });
    f.click("Layers"); await settle();
    const buttons = byClass(f.map.container, "tilia-gpx-fit");
    const bounds = [
      [[1, 10], [7, 70]], [[7, 70], [7, 70]], [[5, 50], [6, 60]], [[5, 50], [5, 50]], [[6, 60], [6, 60]],
      [[1, 10], [3, 30]], [[1, 10], [2, 20]],
      [[3, 30], [3, 30]], [[4, 40], [4, 40]], [[4, 40], [4, 40]],
    ];
    expect(buttons).toHaveLength(bounds.length);
    for (let index = 0; index < buttons.length; index++) {
      buttons[index].click(); await settle();
      expect(f.map.fitBounds).toHaveBeenLastCalledWith(bounds[index], fitOptions);
    }
    expect(f.app.entries.get(entry.id).visible).toBe(false);
    expect(f.app.domains.gpx.get(entry.id).snapshot.preferences.tracksVisible).toBe(false);
    expect(f.app.hasPlugin("tilia-gpx-renderer")).toBe(false);
    expect(f.app.selection.getCurrent()).toBeNull();
    byClass(byClass(f.map.container, "tilia-gpx-track")[0], "tilia-gpx-node")[0].click();
    await settle(); expect(f.map.panTo).not.toHaveBeenCalled();
    const selected = f.app.selection.getCurrent();
    const requests = vi.fn();
    f.app.selection.subscribeRequests(requests);
    const names = [
      ...byClass(f.map.container, "tilia-layer-name"),
      ...byClass(f.map.container, "tilia-gpx-node"),
    ];
    expect(names).toHaveLength(bounds.length);
    f.map.fitBounds.mockClear();
    for (const name of names) name.dispatchEvent(new Event("dblclick", { cancelable: true }));
    await settle();
    expect(f.map.fitBounds).not.toHaveBeenCalled();
    expect(f.map.panTo).not.toHaveBeenCalled();
    expect(requests).not.toHaveBeenCalled();
    expect(f.app.selection.getCurrent()).toBe(selected);
  });

  it.each(["hidden without a renderer", "with drawing suppressed"])("fits individual GPX points %s without affecting selection", async (mode) => {
    const suppressed = mode === "with drawing suppressed";
    f = await uiFixture(["tilia-gpx-ui", "tilia-layers", ...(suppressed ? ["tilia-gpx-renderer"] : [])]);
    const entry = await f.app.domains.gpx.create(data());
    if (suppressed) {
      await settle();
      const point = { kind: "waypoint", waypointIndex: 0, revision: 1 };
      expect(f.context.presentation.resolve(entry.id, point)).not.toBeNull();
      const scope = f.context.scope.child();
      const lease = f.context.rendering.suppress({ entryId: entry.id, domain: gpxDomainKey, target: { kind: "document" }, expectedRevision: 1, scope });
      await lease.applied;
      expect(f.context.presentation.resolve(entry.id, point)).toBeNull();
    } else {
      await f.app.entries.setVisible(entry.id, false);
      expect(f.app.hasPlugin("tilia-gpx-renderer")).toBe(false);
    }

    f.click("Layers"); await settle();
    const point = byClass(f.map.container, "tilia-gpx-node").find(n => n.textContent === "Point #2");
    const fit = (label) => byClass(f.map.container, "tilia-gpx-fit").find(node => node.attributes["aria-label"] === label);
    const waypointFit = fit("Fit W"), routePointFit = fit("Fit Point #2");
    expect(waypointFit.disabled).toBe(false);
    expect(routePointFit.disabled).toBe(false);
    waypointFit.click();
    expect(f.map.fitBounds).toHaveBeenLastCalledWith([[7, 70], [7, 70]], fitOptions);
    expect(f.app.selection.getCurrent()).toBeNull();

    point.click(); await settle();
    const selected = f.app.selection.getCurrent();
    expect(selected).toMatchObject({ entryId: entry.id, ref: { kind: "route-point", routeIndex: 0, pointIndex: 1, revision: 1 } });
    const requests = vi.fn();
    f.app.selection.subscribeRequests(requests);
    routePointFit.click();
    expect(f.map.fitBounds).toHaveBeenLastCalledWith([[6, 60], [6, 60]], fitOptions);
    waypointFit.click();
    expect(f.map.fitBounds).toHaveBeenLastCalledWith([[7, 70], [7, 70]], fitOptions);
    expect(f.app.selection.getCurrent()).toBe(selected);
    expect(requests).not.toHaveBeenCalled();
    expect(f.map.panTo).not.toHaveBeenCalled();
  });

  it("disables empty extents and ignores withdrawn structural controls after replacement", async () => {
    f = await uiFixture(["tilia-gpx-ui", "tilia-layers"]);
    const entry = await f.app.domains.gpx.create(data()); f.click("Layers"); await settle();
    const oldFit = byClass(f.map.container, "tilia-gpx-fit").find(node => node.attributes["aria-label"] === "Fit W");
    const changed = data();
    changed.waypoints[0].lat = NaN;
    await expect(f.app.domains.gpx.replaceData(entry.id, changed, { expectedRevision: 1 })).rejects.toThrow();
    changed.waypoints[0].lat = 8;
    await f.app.domains.gpx.replaceData(entry.id, changed, { expectedRevision: 1 }); await settle();
    oldFit.click();
    expect(f.map.fitBounds).toHaveBeenLastCalledWith([[8, 70], [8, 70]], fitOptions);
    f.map.fitBounds.mockClear();
    await f.app.domains.gpx.replaceData(entry.id, { name: "empty" }, { expectedRevision: 2 }); await settle();
    const fit = byClass(f.map.container, "tilia-gpx-fit");
    expect(fit).toHaveLength(1); expect(fit[0].disabled).toBe(true);
    oldFit.click(); fit[0].click(); await settle();
    await f.app.entries.remove(entry.id);
    fit[0].click(); await settle();
    expect(f.map.fitBounds).not.toHaveBeenCalled();
  });

  it("Photo Fit and name selection have separate effects and only click requests selection", async () => {
    f = await uiFixture(["tilia-photo-ui", "tilia-layers"]);
    const other = await createPhoto({ lat: 1, lon: 2 }), entry = await createPhoto();
    await f.app.entries.setVisible(entry.id, false);
    await f.app.selection.request(f.app.domains.photo.selection.createCandidate(other.id));
    f.click("Layers"); await settle();
    byClass(f.map.container, "tilia-photo-fit")[1].click(); await settle();
    expect(f.map.fitBounds).toHaveBeenCalledWith([[35, 135], [35, 135]], fitOptions);
    expect(f.app.selection.getCurrent().entryId).toBe(other.id);
    expect(byClass(f.map.container, "tilia-photo-reveal")).toHaveLength(0);
    byClass(f.map.container, "tilia-layer-name")[1].click(); await settle();
    expect(f.app.selection.getCurrent()).toMatchObject({ entryId: entry.id, ref: { kind: "photo" } });
    expect(f.map.panTo).not.toHaveBeenCalled();
    expect(f.app.entries.get(entry.id).visible).toBe(false);
    expect(f.app.hasPlugin("tilia-photo-renderer")).toBe(false);
    const selected = f.app.selection.getCurrent();
    const requests = vi.fn();
    f.app.selection.subscribeRequests(requests);
    byClass(f.map.container, "tilia-layer-name")[1].dispatchEvent(new Event("dblclick", { cancelable: true })); await settle();
    expect(f.map.panTo).not.toHaveBeenCalled();
    expect(requests).not.toHaveBeenCalled();
    expect(f.app.selection.getCurrent()).toBe(selected);
  });

  it("fits saved inferred Photo coordinates after the source GPX is removed", async () => {
    f = await uiFixture(["tilia-photo-ui", "tilia-gpx-domain", "tilia-layers"]);
    const track = await f.app.domains.gpx.create({ name: "timeline", tracks: [{ segments: [{ points: [
      { lat: 0, lon: 20, timestamp: 0 }, { lat: 10, lon: 40, timestamp: 10_000 },
    ] }] }] });
    const entry = await f.app.domains.photo.create({ data: { name: "inferred", coordinate: null, capturedAt: 5000 },
      preferences: { requestedTimeMode: "local" }, blob: new Blob(["photo"]) });
    expect(f.app.domains.photo.get(entry.id).snapshot.derived.inferredLocation).toEqual({ lat: 5, lon: 30 });
    await f.app.entries.remove(track.id); f.click("Layers"); await settle();
    byClass(f.map.container, "tilia-photo-fit")[0].click(); await settle();
    expect(f.map.fitBounds).toHaveBeenCalledWith([[5, 30], [5, 30]], fitOptions);
    expect(f.app.selection.getCurrent()).toBeNull();
    expect(f.map.panTo).not.toHaveBeenCalled();
  });

  it("Photo without coordinates remains selectable without camera effects", async () => {
    f = await uiFixture(["tilia-photo-ui", "tilia-layers"]);
    const entry = await createPhoto(null); f.click("Layers"); await settle();
    expect(byClass(f.map.container, "tilia-photo-fit")[0].disabled).toBe(true);
    expect(byClass(f.map.container, "tilia-photo-reveal")).toHaveLength(0);
    byClass(f.map.container, "tilia-layer-name")[0].click(); await settle();
    expect(f.app.selection.getCurrent().entryId).toBe(entry.id);
    expect(f.map.panTo).not.toHaveBeenCalled(); expect(f.map.fitBounds).not.toHaveBeenCalled();
  });
});
