import { defineServiceKey } from "../../extensions/services.js";

export const gpxSymbolSetKey = defineServiceKey({
  id: "tilia-gpx-symbol-set",
  validate: value => typeof value?.getSet === "function",
  createFacade({ implementation, assertAvailable }) {
    return {
      getSet() {
        assertAvailable();
        return implementation.getSet();
      },
    };
  },
});

// The availability snapshot identifies a registration across display owners.
// Never retain a consumer facade or key this by a reusable provider implementation.
const reported = new WeakSet();

// One subscription per display owner, never one per point. Only the key is public.
export async function watchGpxSymbols(context, update) {
  const { createSymbolResolver } = await import("../../gpx/symbols/resolve.js");
  if (!context.scope.alive) return;
  return context.services.subscribe(gpxSymbolSetKey, availability => {
    const provider = context.services.optional(gpxSymbolSetKey);
    const resolve = createSymbolResolver(provider, error => {
      if (!context.diagnostics || reported.has(availability)) return;
      reported.add(availability);
      context.diagnostics.report(error);
    });
    if (context.scope.alive) update(resolve);
  });
}
