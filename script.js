import { createPluginHost } from "./plugins/runtime.js";
import { downloadCreatorPrompt } from "./plugins/patchwork-plugin-studio/patchwork-plugin-studio.js";
import { parseChatCommand } from "./chat-commands.js";

const CHAT_STORAGE_KEY = "patchwork.chats.v1";
const MAX_CONTEXT_MESSAGES = 12;
const CHAT_TITLE_LIMIT = 48;
const MAX_ATTACHMENTS = 5;
const MAX_TOTAL_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_PLUGIN_IDEA_LENGTH = 3000;
const MAX_TEXT_ATTACHMENT_BYTES = 200 * 1024;
const MAX_PLUGIN_BUNDLE_ATTACHMENT_BYTES = 400 * 1000;
const MAX_BINARY_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const TEXT_ATTACHMENT_TYPES = {
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  json: "application/json",
  html: "text/html",
  css: "text/css",
  js: "text/javascript",
  ts: "text/plain",
  log: "text/plain"
};
const BINARY_ATTACHMENT_TYPES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp"
]);

const elements = {
  views: {
    chat: document.getElementById("chatView"),
    plugins: document.getElementById("pluginsView")
  },
  navButtons: Array.from(document.querySelectorAll("[data-view]")),
  sidebarToggle: document.getElementById("sidebarToggle"),
  viewTitle: document.getElementById("viewTitle"),
  chatFeed: document.getElementById("chatFeed"),
  projectModeHud: document.getElementById("projectModeHud"),
  projectStatusTitle: document.getElementById("projectStatusTitle"),
  projectStatusDetail: document.getElementById("projectStatusDetail"),
  projectTaskProgress: document.getElementById("projectTaskProgress"),
  projectModeToggle: document.getElementById("projectModeToggle"),
  projectFolderButton: document.getElementById("projectFolderButton"),
  projectExplorerToggle: document.getElementById("projectExplorerToggle"),
  projectStopButton: document.getElementById("projectStopButton"),
  projectExplorer: document.getElementById("projectExplorer"),
  projectExplorerClose: document.getElementById("projectExplorerClose"),
  projectFolderName: document.getElementById("projectFolderName"),
  projectConnectButton: document.getElementById("projectConnectButton"),
  projectReconnectButton: document.getElementById("projectReconnectButton"),
  projectDisconnectButton: document.getElementById("projectDisconnectButton"),
  projectExplorerMessage: document.getElementById("projectExplorerMessage"),
  projectTaskList: document.getElementById("projectTaskList"),
  projectFileTree: document.getElementById("projectFileTree"),
  chatHistory: document.getElementById("chatHistory"),
  mobileChatHistory: document.getElementById("mobileChatHistory"),
  newChatButton: document.getElementById("newChatButton"),
  mobileNewChatButton: document.getElementById("mobileNewChatButton"),
  confirmedModel: document.getElementById("confirmedModel"),
  chatForm: document.getElementById("chatForm"),
  chatInput: document.getElementById("chatInput"),
  sendButton: document.getElementById("sendButton"),
  chatPluginTrigger: document.getElementById("chatPluginTrigger"),
  chatHelpTrigger: document.getElementById("chatHelpTrigger"),
  chatHelpDialog: document.getElementById("chatHelpDialog"),
  chatHelpClose: document.getElementById("chatHelpClose"),
  chatHelpContent: document.getElementById("chatHelpContent"),
  chatPluginMenu: document.getElementById("chatPluginMenu"),
  chatPluginOptions: document.getElementById("chatPluginOptions"),
  chatPluginAiStatus: document.getElementById("chatPluginAiStatus"),
  chatPluginCreateWithModel: document.getElementById("chatPluginCreateWithModel"),
  chatPluginCreatePrompt: document.getElementById("chatPluginCreatePrompt"),
  activePluginHint: document.getElementById("activePluginHint"),
  attachFileButton: document.getElementById("attachFileButton"),
  chatFiles: document.getElementById("chatFiles"),
  attachmentPreview: document.getElementById("attachmentPreview"),
  pluginFiles: document.getElementById("pluginFiles"),
  pluginFolderFiles: document.getElementById("pluginFolderFiles"),
  pluginMessage: document.getElementById("pluginMessage"),
  installedPlugins: document.getElementById("installedPlugins"),
  pluginCount: document.getElementById("pluginCount"),
  pluginSearch: document.getElementById("pluginSearch"),
  pluginTagFilter: document.getElementById("pluginTagFilter"),
  pluginManager: document.getElementById("pluginManager"),
  pluginBackToList: document.getElementById("pluginBackToList"),
  selectedPluginDetails: document.getElementById("selectedPluginDetails"),
  pluginExtensions: document.getElementById("pluginExtensions"),
  pluginPanels: document.getElementById("pluginPanels"),
  pluginBundleSettings: document.getElementById("pluginBundleSettings"),
  runtimeFrames: document.getElementById("runtimeFrames"),
  toastRegion: document.getElementById("toastRegion")
};

const state = {
  view: "chat",
  chats: [],
  currentChatId: "",
  history: [],
  chatStorageAvailable: true,
  provider: null,
  busy: false,
  welcome: "",
  pendingAttachments: [],
  pluginMenuOpen: false,
  projectExplorerOpen: false,
  projectSnapshots: new Map(),
  projectStarting: new Set(),
  queuedPluginMessages: [],
  toastTimer: 0
};

function createChatRecord() {
  const now = Date.now();
  return {
    id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
    title: "New chat",
    createdAt: now,
    updatedAt: now,
    messages: [],
    context: [],
    pluginId: "",
    projectMode: false
  };
}

function copyContext(entries) {
  return entries
    .filter((entry) => entry && (entry.role === "user" || entry.role === "model") &&
      Array.isArray(entry.parts) && entry.parts[0] && typeof entry.parts[0].text === "string")
    .map((entry) => ({ role: entry.role, parts: [{ text: entry.parts[0].text }] }))
    .slice(-MAX_CONTEXT_MESSAGES);
}

function normalizeStoredChat(chat) {
  if (!chat || typeof chat !== "object" || typeof chat.id !== "string" ||
    !chat.id || !Array.isArray(chat.messages) || !Array.isArray(chat.context)) {
    throw new Error("A saved chat has invalid data.");
  }
  const messages = chat.messages.map((message) => {
    if (!message || !["user", "assistant"].includes(message.role) || typeof message.text !== "string") {
      throw new Error("A saved chat contains an invalid message.");
    }
    if (Array.isArray(message.attachments) && message.attachments.length > MAX_ATTACHMENTS) {
      throw new Error("A saved message has too many attachments.");
    }
    const attachments = Array.isArray(message.attachments)
      ? message.attachments.map((attachment) => {
        if (!attachment || typeof attachment.name !== "string" ||
          !attachment.name.trim() || typeof attachment.mimeType !== "string" ||
          !Number.isFinite(attachment.size) || attachment.size < 0 ||
          attachment.size > MAX_BINARY_ATTACHMENT_BYTES) {
          throw new Error("A saved attachment has invalid details.");
        }
        return {
          name: attachment.name.slice(0, 240),
          mimeType: attachment.mimeType.slice(0, 120),
          size: attachment.size
        };
      })
      : [];
    return {
      role: message.role,
      text: message.text,
      usage: typeof message.usage === "string" ? message.usage : "",
      error: message.error === true,
      copyable: message.copyable === true,
      attachments
    };
  });
  const createdAt = Number.isFinite(chat.createdAt) ? chat.createdAt : Date.now();
  return {
    id: chat.id,
    title: typeof chat.title === "string" && chat.title.trim() ? chat.title.slice(0, CHAT_TITLE_LIMIT + 3) : "New chat",
    createdAt,
    updatedAt: Number.isFinite(chat.updatedAt) ? chat.updatedAt : createdAt,
    messages,
    context: copyContext(chat.context),
    pluginId: typeof chat.pluginId === "string" ? chat.pluginId : "",
    projectMode: chat.projectMode === true
  };
}

function currentChat() {
  return state.chats.find((chat) => chat.id === state.currentChatId) || null;
}

function persistChats() {
  if (!state.chatStorageAvailable) return false;
  try {
    window.localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify({
      version: 1,
      currentChatId: state.currentChatId,
      chats: state.chats
    }));
    return true;
  } catch (error) {
    showToast(`Couldn't save chat history on this device: ${error.message}`, true);
    return false;
  }
}

function chatOptionLabel(chat) {
  const projectPrefix = chat.projectMode ? "Project · " : "";
  if (chat.title !== "New chat") return `${projectPrefix}${chat.title}`;
  if (!chat.messages.length && state.chats.length === 1) return `${projectPrefix}New chat`;
  const created = new Date(chat.createdAt).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit"
  });
  return `${projectPrefix}New chat - ${created}`;
}

function renderChatHistory() {
  const ordered = state.chats.slice().sort((first, second) => second.updatedAt - first.updatedAt);
  [elements.chatHistory, elements.mobileChatHistory].forEach((select) => {
    select.replaceChildren();
    ordered.forEach((chat) => {
      const option = document.createElement("option");
      option.value = chat.id;
      option.textContent = chatOptionLabel(chat);
      select.append(option);
    });
    select.value = state.currentChatId;
    select.disabled = state.busy || ordered.length < 2;
  });
  elements.newChatButton.disabled = state.busy;
  elements.mobileNewChatButton.disabled = state.busy;
}

function selectedChatPlugin() {
  return pluginHost.getActiveChatPlugin();
}

function renderActivePluginHint() {
  const chat = currentChat();
  if (chat && chat.projectMode) {
    elements.activePluginHint.hidden = false;
    elements.activePluginHint.textContent = "Project Mode coordinates tested provider models, writes only to the folder you select, and saves recovery state locally.";
    return;
  }
  const plugin = selectedChatPlugin();
  elements.activePluginHint.replaceChildren();
  elements.activePluginHint.hidden = !plugin;
  if (!plugin) return;
  const instructions = [plugin.hint, plugin.description]
    .map((value) => typeof value === "string" ? value.trim() : "")
    .filter(Boolean);
  elements.activePluginHint.textContent = [plugin.name, ...instructions].join("\n\n");
}

function renderChatHelp() {
  const sections = [];
  const provider = state.provider;
  const projectModeEnabled = Boolean(currentChat() && currentChat().projectMode);
  const confirmed = provider && typeof provider.getConfirmedModels === "function"
    ? provider.getConfirmedModels()
    : [];
  const selectedModelKey = provider && typeof provider.getSelectedModel === "function"
    ? provider.getSelectedModel()
    : "";
  const model = confirmed.find((entry) =>
    (entry.key || entry.name) === selectedModelKey
  );

  if (projectModeEnabled) {
    sections.push({
      title: "Project Mode provider rotation",
      text: "This conversation uses every provider key and chat model that passed its live test. Requests run one at a time, rotate between services, and keep a 30-second gap between requests to the same service. API keys stay inside provider modules and aren't written to project files."
    });
  } else if (model) {
    const providerInfo = pluginHost.getPluginHelp(model.providerId);
    const providerName = providerInfo?.name || model.providerName || "AI provider";
    const modelName = model.displayName || model.name;
    const help = providerInfo?.help?.trim() ||
      `Choose a confirmed ${providerName} model from the Model menu. A successful check confirms a short text reply at that moment; it does not guarantee future access or remaining quota. Replies may use the provider's quota or billing.`;
    sections.push({
      title: `${providerName} · ${modelName}`,
      text: `Model type: ${model.category || "Text generation"}.\n\n${help}`
    });
  } else {
    sections.push({
      title: "Choose a tested model",
      text: confirmed.length
        ? "Choose one of the confirmed models from the Model menu to use it in chat. A successful check confirms a short text reply at that moment; it does not guarantee future access or remaining quota."
        : "Open Plugins, set up a provider, and run its model check. Then choose a confirmed text-capable model from the Model menu. A successful check confirms a short text reply at that moment; it does not guarantee future access or remaining quota."
    });
  }

  const chatPlugin = selectedChatPlugin();
  if (projectModeEnabled) {
    sections.push({
      title: "Project Mode folder and recovery",
      text: "Choose a project folder in the Project files panel. Project Mode writes only inside that folder, backs up replaced files under _pm/backups, and stores recovery state in this browser. It does not execute shell commands or test suites. A run interrupted by a reload can continue when you send another project request."
    });
    sections.push({
      title: "Project Mode commands",
      text: "Type /project status to check setup, /project off to return to regular chat, or /project stop to request a stop during an active run. Use /project help to see the full command list. Choose or reconnect the project folder in the Project files panel; commands do not bypass model or folder requirements."
    });
    sections.push({
      title: "Chat plugin selection",
      text: "The selected chat plugin is temporarily ignored while Project Mode is on. Its selection is preserved and resumes when you turn Project Mode off."
    });
  } else if (chatPlugin) {
    const fallbackHelp = [chatPlugin.hint, chatPlugin.description]
      .map((value) => typeof value === "string" ? value.trim() : "")
      .filter(Boolean)
      .join("\n\n");
    sections.push({
      title: chatPlugin.name,
      text: chatPlugin.help?.trim() || fallbackHelp ||
        "This plugin has no additional usage notes. Describe the task you want it to handle in your message."
    });
  } else {
    sections.push({
      title: "Chat plugins",
      text: "Use the puzzle-piece button to see enabled chat plugins. Select one to apply it to this conversation, or choose No plugin to turn it off. Enable or add plugins in Plugins."
    });
  }

  if (!projectModeEnabled) {
    sections.push({
      title: "Project Mode commands",
      text: "Type /project on to enable Project Mode for this conversation, /project status to check readiness, or /project off to return to regular chat. It still requires a tested provider model and a chosen, connected folder. Use the Project files panel to manage folder access."
    });
  }

  sections.push({
    title: "Plugin Creator commands",
    text: "Type /plugin create followed by an idea to generate, validate, install, and enable a plugin with your selected, tested chat model. If validation or installation fails, its draft stays in Plugins for repair. Type /plugin prompt followed by an idea to prepare a detailed outside-AI prompt that requires one downloadable ZIP containing a single correctly named plugin folder. Extract the ZIP and choose that folder with Plugins > Upload folder; no model or API key is needed to build the prompt. Use /plugin install for a manual draft or an attached .patchwork.json bundle. Use /plugin discard or /plugin help for other options. The puzzle-piece menu can fill in these command prefixes; finish typing and send from the main composer."
  });

  sections.push({
    title: "Attachments",
    text: "Use the paperclip for up to five files: text, Markdown, CSV, JSON, HTML, CSS, JavaScript, TypeScript, logs, PDF, PNG, JPEG, or WebP. Text files are limited to 200 KB, except .patchwork.json bundles which may be up to 400 KB when sent with /plugin install. Other files are limited to 5 MB; all files together to 10 MB. File contents aren't saved in chat history. Whether a provider or model can read an attachment depends on its supported input types."
  });

  elements.chatHelpContent.replaceChildren();
  sections.forEach((section) => {
    const block = document.createElement("section");
    block.className = "chat-help-section";
    const heading = document.createElement("h3");
    heading.textContent = section.title;
    const copy = document.createElement("p");
    copy.textContent = section.text;
    block.append(heading, copy);
    elements.chatHelpContent.append(block);
  });
}

function renderChatPluginMenu() {
  const plugins = pluginHost.getChatPlugins();
  const selectedId = currentChat()?.pluginId || "";
  elements.chatPluginOptions.replaceChildren();

  const clearOption = document.createElement("button");
  clearOption.className = "chat-plugin-option";
  clearOption.type = "button";
  clearOption.setAttribute("role", "option");
  clearOption.setAttribute("aria-selected", String(!selectedId));
  clearOption.textContent = "No plugin";
  clearOption.addEventListener("click", () => selectChatPlugin(""));
  elements.chatPluginOptions.append(clearOption);

  plugins.forEach((plugin) => {
    const option = document.createElement("button");
    option.className = "chat-plugin-option";
    option.type = "button";
    option.setAttribute("role", "option");
    option.setAttribute("aria-selected", String(plugin.id === selectedId));
    const icon = document.createElement("span");
    icon.className = "chat-plugin-option-icon";
    icon.innerHTML = plugin.iconSvg;
    const copy = document.createElement("span");
    copy.className = "chat-plugin-option-copy";
    const name = document.createElement("strong");
    name.textContent = plugin.name;
    const description = document.createElement("span");
    description.textContent = plugin.hint || plugin.description || "Open this plugin in chat.";
    copy.append(name, description);
    option.append(icon, copy);
    option.addEventListener("click", () => selectChatPlugin(plugin.id));
    elements.chatPluginOptions.append(option);
  });

  if (!plugins.length) {
    const empty = document.createElement("p");
    empty.className = "chat-plugin-menu-empty";
    empty.textContent = "No chat plugins are enabled. Add one in Plugins.";
    elements.chatPluginOptions.append(empty);
  }

  const selected = plugins.find((plugin) => plugin.id === selectedId);
  if (selected) {
    elements.chatPluginTrigger.innerHTML = selected.iconSvg;
    elements.chatPluginTrigger.setAttribute("aria-label", `Change chat plugin. Selected: ${selected.name}`);
    elements.chatPluginTrigger.title = `Selected: ${selected.name}`;
  } else {
    elements.chatPluginTrigger.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4.5a2.5 2.5 0 1 1 5 0V7h5a1 1 0 0 1 1 1v4.3a2.5 2.5 0 1 0 0 5V20a1 1 0 0 1-1 1h-5v-2.2a2.5 2.5 0 1 0-5 0V21H4a1 1 0 0 1-1-1v-5h2.2a2.5 2.5 0 1 0 0-5H3V8a1 1 0 0 1 1-1h5z"/></svg>';
    elements.chatPluginTrigger.setAttribute("aria-label", "Choose a chat plugin");
    elements.chatPluginTrigger.title = "Choose a chat plugin";
  }
  elements.chatPluginMenu.hidden = !state.pluginMenuOpen;
  elements.chatPluginTrigger.setAttribute("aria-expanded", String(state.pluginMenuOpen));
  const canCreateWithModel = Boolean(
    pluginHost.getPluginStudio() && state.provider && state.provider.isReady()
  );
  elements.chatPluginCreateWithModel.disabled = !canCreateWithModel;
  elements.chatPluginAiStatus.textContent = canCreateWithModel
    ? "Runs /plugin create in the main composer to create, validate, install, and enable a plugin."
    : pluginHost.getPluginStudio()
      ? "Test a chat model in Plugins to create and install with /plugin create. /plugin prompt builds an outside-AI ZIP request without a model or API key."
      : "Enable Plugin Creator in Plugins to use these commands from chat.";
}

function syncActiveChatPlugin() {
  const chat = currentChat();
  const available = pluginHost.getChatPlugins();
  const selectedId = chat && available.some((plugin) => plugin.id === chat.pluginId)
    ? chat.pluginId
    : "";
  if (chat && chat.pluginId !== selectedId) {
    chat.pluginId = selectedId;
    persistChats();
  }
  try {
    pluginHost.activateChatPlugin(selectedId);
  } catch (error) {
    if (chat) {
      chat.pluginId = "";
      persistChats();
    }
    pluginHost.activateChatPlugin("");
    showToast(error.message, true);
  }
  renderActivePluginHint();
  renderChatPluginMenu();
}

function selectChatPlugin(pluginId) {
  const chat = currentChat();
  if (!chat) return;
  const available = pluginHost.getChatPlugins();
  if (pluginId && !available.some((plugin) => plugin.id === pluginId)) return;
  const previous = chat.pluginId;
  chat.pluginId = pluginId;
  try {
    pluginHost.activateChatPlugin(pluginId);
  } catch (error) {
    chat.pluginId = previous;
    pluginHost.activateChatPlugin(previous);
    showToast(error.message, true);
    return;
  }
  persistChats();
  state.pluginMenuOpen = false;
  renderChatPluginMenu();
  renderActivePluginHint();
  updateProvider(state.provider);
  renderChatFeed();
  elements.chatInput.focus();
}

function preparePluginCommand(action) {
  const current = elements.chatInput.value.trim();
  const parsed = parseChatCommand(current);
  const idea = parsed ? parsed.namespace === "plugin" ? parsed.argument : "" : current;
  const prefix = action === "prompt" ? "/plugin prompt" : "/plugin create";
  const command = idea ? `${prefix} ${idea}` : `${prefix} `;
  if (idea.length > MAX_PLUGIN_IDEA_LENGTH) {
    showToast(`Plugin ideas must be ${MAX_PLUGIN_IDEA_LENGTH.toLocaleString()} characters or fewer.`, true);
    return;
  }
  state.pluginMenuOpen = false;
  renderChatPluginMenu();
  elements.chatInput.value = command;
  elements.chatInput.dispatchEvent(new Event("input", { bubbles: true }));
  elements.chatInput.focus();
}

function attachmentType(file) {
  const extension = file.name.split(".").pop().toLowerCase();
  if (TEXT_ATTACHMENT_TYPES[extension]) {
    return { mimeType: TEXT_ATTACHMENT_TYPES[extension], isText: true };
  }
  const mimeType = file.type.toLowerCase();
  if (BINARY_ATTACHMENT_TYPES.has(mimeType)) return { mimeType, isText: false };
  const binaryByExtension = {
    pdf: "application/pdf",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    webp: "image/webp"
  };
  return binaryByExtension[extension]
    ? { mimeType: binaryByExtension[extension], isText: false }
    : null;
}

function formatFileSize(size) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(0)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function renderAttachmentPreview() {
  elements.attachmentPreview.replaceChildren();
  elements.attachmentPreview.hidden = !state.pendingAttachments.length;
  state.pendingAttachments.forEach((attachment, index) => {
    const item = document.createElement("div");
    item.className = "attachment-chip";
    const name = document.createElement("span");
    name.textContent = `${attachment.file.name} · ${formatFileSize(attachment.file.size)}`;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.setAttribute("aria-label", `Remove ${attachment.file.name}`);
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 16 16");
    icon.setAttribute("aria-hidden", "true");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "m4 4 8 8m0-8-8 8");
    icon.append(path);
    remove.append(icon);
    remove.disabled = state.busy;
    remove.addEventListener("click", () => {
      state.pendingAttachments.splice(index, 1);
      renderAttachmentPreview();
    });
    item.append(name, remove);
    elements.attachmentPreview.append(item);
  });
}

function addAttachments(files) {
  const failures = [];
  for (const file of Array.from(files || [])) {
    const info = attachmentType(file);
    if (!info) {
      failures.push(`${file.name}: file type isn't supported.`);
      continue;
    }
    const isPluginBundle = info.isText && file.name.toLowerCase().endsWith(".patchwork.json");
    const limit = isPluginBundle
      ? MAX_PLUGIN_BUNDLE_ATTACHMENT_BYTES
      : info.isText ? MAX_TEXT_ATTACHMENT_BYTES : MAX_BINARY_ATTACHMENT_BYTES;
    if (file.size > limit) {
      failures.push(`${file.name}: limit is ${formatFileSize(limit)}.`);
      continue;
    }
    if (state.pendingAttachments.length >= MAX_ATTACHMENTS) {
      failures.push(`Attach up to ${MAX_ATTACHMENTS} files.`);
      break;
    }
    const total = state.pendingAttachments.reduce((sum, item) => sum + item.file.size, file.size);
    if (total > MAX_TOTAL_ATTACHMENT_BYTES) {
      failures.push("Attached files can't exceed 10 MB in total.");
      break;
    }
    state.pendingAttachments.push({ file, ...info });
  }
  renderAttachmentPreview();
  if (failures.length) showToast(failures.slice(0, 2).join(" "), true);
}

function bufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return window.btoa(binary);
}

async function prepareUserParts(text, attachments) {
  const parts = [{ text }];
  const preparedAttachments = [];
  for (const attachment of attachments) {
    if (attachment.isText) {
      const source = await attachment.file.text();
      parts.push({ text: `Attachment: ${attachment.file.name}\n${source}` });
      preparedAttachments.push({
        name: attachment.file.name,
        mimeType: attachment.mimeType,
        isText: true,
        text: source
      });
    } else {
      const data = bufferToBase64(await attachment.file.arrayBuffer());
      parts.push({ inline_data: { mime_type: attachment.mimeType, data } });
      preparedAttachments.push({
        name: attachment.file.name,
        mimeType: attachment.mimeType,
        isText: false,
        data
      });
    }
  }
  return { parts, attachments: preparedAttachments };
}

function prepareBridgeParts(prompt, attachments, maxPromptLength = 8000) {
  if (!Array.isArray(attachments) || attachments.length > MAX_ATTACHMENTS) {
    throw new Error(`Plugin requests can include up to ${MAX_ATTACHMENTS} attachments.`);
  }
  if (typeof prompt !== "string" || !prompt.trim() || prompt.length > maxPromptLength) {
    throw new Error(`Plugin prompts must be 1 to ${maxPromptLength.toLocaleString()} characters.`);
  }
  const parts = [{ text: prompt.trim() }];
  let totalBytes = 0;
  for (const attachment of attachments) {
    if (!attachment || typeof attachment.name !== "string" ||
      typeof attachment.mimeType !== "string" || typeof attachment.isText !== "boolean") {
      throw new Error("The plugin sent an invalid attachment.");
    }
    if (attachment.isText) {
      const size = typeof attachment.text === "string" ? new Blob([attachment.text]).size : Infinity;
      totalBytes += size;
      if (!Object.values(TEXT_ATTACHMENT_TYPES).includes(attachment.mimeType) ||
        typeof attachment.text !== "string" || size > MAX_TEXT_ATTACHMENT_BYTES) {
        throw new Error("Plugin text attachments must be 200 KB or smaller.");
      }
      parts.push({ text: `Attachment: ${attachment.name.slice(0, 240)}\n${attachment.text}` });
    } else {
      const maxBase64Length = Math.ceil(MAX_BINARY_ATTACHMENT_BYTES / 3) * 4 + 4;
      const size = Math.floor((attachment.data || "").length * 3 / 4);
      totalBytes += size;
      if (!BINARY_ATTACHMENT_TYPES.has(attachment.mimeType) ||
        typeof attachment.data !== "string" || attachment.data.length > maxBase64Length ||
        !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(attachment.data)) {
        throw new Error("The plugin sent an invalid or oversized binary attachment.");
      }
      parts.push({ inline_data: { mime_type: attachment.mimeType, data: attachment.data } });
    }
    if (totalBytes > MAX_TOTAL_ATTACHMENT_BYTES) throw new Error("Plugin attachments can't exceed 10 MB in total.");
  }
  return parts;
}

function renderChatFeed() {
  const chat = currentChat();
  elements.chatFeed.replaceChildren();
  const seed = document.createElement("span");
  seed.className = "welcome-seed";
  seed.setAttribute("aria-hidden", "true");
  elements.chatFeed.append(seed);
  renderActivePluginHint();
  elements.chatFeed.append(elements.activePluginHint);
  if (!chat || !chat.messages.length) return;
  chat.messages.forEach((message) => {
    createMessage(message.role, message.text, {
      usage: message.usage,
      error: message.error,
      copyable: message.copyable,
      attachments: message.attachments,
      scroll: false
    });
  });
}

function loadChats() {
  try {
    const stored = window.localStorage.getItem(CHAT_STORAGE_KEY);
    if (stored) {
      const data = JSON.parse(stored);
      if (!data || data.version !== 1 || !Array.isArray(data.chats)) {
        throw new Error("Saved chat history uses an unsupported format.");
      }
      const ids = new Set();
      state.chats = data.chats.map((entry) => {
        const chat = normalizeStoredChat(entry);
        if (ids.has(chat.id)) throw new Error("Saved chat history contains duplicate chats.");
        ids.add(chat.id);
        return chat;
      });
      if (!state.chats.length) state.chats.push(createChatRecord());
      const savedCurrent = state.chats.find((chat) => chat.id === data.currentChatId);
      state.currentChatId = savedCurrent ? savedCurrent.id : state.chats[0].id;
    } else {
      state.chats = [createChatRecord()];
      state.currentChatId = state.chats[0].id;
    }
    const chat = currentChat();
    state.history = chat ? copyContext(chat.context) : [];
    renderChatHistory();
    renderChatFeed();
    persistChats();
  } catch (error) {
    state.chatStorageAvailable = false;
    state.chats = [createChatRecord()];
    state.currentChatId = state.chats[0].id;
    state.history = [];
    renderChatHistory();
    renderChatFeed();
    showToast(`Saved chat history couldn't be loaded: ${error.message}`, true);
  }
}

function openChat(chatId) {
  if (state.busy) return;
  const chat = state.chats.find((entry) => entry.id === chatId);
  if (!chat) return;
  state.pluginMenuOpen = false;
  state.currentChatId = chat.id;
  state.history = copyContext(chat.context);
  syncActiveChatPlugin();
  renderChatHistory();
  renderChatFeed();
  persistChats();
  refreshProjectModeUI().catch((error) => showToast(`Project Mode state couldn't be loaded: ${error.message}`, true));
}

function createNewChat() {
  if (state.busy) return;
  const chat = createChatRecord();
  state.chats.unshift(chat);
  openChat(chat.id);
  elements.chatInput.focus();
}

function showToast(message, isError) {
  elements.toastRegion.textContent = message;
  elements.toastRegion.classList.toggle("is-error", Boolean(isError));
  elements.toastRegion.classList.add("is-visible");
  window.clearTimeout(state.toastTimer);
  state.toastTimer = window.setTimeout(() => {
    elements.toastRegion.classList.remove("is-visible", "is-error");
  }, 4200);
}

function setView(view) {
  if (!elements.views[view]) return;
  state.view = view;
  if (view !== "chat" && state.pluginMenuOpen) {
    state.pluginMenuOpen = false;
    renderChatPluginMenu();
  }
  const titles = { chat: "Chat", plugins: "Plugins" };
  Object.entries(elements.views).forEach(([name, panel]) => {
    const active = name === view;
    panel.hidden = !active;
    panel.classList.toggle("is-visible", active);
  });
  elements.navButtons.forEach((button) => {
    const active = button.dataset.view === view;
    button.classList.toggle("is-active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  elements.viewTitle.textContent = titles[view];
}

function toggleSidebar() {
  const expanded = !document.body.classList.contains("sidebar-expanded");
  document.body.classList.toggle("sidebar-expanded", expanded);
  const label = expanded ? "Collapse navigation" : "Expand navigation";
  elements.sidebarToggle.setAttribute("aria-expanded", String(expanded));
  elements.sidebarToggle.setAttribute("aria-label", label);
  elements.sidebarToggle.title = label;
}

function updateWelcome(text) {
  state.welcome = text;
}

function addChatMessagePromptActions(message, text) {
  const actions = document.createElement("div");
  actions.className = "message-prompt-actions";
  const copyButton = document.createElement("button");
  copyButton.className = "quiet-button";
  copyButton.type = "button";
  copyButton.textContent = "Copy prompt";
  copyButton.setAttribute("aria-label", "Copy the complete prompt");
  copyButton.addEventListener("click", async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const copyField = document.createElement("textarea");
        copyField.value = text;
        copyField.setAttribute("readonly", "");
        copyField.style.position = "fixed";
        copyField.style.opacity = "0";
        document.body.append(copyField);
        copyField.select();
        const copied = document.execCommand("copy");
        copyField.remove();
        if (!copied) throw new Error("Copy was blocked by the browser.");
      }
      copyButton.textContent = "Copied";
    } catch (error) {
      showToast(`Couldn't copy the prompt: ${error.message}`, true);
    }
  });
  const downloadButton = document.createElement("button");
  downloadButton.className = "quiet-button";
  downloadButton.type = "button";
  downloadButton.textContent = "Download .txt";
  downloadButton.setAttribute("aria-label", "Download the complete prompt as a text file");
  downloadButton.addEventListener("click", () => {
    try {
      downloadCreatorPrompt(text);
      showToast("Prompt download started: patchwork-plugin-zip-creator-prompt.txt", false);
    } catch (error) {
      showToast(`Couldn't download the prompt: ${error.message}`, true);
    }
  });
  actions.append(copyButton, downloadButton);
  message.append(actions);
}

function clearConversation() {
  const chat = currentChat();
  if (!chat) return;
  state.history = [];
  chat.title = "New chat";
  chat.updatedAt = Date.now();
  chat.messages = [];
  chat.context = [];
  renderChatHistory();
  renderChatFeed();
  persistChats();
}

function renderConfirmedModels() {
  const provider = state.provider;
  const confirmed = provider && typeof provider.getConfirmedModels === "function"
    ? provider.getConfirmedModels()
    : [];
  const selected = provider && typeof provider.getSelectedModel === "function"
    ? provider.getSelectedModel()
    : "";
  elements.confirmedModel.replaceChildren();

  const placeholder = document.createElement("option");
  placeholder.value = "";
  const providerCount = provider && typeof provider.getProviders === "function"
    ? provider.getProviders().length
    : Number(Boolean(provider));
  placeholder.textContent = confirmed.length
    ? "Choose a model"
    : providerCount
      ? "Use Model Benchmark"
      : "Set up a provider";
  elements.confirmedModel.append(placeholder);

  const groups = new Map();
  confirmed.forEach((model) => {
    const category = model.category || "Text generation";
    const providerName = model.providerName || "Provider";
    const groupKey = `${category}\u0000${providerName}`;
    if (!groups.has(groupKey)) {
      const group = document.createElement("optgroup");
      group.label = `${category} · ${providerName}`;
      groups.set(groupKey, group);
      elements.confirmedModel.append(group);
    }
    const option = document.createElement("option");
    option.value = model.key || model.name;
    option.textContent = model.displayName || model.name;
    groups.get(groupKey).append(option);
  });
  elements.confirmedModel.value = confirmed.some((model) => (model.key || model.name) === selected) ? selected : "";
  elements.confirmedModel.disabled = state.busy || Boolean(currentChat() && currentChat().projectMode) || !confirmed.length;
}

function resizeChatInput() {
  elements.chatInput.style.height = "auto";
  elements.chatInput.style.height = `${Math.min(Math.max(elements.chatInput.scrollHeight, 42), 160)}px`;
}

function renderProjectModeUI(snapshot) {
  const chat = currentChat();
  const projectMode = pluginHost.getProjectMode();
  const active = Boolean(chat && chat.projectMode);
  const savedSnapshot = chat && state.projectSnapshots.get(chat.id);
  const currentSnapshot = snapshot || savedSnapshot
    ? { ...(savedSnapshot || {}), ...(snapshot || {}) }
    : null;
  if (currentSnapshot && currentSnapshot.conversationId) {
    state.projectSnapshots.set(currentSnapshot.conversationId, currentSnapshot);
  }
  const starting = Boolean(chat && state.projectStarting.has(chat.id));
  const running = Boolean(chat && (starting || projectMode && projectMode.isRunning(chat.id)));
  const canStop = Boolean(chat && projectMode && projectMode.isRunning(chat.id));
  document.body.classList.toggle("project-mode-active", active);
  document.body.classList.toggle("project-mode-running", running);
  elements.views.chat.classList.toggle("project-mode-active", active);
  elements.projectModeHud.hidden = !active;
  elements.projectModeToggle.disabled = !projectMode || running;
  elements.projectModeToggle.setAttribute("aria-pressed", String(active));
  elements.projectModeToggle.setAttribute(
    "aria-label",
    active ? "Turn off Project Mode for this conversation" : "Turn on Project Mode for this conversation"
  );
  elements.projectModeToggle.title = active ? "Turn off Project Mode" : "Turn on Project Mode";
  elements.projectModeToggle.classList.toggle("is-active", active);
  elements.projectExplorerToggle.disabled = !active || !projectMode;
  const desktop = window.matchMedia("(min-width: 1200px)").matches;
  const explorerVisible = active && (desktop || state.projectExplorerOpen);
  elements.projectExplorerToggle.hidden = desktop;
  elements.projectExplorerClose.hidden = desktop;
  elements.projectExplorer.hidden = !explorerVisible;
  elements.projectExplorerToggle.setAttribute("aria-expanded", String(explorerVisible));
  elements.projectExplorerToggle.textContent = state.projectExplorerOpen && !desktop
    ? "Hide files"
    : "Project files";
  elements.projectStopButton.hidden = !canStop;
  elements.projectStopButton.disabled = !canStop;
  elements.projectFolderButton.hidden = !active;
  elements.projectFolderButton.disabled = !active || !projectMode ||
    !projectMode.supportsFolders() || running;

  if (!active) {
    elements.projectTaskProgress.textContent = "";
    return;
  }
  const status = running ? "running" : currentSnapshot ? currentSnapshot.status : "idle";
  const titles = {
    idle: "Project Mode ready",
    running: "Working through the project",
    complete: "Project review complete",
    failed: "Project run stopped",
    interrupted: "Project run interrupted",
    "needs-review": "Project needs your review"
  };
  const reason = projectMode ? projectMode.getStartReason(chat.id) : "Enable Project Mode in Plugins to continue.";
  elements.projectStatusTitle.textContent = status === "idle" && !reason
    ? "Project Mode ready"
    : status === "idle"
      ? "Set up Project Mode"
      : titles[status] || "Project Mode";
  if (running) {
    const activeModel = currentSnapshot && currentSnapshot.activeModel
      ? `Using ${currentSnapshot.activeProvider} · ${currentSnapshot.activeModel} · ${currentSnapshot.activeKey}.`
      : "";
    const cooldown = currentSnapshot && currentSnapshot.cooldownMs > 0
      ? `Waiting ${Math.ceil(currentSnapshot.cooldownMs / 1000)}s for the service cooldown.`
      : "";
    elements.projectStatusDetail.textContent = [
      currentSnapshot && currentSnapshot.statusMessage || "Working on the current task.",
      activeModel,
      cooldown
    ].filter(Boolean).join(" ");
  } else if (currentSnapshot && currentSnapshot.lastError) {
    elements.projectStatusDetail.textContent = currentSnapshot.lastError;
  } else if (status === "interrupted") {
    elements.projectStatusDetail.textContent = "The last run was recovered. Send another request to continue.";
  } else if (status === "complete") {
    elements.projectStatusDetail.textContent = `${currentSnapshot.completedCount} tasks are complete in ${currentSnapshot.folderName || "the selected folder"}.`;
  } else {
    elements.projectStatusDetail.textContent = reason || "Choose a project request to begin.";
  }
  elements.projectTaskProgress.textContent = currentSnapshot && currentSnapshot.taskCount
    ? `${currentSnapshot.completedCount} of ${currentSnapshot.taskCount} tasks · ${currentSnapshot.progress}%`
    : currentSnapshot && currentSnapshot.methodology
      ? `Method: ${currentSnapshot.methodology}`
      : "";
  elements.projectFolderButton.textContent = currentSnapshot && currentSnapshot.folderName
    ? "Change folder"
    : "Choose folder";

  const folderName = currentSnapshot && currentSnapshot.folderName;
  const permission = currentSnapshot && currentSnapshot.permission || "missing";
  elements.projectFolderName.textContent = folderName ? `Folder: ${folderName}` : "No folder selected";
  elements.projectConnectButton.textContent = folderName ? "Change folder" : "Choose folder";
  elements.projectConnectButton.disabled = running || !projectMode || !projectMode.supportsFolders();
  elements.projectReconnectButton.hidden = !folderName || permission !== "prompt";
  elements.projectReconnectButton.disabled = running;
  elements.projectDisconnectButton.hidden = !folderName;
  elements.projectDisconnectButton.disabled = running;
  elements.projectExplorerMessage.textContent = permission === "prompt"
    ? "Reconnect this folder to grant browser access again."
    : folderName
      ? `${(currentSnapshot.fileTree || []).length} visible project entries.`
      : projectMode && !projectMode.supportsFolders()
        ? "Folder access needs a recent Chromium-based browser and HTTPS or localhost."
        : "Choose a folder you own. Project Mode writes only inside that folder.";

  elements.projectTaskList.replaceChildren();
  const tasks = currentSnapshot && Array.isArray(currentSnapshot.tasks) ? currentSnapshot.tasks : [];
  if (!tasks.length) {
    const empty = document.createElement("li");
    empty.className = "project-empty-state";
    empty.textContent = "Tasks appear here after planning.";
    elements.projectTaskList.append(empty);
  } else {
    tasks.forEach((task) => {
      const item = document.createElement("li");
      item.className = `project-task-item is-${task.status}`;
      const title = document.createElement("span");
      title.textContent = `${task.id} · ${task.title}`;
      const taskStatus = document.createElement("small");
      taskStatus.textContent = task.status;
      item.append(title, taskStatus);
      elements.projectTaskList.append(item);
    });
  }

  elements.projectFileTree.replaceChildren();
  const fileTree = currentSnapshot && Array.isArray(currentSnapshot.fileTree)
    ? currentSnapshot.fileTree
    : [];
  if (!fileTree.length) {
    const empty = document.createElement("li");
    empty.className = "project-empty-state";
    empty.textContent = folderName ? "No files to show yet." : "Choose a folder to view its files.";
    elements.projectFileTree.append(empty);
  } else {
    fileTree.forEach((entry) => {
      const item = document.createElement("li");
      item.className = `project-file-item is-${entry.type}`;
      item.style.paddingInlineStart = `${Math.min(entry.depth || 0, 5) * 12}px`;
      item.textContent = entry.path;
      elements.projectFileTree.append(item);
    });
  }
}

async function refreshProjectModeUI() {
  const projectMode = pluginHost.getProjectMode();
  const chat = currentChat();
  if (!projectMode || !chat) {
    renderProjectModeUI();
    return;
  }
  const snapshot = await projectMode.getState(chat.id);
  state.projectSnapshots.set(chat.id, snapshot);
  renderProjectModeUI(snapshot);
  updateProvider(state.provider);
}

function handleProjectUpdate(snapshot) {
  if (!snapshot || typeof snapshot.conversationId !== "string") return;
  state.projectSnapshots.set(snapshot.conversationId, {
    ...(state.projectSnapshots.get(snapshot.conversationId) || {}),
    ...snapshot
  });
  if (currentChat() && currentChat().id === snapshot.conversationId) {
    renderProjectModeUI(snapshot);
    updateProvider(state.provider);
  }
}

function updateProvider(provider) {
  state.provider = provider;
  const chat = currentChat();
  const projectMode = pluginHost.getProjectMode();
  const projectModeEnabled = Boolean(chat && chat.projectMode);
  const activePlugin = pluginHost.getActiveChatPlugin();
  const pluginHandlerReady = Boolean(activePlugin && activePlugin.handler === "javascript");
  const projectRunning = Boolean(chat && projectModeEnabled &&
    (state.projectStarting.has(chat.id) || projectMode && projectMode.isRunning(chat.id)));
  const projectReady = Boolean(projectMode && chat && projectMode.canStart(chat.id));
  const normalChatReady = Boolean(pluginHandlerReady || provider && provider.isReady());
  const ready = Boolean(!state.busy && !projectRunning);
  const canSendProjectTask = Boolean(!state.busy && !projectRunning && projectModeEnabled && projectReady);
  elements.chatInput.disabled = !ready;
  elements.sendButton.disabled = !ready;
  elements.chatInput.placeholder = projectModeEnabled
    ? canSendProjectTask
      ? "Describe the project change..."
      : projectRunning
        ? "Project Mode is running..."
        : `${projectMode && chat ? projectMode.getStartReason(chat.id) : "Enable Project Mode in Plugins"} Use /project help or /project off.`
    : normalChatReady
      ? activePlugin ? activePlugin.placeholder : "Write a message..."
      : "Use /plugin help or set up chat";
  resizeChatInput();
  document.dispatchEvent(new Event("patchwork:provider-change"));
  elements.chatPluginTrigger.disabled = state.busy || projectModeEnabled;
  elements.attachFileButton.disabled = !ready;
  elements.chatFiles.disabled = !ready;
  elements.pluginPanels.querySelectorAll("button").forEach((button) => {
    button.disabled = !ready;
  });
  renderChatHistory();
  renderConfirmedModels();
  renderProjectModeUI();
  updateWelcome(state.welcome);
}

function createMessage(role, text, options) {
  const messageOptions = options || {};
  const message = document.createElement("article");
  message.className = `message message-${role}`;
  const label = document.createElement("span");
  label.className = "message-label";
  label.textContent = role === "user" ? "You" : "Assistant";
  const content = document.createElement("p");
  if (messageOptions.error) content.classList.add("message-error");
  content.textContent = text;
  message.append(label, content);
  if (Array.isArray(messageOptions.attachments) && messageOptions.attachments.length) {
    const attachments = document.createElement("div");
    attachments.className = "message-attachments";
    messageOptions.attachments.forEach((attachment) => {
      const chip = document.createElement("span");
      chip.textContent = `${attachment.name} · ${formatFileSize(attachment.size)}`;
      attachments.append(chip);
    });
    message.append(attachments);
  }
  if (messageOptions.usage) {
    const metadata = document.createElement("p");
    metadata.className = "message-meta";
    metadata.textContent = messageOptions.usage;
    message.append(metadata);
  }
  if (messageOptions.copyable) addChatMessagePromptActions(message, text);
  elements.chatFeed.append(message);
  if (messageOptions.scroll !== false) message.scrollIntoView({ behavior: "smooth", block: "nearest" });
  return { message, content };
}

function setProjectModeForChat(chat, enabled) {
  const projectMode = pluginHost.getProjectMode();
  if (!chat) return { ok: false, message: "Open a conversation first." };
  if (!projectMode && enabled) {
    return { ok: false, message: "Enable the built-in Project Mode plugin in Plugins first." };
  }
  if (projectMode && projectMode.isRunning(chat.id)) {
    return { ok: false, message: "Stop the active project run before changing Project Mode." };
  }
  if (chat.projectMode === enabled) {
    return { ok: true, changed: false, projectMode };
  }

  chat.projectMode = enabled;
  state.projectExplorerOpen = enabled;
  if (state.pluginMenuOpen) {
    state.pluginMenuOpen = false;
    renderChatPluginMenu();
  }
  persistChats();
  renderChatHistory();
  renderProjectModeUI();
  refreshProjectModeUI().catch((error) =>
    showToast(`Project Mode state couldn't be loaded: ${error.message}`, true)
  );
  updateProvider(state.provider);
  return { ok: true, changed: true, projectMode };
}

async function executeChatCommand(chat, command, attachments) {
  if (command.namespace === "plugin") {
    if (command.action === "help") {
      return {
        text: "Plugin Creator commands:\n/plugin create <idea> — generate, validate, install, and enable a plugin with the selected, tested chat model. If installation fails, the draft remains available in Plugins.\n/plugin prompt <idea> — prepare a copyable prompt requiring another AI to attach one real ZIP containing a single upload-ready plugin folder. Extract it and choose that folder with Plugins > Upload folder; no model or API key is needed.\n/plugin install — install a retained draft, or attach a complete .patchwork.json bundle and use this command.\n/plugin discard — discard the current draft.\n/plugin status — check whether a draft is waiting."
      };
    }

    const studio = pluginHost.getPluginStudio();
    if (!studio) throw new Error("Enable Plugin Creator in Plugins before using its chat commands.");

    if (command.action === "create") {
      if (attachments.length) throw new Error("Remove attachments before creating a plugin.");
      const plugin = await studio.createAndInstall(command.argument);
      return {
        text: `Created, validated, installed, and enabled ${plugin.name} (${plugin.id}).${plugin.chat.enabled ? " Select it from the chat-plugin menu to use it in this conversation." : " It is settings-only and is available in Plugins."}`,
        contextText: `Plugin Creator created, validated, installed, and enabled ${plugin.name} (${plugin.id}).`
      };
    }
    if (command.action === "prompt") {
      if (attachments.length) throw new Error("Remove attachments before building an outside-AI prompt.");
      const prompt = studio.buildPrompt(command.argument);
      return {
        text: prompt,
        copyable: true,
        contextText: "Plugin Creator prepared a copyable, downloadable outside-AI prompt that requires an actual ZIP archive with one upload-ready plugin folder. The full prompt is displayed in this chat."
      };
    }
    if (command.action === "install") {
      if (attachments.length > 1) throw new Error("Attach one complete .patchwork.json bundle at a time.");
      let plugin;
      if (attachments.length === 1) {
        const attachment = attachments[0];
        const fileName = attachment.file.name.toLowerCase();
        if (!attachment.isText || !(fileName.endsWith(".patchwork.json") || fileName.endsWith(".json"))) {
          throw new Error("Attach a complete JSON plugin bundle ending in .patchwork.json or .json.");
        }
        if (command.argument) throw new Error("Use either a bundle attachment or pasted JSON, not both.");
        const bundleText = await attachment.file.text();
        if (new Blob([bundleText]).size > MAX_PLUGIN_BUNDLE_ATTACHMENT_BYTES) {
          throw new Error("Plugin bundles must be 400 KB or smaller.");
        }
        plugin = await studio.installBundle(bundleText);
      } else if (command.argument) {
        plugin = await studio.installBundle(command.argument);
      } else {
        plugin = await studio.installDraft();
      }
      return {
        text: `Installed ${plugin.name} (${plugin.id}).${plugin.chat.enabled ? " It is available in the chat-plugin menu; select it to use it in this conversation." : " This bundle is settings-only and is available in Plugins."}`,
        clearAttachments: attachments.length > 0,
        contextText: `Installed plugin ${plugin.name} (${plugin.id}).`
      };
    }
    if (command.action === "discard") {
      if (attachments.length) throw new Error("Remove attachments before discarding the current draft.");
      studio.discardDraft();
      return { text: "Plugin draft discarded." };
    }
    if (command.action === "status") {
      if (attachments.length) throw new Error("Remove attachments before checking draft status.");
      return {
        text: studio.hasDraft()
          ? "Plugin Creator has a draft open. Review it in Plugins, then send /plugin install or /plugin discard."
          : "No Plugin Creator draft is waiting. Use /plugin create <idea> or /plugin prompt <idea>."
      };
    }
    throw new Error(`Unknown Plugin Creator command: ${command.action}. Send /plugin help for available commands.`);
  }

  if (command.namespace === "project") {
    if (attachments.length) throw new Error("Project Mode commands don't accept attachments.");
    if (command.action === "help") {
      return {
        text: "Project Mode commands:\n/project on — enable Project Mode for this conversation.\n/project off — return to regular chat.\n/project status — check readiness.\n/project on still requires a tested provider model and a chosen, connected folder. Use the Project files panel to manage folder access. Describe project tasks as normal messages after setup; files are not changed by the command itself."
      };
    }
    if (command.action === "status") {
      const projectMode = pluginHost.getProjectMode();
      if (!chat.projectMode) return { text: "Project Mode is off for this conversation. Send /project on to enable it." };
      if (!projectMode) return { text: "Project Mode is on in this conversation, but its built-in plugin is disabled. Enable Project Mode in Plugins." };
      const reason = projectMode.getStartReason(chat.id);
      return {
        text: reason
          ? `Project Mode is on but needs setup: ${reason}`
          : "Project Mode is on and ready. Send a project task as a normal chat message, or use /project off to return to regular chat."
      };
    }
    if (command.action === "on" || command.action === "off") {
      const enabled = command.action === "on";
      const result = setProjectModeForChat(chat, enabled);
      if (!result.ok) throw new Error(result.message);
      if (!enabled) {
        return {
          text: result.changed ? "Project Mode is off for this conversation. Regular chat is active." : "Project Mode is already off."
        };
      }
      const reason = result.projectMode.getStartReason(chat.id);
      return {
        text: result.changed
          ? `Project Mode is on for this conversation.${reason ? ` Setup needed: ${reason}` : " It is ready for project tasks."}`
          : reason
            ? `Project Mode is already on. Setup needed: ${reason}`
            : "Project Mode is already on and ready."
      };
    }
    throw new Error(`Unknown Project Mode command: ${command.action}. Send /project help for available commands.`);
  }

  throw new Error("Unknown chat command. Use /plugin help or /project help.");
}

async function sendChatCommand(chat, text, command, attachments) {
  const attachmentMetadata = attachments.map(({ file, mimeType }) => ({
    name: file.name,
    mimeType,
    size: file.size
  }));
  chat.messages.push({
    role: "user",
    text,
    usage: "",
    error: false,
    attachments: attachmentMetadata
  });
  if (chat.title === "New chat") {
    const cleanTitle = text.replace(/\s+/g, " ").trim();
    chat.title = cleanTitle.length > CHAT_TITLE_LIMIT
      ? `${cleanTitle.slice(0, CHAT_TITLE_LIMIT - 3)}...`
      : cleanTitle;
  }
  chat.updatedAt = Date.now();
  renderChatHistory();
  persistChats();
  createMessage("user", text, { attachments: attachmentMetadata });
  elements.chatInput.value = "";
  elements.chatInput.style.height = "auto";
  state.busy = true;
  updateProvider(state.provider);
  elements.sendButton.textContent = "Working...";
  const pending = createMessage("assistant", "Running command...");
  pending.message.setAttribute("aria-busy", "true");
  try {
    const result = await executeChatCommand(chat, command, attachments);
    pending.content.textContent = result.text;
    pending.message.removeAttribute("aria-busy");
    if (result.copyable) addChatMessagePromptActions(pending.message, result.text);
    chat.messages.push({
      role: "assistant",
      text: result.text,
      usage: "",
      error: false,
      copyable: result.copyable === true,
      attachments: []
    });
    const contextText = result.contextText || result.text;
    state.history = copyContext(state.history.concat(
      { role: "user", parts: [{ text }] },
      { role: "model", parts: [{ text: contextText }] }
    ));
    chat.context = copyContext(state.history);
    if (result.clearAttachments) {
      state.pendingAttachments = [];
      renderAttachmentPreview();
    }
  } catch (error) {
    pending.content.textContent = error.message;
    pending.content.classList.add("message-error");
    pending.message.removeAttribute("aria-busy");
    chat.messages.push({ role: "assistant", text: error.message, usage: "", error: true, attachments: [] });
    state.history = copyContext(state.history.concat(
      { role: "user", parts: [{ text }] },
      { role: "model", parts: [{ text: `The local command failed: ${error.message}` }] }
    ));
    chat.context = copyContext(state.history);
  } finally {
    chat.updatedAt = Date.now();
    state.busy = false;
    elements.sendButton.textContent = "Send";
    updateProvider(state.provider);
    renderChatHistory();
    persistChats();
    const queued = state.queuedPluginMessages.shift();
    if (queued) window.setTimeout(() => sendMessage(queued), 0);
  }
}

async function sendMessage(rawText) {
  const text = rawText.trim();
  if (state.busy) {
    if (text && state.queuedPluginMessages.length < 10) state.queuedPluginMessages.push(text);
    else if (text) showToast("Too many plugin messages are queued. Try again after this reply.", true);
    return;
  }
  const attachments = state.pendingAttachments.slice();
  if (!text && !attachments.length) return;
  const chat = currentChat();
  if (!chat) return;
  const command = parseChatCommand(text);
  if (command) {
    await sendChatCommand(chat, text, command, attachments);
    return;
  }
  if (attachments.some((attachment) =>
    attachment.file.name.toLowerCase().endsWith(".patchwork.json") &&
    attachment.file.size > MAX_TEXT_ATTACHMENT_BYTES
  )) {
    showToast("Bundles over 200 KB can only be sent with /plugin install.", true);
    return;
  }
  const displayText = text || `Please review ${attachments.length === 1 ? "the attached file" : "the attached files"}.`;
  if (chat.projectMode) {
    await sendProjectMessage(chat, displayText, attachments);
    return;
  }
  const plugin = pluginHost.getActiveChatPlugin();
  const javascriptHandler = Boolean(plugin && plugin.handler === "javascript");
  if (!javascriptHandler && (!state.provider || !state.provider.isReady())) {
    showToast("Set up chat in Plugins before sending.", true);
    setView("plugins");
    return;
  }
  const attachmentMetadata = attachments.map(({ file, mimeType }) => ({
    name: file.name,
    mimeType,
    size: file.size
  }));
  const existingContext = copyContext(state.history);
  chat.messages.push({ role: "user", text: displayText, usage: "", error: false, attachments: attachmentMetadata });
  if (chat.title === "New chat") {
    const cleanTitle = (text || attachments[0].file.name).replace(/\s+/g, " ").trim();
    chat.title = cleanTitle.length > CHAT_TITLE_LIMIT
      ? `${cleanTitle.slice(0, CHAT_TITLE_LIMIT - 3)}...`
      : cleanTitle;
  }
  chat.updatedAt = Date.now();
  renderChatHistory();
  persistChats();
  createMessage("user", displayText, { attachments: attachmentMetadata });
  elements.chatInput.value = "";
  elements.chatInput.style.height = "auto";
  state.busy = true;
  updateProvider(state.provider);
  elements.sendButton.textContent = "Sending...";
  const pending = createMessage("assistant", "Getting a reply...");
  pending.message.setAttribute("aria-busy", "true");
  try {
    const history = existingContext.slice(-(MAX_CONTEXT_MESSAGES - 1));
    if (history[0] && history[0].role !== "user") history.shift();
    const prepared = await prepareUserParts(displayText, attachments);
    history.push({ role: "user", parts: prepared.parts });
    let finalResponse;
    if (javascriptHandler) {
      const pluginResponse = await pluginHost.handleChatMessage(plugin.id, {
        text: displayText,
        attachments: prepared.attachments
      });
      finalResponse = { text: pluginResponse.text, usage: "" };
    } else {
      finalResponse = await pluginHost.send(history, plugin ? plugin.id : "");
    }
    if (!finalResponse || typeof finalResponse.text !== "string" || !finalResponse.text.trim()) {
      throw new Error(`${plugin ? plugin.name : "The plugin"} didn't return a reply.`);
    }
    pending.content.textContent = finalResponse.text;
    if (finalResponse.usage) {
      const metadata = document.createElement("p");
      metadata.className = "message-meta";
      metadata.textContent = finalResponse.usage;
      pending.message.append(metadata);
    }
    pending.message.removeAttribute("aria-busy");
    chat.messages.push({ role: "assistant", text: finalResponse.text, usage: finalResponse.usage || "", error: false, attachments: [] });
    state.history = history.concat({ role: "model", parts: [{ text: finalResponse.text }] });
    if (state.history.length > MAX_CONTEXT_MESSAGES) {
      state.history.splice(0, state.history.length - MAX_CONTEXT_MESSAGES);
    }
    if (state.history[0] && state.history[0].role !== "user") state.history.shift();
    chat.context = copyContext(state.history);
    chat.updatedAt = Date.now();
    state.pendingAttachments = [];
    renderAttachmentPreview();
    renderChatHistory();
    persistChats();
  } catch (error) {
    if (pending.message.isConnected) {
      pending.content.textContent = error.message;
      pending.content.classList.add("message-error");
      pending.message.removeAttribute("aria-busy");
      chat.messages.push({ role: "assistant", text: error.message, usage: "", error: true });
      chat.updatedAt = Date.now();
      renderChatHistory();
      persistChats();
      showToast(error.message, true);
    }
  } finally {
    state.busy = false;
    elements.sendButton.textContent = "Send";
    updateProvider(state.provider);
    const queued = state.queuedPluginMessages.shift();
    if (queued) window.setTimeout(() => sendMessage(queued), 0);
  }
}

async function sendProjectMessage(chat, displayText, attachments) {
  const projectMode = pluginHost.getProjectMode();
  if (!projectMode) {
    showToast("Enable the built-in Project Mode plugin in Plugins first.", true);
    setView("plugins");
    return;
  }
  if (state.projectStarting.has(chat.id) || projectMode.isRunning(chat.id)) {
    showToast("A Project Mode run is already active in this conversation.", true);
    return;
  }
  const reason = projectMode.getStartReason(chat.id);
  if (reason) {
    showToast(reason, true);
    state.projectExplorerOpen = true;
    renderProjectModeUI();
    return;
  }

  state.projectStarting.add(chat.id);
  updateProvider(state.provider);
  let prepared;
  try {
    prepared = await prepareUserParts(displayText, attachments);
  } catch (error) {
    showToast(`Project Mode couldn't prepare the request: ${error.message}`, true);
    state.projectStarting.delete(chat.id);
    updateProvider(state.provider);
    return;
  }
  const attachmentMetadata = attachments.map(({ file, mimeType }) => ({
    name: file.name,
    mimeType,
    size: file.size
  }));
  chat.messages.push({
    role: "user",
    text: displayText,
    usage: "",
    error: false,
    attachments: attachmentMetadata
  });
  if (chat.title === "New chat") {
    const cleanTitle = displayText.replace(/\s+/g, " ").trim();
    chat.title = cleanTitle.length > CHAT_TITLE_LIMIT
      ? `${cleanTitle.slice(0, CHAT_TITLE_LIMIT - 3)}...`
      : cleanTitle;
  }
  chat.updatedAt = Date.now();
  createMessage("user", displayText, { attachments: attachmentMetadata });
  const responseRecord = {
    role: "assistant",
    text: "Project Mode is preparing the work plan...",
    usage: "",
    error: false,
    attachments: []
  };
  chat.messages.push(responseRecord);
  const pending = createMessage("assistant", responseRecord.text);
  pending.message.setAttribute("aria-busy", "true");
  elements.chatInput.value = "";
  elements.chatInput.style.height = "auto";
  state.pendingAttachments = [];
  renderAttachmentPreview();
  renderChatHistory();
  persistChats();
  renderProjectModeUI();

  state.projectStarting.delete(chat.id);
  const projectRun = projectMode.run({
    conversationId: chat.id,
    prompt: displayText,
    attachments: prepared.parts,
    onStatus: handleProjectUpdate
  });
  renderProjectModeUI();
  projectRun.then(async (result) => {
    responseRecord.text = result.text;
    responseRecord.usage = `Project Mode · ${result.project.methodology || "adaptive workflow"} · ${result.project.files.length} files`;
    responseRecord.error = result.project.status === "failed";
    if (pending.message.isConnected) {
      pending.content.textContent = responseRecord.text;
      pending.message.removeAttribute("aria-busy");
      if (responseRecord.error) pending.content.classList.add("message-error");
      if (responseRecord.usage) {
        const metadata = document.createElement("p");
        metadata.className = "message-meta";
        metadata.textContent = responseRecord.usage;
        pending.message.append(metadata);
      }
    }
    chat.context = copyContext(chat.context.concat(
      { role: "user", parts: [{ text: displayText }] },
      { role: "model", parts: [{ text: responseRecord.text }] }
    ));
    if (currentChat() && currentChat().id === chat.id) state.history = copyContext(chat.context);
    chat.updatedAt = Date.now();
    renderChatHistory();
    persistChats();
    refreshProjectModeUI().catch((stateError) => showToast(`Project Mode state couldn't be refreshed: ${stateError.message}`, true));
  }).catch((error) => {
    responseRecord.text = error.message;
    responseRecord.error = true;
    if (pending.message.isConnected) {
      pending.content.textContent = error.message;
      pending.content.classList.add("message-error");
      pending.message.removeAttribute("aria-busy");
    }
    chat.updatedAt = Date.now();
    renderChatHistory();
    persistChats();
    refreshProjectModeUI().catch((stateError) => showToast(`Project Mode state couldn't be refreshed: ${stateError.message}`, true));
    showToast(error.message, true);
  }).finally(() => {
    state.projectStarting.delete(chat.id);
    if (currentChat() && currentChat().id === chat.id) updateProvider(state.provider);
  });
}

const pluginHost = createPluginHost({
  elements: {
    extensions: elements.pluginExtensions,
    list: elements.installedPlugins,
    count: elements.pluginCount,
    search: elements.pluginSearch,
    tagFilter: elements.pluginTagFilter,
    manager: elements.pluginManager,
    backToList: elements.pluginBackToList,
    details: elements.selectedPluginDetails,
    message: elements.pluginMessage,
    panels: elements.pluginPanels,
    bundleSettings: elements.pluginBundleSettings,
    runtimeFrames: elements.runtimeFrames
  },
  sendMessage,
  notify: (message) => showToast(message, false),
  askAssistant: async (pluginId, prompt, attachments) => {
    if (!state.provider || !state.provider.isReady()) {
      throw new Error("Set up a ready chat model before this plugin asks the assistant.");
    }
    const isPluginStudio = pluginId === "patchwork-plugin-studio";
    const history = isPluginStudio
      ? []
      : copyContext(state.history).slice(-(MAX_CONTEXT_MESSAGES - 1));
    if (history[0] && history[0].role !== "user") history.shift();
    history.push({
      role: "user",
      parts: prepareBridgeParts(prompt, attachments || [], isPluginStudio ? 32000 : 8000)
    });
    const response = await pluginHost.send(history, pluginId);
    return response.text;
  },
  canAskAssistant: () => Boolean(state.provider && state.provider.isReady()),
  clearConversation,
  updateWelcome,
  onProviderChange: updateProvider,
  onProjectUpdate: handleProjectUpdate,
  onPluginsChange: () => {
    syncActiveChatPlugin();
    updateProvider(state.provider);
    refreshProjectModeUI().catch((error) => showToast(`Project Mode state couldn't be loaded: ${error.message}`, true));
  }
});

function bindEvents() {
  window.addEventListener("resize", () => renderProjectModeUI(), { passive: true });
  const importFiles = async (input) => {
    try {
      await pluginHost.handleFiles(input.files);
    } catch (error) {
      elements.pluginMessage.textContent = `Plugin upload failed: ${error.message}`;
      elements.pluginMessage.classList.add("is-error");
    } finally {
      input.value = "";
    }
  };
  const syncPageVisibility = () => {
    document.body.classList.toggle("page-hidden", document.hidden);
  };
  syncPageVisibility();
  document.addEventListener("visibilitychange", syncPageVisibility);

  elements.sidebarToggle.addEventListener("click", toggleSidebar);
  elements.navButtons.forEach((button) => {
    button.addEventListener("click", () => setView(button.dataset.view));
  });
  elements.newChatButton.addEventListener("click", createNewChat);
  elements.mobileNewChatButton.addEventListener("click", createNewChat);
  [elements.chatHistory, elements.mobileChatHistory].forEach((select) => {
    select.addEventListener("change", () => openChat(select.value));
  });
  elements.confirmedModel.addEventListener("change", () => {
    const modelKey = elements.confirmedModel.value;
    if (!modelKey || !state.provider) return;
    if (typeof state.provider.selectConfirmedModel !== "function" ||
      !state.provider.selectConfirmedModel(modelKey)) {
      renderConfirmedModels();
      showToast("Choose a model that has passed a test.", true);
    }
  });
  elements.chatHelpTrigger.addEventListener("click", () => {
    renderChatHelp();
    elements.chatHelpDialog.showModal();
  });
  elements.chatHelpClose.addEventListener("click", () => {
    elements.chatHelpDialog.close();
  });
  elements.chatHelpDialog.addEventListener("click", (event) => {
    if (event.target === elements.chatHelpDialog) elements.chatHelpDialog.close();
  });
  elements.chatHelpDialog.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !elements.chatHelpDialog.open) return;
    event.preventDefault();
    elements.chatHelpDialog.close();
  });
  elements.chatForm.addEventListener("submit", (event) => {
    event.preventDefault();
    sendMessage(elements.chatInput.value);
  });
  elements.projectModeToggle.addEventListener("click", () => {
    const chat = currentChat();
    const result = setProjectModeForChat(chat, !chat?.projectMode);
    if (!result.ok) showToast(result.message, true);
  });
  elements.projectExplorerToggle.addEventListener("click", () => {
    state.projectExplorerOpen = !state.projectExplorerOpen;
    renderProjectModeUI();
  });
  elements.projectExplorerClose.addEventListener("click", () => {
    state.projectExplorerOpen = false;
    renderProjectModeUI();
  });
  const chooseProjectFolder = async () => {
    const chat = currentChat();
    const projectMode = pluginHost.getProjectMode();
    if (!chat || !projectMode) return;
    try {
      await projectMode.connectFolder(chat.id);
      await refreshProjectModeUI();
      showToast("Project folder connected. Files are limited to that folder.", false);
    } catch (error) {
      if (error.name === "AbortError") {
        elements.projectExplorerMessage.textContent = "Folder selection was cancelled.";
        return;
      }
      showToast(error.message, true);
    }
  };
  elements.projectFolderButton.addEventListener("click", chooseProjectFolder);
  elements.projectConnectButton.addEventListener("click", chooseProjectFolder);
  elements.projectReconnectButton.addEventListener("click", async () => {
    const chat = currentChat();
    const projectMode = pluginHost.getProjectMode();
    if (!chat || !projectMode) return;
    try {
      await projectMode.reconnectFolder(chat.id);
      await refreshProjectModeUI();
      showToast("Project folder access restored.", false);
    } catch (error) {
      showToast(error.message, true);
    }
  });
  elements.projectDisconnectButton.addEventListener("click", async () => {
    const chat = currentChat();
    const projectMode = pluginHost.getProjectMode();
    if (!chat || !projectMode || !window.confirm("Disconnect this folder from the conversation? No project files will be deleted.")) return;
    try {
      await projectMode.disconnectFolder(chat.id);
      state.projectExplorerOpen = false;
      await refreshProjectModeUI();
      showToast("Project folder disconnected. Its files were left unchanged.", false);
    } catch (error) {
      showToast(error.message, true);
    }
  });
  elements.projectStopButton.addEventListener("click", () => {
    const chat = currentChat();
    const projectMode = pluginHost.getProjectMode();
    if (chat && projectMode && projectMode.stop(chat.id)) {
      elements.projectStatusDetail.textContent = "Stopping after the current provider request...";
    }
  });
  elements.chatPluginTrigger.addEventListener("click", (event) => {
    event.stopPropagation();
    state.pluginMenuOpen = !state.pluginMenuOpen;
    renderChatPluginMenu();
    if (state.pluginMenuOpen) {
      const selected = elements.chatPluginOptions.querySelector('[aria-selected="true"]');
      if (selected) selected.focus();
    }
  });
  elements.chatPluginCreateWithModel.addEventListener("click", () => preparePluginCommand("create"));
  elements.chatPluginCreatePrompt.addEventListener("click", () => preparePluginCommand("prompt"));
  elements.chatPluginMenu.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      state.pluginMenuOpen = false;
      renderChatPluginMenu();
      elements.chatPluginTrigger.focus();
    }
  });
  document.addEventListener("click", (event) => {
    if (!state.pluginMenuOpen || elements.chatPluginMenu.contains(event.target) ||
      elements.chatPluginTrigger.contains(event.target)) return;
    state.pluginMenuOpen = false;
    renderChatPluginMenu();
  });
  elements.attachFileButton.addEventListener("click", () => elements.chatFiles.click());
  elements.chatFiles.addEventListener("change", () => {
    addAttachments(elements.chatFiles.files);
    elements.chatFiles.value = "";
  });
  elements.chatInput.addEventListener("input", () => {
    resizeChatInput();
  });
  elements.pluginFiles.addEventListener("change", () => importFiles(elements.pluginFiles));
  elements.pluginFolderFiles.addEventListener("change", () => importFiles(elements.pluginFolderFiles));
}

async function startApp() {
  loadChats();
  bindEvents();
  await pluginHost.start();
  syncActiveChatPlugin();
  try {
    await refreshProjectModeUI();
  } catch (error) {
    showToast(`Project Mode storage couldn't be loaded: ${error.message}`, true);
  }
  updateProvider(pluginHost.getProvider());
  if ("serviceWorker" in navigator &&
    (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
    navigator.serviceWorker.register("./sw.js").catch((error) => {
      showToast(`Offline app shell could not be registered: ${error.message}`, true);
    });
  }
}

startApp().catch((error) => {
  showToast(`The app could not start: ${error.message}`, true);
});
