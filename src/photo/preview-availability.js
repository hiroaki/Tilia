// Waiters belong to a provider and last until the mount closes or an image arrives.
export function createPhotoPreviewAvailability(scope, report) {
  const waiting = new Map();
  scope.defer(() => {
    for (const waiters of waiting.values()) {
      for (const unsubscribe of waiters.keys()) unsubscribe();
    }
  }, { retry: "safe" });

  return {
    subscribe(entryId, signal, refresh) {
      if (!scope.alive || signal.aborted) return;
      let waiters = waiting.get(entryId);
      if (!waiters) waiting.set(entryId, waiters = new Map());
      const unsubscribe = () => {
        signal.removeEventListener("abort", unsubscribe);
        if (waiters.delete(unsubscribe) && waiters.size === 0) waiting.delete(entryId);
      };
      waiters.set(unsubscribe, refresh);
      signal.addEventListener("abort", unsubscribe, { once: true });
    },
    notify(entryId) {
      if (!scope.alive) return;
      const waiters = waiting.get(entryId);
      if (!waiters) return;
      for (const [unsubscribe, refresh] of [...waiters]) {
        if (!waiters.has(unsubscribe)) continue;
        unsubscribe();
        try { refresh(); } catch (error) { report(error); }
      }
    },
  };
}
