const DATABASE_NAME = "patchwork-plugin-bundles";
const DATABASE_VERSION = 1;
const STORE_NAME = "bundles";

export function createBundleStore() {
  if (!("indexedDB" in window)) {
    throw new Error("This browser can't store plugin files. Use a browser with IndexedDB support.");
  }

  const database = new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(new Error(`Couldn't open plugin storage: ${request.error?.message || "unknown error"}`));
    request.onblocked = () => reject(new Error("Plugin storage is busy in another tab. Close other Patchwork tabs and try again."));
  });

  function run(operation, value) {
    return database.then((db) => new Promise((resolve, reject) => {
      const readOnly = operation === "get";
      const transaction = db.transaction(STORE_NAME, readOnly ? "readonly" : "readwrite");
      const store = transaction.objectStore(STORE_NAME);
      const request = operation === "get"
        ? store.get(value)
        : operation === "delete"
          ? store.delete(value)
          : store.put(value);
      let result;
      request.onsuccess = () => { result = request.result; };
      request.onerror = () => reject(new Error(`Couldn't ${operation} plugin files: ${request.error?.message || "unknown error"}`));
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(new Error(`Couldn't ${operation} plugin files: ${transaction.error?.message || "unknown error"}`));
      transaction.onabort = () => reject(new Error(`Plugin file storage stopped: ${transaction.error?.message || "unknown error"}`));
    }));
  }

  return {
    get(id) {
      return run("get", id);
    },
    put(bundle) {
      return run("put", bundle);
    },
    delete(id) {
      return run("delete", id);
    },
    all() {
      return database.then((db) => new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, "readonly");
        const request = transaction.objectStore(STORE_NAME).getAll();
        let result;
        request.onsuccess = () => { result = request.result; };
        request.onerror = () => reject(new Error(`Couldn't list plugin files: ${request.error?.message || "unknown error"}`));
        transaction.oncomplete = () => resolve(result || []);
        transaction.onerror = () => reject(new Error(`Couldn't list plugin files: ${transaction.error?.message || "unknown error"}`));
        transaction.onabort = () => reject(new Error(`Plugin file listing stopped: ${transaction.error?.message || "unknown error"}`));
      }));
    }
  };
}
