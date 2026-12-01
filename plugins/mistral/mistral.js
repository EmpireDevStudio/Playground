import { createOpenAIService, mountProvider } from "../provider-host.js";

const service = createOpenAIService({
  id: "mistral",
  name: "Mistral AI",
  modelsUrl: () => "https://api.mistral.ai/v1/models",
  chatUrl: () => "https://api.mistral.ai/v1/chat/completions",
  parseModels(data) {
    if (Array.isArray(data)) return data;
    if (data && Array.isArray(data.data)) return data.data;
    if (data && Array.isArray(data.models)) return data.models;
    throw new Error("Mistral returned an invalid model list.");
  },
  normalizeModel(model) {
    const name = model.id || model.name;
    const capabilities = model.capabilities || {};
    const isChat = capabilities.completion_chat !== false && !/embed|rerank|ocr|transcri|tts/i.test(name || "");
    return {
      name,
      displayName: name,
      category: capabilities.vision ? "Text and vision" : isChat ? "Text generation" : "Embeddings and other",
      chatSupported: isChat,
      contextWindow: model.max_context_length || model.context_length,
      maxOutputTokens: model.max_output_tokens,
      providerDetails: model.owned_by ? `Provider: ${model.owned_by}` : "",
      details: model.description || ""
    };
  }
});

export function mount(context) {
  return mountProvider(context, service);
}
