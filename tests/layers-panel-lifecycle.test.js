import { fixture, photo, click } from "./helpers/photo-panel-fixture.js";
import { describe, expect, it, vi } from "vitest";
import { byClass, settle } from "./helpers/scoped-dom.js";
import { photoDomainKey } from "../src/domains/keys.js";
import * as scopedDom from "../src/ui/scoped-dom.js";
import { panelServiceKey } from "../src/plugins/contracts/panel.js";

describe("Phase 4G actual production plugins", () => {
  it("ignores a bulk operation registered by a failing adapter mount", async () => {
    const f = await fixture(["tilia-layers"]);
    const setExpanded = vi.fn();
    await photo(f);
    await f.app.use({ id: "x-broken-disclosure", setup(context) {
      context.contributions.layers.register(photoDomainKey, { mount({ setExpansionHandler }) {
        setExpansionHandler(setExpanded);
        throw new Error("adapter mount failed");
      } });
    } });
    click(f, "Layers"); await settle();
    const bulk = byClass(f.map.container, "tilia-layer-bulk-disclosure");
    expect(bulk.every(button => button.disabled)).toBe(true);
    for (const button of bulk) button.click();
    expect(setExpanded).not.toHaveBeenCalled();
    expect(byClass(f.map.container, "tilia-layer-name")[0].textContent).toMatch(/^photo /);
  });

  it("uses generation-safe panel handles, contributor lifetimes and owned control cleanup", async () => {
    const f = await fixture(); await photo(f); click(f, "Layers"); await settle();
    const panel = f.context.services.require(panelServiceKey);
    const old = panel.open({ id: "old", title: "Old", mount() {} });
    panel.open({ id: "new", title: "New", mount() {} }); await old.dispose();
    expect(panel.isOpen("new")).toBe(true);
    for (const id of ["tilia-file-import", "tilia-settings", "tilia-layers"]) await f.app.unuse(id);
    await f.app.unuse("tilia-panel");
    expect(byClass(f.map.container, "tilia-side-panel")).toHaveLength(0);
    expect(byClass(f.map.container, "tilia-file-import-control")).toHaveLength(0);
    expect(byClass(f.map.container, "tilia-settings-control")).toHaveLength(0);
    expect(byClass(f.map.container, "tilia-layers-control")).toHaveLength(0);
    expect(f.app.entries.list()).toHaveLength(1);
  });

  it("file transport uses registry discovery, continues after failures, reports names and resets input", async () => {
    const f = await fixture(["tilia-file-import", "tilia-status"]);
    const dispatches = [];
    await f.app.use({ id: "x-input", setup(context) { context.inputs.register({ id: "test-file", discovery: { extensions: [".test"] }, recognize: () => true,
      async handle({ input }) { dispatches.push(input.name); if (input.name === "bad.test") throw new Error("bad input"); return { name: input.name }; } }); } });
    const input = byClass(f.map.container, "tilia-file-label")[0].children[0];
    expect(input.accept).toBe(".test"); input.files = [{ name: "bad.test" }, { name: "good.test" }]; input.value = "chosen";
    input.dispatchEvent(new Event("change")); await settle();
    expect(dispatches).toEqual(["bad.test", "good.test"]); expect(input.value).toBe("");
    expect(byClass(f.map.container, "tilia-status-text")[0].textContent).toContain("Loaded 1 file(s) from file. bad.test: bad input; good.test");
  });

  it("isolates a throwing layers adapter while preserving the panel, generic controls and unrelated rows", async () => {
    const f = await fixture(["tilia-layers"]); const broken = await photo(f), other = await photo(f);
    let finish;
    const gate = new Promise((r) => { finish = r; });
    const cleanup = vi.fn(async (id) => { if (id === broken.id) await gate; });
    await f.app.use({ id: "x-throwing-layer", setup(context) {
      context.contributions.layers.register(photoDomainKey, { mount({ container, scope, entry }) {
        const node = container.ownerDocument.createElement("div"); node.className = "partial-adapter"; container.appendChild(node);
        scope.defer(async () => { await cleanup(entry.id); container.replaceChildren(); }, { retry: "safe" });
        if (entry.id === broken.id) throw new Error("layers adapter failed");
        node.textContent = "Other row";
      } });
    } });
    click(f, "Layers"); await settle();
    const panel = f.context.services.require(panelServiceKey);
    expect(panel.isOpen("layers")).toBe(true);
    expect(byClass(f.map.container, "tilia-layer-item")).toHaveLength(2);
    expect(byClass(f.map.container, "tilia-layer-name")[0].textContent).toBe(`photo ${broken.id}`);
    expect(cleanup).toHaveBeenCalledWith(broken.id);
    expect(byClass(f.map.container, "partial-adapter")).toHaveLength(1);
    finish(); await settle();
    expect(byClass(f.map.container, "tilia-layer-name")[0].textContent).toBe(`photo ${broken.id}`);
    let toggles = byClass(f.map.container, "tilia-layer-visible");
    toggles[0].checked = false; toggles[0].dispatchEvent(new Event("change")); await settle();
    expect(f.app.entries.get(broken.id).visible).toBe(false); expect(panel.isOpen("layers")).toBe(true);
    toggles = byClass(f.map.container, "tilia-layer-visible");
    toggles[1].checked = false; toggles[1].dispatchEvent(new Event("change")); await settle();
    expect(f.app.entries.get(other.id).visible).toBe(false);
    byClass(f.map.container, "tilia-layer-delete-button")[0].click(); await settle();
    expect(f.app.entries.get(broken.id)).toBeNull(); expect(panel.isOpen("layers")).toBe(true);
    expect(byClass(f.map.container, "tilia-layer-item")).toHaveLength(1);
    byClass(f.map.container, "tilia-layer-delete-button")[0].click(); await settle();
    expect(f.app.entries.get(other.id)).toBeNull(); expect(panel.isOpen("layers")).toBe(true);
  });

  it("owns requested view scopes across closure and retires them with entries or adapter registrations", async () => {
    const f = await fixture(["tilia-layers"]);
    const panel = f.context.services.require(panelServiceKey);
    const states = new Map(), mounts = new Map(), cleanups = vi.fn();
    let stateless;
    const adapter = { id: "x-stateful-layer", setup(context) {
      context.contributions.layers.register(photoDomainKey, { mount({ entry, scope, header, getViewStateScope }) {
        mounts.set(entry.id, scope);
        header.appendChild(f.doc.createElement("button"));
        if (entry.id === stateless.id) return;
        const state = getViewStateScope();
        expect(getViewStateScope()).toBe(state);
        if (states.get(entry.id) !== state) state.defer(() => cleanups(entry.id), { retry: "safe" });
        states.set(entry.id, state);
      } });
    } };
    const removed = await photo(f), cleared = await photo(f);
    stateless = await photo(f);
    await f.app.use(adapter);
    click(f, "Layers"); await settle();
    const oldMount = mounts.get(removed.id), removedState = states.get(removed.id);
    expect(states.size).toBe(2);
    await panel.close("layers"); await settle();
    expect(oldMount.alive).toBe(false);
    expect(removedState.alive).toBe(true);
    click(f, "Layers"); await settle();
    expect(states.get(removed.id)).toBe(removedState);
    expect(mounts.get(removed.id)).not.toBe(oldMount);
    await panel.close("layers"); await settle();

    await f.app.entries.remove(removed.id); await settle();
    expect(removedState.alive).toBe(false);
    expect(states.get(cleared.id).alive).toBe(true);
    click(f, "Layers"); await settle();
    byClass(f.map.container, "tilia-layer-clear-button")[0].click(); await settle();
    expect(states.get(cleared.id).alive).toBe(false);
    expect(cleanups.mock.calls).toEqual([[removed.id], [cleared.id]]);

    const retained = await photo(f);
    const retired = states.get(retained.id);
    await panel.close("layers"); await settle();
    await f.app.unuse(adapter.id); await settle();
    expect(retired.alive).toBe(false);
    await f.app.use(adapter);
    click(f, "Layers"); await settle();
    expect(states.get(retained.id)).not.toBe(retired);
    expect(states.get(retained.id).alive).toBe(true);
  });

  it.each(["Entry removal", "Delete all", "adapter unregistration"])(
    "rejects a synchronous view scope request from an abort listener during %s", async (retirement) => {
      const f = await fixture(["tilia-layers"]);
      const entry = await photo(f);
      const abort = vi.fn();
      let mountScope, viewScope, recreated, rejection;
      const adapter = { id: "x-reentrant-view-state", setup(context) {
        context.contributions.layers.register(photoDomainKey, { mount({ scope, getViewStateScope }) {
          mountScope = scope;
          viewScope = getViewStateScope();
          viewScope.signal.addEventListener("abort", () => {
            abort(scope.alive);
            try { recreated = getViewStateScope(); }
            catch (error) { rejection = error; }
          }, { once: true });
        } });
      } };
      await f.app.use(adapter);
      click(f, "Layers"); await settle();
      const row = byClass(f.map.container, "tilia-layer-item")[0];
      expect(viewScope.alive).toBe(true);

      if (retirement === "Entry removal") await f.app.entries.remove(entry.id);
      else if (retirement === "Delete all") await f.app.entries.clear();
      else await f.app.unuse(adapter.id);
      await settle();

      expect(abort.mock.calls).toEqual([[true]]);
      expect(viewScope.alive).toBe(false);
      expect(mountScope.alive).toBe(false);
      if (retirement === "adapter unregistration") {
        expect(byClass(row, "tilia-layer-name")[0].textContent).toBe(`photo ${entry.id}`);
      } else {
        expect(f.app.entries.get(entry.id)).toBeNull();
        expect(row.parentNode).toBeNull();
      }
      expect(recreated?.alive ?? false).toBe(false);
      expect(recreated).toBeUndefined();
      expect(rejection).toBeInstanceOf(Error);
    });

  it("preserves the replacement Layers mount and view state when the old adapter mount throws", async () => {
    const f = await fixture(["tilia-layers"]);
    const entry = await photo(f), panel = f.context.services.require(panelServiceKey);
    const mounts = [], onChange = vi.fn(), oldCleanup = vi.fn();
    const { descriptor: launcher } = f.context.contributions.toolbar.getSnapshot().find(item => item.id === "tilia-layers");
    await f.app.use({ id: "x-reentrant-layer-mount", setup(context) {
      context.contributions.layers.register(photoDomainKey, { mount({ scope, container, leading, header, getViewStateScope }) {
        const state = getViewStateScope();
        const slots = [container, leading, header];
        for (const slot of slots) slot.appendChild(f.doc.createElement("button"));
        mounts.push({ scope, state, slots });
        if (mounts.length === 1) {
          scope.defer(oldCleanup, { retry: "safe" });
          void panel.close("layers");
          // Invoke the contribution directly to exercise reentrancy beyond the toolbar's pending-click guard.
          launcher.activate();
          throw new Error("old layers mount failed");
        }
        const subscription = context.entries.subscribe(state.guard(onChange), { emitCurrent: false });
        state.defer(() => subscription.unsubscribe(), { retry: "safe" });
      } });
    } });

    click(f, "Layers"); await settle();
    expect(mounts).toHaveLength(2);
    const [old, replacement] = mounts;
    expect(panel.isOpen("layers")).toBe(true);
    expect(old.scope.alive).toBe(false);
    expect(oldCleanup).toHaveBeenCalledOnce();
    expect(old.slots.every(slot => slot.parentNode === null)).toBe(true);
    expect(replacement.scope.alive).toBe(true);
    expect(replacement.state).toBe(old.state);
    expect(replacement.state.alive).toBe(true);
    const [row] = byClass(f.map.container, "tilia-layer-item");
    expect(replacement.slots.every(slot => row.contains(slot))).toBe(true);

    await f.app.entries.setVisible(entry.id, false);
    expect(onChange).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: "visibility-changed" }));
    await f.app.entries.remove(entry.id); await settle();
    expect(replacement.state.alive).toBe(false);
    expect(replacement.scope.alive).toBe(false);
    expect(row.parentNode).toBeNull();
    await photo(f);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("cleans a failed old panel generation without closing a same-ID reentrant replacement", async () => {
    const f = await fixture(["tilia-panel"]), panel = f.context.services.require(panelServiceKey);
    const cleanup = vi.fn(), action = vi.fn(); let oldScope, oldContainer, newer;
    expect(() => panel.open({ id: "same", title: "Old", mount({ container, scope }) {
      oldScope = scope; oldContainer = container;
      scope.defer(() => { expect(scope.alive).toBe(false); cleanup(); }, { retry: "safe" });
      newer = panel.open({ id: "same", title: "New", mount({ container, scope }) {
        const button = container.ownerDocument.createElement("button"); button.className = "replacement-action";
        container.appendChild(button); button.focus(); const listener = scope.guard(action);
        button.addEventListener("click", listener);
        scope.defer(() => button.removeEventListener("click", listener), { retry: "safe" });
      } });
      throw new Error("old mount failed");
    } })).toThrow("old mount failed");
    expect(oldScope.alive).toBe(false); expect(panel.isOpen("same")).toBe(true);
    await settle(); expect(cleanup).toHaveBeenCalledOnce(); expect(oldContainer.parentNode).toBeNull();
    expect(byClass(f.map.container, "tilia-side-panel")[0].classList.contains("tilia-side-panel-hidden")).toBe(false);
    expect(byClass(f.map.container, "tilia-side-panel-title")[0].textContent).toBe("New");
    expect(f.doc.activeElement).toBe(byClass(f.map.container, "replacement-action")[0]);
    byClass(f.map.container, "replacement-action")[0].click(); expect(action).toHaveBeenCalledOnce();
    await newer.dispose(); expect(panel.isOpen("same")).toBe(false);
  });

  it("quarantines a contributor on host-mount cleanup failure and retries it through app.unuse", async () => {
    const f = await fixture(["tilia-layers"]); await photo(f);
    let fail = true;
    const cleanup = vi.fn(() => { if (fail) throw new Error("adapter cleanup failed"); });
    const plugin = { id: "x-residual-adapter", setup(context) {
      context.contributions.layers.register(photoDomainKey, { mount({ scope }) {
        scope.defer(cleanup, { label: "adapter-resource", retry: "safe" });
      } });
    } };
    await f.app.use(plugin); click(f, "Layers"); await settle();
    await expect(f.app.unuse(plugin.id)).rejects.toMatchObject({ code: "PLUGIN_TEARDOWN_FAILED" });
    expect(f.app.hasPlugin(plugin.id)).toBe(false);
    await expect(f.app.use(plugin)).rejects.toMatchObject({ code: "PLUGIN_QUARANTINED" });
    await expect(f.app.unuse(plugin.id)).rejects.toMatchObject({ code: "PLUGIN_TEARDOWN_FAILED" });
    fail = false; await f.app.unuse(plugin.id);
    const calls = cleanup.mock.calls.length; await f.app.unuse(plugin.id); expect(cleanup).toHaveBeenCalledTimes(calls);
    expect(f.context.services.require(panelServiceKey).isOpen("layers")).toBe(true);
    expect(f.app.entries.list()).toHaveLength(1);
    await f.app.use(plugin); expect(f.app.hasPlugin(plugin.id)).toBe(true);
  });

  it.each(["abort", "focus", "cleanup"].flatMap((source) => [[source, "same-ID"], [source, "different-ID"]]))(
    "%s reentrant panel opening (%s) leaves only the latest request live", async (source, identity) => {
      const f = await fixture(["tilia-panel"]), panel = f.context.services.require(panelServiceKey);
      const records = [], requestedMount = vi.fn();
      const id = (label) => identity === "same-ID" ? "same" : label;
      const outside = f.doc.createElement("button"); f.doc.body.appendChild(outside); outside.focus();
      let intervening, finish, started;
      const gate = new Promise((r) => { finish = r; }), cleaning = new Promise((r) => { started = r; });
      const open = (label) => panel.open({ id: id(label), title: label, mount({ container, scope }) {
        const action = vi.fn(), cleanup = vi.fn();
        const button = f.doc.createElement("button"); button.textContent = label; container.appendChild(button); button.focus();
        const click = scope.guard(action); button.addEventListener("click", click);
        scope.defer(() => { expect(scope.alive).toBe(false); button.removeEventListener("click", click); cleanup(); }, { retry: "safe" });
        records.push({ label, container, scope, button, action, cleanup });
        if (label === "requested") requestedMount();
        if (label === "old" && source === "abort") scope.signal.addEventListener("abort", () => {
          expect(scope.alive).toBe(false); intervening = open("intervening");
        }, { once: true });
        if (label === "old" && source === "cleanup") scope.defer(async () => {
          started(); await gate; expect(scope.alive).toBe(false); intervening = open("intervening");
        }, { retry: "safe" });
      } });
      const old = open("old");
      if (source === "focus") {
        let fired = false;
        const focus = outside.focus.bind(outside);
        vi.spyOn(outside, "focus").mockImplementation(() => {
          expect(records[0].scope.alive).toBe(false); focus();
          if (!fired) { fired = true; intervening = open("intervening"); }
        });
      }
      const requested = open("requested");
      expect(byClass(f.map.container, "tilia-panel-content")).toHaveLength(1);
      expect(records.filter((r) => r.scope.alive).map((r) => r.label))
        .toEqual([source === "cleanup" ? "requested" : "intervening"]);
      if (source === "cleanup") {
        await cleaning;
        expect(panel.isOpen(id("requested"))).toBe(true);
        expect(byClass(f.map.container, "tilia-panel-content")).toHaveLength(1);
        finish();
      }
      await old.dispose(); await requested.dispose();
      expect(requestedMount).toHaveBeenCalledTimes(source === "cleanup" ? 1 : 0);
      expect(records.filter((r) => r.scope.alive).map((r) => r.label)).toEqual(["intervening"]);
      expect(panel.isOpen(id("intervening"))).toBe(true);
      const winner = records.find((r) => r.label === "intervening");
      expect(byClass(f.map.container, "tilia-panel-content")).toEqual([winner.container]);
      expect(byClass(f.map.container, "tilia-side-panel-title")[0].textContent).toBe("intervening");
      expect(byClass(f.map.container, "tilia-side-panel")[0].classList.contains("tilia-side-panel-hidden")).toBe(false);
      expect(f.doc.activeElement).toBe(winner.button);
      winner.button.click(); expect(winner.action).toHaveBeenCalledOnce();
      for (const record of records.filter((r) => r !== winner)) {
        expect(record.scope.alive).toBe(false); expect(record.container.parentNode).toBeNull();
        expect(record.cleanup).toHaveBeenCalledOnce(); record.button.click(); expect(record.action).not.toHaveBeenCalled();
      }
      await old.dispose(); await requested.dispose();
      expect(f.doc.activeElement).toBe(winner.button); expect(winner.scope.alive).toBe(true);
      await panel.close(); await intervening.dispose();
      expect(records.every((r) => !r.scope.alive)).toBe(true);
      expect(byClass(f.map.container, "tilia-panel-content")).toHaveLength(0);
      expect(byClass(f.map.container, "tilia-side-panel")[0].classList.contains("tilia-side-panel-hidden")).toBe(true);
      for (const record of records) expect(record.cleanup).toHaveBeenCalledOnce();
    },
  );

  it("reports superseded panel cleanup failure, retains quarantine and retries without changing the newer panel", async () => {
    const f = await fixture(["tilia-panel"]), panel = f.context.services.require(panelServiceKey);
    const report = vi.spyOn(scopedDom, "reportError");
    let fail = true, oldScope, replacementScope, replacement, oldContainer;
    const cleanup = vi.fn(() => { if (fail) throw new Error("old panel cleanup failed"); });
    const old = panel.open({ id: "old", title: "Old", mount({ container, scope }) {
      oldScope = scope; oldContainer = container;
      scope.defer(cleanup, { retry: "safe" });
      scope.signal.addEventListener("abort", () => {
        replacement = panel.open({ id: "replacement", title: "Replacement", mount({ scope }) { replacementScope = scope; } });
      }, { once: true });
    } });
    const requested = panel.open({ id: "requested", title: "Requested", mount() {} });
    await expect(old.dispose()).rejects.toMatchObject({ code: "SCOPE_DISPOSAL_FAILED" });
    expect(report).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ code: "SCOPE_DISPOSAL_FAILED" }));
    expect(oldScope.alive).toBe(false); expect(oldContainer.parentNode).toBeNull();
    expect(replacementScope.alive).toBe(true); expect(panel.isOpen("replacement")).toBe(true);
    await requested.dispose(); expect(panel.isOpen("replacement")).toBe(true);
    await expect(f.app.unuse("tilia-panel")).rejects.toMatchObject({ code: "PLUGIN_TEARDOWN_FAILED" });
    await expect(f.app.use("tilia-panel")).rejects.toMatchObject({ code: "PLUGIN_QUARANTINED" });
    fail = false; await f.app.unuse("tilia-panel");
    expect(replacementScope.alive).toBe(false); expect(cleanup).toHaveBeenCalledTimes(3);
    await f.app.use("tilia-panel");
    const fresh = f.context.services.require(panelServiceKey);
    fresh.open({ id: "fresh", title: "Fresh", mount() {} });
    await old.dispose(); await replacement.dispose();
    expect(fresh.isOpen("fresh")).toBe(true);
  });

  it.each(["same-ID", "different-ID"])("ordinary close preserves an abort-opened %s panel and its focus", async (identity) => {
    const f = await fixture(["tilia-panel"]), panel = f.context.services.require(panelServiceKey);
    const outside = f.doc.createElement("button"); f.doc.body.appendChild(outside); outside.focus();
    let oldScope, nextScope, next, button;
    const action = vi.fn();
    const old = panel.open({ id: "old", title: "Old", mount({ scope }) {
      oldScope = scope;
      scope.signal.addEventListener("abort", () => {
        next = panel.open({ id: identity === "same-ID" ? "old" : "next", title: "Next", mount({ container, scope }) {
          nextScope = scope; button = f.doc.createElement("button"); container.appendChild(button); button.focus();
          const listener = scope.guard(action); button.addEventListener("click", listener);
          scope.defer(() => button.removeEventListener("click", listener), { retry: "safe" });
        } });
      }, { once: true });
    } });
    await panel.close();
    expect(oldScope.alive).toBe(false); expect(nextScope.alive).toBe(true);
    expect(byClass(f.map.container, "tilia-panel-content")).toHaveLength(1);
    expect(byClass(f.map.container, "tilia-side-panel-title")[0].textContent).toBe("Next");
    expect(f.doc.activeElement).toBe(button);
    await old.dispose(); expect(nextScope.alive).toBe(true); expect(f.doc.activeElement).toBe(button);
    button.click(); expect(action).toHaveBeenCalledOnce();
    await next.dispose(); expect(nextScope.alive).toBe(false);
    expect(byClass(f.map.container, "tilia-panel-content")).toHaveLength(0);
  });

  it("reports a throwing reentrant focus callback while preserving its newer panel", async () => {
    const f = await fixture(["tilia-panel"]), panel = f.context.services.require(panelServiceKey);
    const report = vi.spyOn(scopedDom, "reportError");
    const outside = f.doc.createElement("button"); f.doc.body.appendChild(outside); outside.focus();
    let button, newer, fired = false;
    const old = panel.open({ id: "old", title: "Old", mount() {} });
    vi.spyOn(outside, "focus").mockImplementation(() => {
      if (fired) return; fired = true;
      newer = panel.open({ id: "new", title: "New", mount({ container }) {
        button = f.doc.createElement("button"); container.appendChild(button); button.focus();
      } });
      throw new Error("focus callback failed");
    });
    const mounted = vi.fn();
    const requested = panel.open({ id: "requested", title: "Requested", mount: mounted });
    await old.dispose(); await requested.dispose();
    expect(mounted).not.toHaveBeenCalled(); expect(panel.isOpen("new")).toBe(true);
    expect(f.doc.activeElement).toBe(button); expect(byClass(f.map.container, "tilia-panel-content")).toHaveLength(1);
    expect(report).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ message: "focus callback failed" }));
    await newer.dispose();
  });
});
