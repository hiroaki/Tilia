import { defineServiceKey } from "../../extensions/services.js";

// Internal connection between the Photo provider and mounted preview consumers.
export const photoPreviewAvailabilityKey = defineServiceKey({
  id: "tilia-photo-preview-availability",
  createFacade({ implementation, assertAvailable }) {
    return {
      subscribe(entryId, signal, refresh) {
        assertAvailable();
        return implementation.subscribe(entryId, signal, refresh);
      },
    };
  },
});
