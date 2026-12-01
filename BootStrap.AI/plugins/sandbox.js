const CHANNEL = "patchwork-plugin";
const MAX_REPLY_LENGTH = 20000;
const MAX_STORAGE_VALUE_LENGTH = 10000;
const MAX_PENDING_CALLS = 32;
const BRIDGE_CALL_TIMEOUT_MS = 60000;

function createId() {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function cleanHtml(source) {
  const parsed = new DOMParser().parseFromString(source, "text/html");
  parsed.querySelectorAll("script, style, meta, base, link, iframe, object, embed").forEach((node) => node.remove());
  parsed.body.querySelectorAll("*").forEach((node) => {
    Array.from(node.attributes).forEach((attribute) => {
      const name = attribute.name.toLowerCase();
      const value = attribute.value.trim();
      if (name.startsWith("on") ||
        (["src", "href", "action", "formaction", "poster"].includes(name) &&
          !/^(?:#|data:image\/|blob:)/i.test(value))) {
        node.removeAttribute(attribute.name);
      }
    });
  });
  return parsed.body.innerHTML;
}

function escapeInline(source, closingTag) {
  return source.replace(new RegExp(`</${closingTag}`, "gi"), `<\\/${closingTag}`);
}

function createBridgeSource(plugin, mode, nonce) {
  return `(() => {
    const channel = ${JSON.stringify(CHANNEL)};
    const nonce = ${JSON.stringify(nonce)};
    const handlers = {};
    const pending = new Map();
    let nextCallId = 0;
    let failed = false;
    const post = (type, detail = {}) => parent.postMessage({ channel, nonce, type, detail }, "*");
    const reportScriptError = (message) => {
      failed = true;
      post("plugin-error", { message: String(message || "Plugin script failed.").slice(0, 500) });
    };
    window.addEventListener("error", (event) => reportScriptError(event.message));
    window.addEventListener("unhandledrejection", (event) => {
      const reason = event.reason && event.reason.message || event.reason;
      reportScriptError(String(reason || "Plugin script rejected a promise."));
    });
    const request = (type, detail = {}) => {
      if (pending.size >= ${MAX_PENDING_CALLS}) {
        return Promise.reject(new Error("Too many plugin requests are already in progress."));
      }
      return new Promise((resolve, reject) => {
        const callId = \`plugin-call-\${++nextCallId}\`;
        const timer = window.setTimeout(() => {
          pending.delete(callId);
          reject(new Error("Patchwork didn't respond to the plugin request in time."));
        }, ${BRIDGE_CALL_TIMEOUT_MS});
        pending.set(callId, { resolve, reject, timer });
        try {
          post(type, { ...detail, callId });
        } catch (error) {
          window.clearTimeout(timer);
          pending.delete(callId);
          reject(error);
        }
      });
    };
    const api = Object.freeze({
      apiVersion: 1,
      pluginId: ${JSON.stringify(plugin.id)},
      mode: ${JSON.stringify(mode)},
      onMessage(handler) {
        if (mode !== "chat") throw new Error("onMessage is only available to chat-enabled JavaScript plugins.");
        if (typeof handler !== "function") throw new TypeError("onMessage expects a function.");
        handlers.message = handler;
        post("subscribe", { event: "message" });
      },
      askAssistant(prompt, attachments) {
        return request("ask-assistant", { prompt, attachments });
      },
      sendMessage(message) {
        if (mode !== "settings") throw new Error("sendMessage is only available from a plugin settings page.");
        post("send-message", { message });
      },
      notify(message) {
        post("notify", { message });
      },
      storage: Object.freeze({
        get(key) {
          return request("storage-get", { key });
        },
        set(key, value) {
          return request("storage-set", { key, value });
        }
      })
    });
    window.Patchwork = api;
    window.addEventListener("message", (event) => {
      if (event.source !== parent || !event.data || typeof event.data !== "object" ||
        event.data.channel !== channel || event.data.nonce !== nonce ||
        typeof event.data.type !== "string" || !event.data.detail ||
        typeof event.data.detail !== "object" || Array.isArray(event.data.detail)) return;
      const { type, detail = {} } = event.data;
      if (type === "chat-message" && handlers.message) {
        const requestId = detail.requestId;
        const context = Object.freeze({
          reply(text) {
            post("reply", { requestId, text });
          },
          askAssistant(prompt, attachments) {
            return request("ask-assistant", { prompt, attachments, requestId });
          }
        });
        try {
          Promise.resolve(handlers.message(detail.payload, context)).then((result) => {
            if (typeof result === "string" && result) context.reply(result);
          }).catch((error) => {
            post("reply-error", { requestId, message: error && error.message || "Plugin couldn't handle this message." });
          });
        } catch (error) {
          post("reply-error", { requestId, message: error && error.message || "Plugin couldn't handle this message." });
        }
      } else if (type.endsWith("-result")) {
        const call = pending.get(detail.callId);
        if (!call) return;
        pending.delete(detail.callId);
        window.clearTimeout(call.timer);
        if (detail.error) call.reject(new Error(String(detail.error).slice(0, 1000)));
        else call.resolve(detail.value);
      }
    });
    setTimeout(() => {
      if (!failed) post("ready", { subscriptions: Object.keys(handlers) });
    }, 0);
  })();`;
}

function buildDocument(plugin, bundle, mode, nonce) {
  const content = cleanHtml(bundle.html);
  const css = escapeInline(bundle.css, "style");
  const bridge = escapeInline(createBridgeSource(plugin, mode, nonce), "script");
  const script = escapeInline(bundle.js, "script");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
*{box-sizing:border-box}
html,body{margin:0;min-width:0;min-height:100%;color:#20251e;background:#fbfff8;font:16px/1.5 ui-sans-serif,system-ui,sans-serif}
#patchwork-root{padding:16px}
${css}</style>
</head>
<body>
<main id="patchwork-root">${content}</main>
<script>${bridge}</script>
<script>${script}</script>
</body>
</html>`;
}

export function createPluginSandbox(options) {
  const plugin = options.plugin;
  const nonce = createId();
  const frame = document.createElement("iframe");
  const pending = new Map();
  const subscriptions = new Set();
  let readyResolve;
  let readyReject;
  let readySettled = false;
  let disposed = false;
  const ready = new Promise((resolve, reject) => {
    readyResolve = () => {
      readySettled = true;
      resolve();
    };
    readyReject = (error) => {
      readySettled = true;
      reject(error);
    };
  });
  const readyTimer = window.setTimeout(() => {
    if (!disposed) readyReject(new Error(`${plugin.name} didn't start its sandbox.`));
  }, 10000);

  frame.className = "plugin-sandbox-frame";
  frame.title = options.title || `${plugin.name} plugin`;
  frame.setAttribute("sandbox", "allow-scripts");
  frame.referrerPolicy = "no-referrer";
  frame.srcdoc = buildDocument(plugin, options.bundle, options.mode, nonce);

  function send(type, detail) {
    if (!disposed && frame.contentWindow) {
      frame.contentWindow.postMessage({ channel: CHANNEL, nonce, type, detail }, "*");
    }
  }

  function settleRequest(callId, error, value) {
    const request = pending.get(callId);
    if (!request) return;
    pending.delete(callId);
    window.clearTimeout(request.timer);
    if (error) request.reject(new Error(error));
    else request.resolve(value);
  }

  async function handleBridgeMessage(event) {
    if (disposed || event.source !== frame.contentWindow || event.origin !== "null") return;
    const message = event.data;
    if (!message || typeof message !== "object" || Array.isArray(message) ||
      message.channel !== CHANNEL || message.nonce !== nonce ||
      typeof message.type !== "string" || !message.detail ||
      typeof message.detail !== "object" || Array.isArray(message.detail)) return;
    const detail = message.detail;

    if (message.type === "ready") {
      if (options.mode === "chat" && Array.isArray(detail.subscriptions)) {
        detail.subscriptions.filter((entry) => entry === "message").forEach((entry) => subscriptions.add(entry));
      }
      window.clearTimeout(readyTimer);
      readyResolve();
      return;
    }
    if (message.type === "plugin-error") {
      const error = new Error(`${plugin.name}: ${String(detail.message || "Plugin script failed.").slice(0, 500)}`);
      if (!readySettled) {
        window.clearTimeout(readyTimer);
        readyReject(error);
      } else if (typeof options.notify === "function") {
        options.notify(error.message);
      }
      return;
    }
    if (message.type === "subscribe" && options.mode === "chat" && detail.event === "message") {
      subscriptions.add("message");
      return;
    }
    if (message.type === "reply" || message.type === "reply-error") {
      if (typeof detail.requestId !== "string") return;
      if (message.type === "reply-error") {
        settleRequest(detail.requestId, String(detail.message || "Plugin couldn't handle this message.").slice(0, 1000));
      } else if (typeof detail.text === "string" && detail.text.trim().length <= MAX_REPLY_LENGTH) {
        settleRequest(detail.requestId, "", detail.text.trim());
      } else {
        settleRequest(detail.requestId, "The plugin reply is empty or too long.");
      }
      return;
    }
    if (message.type === "ask-assistant") {
      if (typeof detail.callId !== "string") return;
      try {
        if (typeof options.askAssistant !== "function") {
          throw new Error("Assistant requests aren't available in this app context.");
        }
        const value = await options.askAssistant(plugin.id, detail.prompt, detail.attachments);
        if (typeof value !== "string") throw new Error("The assistant returned an invalid reply.");
        send("assistant-result", { callId: detail.callId, value });
      } catch (error) {
        send("assistant-result", {
          callId: detail.callId,
          error: String(error && error.message || error || "The assistant request failed.").slice(0, 1000)
        });
      }
      return;
    }
    if (message.type === "storage-get" || message.type === "storage-set") {
      if (typeof detail.callId !== "string") return;
      if (typeof detail.key !== "string" || !/^[a-zA-Z0-9._-]{1,64}$/.test(detail.key)) {
        send("storage-result", { callId: detail.callId, error: "Plugin storage keys must be 1 to 64 letters, numbers, dots, underscores, or hyphens." });
        return;
      }
      const key = `patchwork.plugin-data.${plugin.id}.${detail.key}`;
      try {
        if (message.type === "storage-get") {
          send("storage-result", { callId: detail.callId, value: localStorage.getItem(key) });
        } else {
          const value = JSON.stringify(detail.value);
          if (typeof value !== "string") throw new Error("Plugin storage values must be JSON-serializable.");
          if (value.length > MAX_STORAGE_VALUE_LENGTH) throw new Error("Plugin settings must be 10 KB or smaller.");
          localStorage.setItem(key, value);
          send("storage-result", { callId: detail.callId, value: true });
        }
      } catch (error) {
        send("storage-result", { callId: detail.callId, error: error.message });
      }
      return;
    }
    if (message.type === "notify" && typeof options.notify === "function") {
      options.notify(String(detail.message || "").slice(0, 240));
      return;
    }
    if (message.type === "send-message") {
      if (options.mode !== "settings") return;
      if (typeof options.sendMessage !== "function") return;
      if (typeof detail.message !== "string" || !detail.message.trim() || detail.message.length > 8000) {
        if (typeof options.notify === "function") {
          options.notify("Plugin messages must contain 1 to 8,000 characters.");
        }
        return;
      }
      options.sendMessage(detail.message);
    }
  }

  function dispatchMessage(payload) {
    if (options.mode !== "chat") return Promise.resolve({ handled: false });
    return ready.then(() => {
      if (!subscriptions.has("message")) return { handled: false };
      const requestId = createId();
      return new Promise((resolve, reject) => {
        const timer = window.setTimeout(() => {
          settleRequest(requestId, `${plugin.name} didn't finish handling the message.`);
        }, 60000);
        pending.set(requestId, { resolve: (text) => resolve({ handled: true, text }), reject, timer });
        send("chat-message", { requestId, payload });
      });
    });
  }

  window.addEventListener("message", handleBridgeMessage);

  return {
    frame,
    ready,
    dispatchMessage,
    dispose() {
      if (disposed) return;
      disposed = true;
      window.clearTimeout(readyTimer);
      if (!readySettled) {
        const error = new Error(`${plugin.name} was stopped before its sandbox started.`);
        error.code = "SANDBOX_STOPPED";
        readyReject(error);
      }
      window.removeEventListener("message", handleBridgeMessage);
      pending.forEach((request) => {
        window.clearTimeout(request.timer);
        request.reject(new Error(`${plugin.name} was stopped.`));
      });
      pending.clear();
      frame.remove();
    }
  };
}
