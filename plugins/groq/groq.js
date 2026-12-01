import { createOpenAIService, mountProvider } from "../provider-host.js";

const service = createOpenAIService({
  id: "groq",
  name: "GroqCloud",
  modelsUrl: () => "https://api.groq.com/openai/v1/models",
  chatUrl: () => "https://api.groq.com/openai/v1/chat/completions",
  normalizeModel(model) {
    const name = model.id || model.name;
    const lower = String(name || "").toLowerCase();
    const audio = /whisper|speech|transcri|tts|asr/.test(lower);
    const image = /image-generation|dall-e|cogview|stable-diffusion/.test(lower);
    const other = /embed|rerank|moderation/.test(lower);
    const vision = /vision|llava|pixtral/.test(lower);
    return {
      name,
      displayName: name,
      category: image ? "Image generation" : audio ? "Audio" : vision ? "Text and vision" : other ? "Embeddings and other" : "Text generation",
      chatSupported: !audio && !image && !other,
      contextWindow: model.context_window,
      maxOutputTokens: model.max_completion_tokens,
      providerDetails: model.owned_by ? `Provider: ${model.owned_by}` : "",
      details: model.active === false ? "Provider catalog marks this model inactive." : ""
    };
  }
});

export function mount(context) {
  return mountProvider(context, service);
}
