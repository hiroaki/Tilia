import { watchGpxSymbols } from "../contracts/gpx-symbol-set.js";
import { gpxDomainKey } from "../../domains/keys.js";
import { gpxRouteLineVisibilityKey } from "../contracts/gpx-route-line-visibility.js";
import { gpxLayerColorKey } from "../contracts/gpx-layer-color.js";
import { createGpxTreeState, resetGpxTreeState, mountGpxRow, mountGpxPopup } from "../../gpx/ui.js";
import { reportError } from "../../ui/scoped-dom.js";
export default Object.freeze({
  id: "tilia-gpx-ui", requires: ["tilia-gpx-domain"],
  async setup(context) {
    let resolveSymbol;
    const symbolViews = new Set();
    await watchGpxSymbols(context, resolve => {
      resolveSymbol = resolve;
      for (const refresh of symbolViews) {
        try { refresh(); } catch (error) { reportError(context, error); }
      }
    });
    if (!context.scope.alive) return;
    const gpx = context.domains.require(gpxDomainKey);
    const report = (error) => reportError(context, error);
    context.styles.use({ id: "tilia-gpx", href: new URL("../../gpx/styles.css", import.meta.url).href });
    const treeStates = new WeakMap();
    const getTreeState = (stateScope, entryId) => {
      let state = treeStates.get(stateScope);
      if (state) return state;
      state = createGpxTreeState();
      treeStates.set(stateScope, state);
      // Register before the row subscribes so a replacement resets state before projection.
      const subscription = context.entries.subscribe((event) => {
        if (stateScope.alive && event.type === "domain-changed" && event.entry.id === entryId && event.change.type === "replace-data") {
          resetGpxTreeState(state, gpx.get(entryId).snapshot.data);
        }
      }, { emitCurrent: false });
      stateScope.defer(() => {
        subscription.unsubscribe();
        treeStates.delete(stateScope);
      }, { retry: "safe" });
      return state;
    };
    const mount = (build) => (input) => {
      // Host owns its container/mount; contributor owns subtree effects in a
      // shorter consumer child, paired to the host mount by a close obligation.
      const scope = context.scope.child({ label: "gpx-ui-mount" });
      const close = () => { void scope.dispose().catch(report); };
      input.scope.signal.addEventListener("abort", close, { once: true });
      input.scope.defer(() => scope.dispose(), { retry: "safe" });
      scope.defer(() => { input.scope.signal.removeEventListener("abort", close); input.container.replaceChildren(); input.leading?.replaceChildren(); input.header?.replaceChildren(); }, { retry: "safe" });
      if (!input.scope.alive) { close(); return; }
      build({
        ...input, scope, gpx, entries: context.entries, map: context.map, selection: input.selection ?? context.selection, report,
        resolveSymbol: value => resolveSymbol(value),
        subscribeSymbols(refresh) {
          const update = () => { if (scope.alive) refresh(); };
          symbolViews.add(update);
          scope.defer(() => symbolViews.delete(update));
        },
      });
    };
    context.contributions.layers.register(gpxDomainKey, { mount: mount((input) => mountGpxRow({
      ...input,
      treeState: input.getViewStateScope && getTreeState(input.getViewStateScope(), input.entry.id),
      routeLines: context.services.require(gpxRouteLineVisibilityKey),
      colorService: () => context.services.optional(gpxLayerColorKey),
      subscribeColors(refresh) {
        const subscriptions = [
          context.services.subscribe(gpxLayerColorKey, refresh, { emitCurrent: false }),
          context.rendering.subscribe(status => { if (status.entryId === input.entry.id) refresh(); }, { emitCurrent: false }),
        ];
        input.scope.defer(() => subscriptions.forEach(subscription => subscription.unsubscribe()), { retry: "safe" });
      },
    })) });
    context.contributions.popup.register(gpxDomainKey, { mount: mount(mountGpxPopup) });
  },
});
