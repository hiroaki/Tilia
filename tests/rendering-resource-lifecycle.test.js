import { tick, deferred, layer, fixture } from "./helpers/rendering-fixture.js";
import { it, expect, vi } from "vitest";
import { createApplicationComposition } from "../src/application-composition.js";

it("runtime quarantines known generation cleanup failure and blocks same-ID reinstall", async () => {
  const { app } = createApplicationComposition({
    map: { on() {}, off() {} },
    plugins: ["tilia-gpx-domain"],
  });
  await app.ready;
  const { gpxDomainKey } = await import("../src/domains/keys.js");
  const plugin = {
    id: "broken-renderer",
    setup(ctx) {
      ctx.renderers.register(gpxDomainKey, {
        build(i) {
          i.resources.own({}, () => {
            throw Error("cleanup");
          });
          return {};
        },
      });
    },
  };
  await app.use(plugin);
  await app.domains.gpx.create({ tracks: [], routes: [], waypoints: [] });
  await tick();
  await expect(app.unuse(plugin.id)).rejects.toBeDefined();
  await expect(app.use(plugin)).rejects.toMatchObject({
    code: "PLUGIN_QUARANTINED",
  });
});

it("awaitable disposal failure participates in teardown and is never automatically retried", async () => {
  const f = await fixture(),
    wait = deferred(),
    dispose = vi.fn(() => {
      throw Error("awaited cleanup");
    });
  const registration = await f.register({
    async build(i) {
      await i.resources.acquire(() => wait.promise, dispose, {
        settlement: "await",
      });
      return {};
    },
  });
  await f.create();
  await tick();
  const closing = registration.handle.dispose();
  closing.catch(() => {});
  wait.resolve({});
  await expect(closing).rejects.toBeDefined();
  expect(dispose).toHaveBeenCalledOnce();
  expect(f.rendering.inspect().residuals).toHaveLength(0);
});
it("rejects new registration after rendering subsystem termination", async () => {
  const f = await fixture();
  await f.rendering.close();
  await expect(f.register({ build: () => ({}) })).rejects.toMatchObject({
    code: "RENDERING_TERMINATED",
  });
});

it("suppresses mounting-generated events at all managed tiers rather than treating them as user intent", async () => {
  const f = await fixture(),
    l = layer(),
    background = vi.fn();
  f.capabilities.interactions.bind({
    id: "background",
    surface: f.capabilities.interactions.mapSurface(),
    event: "click",
    tier: "background",
    handle: () => ({ consume: true, run: background }),
  });
  l.addTo.mockImplementation(function () {
    this.attached = true;
    const carrier = {};
    this.fire("click", { originalEvent: carrier });
    f.map.fire("click", { originalEvent: carrier });
  });
  await f.register({
    build(i) {
      i.resources.own(l, () => {});
      i.map.attachLayer(l);
      const surface = i.interactions.createSurface({ id: "object", target: l });
      i.interactions.bind({
        id: "select",
        surface,
        event: "click",
        resolve: () => ({}),
      });
      return {};
    },
  });
  const e = await f.create();
  await tick();
  expect(f.rendering.applicationApi.getStatus(e.id).state).toBe("active");
  expect(background).not.toHaveBeenCalled();
  expect(f.semantic.selection.createFacade(f.consumer).getCurrent()).toBeNull();
});
it("registers a generation private pane once and rejects foreign attachments and surfaces", async () => {
  const f = await fixture(),
    l = layer();
  let input;
  await f.register({
    build(i) {
      input = i;
      expect(() => i.map.attachLayer(layer())).toThrow("owned");
      expect(() =>
        i.interactions.createSurface({ id: "foreign", target: layer() }),
      ).toThrow("owned");
      i.resources.own(l, () => {});
      const pane = i.map.createPane({ name: "private", band: "markers" });
      i.map.attachLayer(l, { pane });
      return {};
    },
  });
  const e = await f.create();
  await tick();
  expect(f.rendering.applicationApi.getStatus(e.id).state).toBe("active");
  expect(l.options.pane).toContain("private");
  expect(() =>
    input.map.createPane({ name: "new", band: "markers" }),
  ).toThrowError(
    expect.objectContaining({ code: "RENDER_PUBLICATION_SEALED" }),
  );
});

it("deletion during pending build prevents stale completion and disposes every owned resource", async () => {
  const f = await fixture(),
    wait = deferred(),
    disposed = vi.fn();
  await f.register({
    build(i) {
      i.resources.own({}, disposed);
      return wait.promise;
    },
  });
  const e = await f.create();
  await tick();
  await f.semantic.entries.remove(f.consumer, e.id);
  wait.resolve({});
  await tick();
  expect(disposed).toHaveBeenCalledOnce();
  expect(f.rendering.applicationApi.getStatus(e.id)).toBeNull();
});

it("continues effect resource disposal after withdrawal fails and retries only unfinished cleanup", async () => {
  const f = await fixture(),
    dispose = vi.fn(),
    withdraw = vi.fn(() => {
      throw Error("withdraw");
    });
  const registration = await f.register({
    build(i) {
      i.resources.stageEffect({
        label: "partial",
        preflight() {},
        mount() {},
        withdraw,
        dispose,
        retry: "safe",
      });
      return {};
    },
  });
  await f.create();
  await tick();
  await expect(registration.handle.dispose()).rejects.toBeDefined();
  expect(dispose).toHaveBeenCalledOnce();
  withdraw.mockImplementation(() => {});
  await f.rendering.retryCleanup();
  expect(dispose).toHaveBeenCalledOnce();
});
it("treats renderer-closed candidate scope as definitive failure instead of leaving building forever", async () => {
  const f = await fixture();
  await f.register({
    build(i) {
      void i.scope.dispose().catch(() => {});
      return {};
    },
  });
  const e = await f.create();
  await tick();
  expect(f.rendering.applicationApi.getStatus(e.id)).toMatchObject({
    state: "failed",
    pendingToken: null,
    currentToken: null,
  });
});

it("retries failed rendering with the same private pane identity on a Leaflet-like persistent index", async () => {
  const f = await fixture(),
    panes = new Map(),
    layers = [];
  let fail = true;
  f.map.getPane = (name) =>
    name === "mapPane"
      ? {
          appendChild(pane) {
            pane.attached = true;
          },
        }
      : panes.get(name);
  f.map.createPane = (name) => {
    const pane = {
      style: {},
      attached: true,
      remove() {
        this.attached = false;
      },
    };
    panes.set(name, pane);
    return pane;
  };
  await f.register({
    build(i) {
      const pane = i.map.createPane({ name: "dots", band: "markers" }),
        object = layer();
      layers.push(object);
      i.resources.own(object, () => {});
      i.map.attachLayer(object, { pane });
      i.resources.stageEffect({
        label: "failure",
        preflight() {
          if (fail) throw Error("preflight");
        },
        mount() {},
        withdraw() {},
        dispose() {},
      });
      return {};
    },
  });
  const e = await f.create();
  await tick();
  const name = layers[0].options.pane,
    oldPane = panes.get(name);
  expect(oldPane.attached).toBe(false);
  expect(f.rendering.applicationApi.getStatus(e.id).state).toBe("failed");
  fail = false;
  f.rendering.applicationApi.retry(e.id);
  await tick();
  expect(layers[1].options.pane).toBe(name);
  expect(panes.get(name)).toBe(oldPane);
  expect(panes.get(name).attached).toBe(true);
  expect(layers[1].attached).toBe(true);
  expect(f.rendering.applicationApi.getStatus(e.id)).toMatchObject({
    state: "active",
    currentToken: "2",
  });
  await f.semantic.entries.remove(f.consumer, e.id);
  expect(panes.get(name).attached).toBe(false);
  expect(layers.every((l) => !l.attached)).toBe(true);
});
