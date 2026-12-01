import { mountProvider } from "../provider-host.js";

function cohereMessages(history, instructions) {
  const messages = [];
  if (instructions) messages.push({ role: "system", content: instructions });
  (history || []).forEach((entry) => {
    const role = entry.role === "model" ? "assistant" : entry.role;
    if (role !== "user" && role !== "assistant" && role !== "system") return;
    if ((entry.parts || []).some((part) => part.inlineData)) {
      throw new Error("Cohere chat currently sends text only. Remove the image or PDF attachment and try again.");
    }
    const content = (entry.parts || []).map((part) => part.text || "").join("");
    if (content) messages.push({ role, content });
  });
  return messages;
}

const service = {
  id: "cohere",
  name: "Cohere",
  buildModelsRequest({ key }) {
    return {
      url: "https://api.cohere.com/v1/models?endpoint=chat&page_size=1000",
      headers: { Authorization: `Bearer ${key}` },
      secret: key
    };
  },
  parseModels(data) {
    if (!data || !Array.isArray(data.models)) {
      throw new Error("Cohere returned an invalid chat-model list.");
    }
    return data.models;
  },
  normalizeModel(model) {
    const name = model.name || model.id;
    return {
      name,
      displayName: name,
      category: "Text generation",
      chatSupported: true,
      contextWindow: model.context_length || model.context_window,
      maxOutputTokens: model.max_output_tokens,
      providerDetails: Array.isArray(model.endpoints) && model.endpoints.length
        ? `Endpoints: ${model.endpoints.join(", ")}`
        : "",
      details: model.description || ""
    };
  },
  buildChatRequest({ key, model, history, instructions, maxTokens }) {
    return {
      url: "https://api.cohere.com/v2/chat",
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json"
      },
      body: {
        model,
        messages: cohereMessages(history, instructions),
        max_tokens: maxTokens
      },
      secret: key
    };
  },
  parseChatReply(data) {
    const content = data && data.message && data.message.content;
    if (typeof content === "string") return content.trim();
    if (Array.isArray(content)) {
      return content.map((part) => part && typeof part.text === "string" ? part.text : "").join("").trim();
    }
    return "";
  }
};

export function mount(context) {
  return mountProvider(context, service);
}
