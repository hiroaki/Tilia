import { decodeSnapshot } from "./snapshot.js";

export function startPolling(url, intervalMs, apply, failed) {
  const session = new AbortController();
  let timer;
  let failures = 0, terminal = false;
  let lastTimestamp = -1;
  async function poll() {
    const request = new AbortController();
    const abort = () => request.abort();
    session.signal.addEventListener("abort", abort);
    const timeout = setTimeout(abort, 15000);
    let retryAfter = 0;
    try {
      const response = await fetch(url, {
        signal: request.signal, cache: "no-store", credentials: "omit",
      });
      if (!response.ok) {
        terminal = response.status >= 400 && response.status < 500 &&
          ![408, 425, 429].includes(response.status);
        const header = response.headers.get("Retry-After");
        if (header) retryAfter = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
        throw new Error("HTTP " + response.status);
      }
      const bytes = await response.arrayBuffer();
      if (session.signal.aborted) return;
      const snapshot = decodeSnapshot(bytes);
      if (snapshot.timestamp < lastTimestamp) throw new Error("Older snapshot");
      apply(snapshot);
      lastTimestamp = snapshot.timestamp;
      failures = 0;
    } catch {
      failures++;
      if (!session.signal.aborted) failed(terminal);
    } finally {
      clearTimeout(timeout);
      session.signal.removeEventListener("abort", abort);
      if (!terminal && !session.signal.aborted) {
        const delay = Math.max(intervalMs, Math.min(300_000, intervalMs * 2 ** failures), retryAfter || 0);
        // Chunk very long Retry-After delays to avoid setTimeout's integer overflow.
        const until = Date.now() + delay;
        const wait = () => {
          const left = until - Date.now();
          if (left <= 0) void poll();
          else timer = setTimeout(wait, Math.min(left, 2_147_483_647));
        };
        wait();
      }
    }
  }
  void poll();
  return () => {
    session.abort();
    clearTimeout(timer);
  };
}
