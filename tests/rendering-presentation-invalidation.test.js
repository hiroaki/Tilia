import { tick, deferred, layer, fixture, renderer } from "./helpers/rendering-fixture.js";
import { describe, it, expect, vi } from "vitest";

it("isolates rendering observer failure and revokes old presentation before semantic notification", async () => {
  const f = await fixture(),
    layers = [];
  await f.register(renderer(layers, () => ({})));
  const e = await f.create();
  await tick();
  const old = f.capabilities.presentation.resolve(e.id, {});
  const observations = [];
  f.rendering.applicationApi.subscribe(
    () => {
      throw Error("observer");
    },
    { emitCurrent: false },
  );
  f.semantic.entries.subscribe(
    f.consumer,
    (event) => {
      if (event.type === "domain-changed") observations.push(old.isCurrent());
    },
    { emitCurrent: false },
  );
  await f.update(e.id, 2, 1);
  await tick();
  expect(observations).toEqual([false]);
  expect(f.rendering.applicationApi.getStatus(e.id)).toMatchObject({
    state: "active",
    currentRevision: 2,
  });
});

it("keeps failed highlight cleanup within presenter ownership without changing primary rendering", async () => {
  const f = await fixture(),
    layers = [],
    highlight = layer();
  highlight.addTo.mockImplementation(function () {
    this.attached = true;
    throw Error("partial highlight");
  });
  await f.register(
    renderer(layers, () => ({
      presentation: {
        highlight(ref, ctx) {
          ctx.map.attachLayer(highlight);
        },
      },
    })),
  );
  const e = await f.create();
  await tick();
  await expect(
    f.capabilities.presentation
      .resolve(e.id, {})
      .highlight({ scope: f.consumer }),
  ).rejects.toThrow("partial");
  await tick();
  expect(highlight.attached).toBe(false);
  expect(f.rendering.applicationApi.getStatus(e.id).state).toBe("active");
});

it("suppresses generation selection subscriptions during fallback and observes active map listener rejections", async () => {
  const f = await fixture(),
    layers = [],
    wait = deferred(),
    listener = vi.fn();
  let input;
  await f.register({
    build(i) {
      if (i.semanticRevision > 1) return wait.promise;
      input = i;
      i.selection.subscribe(listener);
      i.map.listen("click", () => Promise.reject(Error("map-listener")));
      return renderer(layers, () => ({})).build(i);
    },
  });
  const e = await f.create();
  await tick();
  await input.selection.select({});
  expect(listener).toHaveBeenCalledOnce();
  f.map.fire("click");
  await tick();
  expect(f.errors.some((e) => e.message === "map-listener")).toBe(true);
  await f.update(e.id, 2, 1);
  await tick();
  expect(listener).toHaveBeenCalledOnce();
  wait.reject(Error("done"));
  await tick();
});

it.each(["retry", "deletion", "withdrawal", "termination"])(
  "revalidates activation when old controlled highlight removal triggers %s",
  async (action) => {
    const f = await fixture(),
      layers = [],
      highlight = layer();
    let input,
      triggered = false,
      retryToken;
    const registration = await f.register(
      renderer(layers, (i) => {
        input = i;
        const object = layers.at(-1);
        const surface = i.interactions.createSurface({
          id: "object",
          target: object,
        });
        i.interactions.bind({
          id: "pick",
          surface,
          event: "click",
          resolve: () => ({}),
        });
        return {
          presentation: {
            anchor: () => ({ lat: 1, lng: 2 }),
            highlight(ref, context) {
              context.map.attachLayer(highlight);
            },
          },
        };
      }),
    );
    const entry = await f.create();
    await tick();
    const oldHandle = f.capabilities.presentation.resolve(entry.id, {});
    await oldHandle.highlight({ scope: f.consumer });
    highlight.remove.mockImplementation(function () {
      this.attached = false;
      if (triggered) return;
      triggered = true;
      if (action === "retry")
        retryToken = f.rendering.applicationApi.retry(entry.id).pendingToken;
      if (action === "deletion") {
        f.controls.record.state = "removing";
        f.rendering.lifecycle.afterLogicalRemoval(f.controls.record);
      }
      if (action === "withdrawal")
        void registration.handle.dispose().catch(() => {});
      if (action === "termination") void f.rendering.close().catch(() => {});
    });
    f.rendering.applicationApi.retry(entry.id);
    await tick();
    expect(triggered).toBe(true);
    expect(oldHandle.isCurrent()).toBe(false);
    expect(highlight.attached).toBe(false);
    expect(layers[0].attached).toBe(false);
    expect(layers[1].attached).toBe(false);
    if (action === "retry") {
      expect(retryToken).toBe("3");
      expect(f.rendering.applicationApi.getStatus(entry.id)).toMatchObject({
        state: "active",
        currentToken: retryToken,
        pendingToken: null,
        fallbackToken: null,
      });
      expect(layers.map((object) => object.attached)).toEqual([
        false,
        false,
        true,
      ]);
      const freshHandle = f.capabilities.presentation.resolve(entry.id, {});
      expect(freshHandle.token).toBe(retryToken);
      expect(freshHandle.isCurrent()).toBe(true);
      layers[1].fire("click");
      await tick();
      expect(
        f.semantic.selection.createFacade(f.consumer).getCurrent(),
      ).toBeNull();
      layers[2].fire("click");
      await tick();
      expect(
        f.semantic.selection.createFacade(f.consumer).getCurrent(),
      ).toMatchObject({ entryId: entry.id });
      await expect(input.selection.select({})).resolves.toMatchObject({
        entryId: entry.id,
      });
    } else {
      expect(layers.every((object) => !object.attached)).toBe(true);
      if (action === "termination")
        expect(() =>
          f.rendering.applicationApi.getStatus(entry.id),
        ).toThrowError(
          expect.objectContaining({ code: "RENDERING_TERMINATED" }),
        );
      else {
        expect(f.capabilities.presentation.resolve(entry.id, {})).toBeNull();
        expect(f.rendering.applicationApi.getStatus(entry.id)).toEqual(
          action === "deletion"
            ? null
            : expect.objectContaining({
                state: "unavailable",
                currentToken: null,
                pendingToken: null,
              }),
        );
      }
      for (const object of layers) object.fire("click");
      await tick();
      expect(
        f.semantic.selection.createFacade(f.consumer).getCurrent(),
      ).toBeNull();
    }
  },
);

// Phase 4G contract amendment: retain the accepted 4F generation fixture and
// verify the additional notification without changing rendering/status policy.
describe("Phase 4G presentation invalidation signal", () => {
  it.each(["hide", "replacement", "withdrawal", "deletion", "consumer", "termination"])(
    "revokes authority before abort delivery on %s and removes both forwarding listeners",
    async (trigger) => {
      const f = await fixture();
      let exposure;
      const registration = await f.register({
        build(input) {
          exposure = input;
          return { presentation: { anchor: () => ({ lat: 35, lng: 135 }) } };
        },
      });
      const entry = await f.create();
      await tick();
      const added = vi.spyOn(AbortSignal.prototype, "addEventListener");
      const removed = vi.spyOn(AbortSignal.prototype, "removeEventListener");
      const handle = f.capabilities.presentation.resolve(entry.id, {});
      const sources = added.mock.calls.map((args, index) => ({ args, source: added.mock.contexts[index] }));
      expect(sources).toHaveLength(2);
      const abort = vi.fn(() => expect(handle.isCurrent()).toBe(false));
      handle.signal.addEventListener("abort", abort);
      const status = vi.fn();
      f.capabilities.rendering.subscribe(status, { emitCurrent: false });
      if (trigger === "hide") await f.semantic.entries.setVisible(f.consumer, entry.id, false);
      if (trigger === "replacement") await f.update(entry.id, 2, 1);
      if (trigger === "withdrawal") await registration.handle.dispose();
      if (trigger === "deletion") await f.semantic.entries.remove(f.consumer, entry.id);
      if (trigger === "consumer") await f.consumer.dispose();
      if (trigger === "termination") await f.rendering.close();
      await tick();
      expect(handle.signal.aborted).toBe(true);
      expect(abort).toHaveBeenCalledOnce();
      for (const { args, source } of sources) {
        expect(removed.mock.calls.some((call, index) => call[0] === "abort" &&
          call[1] === args[1] && removed.mock.contexts[index] === source)).toBe(true);
      }
      added.mockRestore();
      removed.mockRestore();
      if (trigger === "termination") expect(status).not.toHaveBeenCalled();
      if (trigger === "hide") {
        await f.semantic.entries.setVisible(f.consumer, entry.id, true);
        await tick();
        const fresh = f.capabilities.presentation.resolve(entry.id, {});
        expect(fresh.token).toBe(handle.token);
        expect(fresh.signal.aborted).toBe(false);
        expect(handle.isCurrent()).toBe(false);
      }
      expect(exposure).toBeDefined();
    },
  );

  it("permanently invalidates a handle on revision advancement with the same token", async () => {
    const f = await fixture();
    await f.register({
      build() { return { presentation: { anchor: () => ({ lat: 35, lng: 135 }) },
        prepareUpdate: () => ({ mode: "nonthrowing", nextPresentation: {
          anchor: () => ({ lat: 35, lng: 135 }),
        }, preflight() {}, commit() {}, rollback() {} }) }; },
      planChange: () => "update",
    });
    const entry = await f.create();
    await tick();
    const old = f.capabilities.presentation.resolve(entry.id, {});
    await f.update(entry.id, 2, 1);
    await tick();
    const fresh = f.capabilities.presentation.resolve(entry.id, {});
    expect(fresh.token).toBe(old.token);
    expect(fresh.revision).toBe(2);
    expect(old.signal.aborted).toBe(true);
    expect(old.isCurrent()).toBe(false);
    expect(fresh.signal.aborted).toBe(false);
  });

  it("returns null and removes partial listeners if consumer closure races registration", async () => {
    const f = await fixture();
    await f.register({ build() { return { presentation: { anchor: () => ({ lat: 35, lng: 135 }) } }; } });
    const entry = await f.create();
    await tick();
    const nativeAdd = f.consumer.signal.addEventListener.bind(f.consumer.signal);
    let closing, forwarder;
    vi.spyOn(f.consumer.signal, "addEventListener").mockImplementation((type, fn, options) => {
      forwarder = fn;
      closing = f.consumer.dispose();
      nativeAdd(type, fn, options);
    });
    const remove = vi.spyOn(f.consumer.signal, "removeEventListener");
    expect(f.capabilities.presentation.resolve(entry.id, {})).toBeNull();
    await closing;
    expect(remove).toHaveBeenCalledWith("abort", forwarder);
  });
});


it("Phase 4G invalidation removes a listener attached after exposure termination during registration", async () => {
  const f = await fixture();
  await f.register({ build() { return { presentation: { anchor: () => ({ lat: 35, lng: 135 }) } }; } });
  const entry = await f.create();
  await tick();
  const nativeAdd = AbortSignal.prototype.addEventListener;
  let closing, forwarder, source;
  const added = vi.spyOn(AbortSignal.prototype, "addEventListener").mockImplementation(function (type, fn, options) {
    if (!source) {
      source = this;
      forwarder = fn;
      closing = f.rendering.close();
    }
    nativeAdd.call(this, type, fn, options);
  });
  const removed = vi.spyOn(AbortSignal.prototype, "removeEventListener");
  try {
    expect(f.capabilities.presentation.resolve(entry.id, {})).toBeNull();
    await closing;
    expect(removed.mock.calls.some((args, index) => args[0] === "abort" &&
      args[1] === forwarder && removed.mock.contexts[index] === source)).toBe(true);
  } finally {
    added.mockRestore();
    removed.mockRestore();
  }
});
