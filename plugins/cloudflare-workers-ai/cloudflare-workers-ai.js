import { mountProvider } from "../provider-host.js";

function modelPath(name) {
  return String(name).split("/").map((part) => encodeURIComponent(part)).join("/");
}

function messagesFor(history, instructions) {
  const messages = [];
  if (instructions) messages.push({ role: "system", content: instructions });
  (history || []).forEach((entry) => {
    const role = entry.role === "model" ? "assistant" : entry.role;
    if (role !== "user" && role !== "assistant" && role !== "system") return;
    if ((entry.parts || []).some((part) => part.inlineData)) {
      throw new Error("Cloudflare Workers AI chat currently sends text only. Remove the image or PDF attachment and try again.");
    }
    const text = (entry.parts || []).map((part) => part.text || "").join("");
    if (text) messages.push({ role, content: text });
  });
  return messages;
}

const service = {
  id: "cloudflare-workers-ai",
  name: "Cloudflare Workers AI",
  fields: [{
    name: "accountId",
    label: "Cloudflare account ID",
    placeholder: "Copy the account ID from Workers AI in your dashboard"
  }],
  requiredFields: ["accountId"],
  buildModelsRequest({ key, fields }) {
    return {
      url: `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(fields.accountId)}/ai/models`,
      headers: { Authorization: `Bearer ${key}` },
      secret: key
    };
  },
  parseModels(data) {
    if (data && data.success === false) {
      const message = Array.isArray(data.errors)
        ? data.errors.map((error) => error && error.message).filter(Boolean).join("; ")
        : "";
      throw new Error(message || "Cloudflare couldn't load models for this account.");
    }
    if (!data || !Array.isArray(data.result)) {
      throw new Error("Cloudflare returned an invalid model list for this account.");
    }
    return data.result;
  },
  normalizeModel(model) {
    const name = model.name || model.id;
    const task = model.task && (model.task.name || model.task);
    const taskName = typeof task === "string" ? task : "";
    const isTextGeneration = /text generation|chat/i.test(taskName);
    return {
      name,
      displayName: model.display_name || name,
      category: taskName || "Other",
      chatSupported: isTextGeneration,
      contextWindow: model.properties && model.properties.context_length,
      maxOutputTokens: model.properties && model.properties.max_output_tokens,
      providerDetails: model.source ? `Source: ${model.source}` : "",
      details: model.description || ""
    };
  },
  buildChatRequest({ key, fields, model, history, instructions, maxTokens }) {
    return {
      url: `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(fields.accountId)}/ai/run/${modelPath(model)}`,
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json"
      },
      body: {
        messages: messagesFor(history, instructions),
        max_tokens: maxTokens
      },
      secret: key
    };
  },
  parseChatReply(data) {
    const result = data && data.result;
    if (typeof result === "string") return result.trim();
    if (result && typeof result.response === "string") return result.response.trim();
    const content = result && result.choices && result.choices[0] &&
      result.choices[0].message && result.choices[0].message.content;
    return typeof content === "string" ? content.trim() : "";
  }
};

export function mount(context) {
  return mountProvider(context, service);
}
