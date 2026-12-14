// Scoped counterparts to request and subscribeRequests for Birch's built-in
// row controls and presenter. The public facade and snapshots stay unchanged.
const bindings = new WeakMap();

export function bindRequestSource(selection, request, subscribe) {
  bindings.set(selection, { request, subscribe });
}
export function requestWithSource(selection, candidate, source) {
  return bindings.get(selection).request(candidate, source);
}
export function subscribePresenter(selection, listener) {
  return bindings.get(selection).subscribe(listener);
}
