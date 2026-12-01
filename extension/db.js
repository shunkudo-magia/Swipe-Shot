// Tiny IndexedDB wrapper shared by the service worker and the editor page.
const SSDB = (() => {
  const open = () => new Promise((resolve, reject) => {
    const req = indexedDB.open('swipeshot', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('jobs', { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const run = async (mode, fn) => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('jobs', mode);
      const req = fn(tx.objectStore('jobs'));
      tx.oncomplete = () => { db.close(); resolve(req ? req.result : undefined); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    });
  };
  return {
    put: (job) => run('readwrite', (st) => st.put(job)),
    get: (id) => run('readonly', (st) => st.get(id)),
    del: (id) => run('readwrite', (st) => st.delete(id)),
    // Keep only the newest `keep` captures so storage does not grow forever.
    prune: (keep = 6) => run('readwrite', (st) => {
      const req = st.getAllKeys();
      req.onsuccess = () => {
        const keys = req.result.slice().sort();
        keys.slice(0, Math.max(0, keys.length - keep)).forEach((k) => st.delete(k));
      };
      return null;
    }),
  };
})();
