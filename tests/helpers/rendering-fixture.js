import { vi } from "vitest";
import { defineDomainKey, cloneAndFreezePlainData } from "../../src/domains/index.js";
import { createScopeController } from "../../src/ownership/index.js";
import { createSemanticFoundation } from "../../src/semantic-foundation.js";
import { createRenderingCoordinator } from "../../src/rendering/coordinator.js";

const tick = async () => {
  for (let i = 0; i < 25; i++) await Promise.resolve();
};
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
};
function evented() {
  const listeners = new Map();
  return {
    on: vi.fn((type, callback) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(callback);
    }),
    off: vi.fn((type, callback) => listeners.get(type)?.delete(callback)),
    fire(type, event = {}) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn({ ...event, type });
    },
    listenerCount: () =>
      [...listeners.values()].reduce((a, b) => a + b.size, 0),
  };
}
function layer() {
  return {
    ...evented(),
    options: {},
    attached: false,
    addTo: vi.fn(function () {
      this.attached = true;
      return this;
    }),
    remove: vi.fn(function () {
      this.attached = false;
    }),
  };
}
async function fixture() {
  const appRoot = createScopeController({ label: "app" });
  await appRoot.commit();
  const map = evented(),
    errors = [];
  let semantic;
  const rendering = createRenderingCoordinator({
    applicationController: appRoot,
    map,
    getSemantics: () => semantic,
    onError: (error) => errors.push(error),
  });
  const controls = { reconcile: null, record: null };
  semantic = await createSemanticFoundation({
    entryRenderingLifecycle: {
      ...rendering.lifecycle,
      afterCreated(record) {
        controls.record = record;
        rendering.lifecycle.afterCreated(record);
      },
    },
    onError: (error) => errors.push(error),
  });
  const key = defineDomainKey({ id: "test-domain" }),
    providerRoot = createScopeController({ label: "provider" });
  semantic.domains
    .createFacade({
      scope: providerRoot.scope,
      stage: (d) => providerRoot.stage(d),
    })
    .provide(key, {
      prepareCreate: ({ value }) => ({
        instance: value,
        snapshot: cloneAndFreezePlainData({ value }),
      }),
      prepareMutation: ({ command }) => ({
        changed: true,
        nextInstance: command,
        nextSnapshot: cloneAndFreezePlainData({ value: command }),
        change: Object.freeze({ kind: "value" }),
      }),
      getSnapshot: (value) => cloneAndFreezePlainData({ value }),
      selection: {
        canonicalize: ({ revision }) => Object.freeze({ revision }),
        equals: (left, right) => left?.revision === right?.revision,
        resolve: ({ instance }) => Object.freeze({ value: instance }),
        reconcile: () => {
          controls.reconcile?.();
          return Object.freeze({ type: "refreshed" });
        },
      },
    });
  await providerRoot.commit();
  const consumer = appRoot.scope.child({ label: "consumer" });
  let nextPlugin = 0;
  async function register(definition) {
    const root = createScopeController({ label: `renderer-${++nextPlugin}` });
    const post = [];
    const handle = rendering.registry
      .createFacade({
        scope: root.scope,
        stage: (d) => root.stage(d),
        enqueuePostCommit: (fn) => post.push(fn),
      })
      .register(key, definition);
    await root.commit();
    post.forEach((fn) => fn());
    await tick();
    return { root, handle };
  }
  const create = () => semantic.entries.create(consumer, key, 1);
  const update = (id, value, revision) =>
    semantic.entries.update(consumer, id, key, value, {
      expectedRevision: revision,
    });
  const capabilities = rendering.createCapabilities({
    scope: consumer,
    stage: () => {},
  });
  return {
    appRoot,
    map,
    semantic,
    key,
    consumer,
    rendering,
    errors,
    register,
    create,
    update,
    capabilities,
    controls,
  };
}
function renderer(layers, extra = {}) {
  return {
    build(input) {
      const object = layer();
      layers.push(object);
      input.resources.own(object, () => {});
      input.map.attachLayer(object);
      return {
        presentation: { anchor: () => ({ lat: 35, lng: 135 }) },
        ...extra(input, object),
      };
    },
  };
}

export { tick, deferred, layer, fixture, renderer };
