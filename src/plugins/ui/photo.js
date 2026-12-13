import { photoPreviewAvailabilityKey } from "../contracts/photo-preview.js";
import { photoDomainKey } from "../../domains/keys.js";
import { mountPhotoRow, mountPhotoPopup } from "../../photo/ui.js";
import { reportError } from "../../ui/scoped-dom.js";
export default Object.freeze({
  id: "tilia-photo-ui", requires: ["tilia-photo-domain"],
  setup(context) {
    const photo = context.domains.require(photoDomainKey);
    const previewAvailability = context.services.optional(photoPreviewAvailabilityKey);
    const report = (error) => reportError(context, error);
    context.styles.use({ id: "tilia-photo-ui", href: new URL("../../photo/styles.css", import.meta.url).href });
    const rowStates = new WeakMap();
    const mount = (build) => (input) => {
      // Host owns its container/mount; contributor owns subtree effects in a
      // shorter consumer child, paired to the host mount by a close obligation.
      const scope = context.scope.child({ label: "photo-ui-mount" });
      const close = () => { void scope.dispose().catch(report); };
      input.scope.signal.addEventListener("abort", close, { once: true });
      input.scope.defer(() => scope.dispose(), { retry: "safe" });
      scope.defer(() => { input.scope.signal.removeEventListener("abort", close); input.container.replaceChildren(); input.leading?.replaceChildren(); input.header?.replaceChildren(); }, { retry: "safe" });
      if (!input.scope.alive) { close(); return; }
      build({ ...input, scope, photo, previewAvailability, entries: context.entries, map: context.map, selection: input.selection ?? context.selection, report });
    };
    context.contributions.layers.register(photoDomainKey, { mount: mount((input) => {
      const stateScope = input.getViewStateScope?.();
      let state = rowStates.get(stateScope);
      if (stateScope && !state) {
        state = { expanded: true };
        rowStates.set(stateScope, state);
        stateScope.defer(() => { rowStates.delete(stateScope); }, { retry: "safe" });
      }
      mountPhotoRow({ ...input, state });
    }) });
    context.contributions.popup.register(photoDomainKey, { mount: mount(mountPhotoPopup) });
  },
});
