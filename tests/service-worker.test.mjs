import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const serviceWorkerSource = fs.readFileSync(path.join(root, "sw.js"), "utf8");

function createWorkerHarness() {
  const listeners = new Map();
  const entries = new Map();
  const warnings = [];
  let fetchResponse = async () => new Response("online");
  let failCacheWrites = false;
  const location = new URL("https://patchwork.test/sw.js");
  const cache = {
    async put(request, response) {
      if (failCacheWrites) throw new Error("Quota exceeded.");
      entries.set(new URL(request.url, location).href, response.clone());
    }
  };
  const caches = {
    async open() {
      return cache;
    },
    async match(request) {
      const url = typeof request === "string"
        ? new URL(request, location).href
        : new URL(request.url, location).href;
      const response = entries.get(url);
      return response ? response.clone() : null;
    }
  };
  const self = {
    location,
    addEventListener(type, handler) {
      listeners.set(type, handler);
    }
  };
  vm.runInNewContext(serviceWorkerSource, {
    self,
    caches,
    fetch: (...args) => fetchResponse(...args),
    URL,
    Response,
    Promise,
    console: { warn: (...args) => warnings.push(args) }
  });

  return {
    warnings,
    setFetchResponse(handler) {
      fetchResponse = handler;
    },
    setCacheWriteFailure(value) {
      failCacheWrites = value;
    },
    dispatch(request) {
      let responsePromise;
      listeners.get("fetch")({
        request,
        respondWith(value) {
          responsePromise = Promise.resolve(value);
        }
      });
      return responsePromise;
    }
  };
}

test("offline requests and upstream errors fall back to the last good app-shell response", async () => {
  const worker = createWorkerHarness();
  const request = {
    url: "https://patchwork.test/script.js",
    method: "GET",
    mode: "cors"
  };

  const initial = await worker.dispatch(request);
  assert.equal(await initial.text(), "online");

  worker.setFetchResponse(async () => new Response("upstream unavailable", { status: 503 }));
  const stale = await worker.dispatch(request);
  assert.equal(stale.status, 200);
  assert.equal(await stale.text(), "online");

  worker.setFetchResponse(async () => { throw new Error("Offline."); });
  const offline = await worker.dispatch(request);
  assert.equal(offline.status, 200);
  assert.equal(await offline.text(), "online");
});

test("a cache quota failure does not turn a successful network response into an error", async () => {
  const worker = createWorkerHarness();
  worker.setCacheWriteFailure(true);
  const response = await worker.dispatch({
    url: "https://patchwork.test/style.css",
    method: "GET",
    mode: "cors"
  });

  assert.equal(response.status, 200);
  assert.equal(await response.text(), "online");
  assert.equal(worker.warnings.length, 1);
});
