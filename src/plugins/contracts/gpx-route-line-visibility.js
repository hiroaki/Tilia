import { defineServiceKey } from "../../extensions/services.js";

export const gpxRouteLineVisibilityKey = defineServiceKey({
  id: "tilia-gpx-route-line-visibility",
  createFacade({ implementation, assertAvailable }) {
    return {
      get(entryId) { assertAvailable(); return implementation.get(entryId); },
      set(entryId, visible) { assertAvailable(); return implementation.set(entryId, visible); },
      subscribe(scope, listener) { assertAvailable(); return implementation.subscribe(scope, listener); },
    };
  },
});
