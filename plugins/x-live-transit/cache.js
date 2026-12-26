// Only derived public data is stored, keyed by schema and the configured ZIP URL.
export async function routeCache(url, value) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open("tilia-live-transit", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("routes");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("routes", value === undefined ? "readonly" : "readwrite");
      const store = tx.objectStore("routes");
      const key = "v2:" + url;
      const req = value === undefined ? store.get(key) : value === null ? store.delete(key) : store.put(value, key);
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
