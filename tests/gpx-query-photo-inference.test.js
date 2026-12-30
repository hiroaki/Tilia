import { fixture, p, evidence, photo, effective } from "./helpers/gpx-photo-fixture.js";
import { describe, expect, it } from "vitest";
import { settle } from "./helpers/scoped-dom.js";
import { gpxQueryServiceKey } from "../src/plugins/contracts/gpx-query.js";
import * as gpxQueries from "../src/gpx/queries.js";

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
    const original = gpx.getElevationProfile(entry.id);
    expect(gpx.getPathProfile(entry.id)).toEqual(original);
    for (const target of [
      { kind: "document" },
      { kind: "track", trackIndex: 0 },
      { kind: "segment", trackIndex: 0, segmentIndex: 1 },
      { kind: "segment", trackIndex: 0, segmentIndex: 2 },
      { kind: "route", routeIndex: 0 },
    ]) {
      expect(gpx.getPathProfile(entry.id, { target })).toEqual(gpx.getElevationProfile(entry.id, { target }));
    }
    const profiles = original.profiles;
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
    for (const method of ["getExtent", "getDistance", "getPathProfile", "getElevationProfile"]) {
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
    for (const method of ["getExtent", "getDistance", "getPathProfile", "getElevationProfile"]) {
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
      expect(gpx.getPathProfile(entry.id, options)).toEqual(gpx.getElevationProfile(entry.id, options));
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
