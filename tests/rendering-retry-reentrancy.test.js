import { tick, layer, fixture, renderer } from "./helpers/rendering-fixture.js";
import { it, expect, vi } from "vitest";

it("rejects old queued semantic intent after same-token revision advancement and accepts fresh intent", async () => {
  const f = await fixture(),
    layers = [];
  let input, queued;
  const def = renderer(layers, (i) => {
    input = i;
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
  await input.selection.select({});
  const token = f.rendering.applicationApi.getStatus(e.id).currentToken;
  f.controls.reconcile = () => {
    queued = input.selection.select({});
    queued.catch(() => {});
  };
  await f.update(e.id, 2, 1);
  await tick();
  await expect(queued).rejects.toBeDefined();
  expect(f.rendering.applicationApi.getStatus(e.id).currentToken).toBe(token);
  f.controls.reconcile = null;
  await expect(input.selection.select({})).resolves.toMatchObject({
    entryId: e.id,
  });
});
it("validates none advancement with unchanged token and no resource setter", async () => {
  const f = await fixture(),
    layers = [],
    commit = vi.fn();
  const def = renderer(layers, () => ({
    prepareUpdate() {
      return {
        mode: "nonthrowing",
        nextPresentation: undefined,
        preflight() {},
        commit,
        rollback() {},
      };
    },
  }));
  def.planChange = () => "none";
  await f.register(def);
  const e = await f.create();
  await tick();
  const token = f.rendering.applicationApi.getStatus(e.id).currentToken;
  await f.update(e.id, 2, 1);
  await tick();
  expect(f.rendering.applicationApi.getStatus(e.id)).toMatchObject({
    currentToken: token,
    currentRevision: 2,
  });
  expect(layers).toHaveLength(1);
  expect(commit).toHaveBeenCalledOnce();
});
it.each(["acquisition", "preflight", "publication"])(
  "retires stale fallback on current %s failure while retaining reconciled selection",
  async (phase) => {
    const f = await fixture(),
      layers = [];
    let input;
    await f.register({
      async build(i) {
        if (i.semanticRevision === 1) {
          input = i;
          return renderer(layers, () => ({})).build(i);
        }
        if (phase === "acquisition")
          await i.resources.acquire(
            () => Promise.reject(Error("acquisition")),
            () => {},
          );
        i.resources.stageEffect({
          label: "fail",
          preflight() {
            if (phase === "preflight") throw Error(phase);
          },
          mount() {
            throw Error("publication");
          },
          withdraw() {},
          dispose() {},
        });
        return {};
      },
    });
    const e = await f.create();
    await tick();
    await input.selection.select({});
    await f.update(e.id, 2, 1);
    await tick();
    expect(f.rendering.applicationApi.getStatus(e.id).state).toBe("failed");
    expect(layers[0].attached).toBe(false);
    expect(
      f.semantic.selection.createFacade(f.consumer).getCurrent(),
    ).toMatchObject({ entryId: e.id });
  },
);
it("same-revision failed retry retains a healthy current generation", async () => {
  const f = await fixture(),
    layers = [];
  let fail = false;
  await f.register({
    build(i) {
      if (fail) throw Error("retry");
      return renderer(layers, () => ({})).build(i);
    },
  });
  const e = await f.create();
  await tick();
  const token = f.rendering.applicationApi.getStatus(e.id).currentToken;
  fail = true;
  f.rendering.applicationApi.retry(e.id);
  await tick();
  expect(f.rendering.applicationApi.getStatus(e.id)).toMatchObject({
    state: "active",
    currentToken: token,
    currentRevision: 1,
  });
  expect(layers[0].attached).toBe(true);
});
it.each(["planning", "preparation", "preflight", "commit", "rollback"])(
  "withdrawal during update %s never restores display or authority",
  async (phase) => {
    const f = await fixture(),
      layers = [],
      rollbacks = [];
    let registration;
    const withdraw = () => {
      void registration.handle.dispose().catch(() => {});
    };
    const def = renderer(layers, () => ({
      prepareUpdate() {
        if (phase === "preparation") withdraw();
        return {
          mode: "rollbackable",
          nextPresentation: undefined,
          preflight() {
            if (phase === "preflight") withdraw();
          },
          commit() {
            if (phase === "commit") withdraw();
            if (phase === "rollback") throw Error("commit");
          },
          rollback(options) {
            rollbacks.push(options.restoreDisplay);
            if (phase === "rollback") withdraw();
          },
        };
      },
    }));
    def.planChange = () => {
      if (phase === "planning") withdraw();
      return "update";
    };
    registration = await f.register(def);
    const e = await f.create();
    await tick();
    const old = f.capabilities.presentation.resolve(e.id, {});
    await f.update(e.id, 2, 1);
    await tick();
    expect(f.rendering.applicationApi.getStatus(e.id)).toMatchObject({
      state: "unavailable",
      currentToken: null,
      fallbackToken: null,
      pendingToken: null,
    });
    expect(old.isCurrent()).toBe(false);
    expect(layers[0].attached).toBe(false);
    if (["preparation", "preflight", "commit"].includes(phase))
      expect(rollbacks).toContain(false);
  },
);
it("withdrawal during mounting cleans a partial attachment without publication", async () => {
  const f = await fixture(),
    l = layer();
  let registration;
  const original = l.addTo;
  l.addTo = function (map) {
    original.call(this, map);
    void registration.handle.dispose().catch(() => {});
  };
  registration = await f.register({
    build(i) {
      i.resources.own(l, () => {});
      i.map.attachLayer(l);
      return {};
    },
  });
  const e = await f.create();
  await tick();
  expect(f.rendering.applicationApi.getStatus(e.id)).toMatchObject({
    state: "unavailable",
    currentToken: null,
  });
  expect(l.attached).toBe(false);
});
it("reentrant status retry cannot let an older attempt invalidate its replacement", async () => {
  const f = await fixture(),
    layers = [];
  await f.register(renderer(layers, () => ({})));
  let retried = false;
  f.rendering.applicationApi.subscribe(
    (status) => {
      if (!Array.isArray(status) && status.state === "building" && !retried) {
        retried = true;
        f.rendering.applicationApi.retry(status.entryId);
      }
    },
    { emitCurrent: false },
  );
  const e = await f.create();
  await tick();
  expect(f.rendering.applicationApi.getStatus(e.id)).toMatchObject({
    state: "active",
    currentToken: "2",
  });
  expect(layers).toHaveLength(1);
});

it("rollback failure runs once even when commit loses authority", async () => {
  const f = await fixture(),
    layers = [],
    rollback = vi.fn(() => {
      throw Error("rollback");
    });
  let registration;
  const def = renderer(layers, () => ({
    prepareUpdate() {
      return {
        mode: "rollbackable",
        nextPresentation: undefined,
        preflight() {},
        commit() {
          void registration.handle.dispose().catch(() => {});
        },
        rollback,
      };
    },
  }));
  def.planChange = () => "update";
  registration = await f.register(def);
  const e = await f.create();
  await tick();
  await f.update(e.id, 2, 1);
  await tick();
  expect(rollback).toHaveBeenCalledOnce();
  expect(layers[0].attached).toBe(false);
});

it.each(
  ["planning", "preparation", "preflight", "commit", "rollback"].flatMap(
    (phase) =>
      ["supersession", "deletion", "termination"].map((action) => [
        phase,
        action,
      ]),
  ),
)(
  "%s reentrancy through committed %s cannot advance or restore invalidated authority",
  async (phase, action) => {
    const f = await fixture(),
      layers = [],
      rollbacks = [];
    let triggered = false;
    const trigger = () => {
      if (triggered) return;
      triggered = true;
      if (action === "termination") {
        void f.rendering.close().catch(() => {});
        return;
      }
      const record = f.controls.record;
      if (action === "deletion") {
        record.state = "removing";
        f.rendering.lifecycle.afterLogicalRemoval(record);
        return;
      }
      // Inject the private postcommit collaboration at an external hook boundary,
      // preserving the same ordering as EntryStore's synchronous commit hooks.
      record.revision = 3;
      record.instance = 3;
      record.domainSnapshot = Object.freeze({ value: 3 });
      f.rendering.lifecycle.afterDomainCommit(
        record,
        Object.freeze({ kind: "value" }),
      );
    };
    const def = renderer(layers, () => ({
      prepareUpdate() {
        if (phase === "preparation") trigger();
        return {
          mode: "rollbackable",
          nextPresentation: undefined,
          preflight() {
            if (phase === "preflight") trigger();
          },
          commit() {
            if (phase === "commit") trigger();
            if (phase === "rollback") throw Error("commit");
          },
          rollback(options) {
            rollbacks.push(options.restoreDisplay);
            if (phase === "rollback") trigger();
          },
        };
      },
    }));
    def.planChange = () => {
      if (phase === "planning") trigger();
      return "update";
    };
    await f.register(def);
    const e = await f.create();
    await tick();
    const old = f.capabilities.presentation.resolve(e.id, {});
    await f.update(e.id, 2, 1);
    await tick();
    expect(old.isCurrent()).toBe(false);
    expect(layers[0].attached).toBe(false);
    if (action === "supersession")
      expect(f.rendering.applicationApi.getStatus(e.id)).toMatchObject({
        state: "active",
        currentRevision: 3,
        currentToken: "2",
      });
    if (action === "deletion")
      expect(f.rendering.applicationApi.getStatus(e.id)).toBeNull();
    if (action === "termination")
      expect(() => f.rendering.applicationApi.getStatus(e.id)).toThrowError(
        expect.objectContaining({ code: "RENDERING_TERMINATED" }),
      );
    if (["preparation", "preflight", "commit"].includes(phase))
      expect(rollbacks).toContain(false);
  },
);

it("renews retained same-revision authority if reentrant retry supersedes activation then fails", async () => {
  const f = await fixture(),
    layers = [],
    highlight = layer();
  let count = 0,
    triggered = false;
  await f.register({
    build(i) {
      if (++count === 3) throw Error("latest retry failed");
      return renderer(layers, () => ({
        presentation: {
          anchor: () => ({ lat: 1, lng: 2 }),
          highlight(ref, ctx) {
            ctx.map.attachLayer(highlight);
          },
        },
      })).build(i);
    },
  });
  const entry = await f.create();
  await tick();
  const old = f.capabilities.presentation.resolve(entry.id, {});
  await old.highlight({ scope: f.consumer });
  highlight.remove.mockImplementation(function () {
    this.attached = false;
    if (!triggered) {
      triggered = true;
      f.rendering.applicationApi.retry(entry.id);
    }
  });
  f.rendering.applicationApi.retry(entry.id);
  await tick();
  expect(f.rendering.applicationApi.getStatus(entry.id)).toMatchObject({
    state: "active",
    currentToken: "1",
    pendingToken: null,
  });
  expect(layers.map((l) => l.attached)).toEqual([true, false]);
  expect(old.isCurrent()).toBe(false);
  const fresh = f.capabilities.presentation.resolve(entry.id, {});
  expect(fresh.token).toBe("1");
  expect(fresh.isCurrent()).toBe(true);
});
