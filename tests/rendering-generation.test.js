import { tick, deferred, layer, fixture, renderer } from "./helpers/rendering-fixture.js";
import { describe, it, expect, vi } from "vitest";
import { createApplicationComposition } from "../src/application-composition.js";
import { defineDomainKey } from "../src/domains/index.js";
import { createScopeController } from "../src/ownership/index.js";
import { createDomainRendererRegistry } from "../src/rendering/registry.js";
import { createPaneManager } from "../src/map/panes.js";

describe("Phase 4F generation contracts", () => {
  it("keeps headless entries and attaches a later renderer without semantic recreation", async () => {
    const f = await fixture(),
      entry = await f.create();
    await tick();
    expect(f.rendering.applicationApi.getStatus(entry.id).state).toBe(
      "unavailable",
    );
    const layers = [];
    await f.register(renderer(layers, () => ({})));
    expect(f.rendering.applicationApi.getStatus(entry.id)).toMatchObject({
      state: "active",
      currentRevision: 1,
    });
    expect(layers[0].attached).toBe(true);
    expect(f.semantic.entries.list()).toEqual([entry]);
  });
  it("rejects duplicate live and staged registrations using exact domain identity", async () => {
    const registry = createDomainRendererRegistry();
    const root = createScopeController();
    const facade = registry.createFacade({
      scope: root.scope,
      stage: (d) => root.stage(d),
    });
    const key = defineDomainKey({ id: "same" });
    facade.register(key, { build: () => ({}) });
    facade.register(key, { build: () => ({}) });
    await expect(root.commit()).rejects.toMatchObject({
      cause: { code: "RENDERER_DUPLICATE" },
    });
    expect(registry.resolve(key)).toBeNull();
  });
  it("retains visible stale fallback only during preparation and retires it on definitive failure", async () => {
    const f = await fixture(),
      layers = [],
      wait = deferred();
    let input;
    await f.register({
      build(i) {
        if (i.semanticRevision > 1) {
          input = i;
          return wait.promise;
        }
        return renderer(layers, () => ({})).build(i);
      },
    });
    const entry = await f.create();
    await tick();
    const handle = f.capabilities.presentation.resolve(entry.id, {});
    await f.update(entry.id, 2, 1);
    await tick();
    expect(f.rendering.applicationApi.getStatus(entry.id)).toMatchObject({
      state: "building",
      currentToken: null,
      fallbackRevision: 1,
      fallbackDisplayed: true,
    });
    expect(handle.isCurrent()).toBe(false);
    expect(f.capabilities.presentation.resolve(entry.id, {})).toBeNull();
    await expect(input.selection.select({})).rejects.toMatchObject({
      code: "RENDERING_STALE",
    });
    wait.reject(new Error("build failed"));
    await tick();
    expect(layers[0].attached).toBe(false);
    expect(f.rendering.applicationApi.getStatus(entry.id).state).toBe("failed");
    expect(f.semantic.entries.getDomainView(entry.id, f.key).revision).toBe(2);
    await f.semantic.entries.setVisible(f.consumer, entry.id, false);
    await f.semantic.entries.setVisible(f.consumer, entry.id, true);
    expect(layers[0].attached).toBe(false);
  });
  it("publishes replacement with latest committed visibility and no stale resurrection", async () => {
    const f = await fixture(),
      layers = [],
      wait = deferred();
    let second;
    await f.register({
      build(i) {
        if (i.semanticRevision > 1) {
          second = i;
          return wait.promise;
        }
        return renderer(layers, () => ({})).build(i);
      },
    });
    const e = await f.create();
    await tick();
    await f.update(e.id, 2, 1);
    await tick();
    await f.semantic.entries.setVisible(f.consumer, e.id, false);
    const descriptor = renderer(layers, () => ({})).build(second);
    wait.resolve(descriptor);
    await tick();
    expect(layers.every((l) => !l.attached)).toBe(true);
    expect(f.rendering.applicationApi.getStatus(e.id)).toMatchObject({
      state: "active",
      currentRevision: 2,
      visible: false,
    });
    await f.semantic.entries.setVisible(f.consumer, e.id, true);
    expect(layers[1].attached).toBe(true);
    expect(layers[0].attached).toBe(false);
  });
  it("contains partial publication and executes all removal obligations", async () => {
    const f = await fixture(),
      a = layer(),
      b = layer();
    b.addTo = () => {
      b.attached = true;
      throw Error("partial");
    };
    await f.register({
      build(i) {
        for (const l of [a, b]) {
          i.resources.own(l, () => {});
          i.map.attachLayer(l);
        }
        return {};
      },
    });
    const e = await f.create();
    await tick();
    expect(f.rendering.applicationApi.getStatus(e.id).state).toBe("failed");
    expect(a.attached).toBe(false);
    expect(b.attached).toBe(false);
    expect(f.semantic.entries.get(e.id)).not.toBeNull();
  });
  it("does not let superseded rejection overwrite a newer generation", async () => {
    const f = await fixture(),
      wait = deferred(),
      layers = [];
    await f.register({
      build(i) {
        return i.semanticRevision === 2
          ? wait.promise
          : renderer(layers, () => ({})).build(i);
      },
    });
    const e = await f.create();
    await tick();
    await f.update(e.id, 2, 1);
    await tick();
    await f.update(e.id, 3, 2);
    await tick();
    const before = f.rendering.applicationApi.getStatus(e.id);
    wait.reject(Error("old"));
    await tick();
    expect(f.rendering.applicationApi.getStatus(e.id)).toMatchObject({
      state: "active",
      currentToken: before.currentToken,
      currentRevision: 3,
      lastFailure: null,
    });
  });
  it("performs safe property update without replacing token and permanently invalidates old handles", async () => {
    const f = await fixture(),
      layers = [];
    let input, updateInput;
    const definition = renderer(layers, (i, l) => {
      input = i;
      return {
        prepareUpdate(u) {
          updateInput = u;
          return {
            mode: "rollbackable",
            nextPresentation: {
              anchor: () => ({ lat: u.snapshot.value, lng: 1 }),
            },
            preflight() {},
            commit() {
              l.value = u.snapshot.value;
            },
            rollback() {
              l.value = 1;
            },
          };
        },
      };
    });
    definition.planChange = () => "update";
    await f.register(definition);
    const e = await f.create();
    await tick();
    const before = f.rendering.applicationApi.getStatus(e.id),
      old = f.capabilities.presentation.resolve(e.id, {});
    await f.update(e.id, 2, 1);
    await tick();
    expect(f.rendering.applicationApi.getStatus(e.id)).toMatchObject({
      state: "active",
      currentToken: before.currentToken,
      currentRevision: 2,
    });
    expect(old.isCurrent()).toBe(false);
    expect(f.capabilities.presentation.resolve(e.id, {}).anchor.lat).toBe(2);
    expect(Object.keys(updateInput).sort()).toEqual([
      "change",
      "entryId",
      "previousRevision",
      "revision",
      "snapshot",
      "token",
      "visible",
    ]);
    expect(layers).toHaveLength(1);
    expect(layers[0].value).toBe(2);
    expect(() => input.resources.stageEffect({})).toThrowError(
      expect.objectContaining({ code: "RENDER_PUBLICATION_SEALED" }),
    );
  });
  it.each([
    "own",
    "acquire",
    "effect",
    "surface",
    "binding",
    "scope",
    "task",
    "pane",
  ])(
    "forces replacement for caught retained %s registration during update",
    async (operation) => {
      const f = await fixture(),
        layers = [];
      let surface;
      const def = renderer(layers, (i, l) => {
        surface = i.interactions.createSurface({ id: "object", target: l });
        return {
          prepareUpdate() {
            try {
              ({
                own: () => i.resources.own({}, () => {}),
                acquire: () =>
                  i.resources.acquire(
                    () => ({}),
                    () => {},
                  ),
                effect: () => i.resources.stageEffect({}),
                surface: () =>
                  i.interactions.createSurface({ id: "new", target: l }),
                binding: () => i.interactions.bind({}),
                scope: () => i.scope.child(),
                task: () => i.scope.track(Promise.resolve()),
                pane: () => i.map.getPaneName("geometry"),
              })[operation]();
            } catch {}
            return {
              mode: "nonthrowing",
              nextPresentation: undefined,
              preflight() {},
              commit() {},
              rollback() {},
            };
          },
        };
      });
      def.planChange = () => "update";
      await f.register(def);
      const e = await f.create();
      await tick();
      const before = f.rendering.applicationApi.getStatus(e.id).currentToken;
      await f.update(e.id, 2, 1);
      await tick();
      expect(f.rendering.applicationApi.getStatus(e.id)).toMatchObject({
        state: "active",
        currentRevision: 2,
      });
      expect(f.rendering.applicationApi.getStatus(e.id).currentToken).not.toBe(
        before,
      );
      expect(layers).toHaveLength(2);
    },
  );
  it("keeps installed binding records and supplies latest semantic input after same-token update", async () => {
    const f = await fixture(),
      layers = [],
      seen = [];
    const def = renderer(layers, (i, l) => {
      const surface = i.interactions.createSurface({ id: "point", target: l });
      i.interactions.bind({
        id: "pick",
        surface,
        event: "click",
        resolve(event, current) {
          seen.push(current.semanticRevision);
          return {};
        },
      });
      return {
        prepareUpdate() {
          return {
            mode: "nonthrowing",
            nextPresentation: undefined,
            preflight() {},
            commit() {},
            rollback() {},
          };
        },
      };
    });
    def.planChange = () => "update";
    await f.register(def);
    const e = await f.create();
    await tick();
    layers[0].fire("click");
    await tick();
    await f.update(e.id, 2, 1);
    await tick();
    layers[0].fire("click");
    await tick();
    expect(seen).toEqual([1, 2]);
    expect(layers[0].on).toHaveBeenCalledTimes(1);
  });
  it.each(["planning", "preparation", "preflight", "commit", "rollback"])(
    "contains %s failure by replacement without semantic rollback",
    async (phase) => {
      const f = await fixture(),
        layers = [],
        rollback = vi.fn();
      const def = renderer(layers, () => ({
        prepareUpdate() {
          if (phase === "preparation") throw Error(phase);
          return {
            mode: "rollbackable",
            nextPresentation: undefined,
            preflight() {
              if (phase === "preflight") throw Error(phase);
            },
            commit() {
              if (["commit", "rollback"].includes(phase)) throw Error("commit");
            },
            rollback() {
              rollback();
              if (phase === "rollback") throw Error("rollback");
            },
          };
        },
      }));
      def.planChange = () => {
        if (phase === "planning") throw Error(phase);
        return "update";
      };
      await f.register(def);
      const e = await f.create();
      await tick();
      const token = f.rendering.applicationApi.getStatus(e.id).currentToken;
      await f.update(e.id, 2, 1);
      await tick();
      expect(f.rendering.applicationApi.getStatus(e.id)).toMatchObject({
        state: "active",
        currentRevision: 2,
      });
      expect(f.rendering.applicationApi.getStatus(e.id).currentToken).not.toBe(
        token,
      );
      expect(f.semantic.entries.getDomainView(e.id, f.key).revision).toBe(2);
      if (["commit", "rollback"].includes(phase))
        expect(rollback).toHaveBeenCalledOnce();
    },
  );
  it("hide invalidates old exposure permanently and show creates new authority", async () => {
    const f = await fixture(),
      layers = [];
    await f.register(renderer(layers, () => ({})));
    const e = await f.create();
    await tick();
    const old = f.capabilities.presentation.resolve(e.id, {}),
      token = old.token;
    await f.semantic.entries.setVisible(f.consumer, e.id, false);
    expect(old.isCurrent()).toBe(false);
    expect(layers[0].attached).toBe(false);
    await f.semantic.entries.setVisible(f.consumer, e.id, true);
    expect(f.capabilities.presentation.resolve(e.id, {}).token).toBe(token);
    expect(old.isCurrent()).toBe(false);
  });
  it("failed detach revokes all roles and visibility alone cannot recover them", async () => {
    const f = await fixture(),
      layers = [];
    await f.register(renderer(layers, () => ({})));
    const e = await f.create();
    await tick();
    layers[0].remove.mockImplementation(() => {
      throw Error("remove");
    });
    await f.semantic.entries.setVisible(f.consumer, e.id, false);
    expect(f.rendering.applicationApi.getStatus(e.id).state).toBe("failed");
    expect(f.semantic.entries.get(e.id).visible).toBe(false);
    await f.semantic.entries.setVisible(f.consumer, e.id, true);
    expect(f.rendering.applicationApi.getStatus(e.id).currentToken).toBeNull();
    layers[0].remove.mockImplementation(function () {
      this.attached = false;
    });
    await tick();
    await f.rendering.retryCleanup();
  });
  it("cleans detached late acquisitions after renderer withdrawal without affecting reinstall", async () => {
    const f = await fixture(),
      wait = deferred(),
      disposed = vi.fn();
    const first = await f.register({
      async build(i) {
        await i.resources.acquire(() => wait.promise, disposed);
        return {};
      },
    });
    const e = await f.create();
    await tick();
    await first.handle.dispose();
    await tick();
    const layers = [];
    await f.register(renderer(layers, () => ({})));
    const token = f.rendering.applicationApi.getStatus(e.id).currentToken;
    wait.resolve({});
    await tick();
    expect(disposed).toHaveBeenCalledOnce();
    expect(f.rendering.applicationApi.getStatus(e.id).currentToken).toBe(token);
  });
  it("retains safe late disposal failure for explicit cleanup retry", async () => {
    const f = await fixture(),
      wait = deferred();
    let fail = true;
    const disposed = vi.fn(() => {
      if (fail) throw Error("late disposal");
    });
    const first = await f.register({
      async build(i) {
        await i.resources.acquire(() => wait.promise, disposed, {
          retry: "safe",
        });
        return {};
      },
    });
    const e = await f.create();
    await tick();
    await first.handle.dispose();
    wait.resolve({});
    await tick();
    expect(f.rendering.inspect().residuals).toHaveLength(1);
    fail = false;
    await f.rendering.retryCleanup();
    expect(f.rendering.inspect().residuals).toHaveLength(0);
    expect(disposed).toHaveBeenCalledTimes(2);
  });
  it("awaitable acquisition keeps renderer teardown pending until settlement", async () => {
    const f = await fixture(),
      wait = deferred(),
      disposed = vi.fn();
    const first = await f.register({
      async build(i) {
        await i.resources.acquire(() => wait.promise, disposed, {
          settlement: "await",
        });
        return {};
      },
    });
    await f.create();
    await tick();
    let done = false;
    const close = first.handle.dispose().then(() => {
      done = true;
    });
    await tick();
    expect(done).toBe(false);
    wait.resolve({});
    await close;
    expect(disposed).toHaveBeenCalledOnce();
  });
  async function retireRetryableResource(dispose) {
    const f = await fixture();
    const { handle } = await f.register({
      build(input) {
        if (input.semanticRevision === 1)
          input.resources.own({}, dispose, { retry: "safe" });
        return {};
      },
    });
    const entry = await f.create();
    await tick();
    await f.update(entry.id, 2, 1);
    await tick();
    expect(dispose).toHaveBeenCalledOnce();
    return {
      handle,
      remove: () => f.semantic.entries.remove(f.consumer, entry.id),
      generations: f.rendering.registry.resolve(f.key).generations,
    };
  }
  it("forgets a generation after entry deletion retries its resource successfully", async () => {
    const dispose = vi.fn().mockRejectedValueOnce(Error("first attempt"));
    const { handle, remove } = await retireRetryableResource(dispose);
    await remove();
    expect(dispose).toHaveBeenCalledTimes(2);
    await expect(handle.dispose()).resolves.toBeUndefined();
    expect(dispose).toHaveBeenCalledTimes(2);
  });
  it("reports unresolved generation cleanup after entry deletion retries fail", async () => {
    const failure = Error("still owned");
    const dispose = vi.fn().mockRejectedValue(failure);
    const { handle, remove } = await retireRetryableResource(dispose);
    await expect(remove()).rejects.toMatchObject({
      cause: { errors: [{ errors: [failure] }] },
    });
    expect(dispose).toHaveBeenCalledTimes(2);
    await expect(handle.dispose()).rejects.toMatchObject({
      errors: [{ errors: [{ errors: [failure] }] }],
    });
    expect(dispose).toHaveBeenCalledTimes(3);
  });
  it.each(["success", "failure"])(
    "waits for an in-flight parent retry on renderer disposal (%s)",
    async (outcome) => {
      const started = deferred(), retry = deferred();
      const dispose = vi.fn()
        .mockRejectedValueOnce(Error("initial failure"))
        .mockImplementationOnce(() => {
          started.resolve();
          return retry.promise;
        });
      const { handle, remove, generations } = await retireRetryableResource(dispose);
      const removal = remove();
      await started.promise;
      expect(generations.size).toBe(1);
      const deregister = vi.spyOn(generations, "delete");
      const closing = handle.dispose();
      const settled = vi.fn();
      closing.then(settled, settled);
      // Drain the renderer's microtasks while the resource retry is blocked.
      await new Promise(resolve => setImmediate(resolve));
      const settledEarly = settled.mock.calls.length > 0;
      if (outcome === "success") {
        retry.resolve();
        await removal;
        await expect(closing).resolves.toBeUndefined();
        expect(deregister).toHaveBeenCalledOnce();
      } else {
        const failure = Error("retry failure");
        retry.reject(failure);
        await expect(removal).rejects.toMatchObject({
          cause: { errors: [{ errors: [failure] }] },
        });
        await expect(closing).rejects.toMatchObject({
          errors: [{ errors: [{ errors: [failure] }] }],
        });
        expect(deregister).not.toHaveBeenCalled();
      }
      expect(settledEarly).toBe(false);
      expect(dispose).toHaveBeenCalledTimes(2);
    },
  );
  it("deletion closes rendering before provider instance disposal", async () => {
    const f = await fixture(),
      order = [];
    await f.register({
      build(i) {
        i.resources.own({}, () => order.push("render"));
        return {};
      },
    });
    const e = await f.create();
    await tick();
    await f.semantic.entries.remove(f.consumer, e.id);
    expect(order).toEqual(["render"]);
    expect(f.rendering.applicationApi.getStatus(e.id)).toBeNull();
  });
  it("root termination synchronously invalidates queries and pending publication while keeping semantics", async () => {
    const f = await fixture(),
      wait = deferred();
    await f.register({ build: () => wait.promise });
    const e = await f.create();
    await tick();
    const closing = f.rendering.close();
    expect(() => f.rendering.applicationApi.getStatus(e.id)).toThrowError(
      expect.objectContaining({ code: "RENDERING_TERMINATED" }),
    );
    await closing;
    wait.resolve({});
    await tick();
    expect(f.semantic.entries.get(e.id)).not.toBeNull();
  });
  it("controlled highlights belong to presenter scopes and close when exposure expires", async () => {
    const f = await fixture(),
      layers = [],
      highlight = layer();
    await f.register(
      renderer(layers, () => ({
        presentation: {
          anchor: () => ({ lat: 1, lng: 2 }),
          highlight(ref, ctx) {
            ctx.map.attachLayer(highlight);
          },
        },
      })),
    );
    const e = await f.create();
    await tick();
    const handle = f.capabilities.presentation.resolve(e.id, {});
    await handle.highlight({ scope: f.consumer });
    expect(highlight.attached).toBe(true);
    await f.semantic.entries.setVisible(f.consumer, e.id, false);
    await tick();
    expect(highlight.attached).toBe(false);
    expect(handle.isCurrent()).toBe(false);
  });
  it("uses namespaced shared bands and balanced private pane leases", async () => {
    const root = createScopeController();
    await root.commit();
    const created = new Map();
    const map = {
      getPane: (n) =>
        n === "mapPane"
          ? {
              appendChild(pane) {
                pane.attached = true;
              },
            }
          : created.get(n),
      createPane: (n) => {
        const pane = {
          style: {},
          attached: true,
          remove: vi.fn(function () {
            this.attached = false;
          }),
        };
        created.set(n, pane);
        return pane;
      },
    };
    const manager = createPaneManager({ map, scope: root.scope }),
      other = createPaneManager({ map, scope: root.scope });
    expect(manager.getPaneName("selection")).not.toBe(
      other.getPaneName("selection"),
    );
    const a = manager.acquire(
        "renderer",
        { name: "dots", band: "markers" },
        root.scope,
      ),
      b = manager.acquire(
        "renderer",
        { name: "dots", band: "markers" },
        root.scope,
      );
    expect(a.name).toBe(b.name);
    expect(created.get(a.name).style.zIndex).toBe("600");
    await a.dispose();
    expect(created.has(b.name)).toBe(true);
    await b.dispose();
    expect(created.get(b.name).attached).toBe(false);
  });
  it("exposes capabilities through the normal app runtime and awaits generation cleanup before plugin cleanup", async () => {
    const { app } = createApplicationComposition({
      map: { on() {}, off() {} },
      plugins: ["tilia-gpx-domain"],
    });
    await app.ready;
    const order = [];
    const key = (await import("../src/domains/keys.js")).gpxDomainKey;
    const plugin = {
      id: "test-renderer",
      setup(ctx) {
        expect(ctx).toHaveProperty("interactions");
        ctx.renderers.register(key, {
          build(i) {
            i.resources.own({}, () => order.push("generation"));
            return {};
          },
        });
        return () => order.push("plugin");
      },
    };
    await app.use(plugin);
    const e = await app.domains.gpx.create({
      tracks: [],
      routes: [],
      waypoints: [],
    });
    await tick();
    await app.unuse(plugin.id);
    expect(order).toEqual(["generation", "plugin"]);
    expect(app.entries.get(e.id)).not.toBeNull();
  });
});
