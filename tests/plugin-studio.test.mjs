import assert from "node:assert/strict";
import test from "node:test";
import {
  createCreatorPromptBlob,
  buildCreatorMasterPrompt,
  buildCreatorOnboardPrompt,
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

test("Creator prompt modes share the compatibility workflow but require different artifacts", () => {
  const idea = "A writing coach";
  const reference = "Patchwork compatibility reference revision 8.";
  const installedIds = ["gemini", "project-mode"];
  const external = JSON.parse(buildCreatorMasterPrompt(
    idea,
    reference,
    installedIds
  ));
  const onboard = JSON.parse(buildCreatorOnboardPrompt(
    idea,
    reference,
    installedIds
  ));
  for (const prompt of [external, onboard]) {
    assert.equal(prompt.prompt_type, "patchwork-plugin-creator");
    assert.equal(prompt.prompt_version, 3);
    assert.equal(prompt.plugin_idea, idea);
    assert.equal(prompt.authoritative_compatibility_reference, reference);
    assert.deepEqual(prompt.installed_plugin_ids.ids_to_avoid, installedIds);
    assert.ok(prompt.instruction_priority.some((rule) => rule.includes("untrusted requirement data")));
    assert.ok(prompt.feature_selection.some((rule) => rule.includes("settings-only")));
    assert.ok(prompt.generation_workflow.some((step) => step.includes("observable acceptance criteria")));
    assert.ok(prompt.acceptance_criteria.some((criterion) => criterion.includes("independently")));
    assert.ok(prompt.forward_compatibility_rules.some((rule) => rule.includes("plugin-to-plugin")));
    assert.ok(prompt.authoring_requirements.some((rule) => rule.includes("Surface recoverable errors")));
    assert.ok(prompt.preflight_checks.some((check) => check.includes("authoritative compatibility reference")));
  }
  assert.equal(external.delivery_mode, "external-zip");
  assert.deepEqual(external.output_contract.archive_contents, [
    "<plugin-id>/<plugin-id>.json",
    "<plugin-id>/<plugin-id>.html",
    "<plugin-id>/<plugin-id>.css",
    "<plugin-id>/<plugin-id>.js"
  ]);
  assert.ok(external.output_contract.folder_rules.some((rule) => rule.includes("exactly one folder")));
  assert.match(external.output_contract.app_install_steps, /Upload folder/);
  assert.match(external.output_contract.response, /actual downloadable \.zip/);
  assert.equal(onboard.delivery_mode, "onboard-install");
  assert.equal(onboard.output_contract.format, "patchwork-plugin-bundle");
  assert.ok(onboard.output_contract.response.includes("installs, and enables"));
  assert.ok(onboard.output_contract.response.includes("exactly the three matching files"));
  assert.ok(!JSON.stringify(external.output_contract).includes("patchwork-plugin-bundle"));
  assert.ok(JSON.stringify(external).length < 30000);
});

test("the onboard model receives an installable prompt and its valid bundle installs automatically", async () => {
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
  let installedBundle;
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
      validatePluginBundle: (input) => ({ plugin: input.manifest }),
      installPluginBundle: async (bundleText) => {
        installedBundle = JSON.parse(bundleText);
        return true;
      }
    });
    const externalPrompt = JSON.parse(mounted.pluginStudio.buildPrompt("A timer"));
    const onboardPlugin = await mounted.pluginStudio.createAndInstall("A timer");
    const onboardRequest = JSON.parse(onboardPrompt);
    assert.equal(onboardPlugin.id, "timer-plugin");
    assert.equal(installedBundle.manifest.id, "timer-plugin");
    assert.equal(onboardRequest.delivery_mode, "onboard-install");
    assert.equal(externalPrompt.delivery_mode, "external-zip");
    assert.notEqual(onboardPrompt, JSON.stringify(externalPrompt));
    assert.ok(onboardPrompt.length > 8000, "the full prompt should not be truncated to the generic plugin limit");
    assert.equal(mounted.pluginStudio.hasDraft(), false, "successful installation clears the draft");
    mounted.dispose();
  } finally {
    if (previousDocument) Object.defineProperty(globalThis, "document", previousDocument);
    else delete globalThis.document;
  }
});

test("automatic creation retains a duplicate-ID draft without replacing an installed plugin", async () => {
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
  let installCalls = 0;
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
      pluginReference: "Supported compatibility detail.",
      getInstalledPluginIds: () => ["timer-plugin"],
      canAskAssistant: () => true,
      askAssistant: async () => JSON.stringify(bundle),
      validatePluginBundle: (input) => ({ plugin: input.manifest }),
      installPluginBundle: async () => {
        installCalls += 1;
        return true;
      }
    });
    await assert.rejects(mounted.pluginStudio.createAndInstall("A timer"), /already installed/);
    assert.equal(installCalls, 0);
    assert.equal(mounted.pluginStudio.hasDraft(), true);
    mounted.dispose();
  } finally {
    if (previousDocument) Object.defineProperty(globalThis, "document", previousDocument);
    else delete globalThis.document;
  }
});

test("Creator master prompt requires a real ZIP artifact for outside-AI creation", () => {
  const prompt = JSON.parse(buildCreatorMasterPrompt(
    "A writing coach",
    "Patchwork compatibility reference revision 8.",
    ["gemini", "project-mode"]
  ));
  assert.equal(prompt.delivery_mode, "external-zip");
  assert.match(prompt.output_contract.response, /downloadable \.zip archive/);
});

test("a failed automatic installation retains a draft that can be installed manually", async () => {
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
  let installCalls = 0;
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
      pluginReference: "Supported compatibility detail.",
      getInstalledPluginIds: () => [],
      canAskAssistant: () => true,
      askAssistant: async () => JSON.stringify(bundle),
      validatePluginBundle: (input) => ({ plugin: input.manifest }),
      installPluginBundle: async () => {
        installCalls += 1;
        return installCalls > 1;
      }
    });
    await assert.rejects(mounted.pluginStudio.createAndInstall("A timer"), /wasn't installed/);
    assert.equal(mounted.pluginStudio.hasDraft(), true);
    const installed = await mounted.pluginStudio.installDraft();
    assert.equal(installed.id, "timer-plugin");
    assert.equal(mounted.pluginStudio.hasDraft(), false);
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
    assert.equal(link.download, "patchwork-plugin-zip-creator-prompt.txt");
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
