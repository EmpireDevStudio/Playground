import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  createPluginBundle,
  findPluginCandidates,
  mount,
  normalizePluginFolder,
  parseGitHubRepository
} from "./github-plugin-importer.js";

const importerSource = fs.readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "github-plugin-importer.js"),
  "utf8"
);

test("accepts GitHub repository URLs and owner/repository shorthand", () => {
  assert.deepEqual(parseGitHubRepository("octo-org/patchwork-plugins"), {
    owner: "octo-org",
    repository: "patchwork-plugins"
  });
  assert.deepEqual(parseGitHubRepository("https://github.com/octo-org/patchwork-plugins.git"), {
    owner: "octo-org",
    repository: "patchwork-plugins"
  });
  assert.throws(() => parseGitHubRepository("https://example.com/octo-org/plugins"), /github.com/);
  assert.throws(() => parseGitHubRepository("https://github.com/octo-org/plugins/tree/main"), /repository root/);
});

test("normalizes repository-relative plugin folders and rejects path traversal", () => {
  assert.equal(normalizePluginFolder("/shared/plugins/"), "shared/plugins");
  assert.equal(normalizePluginFolder(""), "");
  assert.throws(() => normalizePluginFolder("../private"), /dot segments/);
  assert.throws(() => normalizePluginFolder("plugins\\..\\private"), /backslashes/);
});

test("finds complete and incomplete plugin folders without treating ordinary files as plugins", () => {
  const entries = [
    { path: "plugins/alpha/alpha.json", type: "blob", mode: "100644", size: 20, sha: "a" },
    { path: "plugins/alpha/alpha.html", type: "blob", mode: "100644", size: 20, sha: "b" },
    { path: "plugins/alpha/alpha.css", type: "blob", mode: "100644", size: 20, sha: "c" },
    { path: "plugins/alpha/alpha.js", type: "blob", mode: "100644", size: 20, sha: "d" },
    { path: "plugins/beta/beta.json", type: "blob", mode: "100644", size: 20, sha: "e" },
    { path: "plugins/beta/README.md", type: "blob", mode: "100644", size: 20, sha: "f" },
    { path: "plugins/readme.md", type: "blob", mode: "100644", size: 20, sha: "g" },
    { path: "plugins/link/link.json", type: "blob", mode: "120000", size: 20, sha: "h" }
  ];

  const candidates = findPluginCandidates(entries, "plugins");
  assert.equal(candidates.length, 2);
  assert.equal(candidates[0].id, "alpha");
  assert.deepEqual(candidates[0].missing, []);
  assert.equal(candidates[1].id, "beta");
  assert.deepEqual(candidates[1].missing, ["beta.html", "beta.css", "beta.js"]);
});

test("creates a correctly named bundle and enforces Patchwork file limits", () => {
  const manifest = JSON.stringify({ schemaVersion: 2, id: "sample-plugin", name: "Sample" });
  const bundle = createPluginBundle("sample-plugin", manifest, {
    html: "<section>Settings</section>",
    css: "",
    js: "export const test = true;"
  });
  assert.equal(bundle.format, "patchwork-plugin-bundle");
  assert.equal(bundle.version, 1);
  assert.deepEqual(Object.keys(bundle.files).sort(), [
    "sample-plugin.css",
    "sample-plugin.html",
    "sample-plugin.js"
  ]);
  assert.throws(() => createPluginBundle("wrong-id", manifest, {
    html: "",
    css: "",
    js: ""
  }), /do not match/);
  assert.throws(() => createPluginBundle("sample-plugin", manifest, {
    html: "x".repeat(120_001),
    css: "",
    js: ""
  }), /120 KB limit/);
});

test("keeps repository credentials out of persistent storage and limits their host", () => {
  assert.match(importerSource, /const API_BASE = "https:\/\/api\.github\.com"/);
  assert.match(importerSource, /const RAW_BASE = "https:\/\/raw\.githubusercontent\.com"/);
  assert.match(importerSource, /headers\.Authorization = `Bearer \$\{token\}`/);
  assert.match(importerSource, /async function fetchRawFile[\s\S]*?credentials: "omit"/);
  assert.match(importerSource, /finally \{[\s\S]*?token = "";\s*clearToken\(\)/);
  assert.doesNotMatch(importerSource, /\b(localStorage|sessionStorage|indexedDB)\b|document\.cookie/);
});

test("imports new public-repository plugins and skips installed IDs on later scans", async () => {
  class FakeElement {
    constructor() {
      this.dataset = {};
      this.handlers = new Map();
      this.children = [];
      this.value = "";
      this.checked = false;
      this.disabled = false;
      this.textContent = "";
    }

    addEventListener(type, handler) {
      this.handlers.set(type, handler);
    }

    removeEventListener(type) {
      this.handlers.delete(type);
    }

    append(child) {
      this.children.push(child);
    }

    replaceChildren() {
      this.children = [];
    }
  }

  const originalGlobals = {
    document: globalThis.document,
    fetch: globalThis.fetch,
    window: globalThis.window
  };
  const files = {
    "plugins/already-installed/already-installed.json": JSON.stringify({
      schemaVersion: 2,
      id: "already-installed",
      name: "Existing Plugin",
      version: "1.0.0",
      iconSvg: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/></svg>',
      chat: { enabled: false, handler: "assistant" }
    }),
    "plugins/already-installed/already-installed.html": "",
    "plugins/already-installed/already-installed.css": "",
    "plugins/already-installed/already-installed.js": "",
    "plugins/demo-plugin/demo-plugin.json": JSON.stringify({
      schemaVersion: 2,
      id: "demo-plugin",
      name: "Demo Plugin",
      version: "1.0.0",
      description: "Import test",
      iconSvg: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/></svg>',
      chat: { enabled: false, handler: "assistant", help: "" }
    }),
    "plugins/demo-plugin/demo-plugin.html": "<section>Demo</section>",
    "plugins/demo-plugin/demo-plugin.css": "",
    "plugins/demo-plugin/demo-plugin.js": ""
  };
  const controls = new Map([
    ["#github-plugin-repository", new FakeElement()],
    ["#github-plugin-branch", new FakeElement()],
    ["#github-plugin-folder", new FakeElement()],
    ["#github-plugin-token", new FakeElement()],
    ["#github-plugin-trust", new FakeElement()],
    ["#github-plugin-importer-start", new FakeElement()],
    ["#github-plugin-importer-cancel", new FakeElement()],
    ["#github-plugin-importer-status", new FakeElement()],
    ["#github-plugin-importer-results", new FakeElement()]
  ]);
  const root = {
    querySelector: (selector) => controls.get(selector) || null
  };
  const installed = [];
  const apiRequests = [];
  const rawRequests = [];

  globalThis.document = { createElement: () => new FakeElement() };
  globalThis.window = {
    addEventListener() {},
    removeEventListener() {},
    setTimeout,
    clearTimeout
  };
  globalThis.fetch = async (url, options = {}) => {
    const parsedUrl = new URL(url);
    if (parsedUrl.hostname === "api.github.com") {
      apiRequests.push(parsedUrl.pathname);
      let payload;
      if (parsedUrl.pathname === "/repos/acme/demo") {
        payload = { default_branch: "main" };
      } else if (parsedUrl.pathname === "/repos/acme/demo/commits/main") {
        payload = { commit: { tree: { sha: "treehash" } } };
      } else if (parsedUrl.pathname === "/repos/acme/demo/git/trees/treehash") {
        payload = {
          tree: Object.entries(files).map(([path, content]) => ({
            path,
            type: "blob",
            mode: "100644",
            size: new TextEncoder().encode(content).byteLength,
            sha: path
          }))
        };
      }
      if (!payload) throw new Error(`Unexpected GitHub API request: ${parsedUrl.pathname}`);
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => payload
      };
    }

    rawRequests.push(parsedUrl.pathname);
    const path = parsedUrl.pathname.replace("/acme/demo/main/", "");
    if (!(path in files)) throw new Error(`Unexpected raw GitHub request: ${path}`);
    return {
      ok: true,
      status: 200,
      text: async () => files[path]
    };
  };

  try {
    controls.get("#github-plugin-repository").value = "acme/demo";
    controls.get("#github-plugin-folder").value = "plugins";
    controls.get("#github-plugin-trust").checked = true;
    const extension = await mount({
      root,
      settingsMarkup: "<section>Importer</section>",
      getInstalledPluginIds: () => ["already-installed", ...installed.map((plugin) => plugin.manifest.id)],
      validatePluginBundle: (bundle) => assert.equal(bundle.manifest.schemaVersion, 2),
      installPluginBundle: async (bundle) => {
        installed.push(bundle);
        return true;
      }
    });

    await controls.get("#github-plugin-importer-start").handlers.get("click")();
    assert.match(controls.get("#github-plugin-importer-status").textContent, /Imported 1; skipped 1 already installed; 0 failed/);
    assert.deepEqual(installed.map((bundle) => bundle.manifest.id), ["demo-plugin"]);
    assert.equal(rawRequests.length, 4);

    const previousRawRequestCount = rawRequests.length;
    await controls.get("#github-plugin-importer-start").handlers.get("click")();
    assert.match(controls.get("#github-plugin-importer-status").textContent, /Imported 0; skipped 2 already installed; 0 failed/);
    assert.equal(installed.length, 1);
    assert.equal(rawRequests.length, previousRawRequestCount);
    assert.equal(apiRequests.length, 6);
    extension.dispose();
  } finally {
    if (originalGlobals.document === undefined) delete globalThis.document;
    else globalThis.document = originalGlobals.document;
    if (originalGlobals.fetch === undefined) delete globalThis.fetch;
    else globalThis.fetch = originalGlobals.fetch;
    if (originalGlobals.window === undefined) delete globalThis.window;
    else globalThis.window = originalGlobals.window;
  }
});
