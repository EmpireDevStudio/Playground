import assert from "node:assert/strict";
import test from "node:test";
import { createPluginSandbox } from "../plugins/sandbox.js";

function installSandboxGlobals() {
  const previous = new Map(
    ["window", "document", "DOMParser"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
  );
  const listeners = new Map();
  const parentMessages = [];
  const frames = [];

  globalThis.window = {
    addEventListener(type, handler) {
      listeners.set(type, handler);
    },
    removeEventListener(type, handler) {
      if (listeners.get(type) === handler) listeners.delete(type);
    },
    setTimeout,
    clearTimeout
  };
  globalThis.DOMParser = class {
    parseFromString(source) {
      return {
        querySelectorAll: () => [],
        body: { querySelectorAll: () => [], innerHTML: source }
      };
    }
  };
  globalThis.document = {
    createElement() {
      const frame = {
        contentWindow: {
          postMessage(message) {
            parentMessages.push(message);
          }
        },
        setAttribute() {},
        remove() {}
      };
      frames.push(frame);
      return frame;
    }
  };

  return {
    listeners,
    parentMessages,
    frames,
    restore() {
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
      }
    }
  };
}

function makeSandbox(harness, mode, onSendMessage) {
  const sandbox = createPluginSandbox({
    plugin: { id: "sandbox-test", name: "Sandbox test" },
    bundle: { html: "<button>Test</button>", css: "", js: "" },
    mode,
    sendMessage: onSendMessage
  });
  const frame = harness.frames[harness.frames.length - 1];
  const nonce = JSON.parse(frame.srcdoc.match(/const nonce = ("[^"]+");/)[1]);
  const send = (type, detail) => harness.listeners.get("message")({
    source: frame.contentWindow,
    origin: "null",
    data: { channel: "patchwork-plugin", nonce, type, detail }
  });
  return { sandbox, frame, send };
}

test("sandbox limits message subscriptions to chat and sendMessage to settings", async () => {
  const harness = installSandboxGlobals();
  try {
    const sentMessages = [];
    const settings = makeSandbox(harness, "settings", (message) => sentMessages.push(message));
    settings.send("ready", { subscriptions: ["message"] });
    await settings.sandbox.ready;
    settings.send("subscribe", { event: "message" });
    assert.deepEqual(await settings.sandbox.dispatchMessage({ text: "not a settings event" }), { handled: false });
    settings.send("send-message", { message: "from settings" });
    assert.deepEqual(sentMessages, ["from settings"]);
    assert.match(settings.frame.srcdoc, /onMessage is only available to chat-enabled JavaScript plugins/);
    assert.match(settings.frame.srcdoc, /sendMessage is only available from a plugin settings page/);
    settings.sandbox.dispose();

    const chat = makeSandbox(harness, "chat", (message) => sentMessages.push(message));
    chat.send("ready", { subscriptions: ["message"] });
    await chat.sandbox.ready;
    chat.send("send-message", { message: "not from chat" });
    assert.deepEqual(sentMessages, ["from settings"]);

    const responsePromise = chat.sandbox.dispatchMessage({ text: "hello" });
    await Promise.resolve();
    const request = harness.parentMessages.find((message) => message.type === "chat-message");
    assert.ok(request, "chat mode should dispatch a subscribed message");
    chat.send("reply", { requestId: request.detail.requestId, text: "hello back" });
    assert.deepEqual(await responsePromise, { handled: true, text: "hello back" });
    chat.sandbox.dispose();
  } finally {
    harness.restore();
  }
});
