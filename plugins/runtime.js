import { createBundleStore } from "./bundle-store.js";
import { createPluginSandbox } from "./sandbox.js";
import { getProviderLastRequestAt, sortModelsByUseAndRelease } from "./provider-host.js";

const PLUGINS_STORAGE_KEY = "patchwork.plugins.v1";
const PLUGIN_GUIDE_MIGRATION_KEY = "patchwork.plugins.migrations.plugin-guide-removed.v1";
const PLUGIN_TAGS_STORAGE_KEY = "patchwork.plugin-tags.v1";
const MAX_MANIFEST_BYTES = 20000;
const MAX_BUNDLE_FILE_BYTES = 120000;
const MAX_BUNDLE_BYTES = 400000;
const BUNDLE_FORMAT = "patchwork-plugin-bundle";
const BUNDLE_VERSION = 1;
const MAX_CUSTOM_TAGS = 8;
const MAX_TAG_LENGTH = 24;
const MAX_ACTIVE_INSTRUCTIONS = 12000;
const PLUGIN_REFERENCE_REVISION = 8;
const DEFAULT_ICON_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2.5a7.5 7.5 0 0 0-7.5 7.5c0 3 1.8 5.2 4.1 6.7.8.5 1.4 1.5 1.4 2.3h4c0-.8.6-1.8 1.4-2.3 2.3-1.5 4.1-3.7 4.1-6.7A7.5 7.5 0 0 0 12 2.5Z"/><circle cx="18.5" cy="17.5" r="3" fill="#ff705d"/></svg>';
const DEFAULT_THEME = {
  accent: "#8ed462",
  accentStrong: "#385f29",
  background: "#e6f0dc",
  surface: "#fbfff8",
  text: "#20251e",
  muted: "#575d54",
  border: "#c9d8bd",
  radius: 20,
  fontScale: 1,
  compactChat: false
};
const NATIVE_PROVIDER_EXTENSIONS = {
  gemini: () => import("./gemini/gemini.js"),
  groq: () => import("./groq/groq.js"),
  openrouter: () => import("./openrouter/openrouter.js"),
  "cloudflare-workers-ai": () => import("./cloudflare-workers-ai/cloudflare-workers-ai.js"),
  mistral: () => import("./mistral/mistral.js"),
  "nvidia-nim": () => import("./nvidia-nim/nvidia-nim.js"),
  "vercel-ai-gateway": () => import("./vercel-ai-gateway/vercel-ai-gateway.js"),
  zai: () => import("./zai/zai.js"),
  cohere: () => import("./cohere/cohere.js"),
  cerebras: () => import("./cerebras/cerebras.js")
};
const NATIVE_EXTENSIONS = {
  ...NATIVE_PROVIDER_EXTENSIONS,
  "model-benchmark": () => import("./model-benchmark/model-benchmark.js"),
  "api-key-csv-organizer": () => import("./api-key-csv-organizer/api-key-csv-organizer.js"),
  "github-plugin-importer": () => import("./github-plugin-importer/github-plugin-importer.js"),
  "device-capabilities": () => import("./device-capabilities/device-capabilities.js"),
  "patchwork-plugin-studio": () => import("./patchwork-plugin-studio/patchwork-plugin-studio.js"),
  "adaptive-layout": () => import("./adaptive-layout/adaptive-layout.js"),
  "project-mode": () => import("./project-mode/project-mode.js")
};
const PLUGIN_REFERENCE = `Patchwork plugin compatibility reference revision ${PLUGIN_REFERENCE_REVISION} (this is not the bundle format version).
The install envelope is "patchwork-plugin-bundle" version 1, the manifest uses schemaVersion 2, and the sandbox bridge API is version 1.
Create a complete plugin directory named exactly <id> with these four matching files:
- <id>.json: the manifest
- <id>.html: the plugin's settings page
- <id>.css: styles for that settings page
- <id>.js: settings behavior and an optional chat handler
Return one JSON object with this shape so Patchwork can install or export it as a .patchwork.json bundle:
{
  "format": "patchwork-plugin-bundle",
  "version": 1,
  "manifest": {
    "schemaVersion": 2,
    "id": "lowercase-kebab-case-id",
    "name": "Short name",
    "version": "1.0.0",
    "description": "What this plugin does",
    "iconSvg": "<svg viewBox=\\"0 0 24 24\\"><path d=\\"...\\"/></svg>",
    "chat": {
      "enabled": true,
      "handler": "assistant",
      "hint": "Short instruction shown faintly behind the conversation",
      "instructions": "How the assistant should handle this plugin's chat task",
      "placeholder": "Short input hint",
      "help": "Plain-language guidance for using this plugin from the chat bar"
    },
    "theme": {
      "accent": "#8ed462",
      "accentStrong": "#385f29",
      "background": "#e6f0dc",
      "surface": "#fbfff8",
      "text": "#20251e",
      "muted": "#575d54",
      "border": "#c9d8bd",
      "radius": 20,
      "fontScale": 1,
      "compactChat": false
    },
    "assistant": {
      "instructions": "General reply rules",
      "suggestions": ["Suggested message"]
    },
    "actions": [
      { "label": "Short button name", "prompt": "Message sent when pressed" }
    ],
    "ui": {
      "brandName": "Optional app name",
      "panels": [
        {
          "title": "Short panel title",
          "blocks": [
            { "type": "note", "text": "Text shown on the Plugins page" },
            { "type": "action", "label": "Button name", "prompt": "Message sent when pressed" },
            { "type": "faq", "items": [{ "question": "Can I change this?", "answer": "Yes. Explain the supported setting." }] }
          ]
        }
      ]
    }
  },
  "files": {
    "<id>.html": "<settings page markup>",
    "<id>.css": "<settings page styles>",
    "<id>.js": "<settings behavior and optional chat handler>"
  }
}
The manifest can contain only the fields shown above. schemaVersion, id, name, version, chat, and iconSvg are required for schemaVersion 2; description, theme, assistant, actions, and ui are optional. Do not add welcome, extension, enabled, or other custom fields. The files object must contain exactly the three matching HTML, CSS, and JavaScript files; the manifest is supplied separately and becomes <id>.json in the plugin folder.
Manifest and feature limits:
- id: 1 to 64 lowercase letters, numbers, and single hyphens; choose a unique ID.
- name: up to 64 characters; version: up to 32; description: up to 240.
- chat.enabled is true or false. handler is "assistant" or "javascript"; hint up to 280 characters; instructions up to 3,000; placeholder up to 100; help up to 2,000.
- Every new plugin with chat.enabled true must include chat.help with plain-language usage steps, useful example requests, and relevant limitations. The Creator checks that it is present. This text appears in the chat bar's ? help popup; it is user-facing text, not model instructions. Keep it plain text. Provider plugins may also use chat.help when chat.enabled is false, because their confirmed models are selectable in the chat bar. Older imported bundles may omit help; the app falls back to their hint and description.
- Use an SVG icon up to 4 KB with a 24x24 viewBox and only svg, path, circle, rect, line, polyline, and polygon elements. Allowed attributes: svg viewBox; path d/fill/stroke/stroke-width/stroke-linecap/stroke-linejoin; circle cx/cy/r/fill/stroke/stroke-width; rect x/y/width/height/rx/ry/fill/stroke/stroke-width; line x1/y1/x2/y2/stroke/stroke-width/stroke-linecap; polyline and polygon points/fill/stroke/stroke-width/stroke-linecap/stroke-linejoin. Use simple shape geometry and colors none, currentColor, or six-digit hex. No text, transforms, classes, styles, definitions, scripts, links, event handlers, or external images.
- Colors are six-digit hex codes. Text, muted text, and strong accent colors need 4.5:1 contrast against the background and surface. The accent needs 4.5:1 contrast with black or white button text.
- radius: 8 to 32; fontScale: 0.9 to 1.2; compactChat: true or false.
- assistant.instructions: up to 3,000 characters per plugin; active assistant and selected chat instructions together must stay within 12,000 characters.
- suggestions: up to 5, each up to 100 characters. actions: up to 8, labels up to 32 and prompts up to 500.
- ui.brandName: up to 32 characters. Panels: up to 3; titles up to 64; up to 6 blocks per panel.
- Note text: up to 500 characters. Panel action labels: up to 32; prompts up to 500.
- FAQ blocks: 1 to 60 pairs; questions up to 180 characters and answers up to 500.
- Manifest JSON: at most 20 KB. Each HTML, CSS, or JS file: at most 120 KB. Complete bundle: at most 400 KB.
Patchwork behavior:
- An enabled plugin with chat.enabled appears in the chat-bar picker. One chat plugin can be selected per conversation; that choice is saved with the conversation. When selected, chat.hint appears faintly behind the conversation and chat.placeholder labels the message box.
- The chat bar's ? button shows contextual help for the selected confirmed provider model and selected chat plugin. chat.help is displayed as text and is never executed as markup.
- The main chat composer reserves /plugin and /project commands for Patchwork's built-in Plugin Creator and Project Mode, and handles them before plugin/model routing. Do not assign those commands to a custom plugin. All other messages follow the selected chat plugin or provider behavior below.
- Use handler "assistant" for model-powered chat. Patchwork sends the selected model the user's text, supported attachments, enabled plugin instructions, and this plugin's chat instructions.
- Use handler "javascript" only when code must process the user's message. Its script runs as one classic JavaScript file in an opaque sandboxed iframe; do not use imports, exports, packages, eval, or inline event attributes. Register window.Patchwork.onMessage((message, context) => ...); this runs only for chat-enabled JavaScript handlers. The message has { text, attachments }, where each attachment contains name, mimeType, isText, and either text or base64 data. Chat text is up to 8,000 characters. Return one non-empty reply string or call context.reply(text); replies are limited to 20,000 characters and each chat handler must finish within 60 seconds.
- Minimal handler example: window.Patchwork.onMessage((message) => "You wrote: " + message.text); Return a string for each message.
- assistant.instructions from every enabled plugin are added to model requests. The selected chat plugin's chat.instructions are added too. assistant.suggestions and top-level actions remain accepted for compatibility with existing bundles, but are not rendered in the chat composer.
- theme fields are optional overrides for the app's supported colors, corner radius, chat text scale, and compact-chat layout. Missing theme fields keep their defaults; themes apply in plugin order, but any override that breaks combined text contrast is skipped and reported.
- ui.brandName changes the app's displayed name. ui.panels appear on that plugin's management page and support only note, action, and FAQ blocks. Panel actions send their configured prompt to the current chat.
- The HTML, CSS, and JavaScript files create only that plugin's settings page. They cannot add controls to the main app shell, change app routes, or access app internals; use the manifest's supported theme, chat behavior, and settings panels for app-level changes.
- The bridge is the only supported way to interact with Patchwork. Check window.Patchwork.apiVersion (currently 1) before relying on bridge APIs. context.askAssistant(prompt, attachments) asks the selected, ready model without revealing its API key; window.Patchwork.askAssistant(prompt, attachments) is also available in settings. Prompts must be 1 to 8,000 characters; the call resolves to reply text. sendMessage(text) submits a chat message of up to 8,000 characters and returns no reply; use it from settings controls, not from a chat handler. notify(text) shows a notice of up to 240 characters.
- window.Patchwork.storage.set(key, value) JSON-serializes a plugin-namespaced value and resolves to true; .get(key) returns that serialized string or null, so use JSON.parse when reading a saved value. Keys are 1 to 64 letters, numbers, dots, underscores, or hyphens; serialized values are limited to 10,000 characters.
- Forward compatibility: implement only the manifest fields and bridge methods documented here. Check that the bridge and each method you need exist before use; feature-detect optional methods instead of requiring an exact API-version match, and show a useful fallback if a required capability is unavailable. Ignore unrelated additive APIs and never guess future fields, versions, provider IDs, plugin load order, or other plugins' behavior. Plugins cannot call or inspect one another; use only this plugin's namespaced storage and the documented host bridge. Version your own stored data when its shape changes, handle missing or invalid saved values safely, and do not claim support for a future contract that is not included here.
- Chat file attachments support text, Markdown, CSV, JSON, HTML, CSS, JavaScript, TypeScript, logs, PDF, PNG, JPEG, and WebP. The app allows up to 5 files, at most 200 KB per text file, 5 MB per binary file, and 10 MB total. A .patchwork.json plugin bundle may be up to 400 KB only when explicitly sent with /plugin install; custom chat plugins still receive text attachments only up to 200 KB. File contents are not saved in chat history.
- Settings markup and script run in an opaque iframe with no direct access to the main app DOM, API keys, chat storage, network, or other app screens. Use a body-fragment HTML file; the app removes script/style/head metadata, iframes, embedded objects, links, event-handler attributes, and external URL attributes. Standard form controls are retained, but form actions are removed and the iframe CSP blocks network connections and form submissions. Handle form submit events in the separate JavaScript file and call preventDefault(). Use the separate CSS and JS files; no inline scripts, inline event handlers, external assets, imports, or additional files.
- The app icon is a leafy-green rounded square with a dark "P". The empty-chat mark is a leaf-green circle with a small coral orbiting dot. Make the plugin's icon distinct but compatible with these marks.
- Build a clear, touch-friendly settings page with labels and plain language. Reject unsupported fields and capabilities. Don't claim a plugin can change app code, files outside its folder, or APIs not listed here.
For assistant-powered work, choose handler "assistant" and provide focused chat.instructions. Choose "javascript" only when the plugin must process messages itself. Return exactly one valid JSON object with the manifest and exactly three code files; together, these form the four files in the plugin folder. Escape each HTML, CSS, and JavaScript file correctly as a JSON string. Do not add a manifest filename to files, and do not include an API key, app source code, markdown fences, or install instructions in the bundle.`;

function normalizeColor(value, name) {
  if (typeof value !== "string" || !/^#[0-9a-fA-F]{6}$/.test(value)) {
    throw new Error(`Use a six-digit color code for ${name}, such as #8ed462.`);
  }
  return value.toLowerCase();
}

function colorLuminance(hex) {
  const channels = hex.match(/[a-f\d]{2}/gi).map((part) => parseInt(part, 16) / 255);
  const linear = channels.map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  );
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(first, second) {
  const values = [colorLuminance(first), colorLuminance(second)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

function validateThemeContrast(theme) {
  const effective = { ...DEFAULT_THEME, ...theme };
  ["text", "muted", "accentStrong"].forEach((foreground) => {
    ["background", "surface"].forEach((background) => {
      if (contrastRatio(effective[foreground], effective[background]) < 4.5) {
        throw new Error(`Choose a more readable theme.${foreground} color. It needs at least 4.5:1 contrast against theme.${background}.`);
      }
    });
  });
  const buttonContrast = Math.max(
    contrastRatio("#1b2618", effective.accent),
    contrastRatio("#fbfff8", effective.accent)
  );
  if (buttonContrast < 4.5) {
    throw new Error("The button color needs more contrast. Choose a lighter or darker theme.accent.");
  }
}

function normalizeString(value, name, maxLength, allowEmpty) {
  if (typeof value !== "string" || value.length > maxLength || (!allowEmpty && !value.trim())) {
    throw new Error(`Enter ${name} as ${allowEmpty ? "text" : "non-empty text"} (up to ${maxLength} characters).`);
  }
  return value.trim();
}

function rejectUnknownKeys(value, allowed, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be a JSON object.`);
  }
  const unexpected = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unexpected.length) {
    throw new Error(`${label} has unsupported field${unexpected.length > 1 ? "s" : ""}: ${unexpected.join(", ")}. Remove them and try again.`);
  }
}

function sanitizeIconSvg(value) {
  if (typeof value !== "string" || value.length > 4000) {
    throw new Error("Add a plugin icon as SVG text up to 4 KB.");
  }
  const parsed = new DOMParser().parseFromString(value, "image/svg+xml");
  const source = parsed.documentElement;
  if (!source || source.localName !== "svg" || parsed.querySelector("parsererror")) {
    throw new Error("Plugin icon must be valid SVG markup.");
  }

  const elementRules = {
    path: { attributes: ["d", "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin"] },
    circle: { attributes: ["cx", "cy", "r", "fill", "stroke", "stroke-width"] },
    rect: { attributes: ["x", "y", "width", "height", "rx", "ry", "fill", "stroke", "stroke-width"] },
    line: { attributes: ["x1", "y1", "x2", "y2", "stroke", "stroke-width", "stroke-linecap"] },
    polyline: { attributes: ["points", "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin"] },
    polygon: { attributes: ["points", "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin"] }
  };
  const numeric = /^-?\d+(?:\.\d+)?$/;
  const color = /^(?:none|currentColor|#[0-9a-f]{6})$/i;
  const output = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  output.setAttribute("viewBox", "0 0 24 24");

  function copyElement(sourceNode, parent) {
    if (sourceNode.nodeType === Node.TEXT_NODE) {
      if (sourceNode.textContent.trim()) throw new Error("Plugin icons can't contain text.");
      return;
    }
    if (sourceNode.nodeType !== Node.ELEMENT_NODE) return;
    const tag = sourceNode.localName;
    const rule = elementRules[tag];
    if (!rule) throw new Error(`Plugin icon element "${tag}" isn't supported.`);
    const target = document.createElementNS("http://www.w3.org/2000/svg", tag);
    Array.from(sourceNode.attributes).forEach(({ name, value: rawValue }) => {
      const value = rawValue.trim();
      if (!rule.attributes.includes(name)) return;
      if (["fill", "stroke"].includes(name) && color.test(value)) {
        target.setAttribute(name, value);
      } else if (["stroke-linecap", "stroke-linejoin"].includes(name) &&
        ["round", "butt", "square", "miter", "bevel"].includes(value)) {
        target.setAttribute(name, value);
      } else if (["d", "points"].includes(name) &&
        /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s+-]+$/.test(value)) {
        target.setAttribute(name, value);
      } else if (["stroke-width", "cx", "cy", "r", "x", "y", "width", "height", "rx", "ry", "x1", "y1", "x2", "y2"].includes(name) &&
        numeric.test(value)) {
        target.setAttribute(name, value);
      }
    });
    parent.append(target);
    Array.from(sourceNode.childNodes).forEach((child) => copyElement(child, target));
  }

  Array.from(source.childNodes).forEach((child) => copyElement(child, output));
  return new XMLSerializer().serializeToString(output);
}

function validatePlugin(input, allowedExtension) {
  const topLevelKeys = ["schemaVersion", "id", "name", "version", "description", "iconSvg", "chat", "theme", "assistant", "actions", "ui"];
  if (allowedExtension) topLevelKeys.push("extension");
  rejectUnknownKeys(input, topLevelKeys, "Plugin");
  if (input.schemaVersion !== 1 && input.schemaVersion !== 2) throw new Error("Set schemaVersion to 2.");
  if (input.schemaVersion === 2 && input.chat === undefined) {
    throw new Error("Add the chat settings for this plugin.");
  }
  if (input.schemaVersion === 2 && input.iconSvg === undefined) {
    throw new Error("Add a small SVG icon for this plugin.");
  }
  const id = normalizeString(input.id, "id", 64, false);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) {
    throw new Error("Use lowercase letters, numbers, and single hyphens in id.");
  }
  if (allowedExtension && (id !== allowedExtension || input.extension !== allowedExtension)) {
    throw new Error("Only the matching built-in plugin can use a trusted extension.");
  }
  const plugin = {
    schemaVersion: input.schemaVersion,
    id,
    name: normalizeString(input.name, "name", 64, false),
    version: normalizeString(input.version, "version", 32, false),
    description: input.description === undefined
      ? ""
      : normalizeString(input.description, "description", 240, true),
    iconSvg: input.iconSvg === undefined ? DEFAULT_ICON_SVG : sanitizeIconSvg(input.iconSvg),
    chat: {
      enabled: input.schemaVersion === 1,
      handler: "assistant",
      hint: "",
      instructions: "",
      placeholder: "Ask about this plugin's task.",
      help: ""
    },
    theme: {},
    assistant: input.schemaVersion === 1
      ? { instructions: "", welcome: "", suggestions: [] }
      : { instructions: "", suggestions: [] },
    actions: [],
    ui: { brandName: "", panels: [] }
  };
  if (allowedExtension) plugin.extension = allowedExtension;

  if (input.chat !== undefined) {
    rejectUnknownKeys(input.chat, ["enabled", "handler", "hint", "instructions", "placeholder", "help"], "chat");
    if (typeof input.chat.enabled !== "boolean") throw new Error("Set chat.enabled to true or false.");
    if (input.chat.handler !== "assistant" && input.chat.handler !== "javascript") {
      throw new Error('Set chat.handler to "assistant" or "javascript".');
    }
    plugin.chat = {
      enabled: input.chat.enabled,
      handler: input.chat.handler,
      hint: input.chat.hint === undefined ? "" : normalizeString(input.chat.hint, "chat.hint", 280, true),
      instructions: input.chat.instructions === undefined
        ? ""
        : normalizeString(input.chat.instructions, "chat.instructions", 3000, true),
      placeholder: input.chat.placeholder === undefined
        ? "Ask about this plugin's task."
        : normalizeString(input.chat.placeholder, "chat.placeholder", 100, false),
      help: input.chat.help === undefined
        ? ""
        : normalizeString(input.chat.help, "chat.help", 2000, true)
    };
  } else {
    plugin.chat.enabled = input.schemaVersion === 1;
    plugin.chat.hint = plugin.description;
    plugin.chat.instructions = "";
  }

  if (input.theme !== undefined) {
    rejectUnknownKeys(input.theme, ["accent", "accentStrong", "background", "surface", "text", "muted", "border", "radius", "fontScale", "compactChat"], "theme");
    ["accent", "accentStrong", "background", "surface", "text", "muted", "border"].forEach((key) => {
      if (input.theme[key] !== undefined) plugin.theme[key] = normalizeColor(input.theme[key], `theme.${key}`);
    });
    if (input.theme.radius !== undefined) {
      if (!Number.isFinite(input.theme.radius) || input.theme.radius < 8 || input.theme.radius > 32) {
        throw new Error("Set theme.radius from 8 to 32 to control corner roundness.");
      }
      plugin.theme.radius = input.theme.radius;
    }
    if (input.theme.fontScale !== undefined) {
      if (!Number.isFinite(input.theme.fontScale) || input.theme.fontScale < 0.9 || input.theme.fontScale > 1.2) {
        throw new Error("Set theme.fontScale from 0.9 to 1.2 to control chat text size.");
      }
      plugin.theme.fontScale = input.theme.fontScale;
    }
    if (input.theme.compactChat !== undefined) {
      if (typeof input.theme.compactChat !== "boolean") throw new Error("Set theme.compactChat to true or false.");
      plugin.theme.compactChat = input.theme.compactChat;
    }
  }

  if (input.assistant !== undefined) {
    rejectUnknownKeys(input.assistant,
      input.schemaVersion === 1 ? ["instructions", "welcome", "suggestions"] : ["instructions", "suggestions"],
      "assistant");
    if (input.assistant.instructions !== undefined) {
      plugin.assistant.instructions = normalizeString(input.assistant.instructions, "assistant.instructions", 3000, true);
    }
    if (input.assistant.welcome !== undefined) {
      plugin.assistant.welcome = normalizeString(input.assistant.welcome, "assistant.welcome", 400, true);
    }
    if (input.assistant.suggestions !== undefined) {
      if (!Array.isArray(input.assistant.suggestions) || input.assistant.suggestions.length > 5) {
        throw new Error("Add no more than five messages to assistant.suggestions.");
      }
      plugin.assistant.suggestions = input.assistant.suggestions.map((item, index) =>
        normalizeString(item, `assistant.suggestions[${index}]`, 100, false)
      );
    }
  }

  if (input.actions !== undefined) {
    if (!Array.isArray(input.actions) || input.actions.length > 8) {
      throw new Error("Add no more than eight buttons to actions.");
    }
    plugin.actions = input.actions.map((action, index) => {
      rejectUnknownKeys(action, ["label", "prompt"], `actions[${index}]`);
      return {
        label: normalizeString(action.label, `actions[${index}].label`, 32, false),
        prompt: normalizeString(action.prompt, `actions[${index}].prompt`, 500, false)
      };
    });
  }
  validateThemeContrast(plugin.theme);

  if (input.ui !== undefined) {
    rejectUnknownKeys(input.ui, ["brandName", "panels"], "ui");
    if (input.ui.brandName !== undefined) {
      plugin.ui.brandName = normalizeString(input.ui.brandName, "ui.brandName", 32, true);
    }
    if (input.ui.panels !== undefined) {
      if (!Array.isArray(input.ui.panels) || input.ui.panels.length > 3) {
        throw new Error("Add no more than three panels to ui.panels.");
      }
      plugin.ui.panels = input.ui.panels.map((panel, panelIndex) => {
        rejectUnknownKeys(panel, ["title", "blocks"], `ui.panels[${panelIndex}]`);
        if (!Array.isArray(panel.blocks) || panel.blocks.length > 6) {
          throw new Error(`Add no more than six blocks to ui.panels[${panelIndex}].blocks.`);
        }
        return {
          title: normalizeString(panel.title, `ui.panels[${panelIndex}].title`, 64, false),
          blocks: panel.blocks.map((block, blockIndex) => {
            if (block && block.type === "note") {
              rejectUnknownKeys(block, ["type", "text"], `ui.panels[${panelIndex}].blocks[${blockIndex}]`);
              return {
                type: "note",
                text: normalizeString(block.text, `ui.panels[${panelIndex}].blocks[${blockIndex}].text`, 500, false)
              };
            }
            if (block && block.type === "action") {
              rejectUnknownKeys(block, ["type", "label", "prompt"], `ui.panels[${panelIndex}].blocks[${blockIndex}]`);
              return {
                type: "action",
                label: normalizeString(block.label, `ui.panels[${panelIndex}].blocks[${blockIndex}].label`, 32, false),
                prompt: normalizeString(block.prompt, `ui.panels[${panelIndex}].blocks[${blockIndex}].prompt`, 500, false)
              };
            }
            if (block && block.type === "faq") {
              rejectUnknownKeys(block, ["type", "items"], `ui.panels[${panelIndex}].blocks[${blockIndex}]`);
              if (!Array.isArray(block.items) || block.items.length < 1 || block.items.length > 60) {
                throw new Error(`Add between one and 60 questions to ui.panels[${panelIndex}].blocks[${blockIndex}].items.`);
              }
              return {
                type: "faq",
                items: block.items.map((item, itemIndex) => {
                  rejectUnknownKeys(item, ["question", "answer"], `ui.panels[${panelIndex}].blocks[${blockIndex}].items[${itemIndex}]`);
                  return {
                    question: normalizeString(item.question, "FAQ question", 180, false),
                    answer: normalizeString(item.answer, "FAQ answer", 500, false)
                  };
                })
              };
            }
            throw new Error(`Choose "note", "action", or "faq" for ui.panels[${panelIndex}].blocks[${blockIndex}].type.`);
          })
        };
      });
    }
  }
  return plugin;
}

function parsePlugin(text) {
  const source = text.trim().replace(/^\uFEFF/, "");
  if (new Blob([source]).size > MAX_MANIFEST_BYTES) throw new Error("Plugin manifest must be 20 KB or smaller.");
  let parsed;
  try {
    parsed = JSON.parse(source);
  } catch (error) {
    throw new Error(`Invalid JSON: ${error.message}`);
  }
  const plugin = validatePlugin(parsed, false);
  if (parsed.schemaVersion !== 1) {
    throw new Error("Upload the plugin folder or its complete bundle file, not just its JSON manifest.");
  }
  if (plugin.chat.enabled && plugin.chat.handler === "javascript") {
    throw new Error("JavaScript chat handlers need a complete version 2 plugin bundle.");
  }
  return {
    plugin,
    bundle: { id: plugin.id, html: "<p>This plugin has no settings page.</p>", css: "", js: "" }
  };
}

function validatePluginBundle(input, allowedExtension = "") {
  rejectUnknownKeys(input, ["format", "version", "manifest", "files"], "Plugin bundle");
  if (input.format !== BUNDLE_FORMAT || input.version !== BUNDLE_VERSION) {
    throw new Error("Use the Patchwork plugin bundle format version 1.");
  }
  const plugin = validatePlugin(input.manifest, allowedExtension);
  if (input.manifest.schemaVersion !== 2) {
    throw new Error("Plugin bundles need a version 2 manifest.");
  }
  if (new Blob([JSON.stringify(input.manifest)]).size > MAX_MANIFEST_BYTES) {
    throw new Error("Plugin manifest must be 20 KB or smaller.");
  }
  rejectUnknownKeys(input.files, [`${plugin.id}.html`, `${plugin.id}.css`, `${plugin.id}.js`], "Plugin files");
  const expectedFiles = [`${plugin.id}.html`, `${plugin.id}.css`, `${plugin.id}.js`];
  if (Object.keys(input.files).length !== expectedFiles.length ||
    expectedFiles.some((filename) => typeof input.files[filename] !== "string")) {
    throw new Error(`Include ${plugin.id}.html, ${plugin.id}.css, and ${plugin.id}.js.`);
  }
  const bundle = {
    id: plugin.id,
    html: input.files[`${plugin.id}.html`],
    css: input.files[`${plugin.id}.css`],
    js: input.files[`${plugin.id}.js`]
  };
  for (const [filename, source] of Object.entries(input.files)) {
    if (new Blob([source]).size > MAX_BUNDLE_FILE_BYTES) {
      throw new Error(`${filename} must be ${Math.floor(MAX_BUNDLE_FILE_BYTES / 1000)} KB or smaller.`);
    }
  }
  if (new Blob([JSON.stringify(input)]).size > MAX_BUNDLE_BYTES) {
    throw new Error(`The complete plugin bundle must be ${Math.floor(MAX_BUNDLE_BYTES / 1000)} KB or smaller.`);
  }
  return { plugin, bundle };
}

function parsePluginBundle(text) {
  const source = text.trim().replace(/^\uFEFF/, "");
  if (new Blob([source]).size > MAX_BUNDLE_BYTES) {
    throw new Error(`The plugin bundle must be ${Math.floor(MAX_BUNDLE_BYTES / 1000)} KB or smaller.`);
  }
  let parsed;
  try {
    parsed = JSON.parse(source);
  } catch (error) {
    throw new Error(`Invalid plugin bundle JSON: ${error.message}`);
  }
  return validatePluginBundle(parsed);
}

export function createPluginHost(options) {
  const state = {
    plugins: [],
    builtinIds: new Set(Object.keys(NATIVE_EXTENSIONS)),
    deferredBuiltinSettings: new Map(),
    startupFailures: [],
    themeCompatibilityWarnings: new Set(),
    bundles: new Map(),
    pendingPluginGuideMigration: false,
    customTags: {},
    searchText: "",
    tagFilter: "",
    selectedPluginId: null,
    modules: [],
    provider: null,
    selectedProviderId: "",
    mountedExtensionSignature: null,
    bundleStore: null,
    settingsSandbox: null,
    chatSandbox: null,
    activeChatPluginId: ""
  };
  let extensionRefreshQueue = Promise.resolve();
  const elements = options.elements;

  function getProviderModules() {
    return state.modules.filter((module) => module && module.chatProvider);
  }

  function getConfirmedModels() {
    return sortModelsByUseAndRelease(getProviderModules().flatMap((module) => {
      const provider = module.chatProvider;
      if (typeof provider.getConfirmedModels !== "function") return [];
      return provider.getConfirmedModels().map((model) => ({
        ...model,
        key: `${module.pluginId}::${encodeURIComponent(model.name)}`,
        providerId: module.pluginId,
        providerName: module.pluginName,
        category: model.category || "Text generation"
      }));
    }));
  }

  function getSelectedProviderModule() {
    const providers = getProviderModules();
    if (state.selectedProviderId) {
      return providers.find((module) => module.pluginId === state.selectedProviderId) || null;
    }
    return providers.find((module) => {
      const provider = module.chatProvider;
      const selectedModel = provider.getSelectedModel && provider.getSelectedModel();
      return selectedModel && getConfirmedModels().some((model) =>
        model.providerId === module.pluginId && model.name === selectedModel);
    }) || null;
  }

  const providerDispatcher = {
    isReady() {
      const module = getSelectedProviderModule();
      return Boolean(module && module.chatProvider.isReady());
    },
    getConfirmedModels,
    getSelectedModel() {
      const module = getSelectedProviderModule();
      if (!module || !module.chatProvider.getSelectedModel) return "";
      const selectedModel = module.chatProvider.getSelectedModel();
      return getConfirmedModels().find((model) =>
        model.providerId === module.pluginId && model.name === selectedModel)?.key || "";
    },
    canSelectConfirmedModel() {
      return getConfirmedModels().length > 0;
    },
    selectConfirmedModel(key) {
      const model = getConfirmedModels().find((entry) => entry.key === key);
      if (!model) return false;
      const module = getProviderModules().find((entry) => entry.pluginId === model.providerId);
      if (!module || !module.chatProvider.selectConfirmedModel(model.name)) return false;
      state.selectedProviderId = module.pluginId;
      options.onProviderChange(providerDispatcher);
      return true;
    },
    async send(request) {
      const module = getSelectedProviderModule();
      if (!module || !module.chatProvider.isReady()) {
        throw new Error("Choose a confirmed model from the chat bar or set up a provider in Plugins.");
      }
      return module.chatProvider.send(request);
    },
    getRotationTargets() {
      return getProviderModules()
        .filter((module) => typeof module.chatProvider.getRotationSlots === "function")
        .map((module) => ({
          providerId: module.pluginId,
          providerName: module.pluginName,
          slots: module.chatProvider.getRotationSlots()
            .filter((slot) => slot.models && slot.models.length)
        }))
        .filter((provider) => provider.slots.length);
    },
    getLastRequestAt(providerId) {
      return getProviderLastRequestAt(providerId);
    },
    async sendRotated({ providerId, keyId, modelName, history, instructions, signal }) {
      const module = getProviderModules().find((entry) => entry.pluginId === providerId);
      if (!module || typeof module.chatProvider.sendWithSlot !== "function") {
        throw new Error("The selected provider is no longer available for Project Mode.");
      }
      return module.chatProvider.sendWithSlot({
        keyId,
        modelName,
        history,
        instructions,
        signal
      });
    },
    label() {
      const module = getSelectedProviderModule();
      if (module) return module.chatProvider.label();
      return getProviderModules().length
        ? "Set up a provider"
        : "Set up chat in Plugins";
    },
    getProviders() {
      return getProviderModules().map((module) => ({
        id: module.pluginId,
        name: module.pluginName,
        label: module.chatProvider.label()
      }));
    }
  };
  state.provider = providerDispatcher;

  function report(message, isError) {
    elements.message.textContent = message;
    elements.message.classList.toggle("is-error", Boolean(isError));
  }

  function getBundleStore() {
    if (!state.bundleStore) state.bundleStore = createBundleStore();
    return state.bundleStore;
  }

  function persist() {
    const saved = state.plugins.map((plugin) => {
      const { enabled, extension, builtin, bundleMissing, ...manifest } = plugin;
      return { ...manifest, enabled };
    });
    const savedIds = new Set(saved.map((plugin) => plugin.id));
    state.deferredBuiltinSettings.forEach((plugin, id) => {
      if (!savedIds.has(id)) saved.push(plugin);
    });
    try {
      localStorage.setItem(PLUGINS_STORAGE_KEY, JSON.stringify(saved));
      if (state.pendingPluginGuideMigration) {
        localStorage.setItem(PLUGIN_GUIDE_MIGRATION_KEY, "done");
        state.pendingPluginGuideMigration = false;
      }
      return true;
    } catch (error) {
      report(`Couldn't save plugins in this browser: ${error.message}`, true);
      return false;
    }
  }

  function loadPluginTags() {
    const stored = localStorage.getItem(PLUGIN_TAGS_STORAGE_KEY);
    if (!stored) return;
    const parsed = JSON.parse(stored);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Saved plugin tags must be an object.");
    }
    const loadedTags = {};
    Object.entries(parsed).forEach(([pluginId, tags]) => {
      if (!/^[a-z0-9][a-z0-9-]*$/.test(pluginId) || !Array.isArray(tags) || tags.length > MAX_CUSTOM_TAGS) {
        throw new Error("Saved plugin tags have an invalid plugin ID or tag list.");
      }
      const cleanTags = [];
      tags.forEach((tag) => {
        if (typeof tag !== "string") throw new Error("Saved plugin tags must be text.");
        const cleanTag = tag.trim();
        if (!cleanTag || cleanTag.length > MAX_TAG_LENGTH || /[\u0000-\u001f]/.test(cleanTag)) {
          throw new Error(`Saved tags must be 1 to ${MAX_TAG_LENGTH} characters.`);
        }
        if (cleanTags.some((entry) => entry.toLowerCase() === cleanTag.toLowerCase())) {
          throw new Error("A plugin cannot have the same tag more than once.");
        }
        cleanTags.push(cleanTag);
      });
      loadedTags[pluginId] = cleanTags;
    });
    state.customTags = loadedTags;
  }

  function savePluginTags() {
    try {
      localStorage.setItem(PLUGIN_TAGS_STORAGE_KEY, JSON.stringify(state.customTags));
      return true;
    } catch (error) {
      report(`Couldn't save plugin tags in this browser: ${error.message}`, true);
      return false;
    }
  }

  function getFeatureTags(plugin) {
    const tags = [plugin.builtin ? "Built-in" : "Uploaded"];
    if (NATIVE_PROVIDER_EXTENSIONS[plugin.extension]) tags.push("Provider");
    else if (plugin.extension === "patchwork-plugin-studio") tags.push("Creator");
    else if (plugin.extension === "adaptive-layout") tags.push("Accessibility");
    else if (plugin.extension === "device-capabilities") tags.push("Device");
    else if (plugin.extension === "project-mode") tags.push("Project");
    if (plugin.chat.enabled) tags.push("Chat");
    if (state.bundles.has(plugin.id) && !plugin.builtin) tags.push("Code");
    if (Object.keys(plugin.theme).length) tags.push("Appearance");
    if (plugin.assistant.instructions || plugin.assistant.welcome || plugin.assistant.suggestions.length) {
      tags.push("Assistant");
    }
    if (plugin.actions.length) tags.push("Actions");
    if (plugin.ui.panels.length) tags.push("Help");
    if (plugin.bundleMissing) tags.push("Needs files");
    return tags;
  }

  function getPluginTags(plugin) {
    const tags = getFeatureTags(plugin).concat(state.customTags[plugin.id] || []);
    return tags.filter((tag, index) =>
      tags.findIndex((entry) => entry.toLowerCase() === tag.toLowerCase()) === index
    );
  }

  function getSelectedPlugin() {
    return state.plugins.find((plugin) => plugin.id === state.selectedPluginId) || null;
  }

  function getChatPlugin(pluginId) {
    return state.plugins.find((plugin) => plugin.id === pluginId && plugin.enabled && plugin.chat.enabled) || null;
  }

  function getChatPlugins() {
    return state.plugins
      .filter((plugin) => plugin.enabled && plugin.chat.enabled)
      .map((plugin) => ({
        id: plugin.id,
        name: plugin.name,
        description: plugin.description,
        iconSvg: plugin.iconSvg,
        hint: plugin.chat.hint,
        instructions: plugin.chat.instructions,
        placeholder: plugin.chat.placeholder,
        help: plugin.chat.help,
        handler: plugin.chat.handler
      }));
  }

  function createSandbox(plugin, mode, container) {
    const bundle = state.bundles.get(plugin.id);
    if (!bundle) throw new Error(`${plugin.name}'s plugin files aren't available. Reinstall the plugin bundle.`);
    const sandbox = createPluginSandbox({
      plugin,
      bundle,
      mode,
      askAssistant: options.askAssistant,
      sendMessage: options.sendMessage,
      notify: options.notify || ((message) => report(message, false)),
      title: mode === "settings" ? `${plugin.name} settings` : `${plugin.name} chat handler`
    });
    container.replaceChildren(sandbox.frame);
    sandbox.ready.catch((error) => {
      if (error.code !== "SANDBOX_STOPPED") report(error.message, true);
    });
    return sandbox;
  }

  function disposeSettingsSandbox() {
    if (!state.settingsSandbox) return;
    state.settingsSandbox.sandbox.dispose();
    state.settingsSandbox = null;
    elements.bundleSettings.replaceChildren();
  }

  function renderBundleSettings(plugin) {
    const hasBundle = Boolean(plugin && plugin.enabled && !plugin.builtin && state.bundles.has(plugin.id));
    elements.bundleSettings.hidden = !hasBundle;
    if (!hasBundle) {
      disposeSettingsSandbox();
      return;
    }
    if (state.settingsSandbox && state.settingsSandbox.pluginId === plugin.id) return;
    disposeSettingsSandbox();
    state.settingsSandbox = {
      pluginId: plugin.id,
      sandbox: createSandbox(plugin, "settings", elements.bundleSettings)
    };
  }

  function disposeChatSandbox() {
    if (!state.chatSandbox) return;
    state.chatSandbox.sandbox.dispose();
    state.chatSandbox = null;
  }

  function activateChatPlugin(pluginId) {
    const plugin = pluginId ? getChatPlugin(pluginId) : null;
    if (!plugin) {
      state.activeChatPluginId = "";
      disposeChatSandbox();
      return null;
    }
    state.activeChatPluginId = plugin.id;
    if (plugin.chat.handler === "javascript") {
      if (!state.chatSandbox || state.chatSandbox.pluginId !== plugin.id) {
        disposeChatSandbox();
        state.chatSandbox = {
          pluginId: plugin.id,
          sandbox: createSandbox(plugin, "chat", elements.runtimeFrames)
        };
      }
    } else {
      disposeChatSandbox();
    }
    return plugin;
  }

  async function handleChatMessage(pluginId, payload) {
    const plugin = getChatPlugin(pluginId);
    if (!plugin || plugin.chat.handler !== "javascript") return { handled: false };
    const active = activateChatPlugin(plugin.id);
    if (!active || !state.chatSandbox) throw new Error(`${plugin.name} couldn't start its chat handler.`);
    const result = await state.chatSandbox.sandbox.dispatchMessage(payload);
    if (!result.handled) {
      throw new Error(`${plugin.name}'s script needs to register Patchwork.onMessage() to handle chat messages.`);
    }
    return result;
  }

  function getInstructions(plugins = state.plugins, pluginId = "") {
    const instructions = plugins
      .filter((plugin) => plugin.enabled && plugin.assistant.instructions)
      .map((plugin) => `${plugin.name}: ${plugin.assistant.instructions}`)
      .concat(
        getChatPlugin(pluginId)?.chat.instructions
          ? [`${getChatPlugin(pluginId).name} chat mode: ${getChatPlugin(pluginId).chat.instructions}`]
          : []
      )
      .join("\n\n");
    if (instructions.length > MAX_ACTIVE_INSTRUCTIONS) {
      throw new Error("Enabled plugins have too much assistant text (12,000 characters maximum). Shorten or turn one off.");
    }
    return instructions;
  }

  function renderPanels() {
    elements.panels.replaceChildren();
    const plugin = getSelectedPlugin();
    renderBundleSettings(plugin);
    const hasExtensionSettings = Boolean(plugin && plugin.enabled && plugin.builtin && plugin.extension);
    elements.extensions.hidden = !hasExtensionSettings;
    Array.from(elements.extensions.children).forEach((panel) => {
      panel.hidden = !hasExtensionSettings || panel.dataset.pluginId !== plugin.id;
    });
    if (!plugin) {
      elements.panels.hidden = true;
      return;
    }
    if (!plugin.enabled) {
      const note = document.createElement("p");
      note.className = "field-help";
      note.textContent = "Turn this plugin on to view its settings.";
      elements.panels.append(note);
      elements.panels.hidden = false;
      return;
    }
    plugin.ui.panels.forEach((panel) => {
        const section = document.createElement("section");
        section.className = "plugin-panel";
        const heading = document.createElement("h4");
        heading.textContent = panel.title;
        section.append(heading);
        panel.blocks.forEach((block) => {
          if (block.type === "note") {
            const note = document.createElement("p");
            note.textContent = block.text;
            section.append(note);
          } else {
            if (block.type === "action") {
              const action = document.createElement("button");
              action.className = "quiet-button";
              action.type = "button";
              action.textContent = block.label;
              action.addEventListener("click", () => options.sendMessage(block.prompt));
              section.append(action);
            } else {
              const details = document.createElement("details");
              details.className = "question-list";
              const summary = document.createElement("summary");
              summary.textContent = `${block.items.length} ${block.items.length === 1 ? "question" : "questions"}`;
              const items = document.createElement("div");
              items.className = "question-items";
              block.items.forEach(({ question, answer }) => {
                const item = document.createElement("div");
                item.className = "question-item";
                const questionText = document.createElement("p");
                questionText.textContent = question;
                const answerText = document.createElement("p");
                answerText.textContent = answer;
                item.append(questionText, answerText);
                items.append(item);
              });
              details.append(summary, items);
              section.append(details);
            }
          }
        });
        elements.panels.append(section);
    });
    if (!plugin.ui.panels.length && !hasExtensionSettings) {
      const note = document.createElement("p");
      note.className = "field-help";
      note.textContent = "This plugin has no extra settings.";
      elements.panels.append(note);
    }
    elements.panels.hidden = elements.panels.childElementCount === 0;
  }

  function applyTheme() {
    const enabled = state.plugins.filter((plugin) => plugin.enabled);
    const theme = { ...DEFAULT_THEME };
    const themeWarnings = new Set();
    enabled.forEach((plugin) => {
      const candidate = { ...theme, ...plugin.theme };
      try {
        validateThemeContrast(candidate);
        Object.assign(theme, plugin.theme);
      } catch {
        themeWarnings.add(plugin.id);
      }
    });
    state.themeCompatibilityWarnings = themeWarnings;
    const textColor = contrastRatio("#1b2618", theme.accent) >= contrastRatio("#fbfff8", theme.accent)
      ? "#1b2618"
      : "#fbfff8";
    const properties = {
      accent: "--accent",
      accentStrong: "--accent-strong",
      background: "--background",
      surface: "--surface",
      text: "--text",
      muted: "--muted",
      border: "--border",
      radius: "--radius",
      fontScale: "--font-scale"
    };
    Object.entries(properties).forEach(([key, property]) => {
      const value = theme[key];
      document.documentElement.style.setProperty(property, key === "radius" ? `${value}px` : String(value));
    });
    document.documentElement.style.setProperty("--accent-foreground", textColor);
    document.body.classList.toggle("compact-chat", Boolean(theme.compactChat));
    const namingPlugin = enabled.slice().reverse().find((plugin) => plugin.ui.brandName);
    const name = namingPlugin ? namingPlugin.ui.brandName : "Patchwork";
    const brand = document.getElementById("brandName");
    if (brand) brand.textContent = name.toLowerCase();
    document.title = name;
    const greeting = enabled.slice().reverse().find((plugin) => plugin.assistant.welcome);
    options.updateWelcome(greeting ? greeting.assistant.welcome : "");
    renderList();
    options.onProviderChange(state.provider);
    if (options.onPluginsChange) options.onPluginsChange(getChatPlugins());
  }

  function exportPlugin(plugin) {
    if (plugin.builtin) {
      report("Built-in plugins can't be exported.", true);
      return;
    }
    if (plugin.schemaVersion === 1 && plugin.chat.handler === "javascript") {
      report(`${plugin.name} needs a version 2 bundle before it can be exported.`, true);
      return;
    }
    const files = state.bundles.get(plugin.id);
    if (!files) {
      if (plugin.schemaVersion === 1) {
        const { enabled, extension, builtin, bundleMissing, ...manifest } = plugin;
        const legacyBlob = new Blob([`${JSON.stringify(manifest, null, 2)}\n`], { type: "application/json" });
        const legacyUrl = URL.createObjectURL(legacyBlob);
        const legacyLink = document.createElement("a");
        legacyLink.href = legacyUrl;
        legacyLink.download = `${plugin.id}.json`;
        legacyLink.click();
        window.setTimeout(() => URL.revokeObjectURL(legacyUrl), 1000);
        return;
      }
      report(`${plugin.name}'s plugin files aren't available. Reinstall the plugin bundle before exporting it.`, true);
      return;
    }
    const { enabled, extension, builtin, bundleMissing, ...manifest } = plugin;
    const bundle = {
      format: BUNDLE_FORMAT,
      version: BUNDLE_VERSION,
      manifest,
      files: {
        [`${plugin.id}.html`]: files.html,
        [`${plugin.id}.css`]: files.css,
        [`${plugin.id}.js`]: files.js
      }
    };
    const blob = new Blob([`${JSON.stringify(bundle, null, 2)}\n`], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${plugin.id}.patchwork.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function refreshExtensionsNow() {
    const activeExtensions = state.plugins.filter((plugin) => plugin.enabled && plugin.builtin && plugin.extension);
    const signature = activeExtensions.map((plugin) => `${plugin.id}:${plugin.extension}`).join(",");
    if (signature === state.mountedExtensionSignature) return;

    const activeById = new Map(activeExtensions.map((plugin) => [plugin.id, plugin.extension]));
    const existingModules = new Map(state.modules.map((module) => [module.pluginId, module]));
    const nextModules = [];
    state.modules.forEach((module) => {
      if (activeById.get(module.pluginId) === module.extensionId) {
        nextModules.push(module);
        return;
      }
      if (module.dispose) module.dispose();
      if (module.styleElement) module.styleElement.remove();
      if (module.root) module.root.remove();
    });

    for (const plugin of activeExtensions) {
      const existing = existingModules.get(plugin.id);
      if (existing && existing.extensionId === plugin.extension) continue;
      const loadExtension = NATIVE_EXTENSIONS[plugin.extension];
      if (!loadExtension) continue;
      const bundle = state.bundles.get(plugin.id);
      const root = document.createElement("section");
      const styleElement = document.createElement("style");
      let mounted = null;
      try {
        root.dataset.pluginId = plugin.id;
        root.hidden = plugin.id !== state.selectedPluginId;
        elements.extensions.append(root);
        styleElement.dataset.pluginId = plugin.id;
        styleElement.textContent = bundle ? bundle.css : "";
        document.head.append(styleElement);
        const extension = await loadExtension();
        mounted = await extension.mount({
          root,
          settingsMarkup: bundle ? bundle.html : "",
          settingsStyles: bundle ? bundle.css : "",
          pluginReference: PLUGIN_REFERENCE,
          canAskAssistant: options.canAskAssistant,
          askAssistant: options.askAssistant,
          onProjectUpdate: options.onProjectUpdate,
          getProviderRotationTargets: () => providerDispatcher.getRotationTargets(),
          getProviderLastRequestAt: (providerId) => providerDispatcher.getLastRequestAt(providerId),
          sendProviderRotationRequest: (request) => providerDispatcher.sendRotated(request),
          getBenchmarkProviders: () => getProviderModules()
            .filter((module) => module.benchmarkProvider)
            .map((module) => ({
              id: module.pluginId,
              name: module.pluginName,
              benchmarkProvider: module.benchmarkProvider
            })),
          getApiKeyImportProviders: plugin.builtin && plugin.extension === "api-key-csv-organizer"
            ? () => getProviderModules()
              .filter((module) => module.benchmarkProvider &&
                typeof module.benchmarkProvider.importKeys === "function")
              .map((module) => ({
                id: module.pluginId,
                name: module.pluginName,
                importKeys: module.benchmarkProvider.importKeys
              }))
            : undefined,
          getInstalledPluginIds: () => state.plugins.map((entry) => entry.id),
          installPluginJson,
          installPluginBundle,
          validatePluginBundle: (input) => validatePluginBundle(input),
          notifyProviderChange: (providerId) => {
            const module = state.modules.find((entry) => entry.pluginId === providerId);
            const selectedModel = module && module.chatProvider &&
              module.chatProvider.getSelectedModel && module.chatProvider.getSelectedModel();
            if (selectedModel && getConfirmedModels().some((model) =>
              model.providerId === providerId && model.name === selectedModel)) {
              state.selectedProviderId = providerId;
            } else if (state.selectedProviderId === providerId) {
              state.selectedProviderId = "";
            }
            options.onProviderChange(state.provider);
          },
          clearConversation: options.clearConversation,
          sendMessage: options.sendMessage,
          report
        });
        if (!mounted || (NATIVE_PROVIDER_EXTENSIONS[plugin.extension] && (!mounted.chatProvider ||
          typeof mounted.chatProvider.isReady !== "function" ||
          typeof mounted.chatProvider.send !== "function" ||
          typeof mounted.chatProvider.getConfirmedModels !== "function" ||
          typeof mounted.chatProvider.selectConfirmedModel !== "function"))) {
          throw new Error("The provider module didn't expose the required chat controls.");
        }
        mounted.pluginId = plugin.id;
        mounted.pluginName = plugin.name;
        mounted.extensionId = plugin.extension;
        mounted.root = root;
        mounted.styleElement = styleElement;
        nextModules.push(mounted);
      } catch (error) {
        if (mounted && typeof mounted.dispose === "function") mounted.dispose();
        if (root.parentNode) root.remove();
        styleElement.remove();
        plugin.enabled = false;
        const saved = persist();
        report(saved
          ? `${plugin.name} couldn't start and was turned off. ${error.message}`
          : `${plugin.name} couldn't start and was turned off for this session, but the change couldn't be saved. ${error.message}`,
        true);
      }
    }
    state.modules = activeExtensions
      .map((plugin) => nextModules.find((module) => module.pluginId === plugin.id))
      .filter(Boolean);
    if (state.selectedProviderId &&
      !state.modules.some((module) => module.pluginId === state.selectedProviderId)) {
      state.selectedProviderId = "";
    }
    elements.extensions.replaceChildren(...state.modules.map((module) => {
      module.root.hidden = module.pluginId !== state.selectedPluginId;
      return module.root;
    }));
    state.modules.forEach((module) => document.head.append(module.styleElement));
    state.mountedExtensionSignature = state.plugins
      .filter((plugin) => plugin.enabled && plugin.builtin && plugin.extension)
      .map((plugin) => `${plugin.id}:${plugin.extension}`).join(",");
    renderPanels();
    options.onProviderChange(state.provider);
  }

  function refreshExtensions() {
    const refresh = extensionRefreshQueue.then(refreshExtensionsNow, refreshExtensionsNow);
    extensionRefreshQueue = refresh.catch(() => {});
    return refresh;
  }

  function renderTagFilter() {
    const availableTags = [];
    state.plugins.forEach((plugin) => {
      getPluginTags(plugin).forEach((tag) => {
        if (!availableTags.some((entry) => entry.toLowerCase() === tag.toLowerCase())) {
          availableTags.push(tag);
        }
      });
    });
    availableTags.sort((first, second) => first.localeCompare(second));
    if (state.tagFilter && !availableTags.some((tag) => tag.toLowerCase() === state.tagFilter.toLowerCase())) {
      state.tagFilter = "";
    }

    const expectedOptions = ["", ...availableTags];
    const currentOptions = Array.from(elements.tagFilter.options, (option) => option.value);
    if (expectedOptions.length !== currentOptions.length ||
      expectedOptions.some((value, index) => value !== currentOptions[index])) {
      elements.tagFilter.replaceChildren();
      expectedOptions.forEach((value, index) => {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = index === 0 ? "All plugins" : value;
        elements.tagFilter.append(option);
      });
    }
    elements.tagFilter.value = state.tagFilter;
  }

  function getVisiblePlugins() {
    const query = state.searchText.trim().toLowerCase();
    return state.plugins.filter((plugin) => {
      const tags = getPluginTags(plugin);
      const matchesTag = !state.tagFilter ||
        tags.some((tag) => tag.toLowerCase() === state.tagFilter.toLowerCase());
      const searchableText = `${plugin.name} ${plugin.description} ${tags.join(" ")}`.toLowerCase();
      return matchesTag && (!query || searchableText.includes(query));
    });
  }

  function createManagerButton(label, action, ariaLabel) {
    const button = document.createElement("button");
    button.className = "quiet-button";
    button.type = "button";
    button.textContent = label;
    button.setAttribute("aria-label", ariaLabel || label);
    button.addEventListener("click", action);
    return button;
  }

  function createTagChip(tag, isCustom) {
    const chip = document.createElement("span");
    chip.className = isCustom ? "plugin-tag is-custom" : "plugin-tag";
    chip.textContent = tag;
    return chip;
  }

  function addPluginTag(plugin, rawTag) {
    const tag = rawTag.trim();
    if (!tag) {
      report("Enter a tag first.", true);
      return;
    }
    if (tag.length > MAX_TAG_LENGTH || /[\u0000-\u001f]/.test(tag)) {
      report(`Tags must be 1 to ${MAX_TAG_LENGTH} characters.`, true);
      return;
    }
    if (getPluginTags(plugin).some((entry) => entry.toLowerCase() === tag.toLowerCase())) {
      report("That tag is already on this plugin.", true);
      return;
    }
    const previousTags = state.customTags;
    const currentTags = previousTags[plugin.id] || [];
    if (currentTags.length >= MAX_CUSTOM_TAGS) {
      report(`Use up to ${MAX_CUSTOM_TAGS} custom tags per plugin.`, true);
      return;
    }
    state.customTags = { ...previousTags, [plugin.id]: [...currentTags, tag] };
    if (!savePluginTags()) {
      state.customTags = previousTags;
      return;
    }
    renderList();
    report(`Added "${tag}" to ${plugin.name}.`, false);
    const tagInput = elements.details.querySelector(".plugin-tag-form input");
    if (tagInput) tagInput.focus();
  }

  function removePluginTag(plugin, tag) {
    const previousTags = state.customTags;
    const currentTags = previousTags[plugin.id] || [];
    const remainingTags = currentTags.filter((entry) => entry.toLowerCase() !== tag.toLowerCase());
    const updatedTags = { ...previousTags };
    if (remainingTags.length) updatedTags[plugin.id] = remainingTags;
    else delete updatedTags[plugin.id];
    state.customTags = updatedTags;
    if (!savePluginTags()) {
      state.customTags = previousTags;
      return;
    }
    renderList();
    report(`Removed "${tag}" from ${plugin.name}.`, false);
    const tagInput = elements.details.querySelector(".plugin-tag-form input");
    if (tagInput) tagInput.focus();
  }

  function renderSelectedPluginDetails() {
    elements.details.replaceChildren();
    const plugin = getSelectedPlugin();
    if (!plugin) {
      const empty = document.createElement("p");
      empty.className = "plugin-detail-empty";
      empty.textContent = state.plugins.length
        ? "No plugins match these filters."
        : "No plugins installed. Upload a plugin bundle or folder to add one.";
      elements.details.append(empty);
      if (state.plugins.length) {
        elements.details.append(createManagerButton("Clear filters", () => {
          state.searchText = "";
          state.tagFilter = "";
          elements.search.value = "";
          renderList();
          elements.search.focus();
        }));
      }
      return;
    }

    const index = state.plugins.indexOf(plugin);
    const heading = document.createElement("div");
    heading.className = "selected-plugin-heading";
    const identity = document.createElement("div");
    identity.className = "selected-plugin-copy";
    const title = document.createElement("h4");
    title.textContent = plugin.name;
    const description = document.createElement("p");
    description.textContent = plugin.description || `Version ${plugin.version}`;
    identity.append(title, description);
    const status = document.createElement("span");
    status.className = plugin.enabled ? "plugin-status" : "plugin-status is-disabled";
    status.textContent = plugin.enabled ? "On" : "Off";
    heading.append(identity, status);
    elements.details.append(heading);

    const metadata = document.createElement("div");
    metadata.className = "plugin-detail-meta";
    const source = document.createElement("span");
    source.textContent = plugin.builtin ? "Built-in plugin" : "Uploaded plugin";
    const version = document.createElement("span");
    version.textContent = `Version ${plugin.version}`;
    metadata.append(source, version);
    elements.details.append(metadata);
    if (state.themeCompatibilityWarnings.has(plugin.id)) {
      const warning = document.createElement("p");
      warning.className = "field-help is-error";
      warning.textContent = "This plugin's theme conflicts with another enabled plugin and is ignored to preserve readable contrast. Reorder or disable a theme plugin to apply it.";
      elements.details.append(warning);
    }
    if (plugin.bundleMissing) {
      const missing = document.createElement("p");
      missing.className = "field-help is-error";
      missing.textContent = "This plugin needs a compatible version 2 bundle. Upload its complete four-file bundle to restore it.";
      elements.details.append(missing);
    }

    const management = document.createElement("div");
    management.className = "plugin-management";
    const actions = document.createElement("div");
    actions.className = "plugin-management-actions";
    const enabledLabel = document.createElement("label");
    enabledLabel.className = "plugin-enabled";
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.checked = plugin.enabled;
    toggle.setAttribute("aria-label", `Enable ${plugin.name}`);
    const enabledText = document.createElement("span");
    enabledText.textContent = plugin.enabled ? "Enabled" : "Disabled";
    toggle.addEventListener("change", () => setPluginEnabled(plugin, toggle.checked));
    enabledLabel.append(toggle, enabledText);
    actions.append(enabledLabel);
    if (!plugin.builtin) {
      actions.append(createManagerButton("Export bundle", () => exportPlugin(plugin), `Export ${plugin.name} as a plugin bundle`));
      actions.append(createManagerButton("Remove", () => removePlugin(plugin), `Remove ${plugin.name}`));
    }
    management.append(actions);

    const order = document.createElement("div");
    order.className = "plugin-order";
    const orderText = document.createElement("p");
    orderText.textContent = `Priority ${index + 1} of ${state.plugins.length}`;
    const orderActions = document.createElement("div");
    orderActions.className = "plugin-order-actions";
    const moveUp = createManagerButton("Move up", () => movePlugin(plugin, -1), `Move ${plugin.name} up`);
    const moveDown = createManagerButton("Move down", () => movePlugin(plugin, 1), `Move ${plugin.name} down`);
    moveUp.disabled = index === 0;
    moveDown.disabled = index === state.plugins.length - 1;
    orderActions.append(moveUp, moveDown);
    order.append(orderText, orderActions);
    management.append(order);
    elements.details.append(management);

    const tagSection = document.createElement("details");
    tagSection.className = "plugin-tag-section";
    const tagHeading = document.createElement("summary");
    tagHeading.className = "plugin-tag-heading";
    const tagTitle = document.createElement("h5");
    tagTitle.textContent = `Tags (${getPluginTags(plugin).length})`;
    const tagHelp = document.createElement("p");
    tagHelp.textContent = `Feature tags are automatic. Add up to ${MAX_CUSTOM_TAGS} personal tags, saved on this device.`;
    tagHeading.append(tagTitle, tagHelp);
    tagSection.append(tagHeading);

    const tagList = document.createElement("div");
    tagList.className = "plugin-tag-list";
    getFeatureTags(plugin).forEach((tag) => tagList.append(createTagChip(tag, false)));
    (state.customTags[plugin.id] || []).forEach((tag) => {
      const chip = createTagChip(tag, true);
      const removeButton = document.createElement("button");
      removeButton.className = "plugin-tag-remove";
      removeButton.type = "button";
      removeButton.setAttribute("aria-label", `Remove tag ${tag}`);
      const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      icon.setAttribute("viewBox", "0 0 16 16");
      icon.setAttribute("aria-hidden", "true");
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", "M4 4l8 8M12 4l-8 8");
      icon.append(path);
      removeButton.append(icon);
      removeButton.addEventListener("click", () => removePluginTag(plugin, tag));
      chip.append(removeButton);
      tagList.append(chip);
    });
    tagSection.append(tagList);

    const tagForm = document.createElement("form");
    tagForm.className = "plugin-tag-form";
    const tagInput = document.createElement("input");
    tagInput.type = "text";
    tagInput.name = "tag";
    tagInput.maxLength = MAX_TAG_LENGTH;
    tagInput.placeholder = "Add a tag";
    tagInput.setAttribute("aria-label", `Add a tag to ${plugin.name}`);
    const addButton = document.createElement("button");
    addButton.className = "quiet-button";
    addButton.type = "submit";
    addButton.textContent = "Add tag";
    tagForm.append(tagInput, addButton);
    tagForm.addEventListener("submit", (event) => {
      event.preventDefault();
      addPluginTag(plugin, tagInput.value);
    });
    tagSection.append(tagForm);
    elements.details.append(tagSection);
  }

  async function setPluginEnabled(plugin, enabled) {
    if (enabled && plugin.bundleMissing) {
      report(`${plugin.name}'s files are missing. Upload its complete bundle before turning it on.`, true);
      return;
    }
    const wasEnabled = plugin.enabled;
    plugin.enabled = enabled;
    try {
      if (plugin.enabled) getInstructions();
    } catch (error) {
      plugin.enabled = wasEnabled;
      report(error.message, true);
      return;
    }
    if (!persist()) {
      plugin.enabled = wasEnabled;
      return;
    }
    applyTheme();
    try {
      await refreshExtensions();
    } catch (error) {
      plugin.enabled = wasEnabled;
      const saved = persist();
      applyTheme();
      try {
        await refreshExtensions();
      } catch (restoreError) {
        report(`Couldn't start this plugin (${error.message}) or restore the previous setup (${restoreError.message}).`, true);
        return;
      }
      report(saved
        ? `Couldn't start this plugin. Kept its previous state. ${error.message}`
        : `Couldn't start this plugin. The previous state was restored in this tab but couldn't be saved. ${error.message}`,
      true);
    }
  }

  async function removePlugin(plugin) {
    const previousPlugins = state.plugins;
    const previousTags = state.customTags;
    state.plugins = state.plugins.filter((entry) => entry !== plugin);
    state.customTags = { ...state.customTags };
    delete state.customTags[plugin.id];
    if (!persist()) {
      state.plugins = previousPlugins;
      state.customTags = previousTags;
      return;
    }
    const tagsSaved = savePluginTags();
    let filesRemoved = true;
    if (!plugin.builtin && state.bundles.has(plugin.id)) {
      try {
        await getBundleStore().delete(plugin.id);
        state.bundles.delete(plugin.id);
      } catch (error) {
        filesRemoved = false;
        report(`${plugin.name} was removed, but its files couldn't be deleted: ${error.message}`, true);
      }
    }
    if (state.selectedPluginId === plugin.id) {
      state.selectedPluginId = null;
      elements.manager.classList.remove("is-detail-open");
    }
    if (state.settingsSandbox && state.settingsSandbox.pluginId === plugin.id) disposeSettingsSandbox();
    if (state.chatSandbox && state.chatSandbox.pluginId === plugin.id) disposeChatSandbox();
    applyTheme();
    try {
      await refreshExtensions();
      const messages = [];
      if (!filesRemoved) messages.push("plugin files couldn't be deleted");
      if (!tagsSaved) messages.push("tags couldn't be saved");
      report(messages.length
        ? `${plugin.name} removed, but ${messages.join(" and ")}.`
        : `${plugin.name} removed.`,
      messages.length > 0);
    } catch (error) {
      report(`Plugin removed, but another plugin couldn't start: ${error.message}`, true);
    }
  }

  function renderList() {
    elements.count.textContent = String(state.plugins.length);
    renderTagFilter();
    const visiblePlugins = getVisiblePlugins();
    if (!visiblePlugins.some((plugin) => plugin.id === state.selectedPluginId)) {
      state.selectedPluginId = visiblePlugins.length ? visiblePlugins[0].id : null;
    }
    elements.list.replaceChildren();
    if (!visiblePlugins.length) {
      const empty = document.createElement("p");
      empty.className = "plugin-list-empty";
      empty.textContent = state.plugins.length
        ? "No plugins match. Try another search or tag."
        : "No plugins installed yet.";
      elements.list.append(empty);
    } else {
      visiblePlugins.forEach((plugin) => {
        const item = document.createElement("article");
        item.className = "installed-plugin";
        item.setAttribute("role", "listitem");
        const button = document.createElement("button");
        button.className = "plugin-choice";
        button.type = "button";
        button.dataset.pluginId = plugin.id;
        button.setAttribute("aria-pressed", String(plugin.id === state.selectedPluginId));
        button.addEventListener("click", () => {
          state.selectedPluginId = plugin.id;
          elements.manager.classList.add("is-detail-open");
          renderList();
          const selectedButton = Array.from(elements.list.querySelectorAll(".plugin-choice"))
            .find((entry) => entry.dataset.pluginId === plugin.id);
          if (selectedButton) selectedButton.focus();
        });

        const heading = document.createElement("div");
        heading.className = "plugin-choice-heading";
        const title = document.createElement("h4");
        title.textContent = plugin.name;
        const status = document.createElement("span");
        status.className = plugin.enabled ? "plugin-choice-state" : "plugin-choice-state is-disabled";
        status.textContent = plugin.enabled ? "On" : "Off";
        heading.append(title, status);
        const description = document.createElement("p");
        description.textContent = plugin.description || `Version ${plugin.version}`;
        const tags = document.createElement("div");
        tags.className = "plugin-choice-tags";
        const customTags = state.customTags[plugin.id] || [];
        getPluginTags(plugin).forEach((tag) => {
          const isCustom = customTags.some((entry) => entry.toLowerCase() === tag.toLowerCase());
          tags.append(createTagChip(tag, isCustom));
        });
        button.append(heading, description, tags);
        item.append(button);
        elements.list.append(item);
      });
    }
    renderSelectedPluginDetails();
    renderPanels();
  }

  function selectPlugin(pluginId) {
    const plugin = state.plugins.find((entry) => entry.id === pluginId);
    if (!plugin) return false;
    state.searchText = "";
    state.tagFilter = "";
    elements.search.value = "";
    elements.tagFilter.value = "";
    state.selectedPluginId = plugin.id;
    elements.manager.classList.add("is-detail-open");
    renderList();
    const button = Array.from(elements.list.querySelectorAll(".plugin-choice"))
      .find((entry) => entry.dataset.pluginId === plugin.id);
    if (button) button.focus();
    return true;
  }

  async function movePlugin(plugin, direction) {
    const currentIndex = state.plugins.indexOf(plugin);
    const nextIndex = currentIndex + direction;
    if (currentIndex < 0 || nextIndex < 0 || nextIndex >= state.plugins.length) return;
    const previous = state.plugins;
    state.plugins = previous.slice();
    [state.plugins[currentIndex], state.plugins[nextIndex]] = [state.plugins[nextIndex], state.plugins[currentIndex]];
    if (!persist()) {
      state.plugins = previous;
      return;
    }
    applyTheme();
    try {
      await refreshExtensions();
      report(`${plugin.name} moved ${direction < 0 ? "up" : "down"}.`, false);
    } catch (error) {
      state.plugins = previous;
      const saved = persist();
      applyTheme();
      try {
        await refreshExtensions();
      } catch (restoreError) {
        report(`Couldn't apply the new order (${error.message}) or restore the previous setup (${restoreError.message}).`, true);
        return;
      }
      report(saved
        ? `Couldn't apply the new order. Kept the previous order. ${error.message}`
        : `Couldn't apply the new order. The previous order was restored in this tab but couldn't be saved. ${error.message}`,
      true);
    }
  }

  async function installPluginRecord(plugin, bundle = null) {
    if (state.builtinIds.has(plugin.id)) {
      throw new Error("That ID is reserved for a built-in plugin. Choose another ID.");
    }
    if (plugin.schemaVersion === 1 && plugin.chat.enabled && plugin.chat.handler === "javascript") {
      throw new Error("JavaScript chat handlers need a complete version 2 plugin bundle.");
    }
    const existingIndex = state.plugins.findIndex((entry) => entry.id === plugin.id);
    if (existingIndex >= 0 && !window.confirm(`Replace "${state.plugins[existingIndex].name}" with this version?`)) {
      report("Kept the current plugin.", false);
      return false;
    }
    const previous = state.plugins;
    const previousSelection = state.selectedPluginId;
    const previousBundle = state.bundles.get(plugin.id);
    const store = bundle ? getBundleStore() : null;
    const storedBundle = store ? await store.get(plugin.id) : null;
    plugin.enabled = true;
    if (bundle) plugin.bundleMissing = false;
    state.plugins = previous.slice();
    if (existingIndex >= 0) state.plugins[existingIndex] = plugin;
    else state.plugins.push(plugin);
    try {
      getInstructions();
    } catch (error) {
      state.plugins = previous;
      state.selectedPluginId = previousSelection;
      throw error;
    }
    if (store) {
      try {
        await store.put(bundle);
        state.bundles.set(plugin.id, bundle);
      } catch (error) {
        state.plugins = previous;
        state.selectedPluginId = previousSelection;
        throw error;
      }
    }
    if (!persist()) {
      state.plugins = previous;
      state.selectedPluginId = previousSelection;
      if (store) {
        if (storedBundle) await store.put(storedBundle);
        else await store.delete(plugin.id);
      }
      if (previousBundle) state.bundles.set(plugin.id, previousBundle);
      else state.bundles.delete(plugin.id);
      return false;
    }
    if (state.settingsSandbox && state.settingsSandbox.pluginId === plugin.id) disposeSettingsSandbox();
    if (state.chatSandbox && state.chatSandbox.pluginId === plugin.id) disposeChatSandbox();
    state.searchText = "";
    state.tagFilter = "";
    state.selectedPluginId = plugin.id;
    elements.manager.classList.add("is-detail-open");
    elements.search.value = "";
    applyTheme();
    try {
      await refreshExtensions();
    } catch (error) {
      state.plugins = previous;
      state.selectedPluginId = previousSelection;
      if (store) {
        if (storedBundle) await store.put(storedBundle);
        else await store.delete(plugin.id);
      }
      if (previousBundle) state.bundles.set(plugin.id, previousBundle);
      else state.bundles.delete(plugin.id);
      const saved = persist();
      applyTheme();
      try {
        await refreshExtensions();
      } catch (restoreError) {
        report(`Couldn't install this plugin (${error.message}) or restore the previous setup (${restoreError.message}).`, true);
        return false;
      }
      report(saved
        ? `Couldn't install this plugin. Kept the previous version. ${error.message}`
        : `Couldn't install this plugin. Restored the previous version in this tab, but couldn't save it. ${error.message}`,
      true);
      return false;
    }
    report(`${plugin.name} installed and turned on.`, false);
    return true;
  }

  async function installPluginJson(text) {
    const source = text.trim().replace(/^\uFEFF/, "");
    let parsed;
    try {
      parsed = JSON.parse(source);
    } catch (error) {
      throw new Error(`Invalid JSON: ${error.message}`);
    }
    if (parsed && parsed.format === BUNDLE_FORMAT) {
      const result = parsePluginBundle(source);
      return installPluginRecord(result.plugin, result.bundle);
    }
    const result = parsePlugin(source);
    return installPluginRecord(result.plugin);
  }

  async function installPluginBundle(input) {
    const result = typeof input === "string" ? parsePluginBundle(input) : validatePluginBundle(input);
    return installPluginRecord(result.plugin, result.bundle);
  }

  async function readPluginFile(file, limit) {
    if (file.size > limit) throw new Error(`${file.name} must be ${Math.floor(limit / 1000)} KB or smaller.`);
    return file.text();
  }

  async function installPluginFolder(files, folderName) {
    const byName = new Map();
    files.forEach((file) => {
      const name = file.name.toLowerCase();
      if (byName.has(name)) throw new Error(`The folder has more than one ${file.name} file.`);
      byName.set(name, file);
    });
    const manifestFile = Array.from(byName.values()).find((file) => file.name.toLowerCase().endsWith(".json"));
    if (!manifestFile) throw new Error("The plugin folder needs a matching .json manifest.");
    const manifestText = await readPluginFile(manifestFile, MAX_MANIFEST_BYTES);
    let manifest;
    try {
      manifest = JSON.parse(manifestText.replace(/^\uFEFF/, ""));
    } catch (error) {
      throw new Error(`Invalid ${manifestFile.name}: ${error.message}`);
    }
    const plugin = validatePlugin(manifest, false);
    if (folderName && folderName !== plugin.id) {
      throw new Error(`Name the folder "${plugin.id}" to match the manifest ID.`);
    }
    if (manifest.schemaVersion === 1 && files.length === 1) {
      return installPluginRecord(plugin);
    }
    const expected = [`${plugin.id}.json`, `${plugin.id}.html`, `${plugin.id}.css`, `${plugin.id}.js`];
    if (files.length !== expected.length || expected.some((name) => !byName.has(name))) {
      throw new Error(`Include exactly ${plugin.id}.json, ${plugin.id}.html, ${plugin.id}.css, and ${plugin.id}.js.`);
    }
    const bundleInput = {
      format: BUNDLE_FORMAT,
      version: BUNDLE_VERSION,
      manifest,
      files: {
        [`${plugin.id}.html`]: await readPluginFile(byName.get(`${plugin.id}.html`), MAX_BUNDLE_FILE_BYTES),
        [`${plugin.id}.css`]: await readPluginFile(byName.get(`${plugin.id}.css`), MAX_BUNDLE_FILE_BYTES),
        [`${plugin.id}.js`]: await readPluginFile(byName.get(`${plugin.id}.js`), MAX_BUNDLE_FILE_BYTES)
      }
    };
    return installPluginBundle(bundleInput);
  }

  async function handleFiles(files) {
    const selected = Array.from(files || []);
    const installed = [];
    const failures = [];
    let kept = 0;
    const remaining = [];
    for (const file of selected) {
      try {
        if (file.name.toLowerCase().endsWith(".patchwork.json")) {
          if (await installPluginJson(await readPluginFile(file, MAX_BUNDLE_BYTES))) installed.push(file.name);
          else kept += 1;
        } else {
          remaining.push(file);
        }
      } catch (error) {
        failures.push(`${file.name}: ${error.message}`);
      }
    }
    const groups = new Map();
    remaining.forEach((file) => {
      const path = (file.webkitRelativePath || file.name).split(/[\\/]/).filter(Boolean);
      const folderName = path.length > 1 ? path[path.length - 2] : file.name.replace(/\.[^.]+$/, "");
      const groupKey = path.length > 1 ? path.slice(0, -1).join("/") : folderName;
      if (!groups.has(groupKey)) groups.set(groupKey, { folderName: path.length > 1 ? folderName : null, files: [] });
      groups.get(groupKey).files.push(file);
    });
    for (const [groupKey, group] of groups) {
      try {
        let success;
        if (group.files.length === 1 && group.files[0].name.toLowerCase().endsWith(".json")) {
          success = await installPluginJson(await readPluginFile(group.files[0], MAX_BUNDLE_BYTES));
        } else {
          success = await installPluginFolder(group.files, group.folderName || groupKey);
        }
        if (success) {
          installed.push(groupKey);
        } else {
          kept += 1;
        }
      } catch (error) {
        failures.push(`${groupKey}: ${error.message}`);
      }
    }
    if (selected.length === 1 && failures.length) {
      report(failures[0], true);
      return;
    }
    if (selected.length === 1 && installed.length) {
      report(`${installed[0]}: plugin installed.`, false);
      return;
    }
    if (selected.length < 2) return;
    if (failures.length) {
      const successMessage = installed.length ? `${installed.length} plugin${installed.length === 1 ? "" : "s"} installed. ` : "";
      const extraMessage = failures.length > 2 ? ` ${failures.length - 2} more files couldn't be installed.` : "";
      report(`${successMessage}${failures.slice(0, 2).join(" ")}${extraMessage}`, true);
    } else if (installed.length || kept) {
      const successMessage = installed.length
        ? `${installed.length} plugin${installed.length === 1 ? "" : "s"} installed.`
        : "";
      const keptMessage = kept ? `${kept} existing plugin${kept === 1 ? "" : "s"} kept.` : "";
      report([successMessage, keptMessage].filter(Boolean).join(" "), false);
    }
  }

  async function fetchPluginAsset(path, limit) {
    const response = await fetch(path, { cache: "no-cache" });
    if (!response.ok) throw new Error(`Couldn't load ${path} (HTTP ${response.status}).`);
    const source = await response.text();
    if (new Blob([source]).size > limit) throw new Error(`${path} is too large.`);
    return source;
  }

  async function loadBundled() {
    const indexResponse = await fetch("./plugins/index.json", { cache: "no-cache" });
    if (!indexResponse.ok) throw new Error(`Couldn't load the built-in plugin list (HTTP ${indexResponse.status}).`);
    const index = await indexResponse.json();
    rejectUnknownKeys(index, ["plugins"], "Built-in plugin list");
    if (!index || !Array.isArray(index.plugins) || index.plugins.length > 100) {
      throw new Error("The built-in plugin list must contain no more than 100 plugin IDs.");
    }
    const ids = index.plugins;
    if (ids.some((id) => typeof id !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id))) {
      throw new Error("The built-in plugin list can contain lowercase plugin IDs only.");
    }
    if (new Set(ids).size !== ids.length) {
      throw new Error("The built-in plugin list contains a duplicate plugin ID.");
    }
    ids.forEach((id) => state.builtinIds.add(id));
    const bundled = [];
    const bundledIds = new Set();
    const failures = [];
    const loadBundledPlugin = async (id) => {
      try {
        const allowedExtension = Object.prototype.hasOwnProperty.call(NATIVE_EXTENSIONS, id) ? id : "";
        if (!allowedExtension) {
          throw new Error("No built-in plugin runtime is registered for this ID.");
        }
        const base = `./plugins/${id}/${id}`;
        const [manifestText, html, css, js] = await Promise.all([
          fetchPluginAsset(`${base}.json`, MAX_MANIFEST_BYTES),
          fetchPluginAsset(`${base}.html`, MAX_BUNDLE_FILE_BYTES),
          fetchPluginAsset(`${base}.css`, MAX_BUNDLE_FILE_BYTES),
          fetchPluginAsset(`${base}.js`, MAX_BUNDLE_FILE_BYTES)
        ]);
        let manifest;
        try {
          manifest = JSON.parse(manifestText);
        } catch (error) {
          throw new Error(`Invalid ${id}.json: ${error.message}`);
        }
        const result = validatePluginBundle({
          format: BUNDLE_FORMAT,
          version: BUNDLE_VERSION,
          manifest,
          files: {
            [`${id}.html`]: html,
            [`${id}.css`]: css,
            [`${id}.js`]: js
          }
        }, allowedExtension);
        const { plugin, bundle } = result;
        if (plugin.id !== id) throw new Error(`${id}.json must use the "${id}" plugin ID.`);
        if (plugin.extension !== allowedExtension) {
          throw new Error(`${id}.json must enable its matching built-in plugin runtime.`);
        }
        plugin.enabled = true;
        plugin.builtin = true;
        return { id, plugin, bundle };
      } catch (error) {
        return { id, error };
      }
    };
    const pluginLoadBatchSize = 4;
    for (let offset = 0; offset < ids.length; offset += pluginLoadBatchSize) {
      const batch = await Promise.all(
        ids.slice(offset, offset + pluginLoadBatchSize).map(loadBundledPlugin)
      );
      batch.forEach(({ id, plugin, bundle, error }) => {
        if (error) {
          failures.push(`${id}: ${error.message}`);
          return;
        }
        if (bundledIds.has(plugin.id)) {
          failures.push(`${id}: Two built-in plugins use the ID "${plugin.id}".`);
          return;
        }
        bundledIds.add(plugin.id);
        bundled.push(plugin);
        state.bundles.set(plugin.id, bundle);
      });
    }
    state.plugins.push(...bundled);
    bundled.forEach((plugin) => state.builtinIds.add(plugin.id));
    if (failures.length) {
      const skipped = failures.length > 2 ? ` ${failures.length - 2} more skipped.` : "";
      state.startupFailures.push(`Some built-in plugins couldn't be loaded: ${failures.slice(0, 2).join(" ")}${skipped}`);
    }
  }

  async function loadSavedPlugins() {
    state.pendingPluginGuideMigration = localStorage.getItem(PLUGIN_GUIDE_MIGRATION_KEY) !== "done";
    const stored = localStorage.getItem(PLUGINS_STORAGE_KEY);
    if (!stored) return;
    const parsed = JSON.parse(stored);
    if (!Array.isArray(parsed)) throw new Error("Saved plugins must be a list.");
    try {
      const storedBundles = await getBundleStore().all();
      storedBundles.forEach((bundle) => {
        if (!bundle || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(bundle.id || "") ||
          ![bundle.html, bundle.css, bundle.js].every((source) => typeof source === "string")) {
          report("Skipped saved plugin files with an invalid format.", true);
          return;
        }
        const totalBytes = new Blob([bundle.html, bundle.css, bundle.js]).size;
        if (totalBytes > MAX_BUNDLE_BYTES ||
          [bundle.html, bundle.css, bundle.js].some((source) => new Blob([source]).size > MAX_BUNDLE_FILE_BYTES)) {
          report(`Skipped oversized saved plugin files for "${bundle.id}".`, true);
          return;
        }
        state.bundles.set(bundle.id, bundle);
      });
    } catch (error) {
      state.startupFailures.push(`Couldn't load saved plugin files: ${error.message}`);
    }
    const failures = [];
    const savedOrder = new Map();
    const seenIds = new Set();
    parsed.forEach((entry, index) => {
      try {
        if (state.pendingPluginGuideMigration && entry && entry.id === "plugin-capabilities") return;
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
          throw new Error("Saved plugin must be a JSON object.");
        }
        if (typeof entry.enabled !== "boolean") throw new Error("Saved plugin needs an on/off setting.");
        const bundled = state.plugins.find((plugin) => plugin.id === entry.id);
        if (bundled) {
          if (seenIds.has(bundled.id)) throw new Error(`Plugin ID "${bundled.id}" appears more than once.`);
          const wasEnabled = bundled.enabled;
          bundled.enabled = entry.enabled;
          try {
            getInstructions();
          } catch (error) {
            bundled.enabled = wasEnabled;
            throw error;
          }
          seenIds.add(bundled.id);
          savedOrder.set(bundled.id, index);
          return;
        }
        const { enabled, ...manifest } = entry;
        delete manifest.builtin;
        if (state.builtinIds.has(entry.id)) {
          const plugin = validatePlugin(manifest, false);
          if (plugin.id !== entry.id) throw new Error("Saved built-in plugin ID doesn't match its manifest.");
          state.deferredBuiltinSettings.set(plugin.id, { ...plugin, enabled });
          seenIds.add(plugin.id);
          savedOrder.set(plugin.id, index);
          return;
        }
        if (manifest.schemaVersion === 2 && manifest.assistant &&
          typeof manifest.assistant === "object" && !Array.isArray(manifest.assistant) &&
          Object.prototype.hasOwnProperty.call(manifest.assistant, "welcome")) {
          manifest.assistant = { ...manifest.assistant };
          delete manifest.assistant.welcome;
        }
        const plugin = validatePlugin(manifest, false);
        if (state.builtinIds.has(plugin.id)) throw new Error(`Plugin ID "${plugin.id}" is reserved for a built-in plugin.`);
        if (seenIds.has(plugin.id)) throw new Error(`Plugin ID "${plugin.id}" appears more than once.`);
        const needsVersion2Bundle = plugin.schemaVersion === 1 && plugin.chat.handler === "javascript";
        if (needsVersion2Bundle || (plugin.schemaVersion === 2 && !state.bundles.has(plugin.id))) {
          plugin.enabled = false;
          plugin.bundleMissing = true;
          failures.push(`${plugin.name}: a compatible version 2 bundle is required. Upload its four-file bundle.`);
        } else {
          plugin.enabled = enabled;
        }
        getInstructions([...state.plugins, plugin]);
        state.plugins.push(plugin);
        seenIds.add(plugin.id);
        savedOrder.set(plugin.id, index);
      } catch (error) {
        failures.push(`Plugin ${index + 1}: ${error.message}`);
      }
    });
    const originalOrder = new Map(state.plugins.map((plugin, index) => [plugin.id, index]));
    state.plugins.sort((first, second) =>
      (savedOrder.get(first.id) ?? Number.MAX_SAFE_INTEGER) -
        (savedOrder.get(second.id) ?? Number.MAX_SAFE_INTEGER) ||
      originalOrder.get(first.id) - originalOrder.get(second.id)
    );
    if (failures.length) {
      state.startupFailures.push(`Some saved plugins couldn't be loaded: ${failures.slice(0, 2).join(" ")}`);
    }
  }

  async function start() {
    elements.search.addEventListener("input", () => {
      state.searchText = elements.search.value;
      renderList();
    });
    elements.tagFilter.addEventListener("change", () => {
      state.tagFilter = elements.tagFilter.value;
      renderList();
    });
    elements.backToList.addEventListener("click", () => {
      elements.manager.classList.remove("is-detail-open");
      const selectedButton = elements.list.querySelector('.plugin-choice[aria-pressed="true"]');
      if (selectedButton) selectedButton.focus();
    });
    try {
      await loadBundled();
    } catch (error) {
      state.startupFailures.push(`Couldn't load the built-in plugins: ${error.message}`);
    }
    try {
      await loadSavedPlugins();
    } catch (error) {
      state.startupFailures.push(`Couldn't load saved plugins: ${error.message}`);
    }
    try {
      loadPluginTags();
    } catch (error) {
      state.startupFailures.push(`Couldn't load saved plugin tags: ${error.message}`);
    }
    const saved = persist();
    applyTheme();
    if (state.startupFailures.length) {
      const failures = state.startupFailures.slice(0, 2);
      if (!saved) failures.push("Some plugin settings couldn't be saved.");
      const extra = state.startupFailures.length > 2
        ? ` ${state.startupFailures.length - 2} more compatibility issues.`
        : "";
      report(`${failures.join(" ")}${extra}`, true);
    }
    try {
      await refreshExtensions();
    } catch (error) {
      state.plugins
        .filter((plugin) => plugin.builtin && plugin.extension && plugin.enabled)
        .forEach((plugin) => { plugin.enabled = false; });
      const saved = persist();
      applyTheme();
      report(saved
        ? `A built-in plugin couldn't start and was turned off. ${error.message}`
        : `A built-in plugin couldn't start and was turned off for this session, but the change couldn't be saved. ${error.message}`,
      true);
    }
  }

  return {
    handleFiles,
    start,
    selectPlugin,
    getInstructions,
    getChatPlugins,
    getPluginHelp(pluginId) {
      const plugin = state.plugins.find((entry) => entry.id === pluginId);
      if (!plugin) return null;
      return {
        id: plugin.id,
        name: plugin.name,
        description: plugin.description,
        hint: plugin.chat.hint,
        help: plugin.chat.help,
        chatEnabled: Boolean(plugin.enabled && plugin.chat.enabled)
      };
    },
    getActiveChatPlugin() {
      return getChatPlugins().find((plugin) => plugin.id === state.activeChatPluginId) || null;
    },
    activateChatPlugin,
    handleChatMessage,
    async send(history, pluginId = "") {
      if (!state.provider || !state.provider.isReady()) {
        throw new Error("Set up chat in Plugins before sending a message.");
      }
      return state.provider.send({ history, instructions: getInstructions(state.plugins, pluginId) });
    },
    getProvider() {
      return state.provider;
    },
    getProjectMode() {
      const module = state.modules.find((entry) => entry.pluginId === "project-mode");
      return module && module.projectMode ? module.projectMode : null;
    },
    getPluginStudio() {
      const module = state.modules.find((entry) => entry.pluginId === "patchwork-plugin-studio");
      return module && module.pluginStudio ? module.pluginStudio : null;
    }
  };
}
