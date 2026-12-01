import { createOpenAIService, mountProvider } from "../provider-host.js";

const service = createOpenAIService({
  id: "zai",
  name: "Z.ai (GLM)",
  modelsUrl: () => "https://api.z.ai/api/paas/v4/models",
  chatUrl: () => "https://api.z.ai/api/paas/v4/chat/completions",
  normalizeModel(model) {
    const name = model.id || model.name;
    const lower = String(name || "").toLowerCase();
    const other = /embed|rerank/.test(lower);
    const image = !other && /cogview|image/.test(lower);
    const audio = /audio|tts|transcri|asr/.test(lower);
    const vision = /vision|glm-4v/.test(lower);
    return {
      name,
      displayName: name,
      category: other ? "Embeddings and other" : image ? "Image generation" : audio ? "Audio" : vision ? "Text and vision" : "Text generation",
      chatSupported: !image && !audio && !other,
      contextWindow: model.context_length || model.context_window,
      maxOutputTokens: model.max_output_tokens,
      providerDetails: model.owned_by ? `Provider: ${model.owned_by}` : "",
      details: model.description || ""
    };
  }
});

export function mount(context) {
  return mountProvider(context, service);
}
