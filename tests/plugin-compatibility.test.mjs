import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const pluginRoot = path.join(root, "plugins");
const registry = JSON.parse(fs.readFileSync(path.join(pluginRoot, "index.json"), "utf8")).plugins;
const runtimeSource = fs.readFileSync(path.join(pluginRoot, "runtime.js"), "utf8");
const serviceWorkerSource = fs.readFileSync(path.join(root, "sw.js"), "utf8");

function getRegisteredPluginIds() {
  return [...runtimeSource.matchAll(
    /^\s*(?:"([^"]+)"|([a-z0-9-]+)):\s*\(\) => import\("\.\/([^"]+)\/([^"]+)\.js"\)/gm
  )].map(([, quotedId, bareId, folder, moduleName]) => {
    assert.equal(folder, moduleName, `Native plugin module for ${quotedId || bareId} should match its folder.`);
    return quotedId || bareId;
  });
}

test("every bundled plugin is registered, complete, and available offline", () => {
  const registeredIds = getRegisteredPluginIds();
  assert.deepEqual(new Set(registeredIds), new Set(registry));
  assert.equal(registeredIds.length, new Set(registeredIds).size, "Native plugin IDs must be unique.");

  const precachedAssets = new Set(
    [...serviceWorkerSource.matchAll(/"(\.\/plugins\/[^"]+)"/g)].map(([, asset]) => asset)
  );
  for (const id of registry) {
    const directory = path.join(pluginRoot, id);
    const manifest = JSON.parse(fs.readFileSync(path.join(directory, `${id}.json`), "utf8"));
    assert.equal(manifest.id, id, `${id} manifest ID should match its folder.`);
    assert.equal(manifest.extension, id, `${id} manifest should use its registered extension.`);
    assert.equal(manifest.schemaVersion, 2, `${id} should use the current manifest schema.`);
    for (const extension of ["json", "html", "css", "js"]) {
      const fileName = `${id}.${extension}`;
      const relativePath = `./plugins/${id}/${fileName}`;
      assert.ok(fs.existsSync(path.join(directory, fileName)), `${id} is missing ${fileName}.`);
      assert.ok(precachedAssets.has(relativePath), `${id} ${fileName} is missing from the offline shell.`);
    }

    if (!["adaptive-layout", "project-mode", "patchwork-plugin-studio"].includes(id)) {
      assert.equal(manifest.chat.enabled, false, `${id} should remain a provider, not a chat plugin.`);
      assert.ok(manifest.chat.help.trim(), `${id} should explain model setup and chat limitations.`);
    }
  }
});

test("all bundled plugin modules resolve and are included in the offline shell", () => {
  const files = [];
  function collectJavaScript(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const filePath = path.join(directory, entry.name);
      if (entry.isDirectory()) collectJavaScript(filePath);
      else if (entry.isFile() && entry.name.endsWith(".js")) files.push(filePath);
    }
  }
  collectJavaScript(pluginRoot);

  const precachedAssets = new Set(
    [...serviceWorkerSource.matchAll(/"(\.\/plugins\/[^"]+)"/g)].map(([, asset]) => asset)
  );
  for (const filePath of files) {
    const source = fs.readFileSync(filePath, "utf8");
    const relativeImports = [...source.matchAll(/(?:from\s+|import\s*\()\s*["'](\.\/[^"']+)["']/g)];
    for (const [, specifier] of relativeImports) {
      const dependencyPath = path.resolve(path.dirname(filePath), specifier);
      assert.ok(fs.existsSync(dependencyPath), `${path.relative(root, filePath)} imports missing ${specifier}.`);
      const relativeAsset = `./${path.relative(root, dependencyPath).split(path.sep).join("/")}`;
      assert.ok(precachedAssets.has(relativeAsset), `${relativeAsset} is missing from the offline shell.`);
    }
  }
});

test("installed app leaves portrait and landscape rotation available", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
  assert.equal(manifest.orientation, undefined, "the app manifest should not lock installed users to portrait");
});
