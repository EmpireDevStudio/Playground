import { createOpenAIService, mountProvider } from "../provider-host.js";

const service = createOpenAIService({
  id: "cerebras",
  name: "Cerebras",
  modelsUrl: () => "https://api.cerebras.ai/v1/models",
  chatUrl: () => "https://api.cerebras.ai/v1/chat/completions",
  normalizeModel(model) {
    const name = model.id || model.name;
    const lower = String(name || "").toLowerCase();
    const other = /embed|rerank|moderation/.test(lower);
    const image = !other && /image|cogview|stable-diffusion|flux/.test(lower);
    const audio = /audio|whisper|speech|transcri|tts/.test(lower);
    const vision = /vision|pixtral/.test(lower);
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
