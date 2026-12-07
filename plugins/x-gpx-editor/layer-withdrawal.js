// Withdraw promptly on abort and let Scope cleanup handle any retry-safe failure.
export function withdrawLayerOnAbort(scope, withdraw, options, report) {
  const cleanup = scope.defer(withdraw, options);
  scope.signal.addEventListener("abort", () => {
    void cleanup.dispose().catch(report);
  }, { once: true });
}
