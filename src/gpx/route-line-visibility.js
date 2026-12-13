import { gpxDomainKey } from "../domains/keys.js";
import { createSubscriptionChannel } from "../extensions/subscriptions.js";
import { invalidGpx } from "./document.js";

export function createRouteLineVisibility({ entries, scope, diagnostics }) {
  const hidden = new Set();
  const changes = createSubscriptionChannel({ onError: error => diagnostics?.report(error) });
  scope.signal.addEventListener("abort", () => hidden.clear(), { once: true });
  entries.subscribe(event => {
    if (event.type === "removed") hidden.delete(event.previous.id);
    if (event.type === "cleared") for (const entry of event.removed) hidden.delete(entry.id);
  }, { emitCurrent: false });

  function get(entryId) {
    if (entries.get(entryId)?.domain !== gpxDomainKey) invalidGpx("Expected an existing GPX entry");
    return !hidden.has(entryId);
  }

  return {
    get,
    set(entryId, visible) {
      if (typeof visible !== "boolean") invalidGpx("Expected boolean route line visibility");
      if (get(entryId) === visible) return false;
      if (visible) hidden.delete(entryId);
      else hidden.add(entryId);
      changes.deliver(Object.freeze({ entryId, visible }));
      return true;
    },
    subscribe(consumerScope, listener) {
      return changes.subscribe(consumerScope, listener, {}, scope.signal);
    },
  };
}
