import { photoDomainKey } from "../../domains/index.js";
import { createPhotoPreviewAvailability } from "../../photo/preview-availability.js";
import { gpxQueryServiceKey } from "../contracts/gpx-query.js";
import { photoPreviewAvailabilityKey } from "../contracts/photo-preview.js";
import { createPhotoProvider } from "./photo-provider.js";

export default Object.freeze({
  id: "tilia-photo-domain",
  setup(context, options) {
    const availability = context.services
      ? createPhotoPreviewAvailability(context.scope, (error) => context.diagnostics.report(error))
      : null;
    if (availability) context.services.provide(photoPreviewAvailabilityKey, availability);
    context.domains.provide(photoDomainKey, createPhotoProvider({
      ...options,
      onPreviewAvailable(entryId) {
        if (availability && context.scope.alive && context.entries.get(entryId)) availability.notify(entryId);
      },
      captureTimeline() {
        const query = context.services?.optional(gpxQueryServiceKey);
        return query?.captureTrackSources
          ? { sources: query.captureTrackSources() }
          : query?.captureTimeline() ?? { points: [] };
      },
    }));
  },
});
