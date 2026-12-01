import { createOpenAIService, mountProvider } from "../provider-host.js";

const service = createOpenAIService({
  id: "vercel-ai-gateway",
  name: "Vercel AI Gateway",
  modelsUrl: () => "https://ai-gateway.vercel.sh/v1/models",
  chatUrl: () => "https://ai-gateway.vercel.sh/v1/chat/completions",
  normalizeModel(model) {
    const name = model.id || model.name;
    const lower = String(name || "").toLowerCase();
    const other = /embed|rerank/.test(lower);
    const image = !other && /image|dall-e|cogview|stable-diffusion|flux/.test(lower);
    const audio = /audio|transcri|tts|whisper|asr/.test(lower);
    const vision = /vision|llava|pixtral/.test(lower);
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
