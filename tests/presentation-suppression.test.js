import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("leaflet", () => import("./helpers/leaflet-ui.js"));
import { uiFixture, settle } from "./helpers/production-ui.js";
import { gpxDomainKey } from "../src/domains/keys.js";
import { Layer } from "./helpers/leaflet-ui.js";
import { createGpxRenderer } from "../src/gpx/renderer.js";
let f;
afterEach(async () => { vi.restoreAllMocks(); await f?.close(); f = null; });
const data = { name: "source", tracks: [{ segments: [{ points: [{ lat:0,lon:0 },{lat:1,lon:1}] }] }, { segments: [{ points: [{lat:2,lon:2},{lat:3,lon:3}] }] }] };
const mixed = { ...data, routes: [{ points: [{ lat: 4, lon: 4 }, { lat: 5, lon: 5 }] }], waypoints: [{ lat: 6, lon: 6 }] };
async function setup(renderer = false) {
  f = await uiFixture(["tilia-gpx-domain", ...(renderer ? ["tilia-gpx-renderer"] : [])]);
  const entry = await f.app.domains.gpx.create(data); await settle();
  return entry;
}
const suppress = (entry, scope, trackIndex = 0, expectedRevision = f.app.domains.gpx.get(entry.id).revision) => f.context.rendering.suppress({
  entryId:entry.id,domain:gpxDomainKey,target:{kind:"track",trackIndex},expectedRevision,scope });
const snapshot = () => f.context.rendering.getSuppressionSnapshot();
const suppressDocument = (entry, scope = f.context.scope.child(), expectedRevision = f.app.domains.gpx.get(entry.id).revision) =>
  f.context.rendering.suppress({ entryId: entry.id, domain: gpxDomainKey, target: { kind: "document" }, scope, expectedRevision });
describe("approved 4J-A temporary presentation suppression contract", () => {
  it("reads without renderer and emits only first/final overlap transitions, with frozen canonical refs", async () => {
    const entry = await setup(), events = [], a = f.context.scope.child(), b = f.context.scope.child();
    f.context.rendering.subscribeSuppression(value => events.push(value));
    const one = suppress(entry,a), two = suppress(entry,b);
    expect(events.map(value => value.length)).toEqual([0,1]); expect(Object.isFrozen(snapshot()[0].ref)).toBe(true);
    expect(snapshot()[0]).toMatchObject({entryId:entry.id,domain:gpxDomainKey,ref:{kind:"track",trackIndex:0,revision:1}});
    await one.dispose(); expect(snapshot()).toHaveLength(1); expect(events).toHaveLength(2);
    await b.dispose(); expect(events.map(value => value.length)).toEqual([0,1,0]); await two.dispose(); expect(events).toHaveLength(3);
    expect(f.app.domains.gpx.get(entry.id).revision).toBe(1); expect(f.app.selection.getCurrent()).toBeNull();
  });
  it("serializes mutations and nested subscriptions from initial delivery with no pre-registration replay", async () => {
    const entry = await setup(), scope = f.context.scope.child(), order = [];
    let lease, subscription;
    f.context.rendering.subscribeSuppression(value => {
      order.push(`a:${value.length}`);
      if (order.length === 1) {
        lease = suppress(entry,scope);
        subscription = f.context.rendering.subscribeSuppression(current => order.push(`b:${current.length}`));
        void lease.dispose();
      }
    });
    expect(order).toEqual(["a:0","a:1","b:1","a:0","b:0"]);
    subscription.unsubscribe(); suppress(entry,scope); expect(order.at(-1)).toBe("a:1");
  });
  it("isolates throwing listeners and suppresses queued/dead/unsubscribed callbacks", async () => {
    const entry = await setup(), scope = f.context.scope.child(), listener = vi.fn();
    f.context.rendering.subscribeSuppression(() => { throw new Error("listener failed"); });
    const sub = f.context.rendering.subscribeSuppression(listener,{scope,emitCurrent:false}); sub.unsubscribe();
    suppress(entry,f.context.scope.child()); expect(listener).not.toHaveBeenCalled(); await scope.dispose();
    expect(() => f.context.rendering.subscribeSuppression(listener,{scope})).toThrow();
  });
  it("reads owner abort liveness before the suppression abort listener and respects another live lease", async () => {
    const entry = await setup(), a = f.context.scope.child(), b = f.context.scope.child(); let during;
    a.signal.addEventListener("abort", () => { during = snapshot(); });
    suppress(entry,a); const remaining = suppress(entry,b); await a.dispose(); expect(during).toHaveLength(1);
    let final; b.signal.addEventListener("abort", () => { final = snapshot(); }); await b.dispose(); expect(final).toHaveLength(0); await remaining.dispose();
  });
  it("reconciles revisions and reveals current persistent preferences, not initial visibility", async () => {
    const entry = await setup(true), scope = f.context.scope.child();
    const selected = f.app.domains.gpx.selection.createCandidate(entry.id,{kind:"track",trackIndex:0}); await f.app.selection.request(selected);
    const lease = suppress(entry,scope); expect(f.app.selection.getCurrent().ref.trackIndex).toBe(0);
    await f.app.domains.gpx.setTrackVisibility(entry.id,{trackIndex:0,visible:false},{expectedRevision:1}); await settle();
    expect(snapshot()[0].ref.revision).toBe(2); await lease.dispose(); await settle();
    const tracks = [...f.map.layers].filter(layer => Array.isArray(layer.point)); expect(tracks).toHaveLength(1);
    expect(f.app.domains.gpx.get(entry.id).snapshot.preferences.trackVisibility[0]).toBe(false);
  });
  it("invalidates identical-shape structural replacements and stale lease disposal cannot release a new lease", async () => {
    const entry = await setup(), scope = f.context.scope.child(), old = suppress(entry,scope);
    await f.app.domains.gpx.replaceData(entry.id,{...data,name:"replacement"},{expectedRevision:1}); expect(snapshot()).toHaveLength(0);
    const fresh = suppress(entry,scope); await old.dispose(); expect(snapshot()).toHaveLength(1); expect(snapshot()[0].ref.revision).toBe(2); await fresh.dispose();
  });
  it("deletion and clear drop state without closing independent draft owners", async () => {
    const entry = await setup(), scope = f.context.scope.child(); suppress(entry,scope);
    await f.app.entries.remove(entry.id); expect(scope.alive).toBe(true); expect(snapshot()).toEqual([]);
    const second = await f.app.domains.gpx.create(data); suppress(second,scope); await f.app.entries.clear(); expect(snapshot()).toEqual([]);
  });
  it("keeps leases over renderer uninstall/reinstall; suppressed layers cannot select or resolve presentation", async () => {
    const entry = await setup(true), before = [...f.map.layers].filter(layer => Array.isArray(layer.point)), scope = f.context.scope.child();
    const handle = f.context.presentation.resolve(entry.id,{kind:"track",trackIndex:0,revision:1}); expect(handle?.isCurrent()).toBe(true);
    const lease = suppress(entry,scope); expect(handle.signal.aborted).toBe(true);
    expect(f.context.presentation.resolve(entry.id,{kind:"track",trackIndex:0,revision:1})).toBeNull();
    before[0].fire("click",{latlng:{lat:0,lng:0},originalEvent:{stopPropagation(){}}}); await settle(); expect(f.app.selection.getCurrent()).toBeNull();
    await f.app.unuse("tilia-gpx-renderer"); expect(snapshot()).toHaveLength(1); await f.app.use("tilia-gpx-renderer"); await settle();
    expect([...f.map.layers].filter(layer => Array.isArray(layer.point))).toHaveLength(1);
    await lease.dispose(); expect([...f.map.layers].filter(layer => Array.isArray(layer.point))).toHaveLength(2);
  });
  it("rechecks suppression after callback-bearing candidate attachment and releases during another attachment", async () => {
    const entry = await setup(), scope = f.context.scope.child(); let lease = suppress(entry,scope), called = false;
    const original = Layer.prototype.addTo;
    vi.spyOn(Layer.prototype,"addTo").mockImplementation(function(map) {
      const result = original.call(this,map);
      if (Array.isArray(this.point) && !called) { called = true; void lease.dispose(); }
      return result;
    });
    await f.app.use("tilia-gpx-renderer"); await settle(); expect(snapshot()).toEqual([]);
    expect([...f.map.layers].filter(layer => Array.isArray(layer.point))).toHaveLength(2);
    called = false;
    vi.spyOn(Layer.prototype,"addTo").mockImplementation(function(map) {
      const result = original.call(this,map);
      if (Array.isArray(this.point) && !called) { called = true; lease = suppress(entry,scope); }
      return result;
    });
    await f.app.unuse("tilia-gpx-renderer"); await f.app.use("tilia-gpx-renderer"); await settle();
    expect([...f.map.layers].filter(layer => Array.isArray(layer.point))).toHaveLength(1);
  });
  it("rejects foreign scopes, invalid targets and stale revisions without state changes", async () => {
    const entry = await setup();
    expect(() => suppress(entry,{},0)).toThrow(); expect(() => suppress(entry,f.context.scope.child(),99)).toThrow();
    expect(() => suppress(entry,f.context.scope.child(),0,999)).toThrow(); expect(snapshot()).toEqual([]);
  });
  it("does not invalidate unrelated entry presentation handles", async () => {
    const entry=await setup(true), other=await f.app.domains.gpx.create(data);await settle();
    const handle=f.context.presentation.resolve(other.id,{kind:"track",trackIndex:0,revision:1});
    expect(handle.isCurrent()).toBe(true);const lease=suppress(entry,f.context.scope.child());
    expect(handle.isCurrent()).toBe(true);expect(handle.signal.aborted).toBe(false);await lease.dispose();expect(handle.isCurrent()).toBe(true);
  });
  it("retains logical suppression and fail-closed presentation when physical renderer withdrawal fails", async () => {
    const entry=await setup(true), layer=[...f.map.layers].find(layer=>Array.isArray(layer.point));
    const handle=f.context.presentation.resolve(entry.id,{kind:"track",trackIndex:0,revision:1});
    const original=layer.remove;const removal=vi.spyOn(layer,"remove").mockImplementation(()=>{throw new Error("physical withdrawal residue");});
    const lease=suppress(entry,f.context.scope.child());await settle();
    expect(snapshot()).toHaveLength(1);expect(handle.signal.aborted).toBe(true);
    expect(f.context.presentation.resolve(entry.id,{kind:"track",trackIndex:0,revision:1})).toBeNull();
    expect(f.app.rendering.getStatus(entry.id).state).toBe("failed");expect(f.app.domains.gpx.get(entry.id).revision).toBe(1);
    removal.mockImplementation(function(){return original.call(this);});
    await f.foundations.rendering.retryCleanup();await lease.dispose();f.app.rendering.retry(entry.id);await settle();
    expect(snapshot()).toEqual([]);expect(f.app.rendering.getStatus(entry.id).state).toBe("active");
  });

  it.each([false,true])("composes lease disposal in either order (reverse=%s)", async reverse => {
    const entry=await setup(), events=[];f.context.rendering.subscribeSuppression(value=>events.push(value.length));
    const leases=[suppress(entry,f.context.scope.child()),suppress(entry,f.context.scope.child())];
    if(reverse)leases.reverse();await leases[0].dispose();expect(snapshot()).toHaveLength(1);await leases[1].dispose();
    expect(events).toEqual([0,1,0]);
  });
  it("reconciles attribute/style changes then reveals a current category preference", async () => {
    const entry=await setup(true), lease=suppress(entry,f.context.scope.child());
    await f.app.domains.gpx.updatePoint(entry.id,{target:{kind:"track-point",trackIndex:0,segmentIndex:0,pointIndex:0},patch:{lat:0.2}},{expectedRevision:1});
    expect(snapshot()[0].ref.revision).toBe(2);
    await f.app.domains.gpx.setStylePreset(entry.id,"indigo",{expectedRevision:2});
    expect(snapshot()[0].ref.revision).toBe(3);
    const revision=f.app.domains.gpx.get(entry.id).revision;
    await f.app.domains.gpx.setCategoryVisibility(entry.id,{category:"tracks",visible:false},{expectedRevision:revision});
    await lease.dispose();await settle();expect([...f.map.layers].filter(layer=>Array.isArray(layer.point))).toHaveLength(0);
    expect(f.app.domains.gpx.get(entry.id).snapshot.preferences.tracksVisible).toBe(false);
  });

});

const drawings = () => [...f.map.layers].filter(layer => Array.isArray(layer.point) || Number.isFinite(layer.point?.lat));

describe("GPX document suppression", () => {
  it("confirms withdrawal of renderer-managed drawing while leaving independent overlays mounted", async () => {
    const entry = await setup(true);
    const overlay = new Layer([4, 5]);
    f.context.map.attachLayer(overlay);
    const lease = suppressDocument(entry);
    await expect(lease.applied).resolves.toBeUndefined();
    expect(drawings()).toEqual([overlay]);
    await lease.dispose();
    expect(drawings()).toHaveLength(3);
  });

  it("rejects application on a transient withdrawal error even when the lease remains active", async () => {
    const entry = await setup(true);
    const failure = new Error("transient drawing withdrawal failure");
    vi.spyOn(drawings()[0], "remove").mockImplementationOnce(() => { throw failure; });
    const lease = suppressDocument(entry);
    await expect(lease.applied).rejects.toBe(failure);
    expect(snapshot()).toMatchObject([{ entryId: entry.id, ref: { kind: "document" } }]);
    await lease.dispose();
    await vi.waitFor(() => expect(drawings()).toHaveLength(2));
  });

  it.each(["lease disposal", "Scope closure", "entry removal"])("rejects unfinished application on %s", async cause => {
    const entry = await setup(true);
    const owner = f.context.scope.child();
    const removal = cause === "entry removal" ? f.app.entries.remove(entry.id) : null;
    const lease = suppressDocument(entry, owner);
    const ending = removal ?? (cause === "Scope closure" ? owner.dispose() : lease.dispose());
    await expect(lease.applied).rejects.toMatchObject({ code: "RENDERING_STALE" });
    await ending;
    expect(snapshot()).toEqual([]);
  });

  it("composes with overlapping document and track leases and gates all presentation refs", async () => {
    f = await uiFixture(["tilia-gpx-renderer"]);
    const entry = await f.app.domains.gpx.create(mixed);
    const other = await f.app.domains.gpx.create({ waypoints: [{ lat: 9, lon: 9 }] });
    await settle();
    const refs = [
      { kind: "document" },
      { kind: "track", trackIndex: 0, revision: 1 },
      { kind: "segment", trackIndex: 0, segmentIndex: 0, revision: 1 },
      { kind: "track-point", trackIndex: 0, segmentIndex: 0, pointIndex: 0, revision: 1 },
      { kind: "route", routeIndex: 0, revision: 1 },
      { kind: "route-point", routeIndex: 0, pointIndex: 0, revision: 1 },
      { kind: "waypoint", waypointIndex: 0, revision: 1 },
    ];
    const resolve = (ref, id = entry.id) => f.context.presentation.resolve(id, ref);
    const handles = refs.map(ref => resolve(ref));
    expect(handles.every(handle => handle?.isCurrent() && handle.anchor && handle.bounds)).toBe(true);
    const otherHandle = resolve(refs.at(-1), other.id);
    const selection = await f.app.selection.request(f.app.domains.gpx.selection.createCandidate(entry.id, { kind: "waypoint", waypointIndex: 0 }));
    expect(drawings().length).toBe(7);

    expect(() => suppressDocument(entry, f.context.scope.child(), 2)).toThrow(/current semantic revision/);
    const track = suppress(entry, f.context.scope.child());
    const document = suppressDocument(entry);
    const overlap = f.context.scope.child();
    const overlappingLease = suppressDocument(entry, overlap);
    expect(snapshot()).toMatchObject([
      { entryId: entry.id, ref: { kind: "track", trackIndex: 0, revision: 1 } },
      { entryId: entry.id, ref: { kind: "document" } },
    ]);
    expect(handles.every(handle => handle.signal.aborted)).toBe(true);
    expect(refs.map(ref => resolve(ref))).toEqual(refs.map(() => null));
    expect(f.app.selection.getCurrent()).toBe(selection);
    expect(otherHandle.isCurrent()).toBe(true);
    expect(drawings().length).toBe(1);
    await document.dispose();
    expect(drawings().length).toBe(1);
    await overlap.dispose();
    expect(drawings().length).toBe(6);
    expect(resolve(refs[1])).toBeNull();
    expect(resolve(refs.at(-1)).anchor).toEqual({ lat: 6, lng: 6 });
    await overlappingLease.dispose();
    await track.dispose();
    expect(drawings().length).toBe(7);
  });

  it("retains document suppression across visibility, revision, replacement and renderer changes", async () => {
    f = await uiFixture(["tilia-gpx-renderer"]);
    const gpx = f.app.domains.gpx, entry = await gpx.create(mixed);
    const document = suppressDocument(entry), track = suppress(entry, f.context.scope.child());
    await f.app.entries.setVisible(entry.id, false);
    await gpx.setStylePreset(entry.id, "indigo", { expectedRevision: gpx.get(entry.id).revision });
    const replacement = { ...mixed, waypoints: [{ lat: 12, lon: 13 }] };
    await gpx.replaceData(entry.id, replacement, { expectedRevision: gpx.get(entry.id).revision });
    await gpx.setCategoryVisibility(entry.id, { category: "routes", visible: false }, { expectedRevision: gpx.get(entry.id).revision });
    await f.app.entries.setVisible(entry.id, true);
    expect(snapshot()).toMatchObject([{ entryId: entry.id, ref: { kind: "document" } }]);
    await track.dispose();
    await f.app.unuse("tilia-gpx-renderer");
    await f.app.use("tilia-gpx-renderer");
    await settle();
    expect(drawings().length).toBe(0);
    await document.dispose();
    expect(drawings().length).toBe(3);
    expect([...f.map.layers].some(layer => layer.point?.lat === 12)).toBe(true);

    const scope = f.context.scope.child();
    const removed = suppressDocument(entry, scope);
    await f.app.entries.remove(entry.id);
    expect(scope.alive).toBe(true);
    expect(snapshot()).toEqual([]);
    await removed.dispose();
    expect(drawings().length).toBe(0);
  });

  it("retires suppressed stale fallback and uses the latest lease when a pending generation publishes", async () => {
    const entry = await setup();
    const renderer = createGpxRenderer();
    let resume;
    const published = [];
    await f.app.use({ id: "x-delayed-gpx-renderer", setup(context) {
      context.renderers.register(gpxDomainKey, { build(input) {
        if (input.semanticRevision === 1) return renderer.build(input);
        return new Promise(resolve => {
          resume = () => { published.push(input.semanticRevision); resolve(renderer.build(input)); };
        });
      } });
    } });
    await settle();
    expect(drawings().length).toBe(2);
    const gpx = f.app.domains.gpx;
    await gpx.replaceData(entry.id, mixed, { expectedRevision: 1 });
    await settle();
    expect(f.app.rendering.getStatus(entry.id)).toMatchObject({ fallbackRevision: 1, fallbackDisplayed: true });
    const lease = suppressDocument(entry);
    expect(drawings().length).toBe(0);
    await lease.dispose();
    expect(drawings().length).toBe(0);
    const latest = suppressDocument(entry);
    resume();
    await settle();
    expect(published).toEqual([2]);
    expect(f.app.rendering.getStatus(entry.id)).toMatchObject({ state: "active", currentRevision: 2, fallbackRevision: null });
    expect(drawings().length).toBe(0);
    await latest.dispose();
    expect(drawings().length).toBe(6);
  });

  it("reconciles document acquisition during attachment and release during withdrawal", async () => {
    f = await uiFixture(["tilia-gpx-domain"]);
    const entry = await f.app.domains.gpx.create(mixed);
    let lease, added = 0;
    const add = Layer.prototype.addTo;
    vi.spyOn(Layer.prototype, "addTo").mockImplementation(function(map) {
      const result = add.call(this, map);
      if (++added === 4) lease = suppressDocument(entry);
      return result;
    });
    await f.app.use("tilia-gpx-renderer");
    await settle();
    expect(added).toBe(4);
    expect(drawings().length).toBe(0);
    await lease.dispose();
    expect(drawings().length).toBe(6);

    let withdrawn;
    let removeCount = 0;
    const remove = Layer.prototype.remove;
    vi.spyOn(Layer.prototype, "remove").mockImplementation(function() {
      const result = remove.call(this);
      if (++removeCount === 2) void withdrawn.dispose();
      return result;
    });
    // Acquire during suppression delivery so the lease handle is available to
    // the layer callback when the queued withdrawal begins.
    const subscription = f.context.rendering.subscribeSuppression(() => {
      withdrawn ??= suppressDocument(entry);
    });
    subscription.unsubscribe();
    expect(removeCount).toBe(2);
    expect(snapshot()).toEqual([]);
    expect(drawings().length).toBe(6);
    await withdrawn.dispose();
    expect(drawings().length).toBe(6);
  });

  it("holds document suppression until child cleanup completes, including during other lease releases", async () => {
    const entry = await setup(true);
    const owner = f.context.scope.child();
    const track = suppress(entry, f.context.scope.child());
    suppressDocument(entry, owner);
    let finishCleanup;
    owner.child().defer(() => new Promise(resolve => { finishCleanup = resolve; }));
    const closing = owner.dispose();
    await settle();
    try {
      expect(finishCleanup).toEqual(expect.any(Function));
      await track.dispose();
      expect(snapshot()).toMatchObject([{ entryId: entry.id, ref: { kind: "document" } }]);
      expect(drawings()).toEqual([]);
    } finally {
      finishCleanup?.();
      await closing;
    }
    expect(snapshot()).toEqual([]);
    expect(drawings()).toHaveLength(2);
  });
});

it("keeps a reentrant renderer retry when the old suppressed fallback throws on withdrawal", async () => {
  f = await uiFixture(["tilia-gpx-renderer"]);
  const entry = await f.app.domains.gpx.create(mixed);
  await settle();
  const old = drawings().find(layer => layer.point?.lat === 6);
  const revision = () => f.app.domains.gpx.get(entry.id).revision;
  let lease, fallback, retry;
  const scope = f.context.scope.child();
  const remove = vi.spyOn(old, "remove").mockImplementationOnce(() => {
    retry = f.app.rendering.retry(entry.id);
    throw new Error("old waypoint withdrawal failed");
  });
  const subscription = f.context.entries.subscribe(event => {
    if (event.type !== "domain-changed") return;
    fallback = f.app.rendering.getStatus(entry.id).fallbackRevision;
    lease = suppressDocument(entry, scope);
  }, { emitCurrent: false });
  try {
    await f.app.domains.gpx.replaceData(entry.id, { ...mixed, waypoints: [{ lat: 12, lon: 13 }] }, { expectedRevision: revision() });
    await settle();
    expect(fallback).toBe(1);
    expect(retry).toMatchObject({ pendingRevision: 2 });
    expect(remove).toHaveBeenCalled();
    expect(drawings()).toEqual([]);
    expect(snapshot()).toMatchObject([{ entryId: entry.id, ref: { kind: "document" } }]);
    expect(f.app.rendering.getStatus(entry.id)).toMatchObject({ state: "active", currentToken: retry.pendingToken, currentRevision: 2, cleanupResidualCount: 0 });
    await lease.dispose();
    expect(drawings().filter(layer => layer.point?.lat === 12)).toHaveLength(1);
    expect(f.app.rendering.getStatus(entry.id).state).toBe("active");
  } finally {
    subscription.unsubscribe();
    remove.mockRestore();
    await scope.dispose();
  }
});
