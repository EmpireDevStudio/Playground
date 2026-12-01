import { createOpenAIService, mountProvider } from "../provider-host.js";

const service = createOpenAIService({
  id: "openrouter",
  name: "OpenRouter",
  modelsUrl: () => "https://openrouter.ai/api/v1/models",
  chatUrl: () => "https://openrouter.ai/api/v1/chat/completions",
  headers: {
    "HTTP-Referer": window.location.origin,
    "X-Title": "Patchwork"
  },
  normalizeModel(model) {
    const name = model.id || model.name;
    const outputs = model.architecture && model.architecture.output_modalities || [];
    const inputs = model.architecture && model.architecture.input_modalities || [];
    const isChat = outputs.includes("text") && !/embed|rerank|moderation/i.test(name || "");
    const category = outputs.includes("image") ? "Image generation" :
      outputs.includes("audio") ? "Audio" :
        outputs.includes("text") ? (inputs.includes("image") ? "Text and vision" : "Text generation") :
          "Other";
    const pricing = model.pricing
      ? `Pricing per token: input ${model.pricing.prompt || "not listed"} · output ${model.pricing.completion || "not listed"}`
      : "";
    return {
      name,
      displayName: name,
      category,
      chatSupported: isChat,
      contextWindow: model.context_length,
      maxOutputTokens: model.top_provider && model.top_provider.max_completion_tokens,
      providerDetails: model.top_provider && model.top_provider.name ? `Route: ${model.top_provider.name}` : "",
      details: [model.description || "", pricing].filter(Boolean).join(" · ")
    };
  }
});

export function mount(context) {
  return mountProvider(context, service);
}
