import { createOwnedPanelOpener } from "../../ui/panel-mount.js";
import { statusServiceKey } from "../contracts/status.js";
import { panelServiceKey } from "../contracts/panel.js";
import { listen, node, reportError } from "../../ui/scoped-dom.js";
import { registerLauncher } from "../../ui/toolbar-launcher.js";
export default Object.freeze({
  id: "tilia-layers", requires: ["tilia-panel", "tilia-toolbar"],
  setup(context, options = {}) {
    context.styles.use({ id: "tilia-layers-ui", href: new URL("./layers.css", import.meta.url).href });
    const panel = context.services.require(panelServiceKey), report = (e) => reportError(context, e);
    const openPanel = createOwnedPanelOpener(context.scope, panel, report);
    // View state belongs to the current Entry and adapter registration, across panel mounts.
    const viewStates = new Map();
    const discardViewState = (id) => {
      const record = viewStates.get(id);
      if (!record) return;
      viewStates.delete(id);
      void record.scope.dispose().catch(report);
    };
    context.scope.defer(() => viewStates.clear(), { retry: "safe" });
    context.entries.subscribe((event) => {
      if (event.type === "removed") discardViewState(event.previous.id);
      if (event.type === "cleared") for (const id of viewStates.keys()) discardViewState(id);
    }, { emitCurrent: false });
    context.contributions.layers.subscribe(() => {
      for (const [id, record] of viewStates) {
        if (context.contributions.layers.get(record.domain) !== record.adapter) discardViewState(id);
      }
    }, { emitCurrent: false });
    registerLauncher(context, options, { kind: "action", label: "Layers", iconText: "L", className: "tilia-layers-control", activate() {
      if (panel.isOpen("layers")) return panel.close("layers");
      openPanel({ id: "layers", title: "Layers", layout: "side", mount({ container, scope }) {
        container.classList.add("tilia-layers-panel-content");
        const mutations = node(container, "fieldset", "tilia-layer-mutations");
        const actions = node(mutations, "div", "tilia-layer-actions");
        const list = node(mutations, "ul", "tilia-layer-list"), rows = new Map();
        const bulkButton = (name, className, expanded) => {
          const button = node(actions, "button", `tilia-control-button tilia-layer-bulk-disclosure ${className}`);
          button.type = "button";
          button.title = name;
          button.setAttribute("aria-label", name);
          button.disabled = true;
          listen(scope, button, "click", () => {
            if (button.disabled || mutations.disabled) return;
            for (const row of [...rows.values()]) {
              if (!row.adapterScope?.alive || !row.setExpanded) continue;
              try { row.setExpanded(expanded); } catch (error) { report(error); }
            }
          }, report);
          return button;
        };
        const collapse = bulkButton("Collapse all", "tilia-layer-collapse-all", false);
        const expand = bulkButton("Expand all", "tilia-layer-expand-all", true);
        const clear = node(actions, "button", "tilia-control-button tilia-layer-clear-button", "Delete all"); clear.type = "button";
        const updateBulkActions = () => {
          for (const row of rows.values()) {
            if (!row.adapterScope?.alive || !row.setExpanded) continue;
            collapse.disabled = expand.disabled = false;
            return;
          }
          collapse.disabled = expand.disabled = true;
        };
        let empty;
        const withdraw = (row) => { if (rows.get(row.id) === row) rows.delete(row.id); void row.scope.dispose().catch(report); row.item.remove(); };
        const present = (row) => { if (!scope.alive || !row.scope.alive) return false; if (!context.entries.get(row.id)) { withdraw(row); return false; } return true; };
        const selection = () => { if (!scope.alive) return; const current = context.selection.getCurrent(); for (const row of rows.values()) row.item.classList.toggle("tilia-layer-selected", current?.entryId === row.id); };
        const reconcile = () => {
          if (!scope.alive) return;
          const entries = context.entries.list();
          for (const row of [...rows.values()]) if (!entries.some((e) => e.id === row.id)) withdraw(row);
          for (const [index, entry] of entries.entries()) {
            let row = rows.get(entry.id);
            if (!row) {
              const child = scope.child({ label: `entry:${entry.id}` }), item = node(list, "li", "tilia-layer-item tilia-layer-card");
              row = { id: entry.id, scope: child, item }; rows.set(entry.id, row); child.defer(() => item.remove(), { retry: "safe" });
              const visibility = node(item, "label", "tilia-layer-check-slot");
              row.toggle = node(visibility, "input", "tilia-layer-checkbox tilia-layer-visible"); row.toggle.type = "checkbox"; row.toggle.setAttribute("aria-label", `Show entry ${entry.id}`);
              row.header = node(item, "div", "tilia-layer-card-heading");
              row.content = node(item, "div", "tilia-layer-card-body");
              const captured = row;
              listen(child, row.toggle, "change", async () => {
                if (!present(captured)) return;
                const wasVisible = context.entries.get(entry.id).visible;
                const visible = captured.toggle.checked;
                try {
                  await context.entries.setVisible(entry.id, visible);
                  if (present(captured) && !visible && wasVisible && !context.entries.get(entry.id).visible) {
                    const selected = context.selection.getCurrent();
                    if (selected?.entryId === entry.id) await context.selection.clear({ ifCurrent: selected });
                  }
                } finally { if (present(captured)) captured.toggle.checked = context.entries.get(entry.id).visible; }
              }, report);
              const remove = row.remove = node(item, "button", "tilia-control-button tilia-layer-delete-button"); remove.type = "button";
              remove.setAttribute("aria-label", "Remove"); remove.title = `Remove entry ${entry.id}`;
              listen(child, remove, "click", async () => { if (!present(captured) || remove.disabled) return; remove.disabled = true; try { await context.entries.remove(entry.id); } finally { if (present(captured)) remove.disabled = false; } }, report);
            }
            row.toggle.checked = entry.visible;
            const adapter = context.contributions.layers.get(entry.domain);
            if (!row.projected || row.adapter !== adapter) {
              row.projected = true; row.adapter = adapter;
              row.setExpanded = null;
              void row.adapterScope?.dispose().catch(report);
              row.leading?.remove();
              row.header.replaceChildren();
              row.content.replaceChildren();
              if (adapter) {
                const child = row.scope.child({ label: "adapter" }), assigned = node(row.content, "div", "tilia-layer-adapter"); row.adapterScope = child;
                const header = node(row.header, "div", "tilia-layer-adapter-heading");
                // Adapter controls can precede the host-owned visibility checkbox in DOM order.
                const leading = row.leading = node(row.item, "div", "tilia-layer-adapter-leading");
                row.item.insertBefore(leading, row.toggle.parentNode);
                child.defer(() => { leading.remove(); header.remove(); assigned.remove(); }, { retry: "safe" });
                const getViewStateScope = () => {
                  child.assertAlive();
                  const current = context.entries.get(entry.id);
                  if (current?.domain !== entry.domain || context.contributions.layers.get(entry.domain) !== adapter) {
                    throw new Error("Layers view state requires a current entry and adapter registration");
                  }
                  let record = viewStates.get(entry.id);
                  if (!record?.scope.alive) {
                    record = { domain: entry.domain, adapter, scope: context.scope.child({ label: `view-state:${entry.id}` }) };
                    viewStates.set(entry.id, record);
                  }
                  return record.scope;
                };
                // A mounted adapter opts in with a synchronous setter, or passes null when it has no disclosures.
                const setExpansionHandler = (handler) => {
                  if (!child.alive || row.adapterScope !== child) return;
                  row.setExpanded = handler;
                  updateBulkActions();
                };
                child.defer(() => {
                  if (row.adapterScope === child) {
                    row.setExpanded = null;
                    if (scope.alive) updateBulkActions();
                  }
                }, { retry: "safe" });
                try { adapter.mount({ container: assigned, leading, header, scope: child, entry, getViewStateScope, setExpansionHandler, withdraw: () => withdraw(row) }); }
                catch (error) {
                  report(error);
                  leading.remove(); header.remove(); assigned.remove();
                  void child.dispose().catch(report);
                  if (row.scope.alive && row.adapter === adapter && row.adapterScope === child) {
                    node(row.content, "div", "tilia-layer-name", `${entry.domain.id} ${entry.id}`);
                  }
                }
              } else node(row.content, "div", "tilia-layer-name", `${entry.domain.id} ${entry.id}`);
              // Keep existing adapters' tab order. A populated heading puts Remove before the details.
              if (row.header.textContent || row.header.children[0]?.children.length) row.item.insertBefore(row.remove, row.content);
              else if (row.remove.nextElementSibling) row.item.appendChild(row.remove);
            }
            const position = list.children[index];
            if (position !== row.item) list.insertBefore(row.item, position ?? null);
          }
          clear.disabled = mutations.disabled || entries.length === 0;
          updateBulkActions();
          if (entries.length) { empty?.remove(); empty = null; }
          else if (!empty) empty = node(list, "li", "tilia-layer-empty", "No layers");
          selection();
        };
        listen(scope, clear, "click", async () => {
          if (clear.disabled || !container.ownerDocument.defaultView.confirm("Remove all layers from the map?")) return;
          clear.disabled = true; mutations.disabled = true;
          try { await context.entries.clear(); if (scope.alive) context.services.optional(statusServiceKey)?.set("Cleared all layers and sources"); }
          finally { if (scope.alive) { mutations.disabled = false; reconcile(); } }
        }, report);
        const subscriptions = [context.entries.subscribe(reconcile, { emitCurrent: false }), context.contributions.layers.subscribe(reconcile, { emitCurrent: false }), context.selection.subscribe(selection)];
        scope.defer(() => subscriptions.forEach((s) => s.unsubscribe()), { retry: "safe" }); reconcile();
      } });
    } });
  },
});
