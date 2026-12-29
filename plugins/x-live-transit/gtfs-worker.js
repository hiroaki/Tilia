import { parseGtfs } from "./gtfs.js";

self.onmessage = ({ data }) => {
  try { self.postMessage({ data: parseGtfs(new Uint8Array(data)) }); }
  catch { self.postMessage({ error: true }); }
};
