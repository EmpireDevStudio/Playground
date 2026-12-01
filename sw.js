const CACHE_NAME = "patchwork-shell-v75";
const APP_SHELL = [
  "./",
  "./index.html",
  "./style.css",
  "./script.js",
  "./chat-commands.js",
  "./plugins/runtime.js",
  "./plugins/provider-host.js",
  "./plugins/benchmark-engine.js",
  "./plugins/bundle-store.js",
  "./plugins/sandbox.js",
  "./plugins/gemini/gemini.js",
  "./plugins/gemini/gemini.json",
  "./plugins/gemini/gemini.html",
  "./plugins/gemini/gemini.css",
  "./plugins/groq/groq.js",
  "./plugins/groq/groq.json",
  "./plugins/groq/groq.html",
  "./plugins/groq/groq.css",
  "./plugins/openrouter/openrouter.js",
  "./plugins/openrouter/openrouter.json",
  "./plugins/openrouter/openrouter.html",
  "./plugins/openrouter/openrouter.css",
  "./plugins/cloudflare-workers-ai/cloudflare-workers-ai.js",
  "./plugins/cloudflare-workers-ai/cloudflare-workers-ai.json",
  "./plugins/cloudflare-workers-ai/cloudflare-workers-ai.html",
  "./plugins/cloudflare-workers-ai/cloudflare-workers-ai.css",
  "./plugins/mistral/mistral.js",
  "./plugins/mistral/mistral.json",
  "./plugins/mistral/mistral.html",
  "./plugins/mistral/mistral.css",
  "./plugins/nvidia-nim/nvidia-nim.js",
  "./plugins/nvidia-nim/nvidia-nim.json",
  "./plugins/nvidia-nim/nvidia-nim.html",
  "./plugins/nvidia-nim/nvidia-nim.css",
  "./plugins/vercel-ai-gateway/vercel-ai-gateway.js",
  "./plugins/vercel-ai-gateway/vercel-ai-gateway.json",
  "./plugins/vercel-ai-gateway/vercel-ai-gateway.html",
  "./plugins/vercel-ai-gateway/vercel-ai-gateway.css",
  "./plugins/zai/zai.js",
  "./plugins/zai/zai.json",
  "./plugins/zai/zai.html",
  "./plugins/zai/zai.css",
  "./plugins/cohere/cohere.js",
  "./plugins/cohere/cohere.json",
  "./plugins/cohere/cohere.html",
  "./plugins/cohere/cohere.css",
  "./plugins/cerebras/cerebras.js",
  "./plugins/cerebras/cerebras.json",
  "./plugins/cerebras/cerebras.html",
  "./plugins/cerebras/cerebras.css",
  "./plugins/model-benchmark/model-benchmark.js",
  "./plugins/model-benchmark/model-benchmark.json",
  "./plugins/model-benchmark/model-benchmark.html",
  "./plugins/model-benchmark/model-benchmark.css",
  "./plugins/api-key-csv-organizer/api-key-csv-organizer.js",
  "./plugins/api-key-csv-organizer/api-key-csv-organizer.json",
  "./plugins/api-key-csv-organizer/api-key-csv-organizer.html",
  "./plugins/api-key-csv-organizer/api-key-csv-organizer.css",
  "./plugins/github-plugin-importer/github-plugin-importer.js",
  "./plugins/github-plugin-importer/github-plugin-importer.json",
  "./plugins/github-plugin-importer/github-plugin-importer.html",
  "./plugins/github-plugin-importer/github-plugin-importer.css",
  "./plugins/device-capabilities/device-capabilities.js",
  "./plugins/device-capabilities/device-capabilities.json",
  "./plugins/device-capabilities/device-capabilities.html",
  "./plugins/device-capabilities/device-capabilities.css",
  "./plugins/patchwork-plugin-studio/patchwork-plugin-studio.js",
  "./plugins/patchwork-plugin-studio/patchwork-plugin-studio.json",
  "./plugins/patchwork-plugin-studio/patchwork-plugin-studio.html",
  "./plugins/patchwork-plugin-studio/patchwork-plugin-studio.css",
  "./plugins/adaptive-layout/adaptive-layout.js",
  "./plugins/adaptive-layout/adaptive-layout.json",
  "./plugins/adaptive-layout/adaptive-layout.html",
  "./plugins/adaptive-layout/adaptive-layout.css",
  "./plugins/project-mode/project-mode.js",
  "./plugins/project-mode/project-mode.json",
  "./plugins/project-mode/project-mode.html",
  "./plugins/project-mode/project-mode.css",
  "./plugins/project-mode/project-mode-engine.js",
  "./plugins/project-mode/rotation-scheduler.js",
  "./plugins/project-mode/status-matrix.js",
  "./plugins/project-mode/graph-engine.js",
  "./plugins/project-mode/project-store.js",
  "./plugins/project-mode/file-bridge.js",
  "./manifest.json",
  "./icon.svg",
  "./plugins/index.json"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  async function cachedResponse() {
    try {
      const cached = await caches.match(request);
      if (cached) return cached;
      if (request.mode === "navigate") return await caches.match("./index.html");
    } catch (error) {
      console.warn("Patchwork offline cache lookup failed.", error);
    }
    return null;
  }

  event.respondWith((async () => {
    let response;
    try {
      response = await fetch(request);
    } catch {
      return await cachedResponse() || Response.error();
    }

    if (!response.ok) return await cachedResponse() || response;

    try {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(request, response.clone());
    } catch (error) {
      console.warn("Patchwork offline cache update failed.", error);
    }
    return response;
  })());
});
