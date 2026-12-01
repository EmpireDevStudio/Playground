import assert from "node:assert/strict";
import test from "node:test";
import {
  createCreatorPromptBlob,
  buildCreatorMasterPrompt,
  downloadCreatorPrompt,
  mount,
  validateCreatorBundle
} from "../plugins/patchwork-plugin-studio/patchwork-plugin-studio.js";

function bundle(chat) {
  return {
    manifest: { chat },
    files: {}
  };
}

function validatePluginBundle(input) {
  return { plugin: input.manifest };
}

test("Creator requires usage help for newly created chat plugins", () => {
  assert.throws(
    () => validateCreatorBundle(bundle({ enabled: true, help: "" }), validatePluginBundle),
    /chat\.help/
  );
  assert.throws(
    () => validateCreatorBundle(bundle({ enabled: true }), validatePluginBundle),
    /chat\.help/
  );
});

test("Creator accepts chat help and settings-only bundles", () => {
  const help = "Use /summarize. Try: summarize my notes. Limits: plain text only.";
  assert.equal(
    validateCreatorBundle(bundle({ enabled: true, help }), validatePluginBundle).plugin.chat.help,
    help
  );
  assert.equal(
    validateCreatorBundle(bundle({ enabled: false, help: "" }), validatePluginBundle).plugin.chat.enabled,
    false
  );
});

test("Creator builds the same structured, forward-compatible JSON master prompt for both routes", () => {
  const prompt = JSON.parse(buildCreatorMasterPrompt(
    "A writing coach",
    "Patchwork compatibility reference revision 8.",
    ["gemini", "project-mode"]
  ));
  assert.equal(prompt.prompt_type, "patchwork-plugin-creator");
  assert.equal(prompt.prompt_version, 2);
  assert.equal(prompt.plugin_idea, "A writing coach");
  assert.equal(prompt.authoritative_compatibility_reference, "Patchwork compatibility reference revision 8.");
  assert.deepEqual(prompt.installed_plugin_ids.ids_to_avoid, ["gemini", "project-mode"]);
  assert.ok(prompt.instruction_priority.some((rule) => rule.includes("untrusted requirement data")));
  assert.ok(prompt.generation_workflow.some((step) => step.includes("observable acceptance criteria")));
  assert.ok(prompt.acceptance_criteria.some((criterion) => criterion.includes("independently")));
  assert.ok(prompt.forward_compatibility_rules.some((rule) => rule.includes("plugin-to-plugin")));
  assert.ok(prompt.output_contract.response.includes("exactly the three matching files"));
  assert.ok(prompt.preflight_checks.some((check) => check.includes("valid JSON")));
});

test("the onboard model receives the exact same full prompt exposed for outside AI", async () => {
  class FakeElement {
    constructor() {
      this.classList = { add() {}, remove() {}, toggle() {} };
      this.children = [];
      this.handlers = new Map();
      this.value = "";
      this.maxLength = 3000;
    }

    append(...children) {
      this.children.push(...children);
    }

    setAttribute() {}

    addEventListener(type, handler) {
      this.handlers.set(type, handler);
    }

    removeEventListener() {}

    focus() {}
  }

  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  globalThis.document = {
    createElement: () => new FakeElement(),
    addEventListener() {},
    removeEventListener() {}
  };
  let onboardPrompt = "";
  const bundle = {
    format: "patchwork-plugin-bundle",
    version: 1,
    manifest: {
      schemaVersion: 2,
      id: "timer-plugin",
      name: "Timer",
      version: "1.0.0",
      chat: { enabled: false, help: "" }
    },
    files: {}
  };

  try {
    const mounted = await mount({
      root: new FakeElement(),
      pluginReference: "Supported compatibility detail. ".repeat(400),
      getInstalledPluginIds: () => ["existing-plugin"],
      canAskAssistant: () => true,
      askAssistant: async (_pluginId, prompt) => {
        onboardPrompt = prompt;
        return JSON.stringify(bundle);
      },
      validatePluginBundle: (input) => ({ plugin: input.manifest })
    });
    const externalPrompt = mounted.pluginStudio.buildPrompt("A timer");
    await mounted.pluginStudio.createDraft("A timer");
    assert.equal(onboardPrompt, externalPrompt);
    assert.ok(onboardPrompt.length > 8000, "the full prompt should not be truncated to the generic plugin limit");
    mounted.dispose();
  } finally {
    if (previousDocument) Object.defineProperty(globalThis, "document", previousDocument);
    else delete globalThis.document;
  }
});

test("downloadable prompt files preserve the exact prompt as plain text", async () => {
  const prompt = buildCreatorMasterPrompt("A timer", "Current contract.", []);
  const blob = createCreatorPromptBlob(prompt);
  assert.equal(blob.type, "text/plain;charset=utf-8");
  assert.equal(await blob.text(), prompt);
  assert.throws(() => createCreatorPromptBlob("  "), /Build a plugin prompt/);
});

test("prompt download uses the complete text and the documented filename", async () => {
  const prompt = "Complete plugin master prompt";
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const previousCreateObjectURL = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
  const previousRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
  const events = [];
  let downloadBlob;
  let cleanup;
  let revokedUrl = "";
  const link = {
    href: "",
    download: "",
    hidden: false,
    click() {
      events.push("click");
    },
    remove() {
      events.push("remove");
    }
  };
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: (blob) => {
      downloadBlob = blob;
      return "blob:creator-test";
    }
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    value: (url) => {
      revokedUrl = url;
    }
  });
  globalThis.document = {
    createElement: (tag) => {
      assert.equal(tag, "a");
      return link;
    },
    body: {
      append: (node) => {
        assert.equal(node, link);
        events.push("append");
      }
    }
  };
  globalThis.window = {
    setTimeout: (callback, delay) => {
      assert.equal(delay, 1000);
      cleanup = callback;
    }
  };

  try {
    downloadCreatorPrompt(prompt);
    assert.equal(link.download, "patchwork-plugin-master-prompt.txt");
    assert.equal(link.href, "blob:creator-test");
    assert.equal(link.hidden, true);
    assert.equal(await downloadBlob.text(), prompt);
    assert.deepEqual(events, ["append", "click", "remove"]);
    cleanup();
    assert.equal(revokedUrl, "blob:creator-test");
  } finally {
    if (previousDocument) Object.defineProperty(globalThis, "document", previousDocument);
    else delete globalThis.document;
    if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
    else delete globalThis.window;
    if (previousCreateObjectURL) Object.defineProperty(URL, "createObjectURL", previousCreateObjectURL);
    else delete URL.createObjectURL;
    if (previousRevokeObjectURL) Object.defineProperty(URL, "revokeObjectURL", previousRevokeObjectURL);
    else delete URL.revokeObjectURL;
  }
});

test("Creator marks truncated installed IDs and rejects incomplete or oversized prompts", () => {
  const installedIds = Array.from({ length: 82 }, (_, index) => `plugin-${index}`);
  const prompt = JSON.parse(buildCreatorMasterPrompt("A timer", "Current contract.", installedIds));
  assert.equal(prompt.installed_plugin_ids.ids_to_avoid.length, 80);
  assert.equal(prompt.installed_plugin_ids.additional_ids_not_listed, 2);
  assert.throws(() => buildCreatorMasterPrompt("", "Current contract.", []), /Describe the plugin/);
  assert.throws(() => buildCreatorMasterPrompt("A".repeat(3001), "Current contract.", []), /3,000/);
  assert.throws(() => buildCreatorMasterPrompt("A timer", "", []), /compatibility guide/);
});
