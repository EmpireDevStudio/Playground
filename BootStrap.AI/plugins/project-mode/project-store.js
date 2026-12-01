const DATABASE_NAME = "patchwork-project-mode";
const DATABASE_VERSION = 1;
const PROJECTS_STORE = "projects";
const FOLDERS_STORE = "folders";

let databasePromise;

function openDatabase() {
  if (!("indexedDB" in globalThis)) {
    return Promise.reject(new Error("Project recovery requires IndexedDB, which isn't available in this browser."));
  }
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(PROJECTS_STORE)) {
        database.createObjectStore(PROJECTS_STORE, { keyPath: "conversationId" });
      }
      if (!database.objectStoreNames.contains(FOLDERS_STORE)) {
        database.createObjectStore(FOLDERS_STORE, { keyPath: "conversationId" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error(`Couldn't open Project Mode storage: ${request.error && request.error.message || "unknown IndexedDB error"}`));
    request.onblocked = () => reject(new Error("Project Mode storage is blocked by another open app tab. Close older Patchwork tabs and reload."));
  }).catch((error) => {
    databasePromise = null;
    throw error;
  });
  return databasePromise;
}

async function transact(storeName, mode, action) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, mode);
    const store = transaction.objectStore(storeName);
    let result;
    let requestError = null;
    try {
      const request = action(store);
      if (request) {
        request.onsuccess = () => { result = request.result; };
        request.onerror = () => { requestError = request.error; };
      }
    } catch (error) {
      reject(error);
      return;
    }
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(new Error(
      requestError && requestError.message
        ? `Couldn't save Project Mode data: ${requestError.message}`
        : "Couldn't save Project Mode data."
    ));
    transaction.onabort = () => reject(new Error("Project Mode storage transaction was aborted."));
  });
}

export async function loadProject(conversationId) {
  return (await transact(PROJECTS_STORE, "readonly", (store) => store.get(conversationId))) || null;
}

export function saveProject(project) {
  if (!project || typeof project.conversationId !== "string" || !project.conversationId) {
    return Promise.reject(new Error("Project Mode state needs a conversation ID."));
  }
  return transact(PROJECTS_STORE, "readwrite", (store) => store.put(project));
}

export async function loadProjectList() {
  return (await transact(PROJECTS_STORE, "readonly", (store) => store.getAll())) || [];
}

export function saveFolderHandle(conversationId, handle) {
  if (!conversationId || !handle) return Promise.reject(new Error("A conversation and selected folder are required."));
  return transact(FOLDERS_STORE, "readwrite", (store) => store.put({ conversationId, handle }));
}

export async function loadFolderHandle(conversationId) {
  const entry = await transact(FOLDERS_STORE, "readonly", (store) => store.get(conversationId));
  return entry ? entry.handle : null;
}

export function removeFolderHandle(conversationId) {
  return transact(FOLDERS_STORE, "readwrite", (store) => store.delete(conversationId));
}
