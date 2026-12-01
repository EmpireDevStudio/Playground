import {
  MAX_FILE_BYTES as MAX_API_KEY_CSV_FILE_BYTES,
  parseKeyCSV,
  readFile as readCSVFile
} from "./api-key-csv-organizer/api-key-csv-organizer.js";

const TEST_PROMPT = "Reply with the single word OK.";
const MAX_MODELS = 5000;
const MAX_KEYS = 20;
const DEFAULT_BENCHMARKS_PER_MINUTE = 4;
const MAX_SAFE_BENCHMARKS_PER_MINUTE = 10;
const BENCHMARK_WINDOW_MS = 60000;
const DEFAULT_BENCHMARK_INTERVAL_MS = 15100;
const MODEL_PAGE_SIZE = 100;
let requestQueue = Promise.resolve();
const benchmarkStarts = new Map();
const benchmarkRates = new Map();
const benchmarkBackoffs = new Map();
const providerRequestStarts = new Map();

const MODEL_CATEGORY_ORDER = [
  "Text generation",
  "Image generation",
  "Coding",
  "Reasoning and decision-making",
  "Text and vision",
  "Audio",
  "Embeddings and other",
  "Other"
];

const BENCHMARK_OUTPUT_LIMITS = [32, 128, 512];

export function prepareProviderKeyImports(existingKeys, records, service, maximum = MAX_KEYS) {
  if (!Array.isArray(records)) throw new TypeError("Imported API keys must be a list.");
  const known = new Set(existingKeys.map((key) => key.secret));
  const requiredFields = new Set(service.requiredFields || []);
  const accepted = [];
  const results = records.map((record, index) => {
    const secret = record && typeof record.key === "string" ? record.key.trim() : "";
    const fields = {};
    for (const field of service.fields || []) {
      fields[field.name] = record && record.fields && typeof record.fields[field.name] === "string"
        ? record.fields[field.name].trim()
        : "";
    }

    if (!secret) return { index, status: "invalid" };
    if (known.has(secret)) return { index, status: "duplicate" };
    if ([...requiredFields].some((name) => !fields[name])) {
      return { index, status: "missing-fields" };
    }
    if (existingKeys.length + accepted.length >= maximum) return { index, status: "limit" };

    known.add(secret);
    accepted.push({ index, secret, fields });
    return { index, status: "added" };
  });
  return { accepted, results };
}

export function getBenchmarkOutputLimit(retryCount, modelLimit) {
  const index = Number.isFinite(retryCount)
    ? Math.max(0, Math.min(BENCHMARK_OUTPUT_LIMITS.length - 1, Math.floor(retryCount)))
    : 0;
  const limit = BENCHMARK_OUTPUT_LIMITS[index];
  return Number.isFinite(modelLimit) && modelLimit > 0
    ? Math.min(limit, Math.floor(modelLimit))
    : limit;
}

export function isTruncatedProviderReply(data) {
  const finishReasons = [
    data && data.finish_reason,
    data && data.finishReason,
    data && data.message && data.message.finish_reason,
    data && data.message && data.message.finishReason,
    data && data.choices && data.choices[0] && data.choices[0].finish_reason,
    data && data.choices && data.choices[0] && data.choices[0].finishReason,
    data && data.result && data.result.finish_reason,
    data && data.result && data.result.finishReason,
    data && data.result && data.result.choices && data.result.choices[0] &&
      data.result.choices[0].finish_reason,
    data && data.result && data.result.choices && data.result.choices[0] &&
      data.result.choices[0].finishReason
  ];
  return finishReasons.some((reason) =>
    typeof reason === "string" && /^(?:length|max_tokens|max_tokens_hit)$/i.test(reason.trim()));
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function abortError() {
  const error = new Error("The request was cancelled.");
  error.code = "REQUEST_CANCELLED";
  return error;
}

function isCancelled(options) {
  return Boolean((options.signal && options.signal.aborted) ||
    (options.shouldCancel && options.shouldCancel()));
}

function cancellationError(options) {
  return options.onCancel ? options.onCancel() : abortError();
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(abortError());
      return;
    }
    const timer = window.setTimeout(done, ms);
    function done() {
      if (signal) signal.removeEventListener("abort", cancel);
      resolve();
    }
    function cancel() {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      reject(abortError());
    }
    if (signal) signal.addEventListener("abort", cancel, { once: true });
  });
}

function benchmarkKeyFor(options) {
  return options.benchmarkKey || options.providerId || "default";
}

function safeBenchmarkRate(rate) {
  if (!Number.isFinite(rate) || rate <= 0) return DEFAULT_BENCHMARKS_PER_MINUTE;
  return Math.max(1, Math.min(MAX_SAFE_BENCHMARKS_PER_MINUTE, Math.floor(rate / 2)));
}

export function getSafeBenchmarkRate(rate) {
  return safeBenchmarkRate(rate);
}

export function getConfirmedModelsAcrossKeys(keys, activeKeyId, isConfirmed, toModel) {
  const orderedKeys = [...keys].sort((a, b) =>
    Number(b.id === activeKeyId) - Number(a.id === activeKeyId));
  const seen = new Set();
  const confirmed = [];
  for (const key of orderedKeys) {
    for (const model of key.models || []) {
      if (!model || typeof model.name !== "string" || seen.has(model.name) || !isConfirmed(model)) continue;
      seen.add(model.name);
      confirmed.push({ ...toModel(model), keyId: key.id });
    }
  }
  return confirmed;
}

export function isInconclusiveProviderError(error) {
  return Boolean(error && (
    error.status === 429 || error.status >= 500 ||
    ["NETWORK_ERROR", "REQUEST_TIMEOUT", "INVALID_JSON"].includes(error.code)
  ));
}

export function shouldStopBenchmark(error) {
  return Boolean(error && (
    error.status >= 500 ||
    ["NETWORK_ERROR", "REQUEST_TIMEOUT", "INVALID_JSON"].includes(error.code)
  ));
}

async function waitForBenchmarkSlot(options) {
  const key = benchmarkKeyFor(options);
  while (true) {
    if (isCancelled(options)) throw cancellationError(options);
    const now = Date.now();
    const starts = benchmarkStarts.get(key) || [];
    while (starts.length && now - starts[0] >= BENCHMARK_WINDOW_MS) {
      starts.shift();
    }
    const rate = safeBenchmarkRate(benchmarkRates.get(key));
    const interval = benchmarkRates.has(key)
      ? Math.ceil(BENCHMARK_WINDOW_MS / rate)
      : DEFAULT_BENCHMARK_INTERVAL_MS;
    const previous = starts[starts.length - 1];
    const intervalWait = previous === undefined ? 0 : previous + interval - now;
    const windowWait = starts.length < rate
      ? 0
      : starts[0] + BENCHMARK_WINDOW_MS - now;
    const backoffWait = Math.max(0, (benchmarkBackoffs.get(key) || 0) - now);
    const waitMs = Math.ceil(Math.max(intervalWait, windowWait, backoffWait));
    if (waitMs <= 0) {
      starts.push(now);
      benchmarkStarts.set(key, starts);
      return;
    }
    if (options.onWait) options.onWait(Math.ceil(waitMs / 1000), rate);
    await sleep(Math.min(waitMs, 1000), options.signal);
  }
}

function scheduleRequest(run, options) {
  const request = requestQueue.then(async () => {
    if (isCancelled(options)) throw cancellationError(options);
    if (options.benchmark) await waitForBenchmarkSlot(options);
    const providerId = options.providerId;
    const lastStartedAt = providerId ? providerRequestStarts.get(providerId) || 0 : 0;
    if (providerId && options.cooldownMs && lastStartedAt + options.cooldownMs > Date.now()) {
      const error = new Error("This provider is still in its Project Mode cooldown.");
      error.code = "SERVICE_COOLDOWN";
      error.retryAt = lastStartedAt + options.cooldownMs;
      throw error;
    }
    if (providerId) providerRequestStarts.set(providerId, Date.now());
    try {
      if (options.onStart) options.onStart(performance.now());
      return await run();
    } catch (error) {
      if (options.benchmark && error && error.status === 429) {
        const key = benchmarkKeyFor(options);
        const retryAt = Number.isFinite(error.retryAt) ? error.retryAt : Date.now() + BENCHMARK_WINDOW_MS;
        benchmarkBackoffs.set(key, Math.max(retryAt, Date.now() + 1000));
      }
      throw error;
    }
  });
  requestQueue = request.catch(() => {});
  return request;
}

export function scheduleProviderRequest(run, options = {}) {
  return scheduleRequest(run, options);
}

export function getProviderLastRequestAt(providerId) {
  return providerRequestStarts.get(providerId) || 0;
}

function errorText(data, fallback) {
  if (!data || typeof data !== "object") return fallback;
  if (typeof data.message === "string") return data.message;
  if (data.error && typeof data.error === "object" && typeof data.error.message === "string") {
    return data.error.message;
  }
  if (typeof data.error === "string") return data.error;
  if (Array.isArray(data.errors) && data.errors[0]) {
    const first = data.errors[0];
    if (typeof first.message === "string") return first.message;
    if (typeof first === "string") return first;
  }
  return fallback;
}

const RATE_LIMIT_HEADERS = [
  "ratelimit-limit",
  "ratelimit-remaining",
  "ratelimit-reset",
  "x-ratelimit-limit-requests",
  "x-ratelimit-remaining-requests",
  "x-ratelimit-reset-requests",
  "x-ratelimit-limit-tokens",
  "x-ratelimit-remaining-tokens",
  "x-ratelimit-reset-tokens",
  "x-ratelimit-limit-input-tokens",
  "x-ratelimit-remaining-input-tokens",
  "x-ratelimit-limit-output-tokens",
  "x-ratelimit-remaining-output-tokens",
  "x-ratelimit-limit",
  "x-ratelimit-remaining",
  "x-ratelimit-reset",
  "retry-after"
];

function firstHeader(headers, names) {
  for (const name of names) {
    const value = headers.get(name);
    if (value) return { name, value: value.trim() };
  }
  return null;
}

function parseLimitValue(value) {
  if (!value) return null;
  const match = String(value).match(/^\s*(\d+)(?:\s*;\s*w=(\d+))?/i);
  if (!match) return null;
  return {
    limit: Number(match[1]),
    windowSeconds: match[2] ? Number(match[2]) : null
  };
}

export function parseRateLimitHeaders(headers, config = {}) {
  const visible = RATE_LIMIT_HEADERS
    .map((name) => {
      const value = headers.get(name);
      return value ? `${name}: ${value}` : "";
    })
    .filter(Boolean);
  const standardLimit = parseLimitValue(headers.get("ratelimit-limit"));
  const configuredLimit = config.limitHeader
    ? parseLimitValue(headers.get(config.limitHeader))
    : null;
  const limitSource = standardLimit
    ? "ratelimit-limit"
    : configuredLimit
      ? config.limitHeader
      : "x-ratelimit-limit-requests";
  const limit = standardLimit || configuredLimit || parseLimitValue(headers.get(limitSource));
  const remainingNames = limitSource === "ratelimit-limit"
    ? ["ratelimit-remaining"]
    : [config.remainingHeader || limitSource.replace(/-limit(?=-|$)/, "-remaining")];
  const remainingHeader = firstHeader(headers, remainingNames);
  const remainingValue = remainingHeader ? Number(remainingHeader.value) : NaN;
  const requestsPerMinute = limit && limit.limit > 0 &&
    config.requestLimitIsPerMinute && limitSource === config.limitHeader
    ? limit.windowSeconds
      ? limit.limit * 60 / limit.windowSeconds
      : limit.limit
    : null;
  const headerSummary = visible.length
    ? `Latest response headers: ${visible.join(" · ")}`
    : "The provider did not expose rate-limit headers on this response.";
  return {
    hasHeaders: visible.length > 0,
    requestLimit: limit ? limit.limit : null,
    windowSeconds: limit ? limit.windowSeconds || (config.windowSeconds || null) : null,
    requestsPerMinute: Number.isFinite(requestsPerMinute) ? requestsPerMinute : null,
    remainingRequests: Number.isFinite(remainingValue) ? remainingValue : null,
    summary: headerSummary
  };
}

export function reportBenchmarkRateLimit(benchmarkKey, requestsPerMinute) {
  if (benchmarkKey && Number.isFinite(requestsPerMinute) && requestsPerMinute > 0) {
    benchmarkRates.set(benchmarkKey, requestsPerMinute);
  }
}

function rateLimitSummary(headers, config) {
  const details = parseRateLimitHeaders(headers, config);
  return {
    ...details,
    text: details.requestsPerMinute
      ? `Provider-reported limit: ${details.requestsPerMinute.toLocaleString()} requests/minute. ${details.summary}`
      : `Exact requests/minute not reported by this response. ${details.summary}`
  };
}

function modelDateTimestamp(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value < 1000000000000 ? value * 1000 : value;
  }
  if (typeof value === "string" && value.trim()) {
    const text = value.trim();
    const numericTimestamp = /^\d{10,13}$/.test(text) ? Number(text) : null;
    const timestamp = numericTimestamp === null ? Date.parse(text) : numericTimestamp < 1000000000000
      ? numericTimestamp * 1000
      : numericTimestamp;
    return Number.isFinite(timestamp) ? timestamp : null;
  }
  return null;
}

export function extractModelReleaseDate(model) {
  if (!model || typeof model !== "object") return "";
  const fields = [
    "releaseDate",
    "release_date",
    "releasedAt",
    "released_at"
  ];
  for (const field of fields) {
    const timestamp = modelDateTimestamp(model[field]);
    if (timestamp !== null) {
      const date = new Date(timestamp);
      if (Number.isFinite(date.getTime())) return date.toISOString();
    }
  }
  return "";
}

export function extractModelCatalogDate(model) {
  if (!model || typeof model !== "object") return "";
  const fields = [
    "createTime",
    "createdAt",
    "created_at",
    "created"
  ];
  for (const field of fields) {
    const timestamp = modelDateTimestamp(model[field]);
    if (timestamp !== null) {
      const date = new Date(timestamp);
      if (Number.isFinite(date.getTime())) return date.toISOString();
    }
  }
  return "";
}

export function normalizeModelCategory(model) {
  const name = String(model && (model.name || model.displayName) || "");
  const category = String(model && model.category || "");
  const combined = `${category} ${name}`.toLowerCase();
  if (/image generation|image output|text-to-image/.test(combined) ||
    /^image\b/.test(category.toLowerCase())) return "Image generation";
  if (/\b(audio|speech|transcri|whisper|tts|asr)\b/.test(combined)) return "Audio";
  if (/\b(embed|embedding|rerank|moderation)\b/.test(combined)) return "Embeddings and other";
  if (/\b(code|coding|coder|codex)\b/.test(combined)) return "Coding";
  if (/\b(reason|reasoning|think|thinking|deepseek-r1|(?:^|[^a-z0-9])o[13](?:[^a-z0-9]|$))\b/.test(combined)) {
    return "Reasoning and decision-making";
  }
  if (/text and vision|vision/.test(combined)) return "Text and vision";
  if (/text generation|chat|language model/.test(category.toLowerCase())) return "Text generation";
  if (category) return category;
  return model && model.chatSupported === false ? "Other" : "Text generation";
}

function modelReleaseTimestamp(model) {
  return modelDateTimestamp(model && model.releaseDate) ??
    modelDateTimestamp(extractModelReleaseDate(model));
}

function modelCatalogTimestamp(model) {
  return modelDateTimestamp(model && model.catalogDate) ??
    modelDateTimestamp(extractModelCatalogDate(model));
}

export function sortModelsByUseAndRelease(models) {
  return [...models].sort((a, b) => {
    const categoryA = normalizeModelCategory(a);
    const categoryB = normalizeModelCategory(b);
    const categoryPositionA = MODEL_CATEGORY_ORDER.indexOf(categoryA);
    const categoryPositionB = MODEL_CATEGORY_ORDER.indexOf(categoryB);
    const categoryOrderA = categoryPositionA < 0 ? MODEL_CATEGORY_ORDER.length : categoryPositionA;
    const categoryOrderB = categoryPositionB < 0 ? MODEL_CATEGORY_ORDER.length : categoryPositionB;
    if (categoryOrderA !== categoryOrderB) return categoryOrderA - categoryOrderB;
    if (categoryA !== categoryB) return categoryA.localeCompare(categoryB);
    const providerOrder = String(a.providerName || "").localeCompare(String(b.providerName || ""));
    if (providerOrder) return providerOrder;
    const releaseA = modelReleaseTimestamp(a);
    const releaseB = modelReleaseTimestamp(b);
    if (releaseA !== null || releaseB !== null) {
      if (releaseA === null) return 1;
      if (releaseB === null) return -1;
      if (releaseA !== releaseB) return releaseB - releaseA;
    } else {
      const catalogA = modelCatalogTimestamp(a);
      const catalogB = modelCatalogTimestamp(b);
      if (catalogA !== null || catalogB !== null) {
        if (catalogA === null) return 1;
        if (catalogB === null) return -1;
        if (catalogA !== catalogB) return catalogB - catalogA;
      }
    }
    return String(a.displayName || a.name).localeCompare(String(b.displayName || b.name));
  });
}

function formatModelReleaseDate(model) {
  const formatter = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
  const release = modelReleaseTimestamp(model);
  if (release !== null) return `Release date: ${formatter.format(release)}`;
  const catalog = modelCatalogTimestamp(model);
  return catalog === null
    ? "Release date not reported"
    : `Catalog date: ${formatter.format(catalog)}; release date not reported`;
}

function formatInputLimit(model) {
  if (Number.isFinite(model.inputTokenLimit)) {
    return `Input limit: ${Number(model.inputTokenLimit).toLocaleString()} tokens`;
  }
  if (Number.isFinite(model.contextWindow)) {
    return `Context window: ${Number(model.contextWindow).toLocaleString()} tokens; separate input cap not reported`;
  }
  return "Input limit not reported";
}

async function requestJSON(service, request, options) {
  return scheduleRequest(async () => {
    if (options.signal && options.signal.aborted) throw abortError();
    const controller = new AbortController();
    let timedOut = false;
    const timeout = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, options.timeoutMs || 45000);
    const cancel = () => controller.abort();
    if (options.signal) options.signal.addEventListener("abort", cancel, { once: true });
    let response;
    let body;
    try {
      response = await fetch(request.url, {
        method: request.method || "GET",
        headers: request.headers || {},
        body: request.body === undefined ? undefined : JSON.stringify(request.body),
        signal: controller.signal,
        cache: "no-store",
        referrerPolicy: "no-referrer"
      });
      body = await response.text();
    } catch (error) {
      if (options.signal && options.signal.aborted) throw abortError();
      const networkError = new Error(timedOut
        ? `${service.name} timed out. Check your connection and try again.`
        : `Couldn't reach ${service.name}. Check your connection and browser access to its API.`);
      networkError.code = timedOut ? "REQUEST_TIMEOUT" : "NETWORK_ERROR";
      throw networkError;
    } finally {
      window.clearTimeout(timeout);
      if (options.signal) options.signal.removeEventListener("abort", cancel);
    }
    if (options.signal && options.signal.aborted) throw abortError();
    if (timedOut) {
      const timeoutError = new Error(`${service.name} timed out. Check your connection and try again.`);
      timeoutError.code = "REQUEST_TIMEOUT";
      throw timeoutError;
    }
    const rateLimit = rateLimitSummary(response.headers, service.rateLimit);
    const benchmarkKey = options.benchmarkKey || options.providerId || service.id || service.name;
    reportBenchmarkRateLimit(benchmarkKey, rateLimit.requestsPerMinute);
    let data;
    try {
      if (!body.trim()) throw new Error("Empty response body.");
      data = JSON.parse(body);
    } catch {
      const message = response.status === 429
        ? `${service.name} is rate-limiting requests (HTTP 429). Wait before retrying.`
        : response.status === 401
          ? `${service.name} rejected this API key (HTTP 401). Check the key and its permissions.`
          : `${service.name} returned an unreadable response (HTTP ${response.status}).`;
      const parseError = new Error(`${message} ${rateLimit.text}`);
      parseError.code = response.status >= 400 ? `HTTP_${response.status}` : "INVALID_JSON";
      parseError.status = response.status;
      parseError.rateLimit = rateLimit.text;
      parseError.rateLimitInfo = rateLimit;
      const retryAfter = response.headers.get("retry-after");
      if (retryAfter) {
        const seconds = Number(retryAfter);
        const retryAt = Number.isFinite(seconds)
          ? Date.now() + Math.max(0, seconds) * 1000
          : Date.parse(retryAfter);
        if (Number.isFinite(retryAt)) parseError.retryAt = retryAt;
      }
      throw parseError;
    }
    if (!response.ok) {
      let message = errorText(data, `${service.name} returned HTTP ${response.status}.`);
      if (request.secret) message = message.replaceAll(request.secret, "[redacted]");
      const requestError = new Error(`${message} ${rateLimit.text}`);
      requestError.code = `HTTP_${response.status}`;
      requestError.status = response.status;
      requestError.rateLimit = rateLimit.text;
      requestError.rateLimitInfo = rateLimit;
      const retryAfter = response.headers.get("retry-after");
      if (retryAfter) {
        const seconds = Number(retryAfter);
        const retryAt = Number.isFinite(seconds)
          ? Date.now() + Math.max(0, seconds) * 1000
          : Date.parse(retryAfter);
        if (Number.isFinite(retryAt)) requestError.retryAt = retryAt;
      }
      throw requestError;
    }
    return {
      data,
      status: response.status,
      rateLimit: rateLimit.text,
      rateLimitInfo: rateLimit,
      headers: response.headers
    };
  }, { ...options, providerId: options.providerId || service.id || service.name });
}

function usageSummary(data) {
  const usage = data && (data.usage || data.usageMetadata || data.meta && data.meta.tokens);
  if (!usage || typeof usage !== "object") return "Token usage was not returned.";
  const input = usage.prompt_tokens ?? usage.input_tokens ?? usage.promptTokenCount;
  const output = usage.completion_tokens ?? usage.output_tokens ?? usage.candidatesTokenCount;
  const total = usage.total_tokens ?? usage.totalTokenCount;
  const details = [];
  if (Number.isFinite(input)) details.push(`${input} input`);
  if (Number.isFinite(output)) details.push(`${output} output`);
  if (Number.isFinite(total)) details.push(`${total} total tokens`);
  return details.length ? details.join(" · ") : "Token usage was not returned.";
}

function modelDetails(model) {
  return [
    formatInputLimit(model),
    formatModelReleaseDate(model),
    model.maxOutputTokens ? `Maximum reply: ${Number(model.maxOutputTokens).toLocaleString()} tokens` : "",
    model.providerDetails || "",
    model.details || ""
  ].filter(Boolean).join(" · ");
}

export function insertSettingsMarkup(root, markup) {
  if (!markup) return;
  const template = document.createElement("template");
  template.innerHTML = markup;
  template.content.querySelectorAll("script, style, iframe, object, embed, form, link, meta, base").forEach((node) => node.remove());
  template.content.querySelectorAll("*").forEach((node) => {
    Array.from(node.attributes).forEach((attribute) => {
      if (/^on/i.test(attribute.name) || /^(src|srcset|action|formaction)$/i.test(attribute.name)) {
        node.removeAttribute(attribute.name);
      }
    });
  });
  root.append(template.content.cloneNode(true));
}

function normalizeModel(raw, service) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const model = service.normalizeModel ? service.normalizeModel(raw) : raw;
  if (!model || typeof model.name !== "string" || !model.name.trim()) return null;
  const properties = raw.properties && typeof raw.properties === "object" ? raw.properties : {};
  const contextWindow = model.contextWindow ?? raw.context_length ?? raw.context_window ??
    raw.contextLength ?? properties.context_length;
  const inputTokenLimit = model.inputTokenLimit ?? raw.inputTokenLimit ?? raw.input_token_limit ??
    raw.max_input_tokens ?? raw.maxInputTokens;
  const outputLimit = model.maxOutputTokens ?? raw.maxOutputTokens ?? raw.max_output_tokens ??
    raw.max_completion_tokens ?? properties.max_output_tokens;
  const toNumber = (value) => value !== null && value !== undefined && value !== "" &&
    Number.isFinite(Number(value)) ? Number(value) : undefined;
  return {
    ...model,
    name: model.name.trim(),
    displayName: model.displayName || model.name,
    category: normalizeModelCategory(model),
    chatSupported: model.chatSupported !== false,
    contextWindow: toNumber(contextWindow),
    inputTokenLimit: toNumber(inputTokenLimit),
    maxOutputTokens: toNumber(outputLimit),
    releaseDate: model.releaseDate || extractModelReleaseDate(raw),
    catalogDate: model.catalogDate || extractModelCatalogDate(raw),
    benchmarkResult: null
  };
}

export function createOpenAIService(config) {
  const normalizeModel = config.normalizeModel || ((model) => {
    const name = model.id || model.name;
    const lower = String(name || "").toLowerCase();
    const nonChat = /embed|rerank|whisper|transcri|speech|tts|image|audio|moderation/.test(lower);
    return {
      name,
      displayName: model.name && model.name !== name ? `${model.name} (${name})` : name,
      category: nonChat
        ? /image|vision|cogview/.test(lower) ? "Image and vision" : /audio|whisper|speech|tts/.test(lower) ? "Audio" : "Embeddings and other"
        : "Text generation",
      chatSupported: !nonChat,
      contextWindow: model.context_length || model.context_window || model.contextLength,
      maxOutputTokens: model.max_completion_tokens || model.max_output_tokens,
      providerDetails: model.owned_by ? `Provider: ${model.owned_by}` : "",
      details: model.description || "",
      pricing: model.pricing || null
    };
  });
  return {
    ...config,
    normalizeModel,
    buildModelsRequest({ key, fields }) {
      return {
        url: config.modelsUrl(fields),
        headers: { Authorization: `Bearer ${key}`, ...(config.headers || {}) },
        secret: key
      };
    },
    parseModels(data) {
      if (config.parseModels) return config.parseModels(data);
      if (Array.isArray(data)) return data;
      if (data && Array.isArray(data.data)) return data.data;
      if (data && Array.isArray(data.models)) return data.models;
      throw new Error(`${config.name} returned an invalid model list.`);
    },
    buildChatRequest({ key, fields, model, history, instructions, maxTokens }) {
      return {
        url: config.chatUrl(fields),
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
          ...(config.headers || {})
        },
        body: {
          model,
          messages: toOpenAIMessages(history, instructions),
          max_tokens: maxTokens,
          stream: false
        },
        secret: key
      };
    },
    parseChatReply(data) {
      const content = data && data.choices && data.choices[0] &&
        data.choices[0].message && data.choices[0].message.content;
      if (typeof content === "string") return content.trim();
      if (Array.isArray(content)) {
        return content.map((part) => typeof part === "string" ? part : part.text || "")
          .join("").trim();
      }
      return "";
    }
  };
}

function toOpenAIMessages(history, instructions) {
  const messages = [];
  if (instructions) messages.push({ role: "system", content: instructions });
  (history || []).forEach((entry) => {
    const role = entry.role === "model" ? "assistant" : entry.role;
    if (role !== "user" && role !== "assistant" && role !== "system") return;
    const parts = Array.isArray(entry.parts) ? entry.parts : [];
    const content = parts.map((part) => {
      if (typeof part.text === "string") return { type: "text", text: part.text };
      if (part.inlineData) {
        if (!part.inlineData.data || !part.inlineData.mimeType ||
          !part.inlineData.mimeType.startsWith("image/")) {
          throw new Error("This provider chat adapter only sends image attachments. Remove the unsupported file and try again.");
        }
        return {
          type: "image_url",
          image_url: {
            url: `data:${part.inlineData.mimeType};base64,${part.inlineData.data}`
          }
        };
      }
      return null;
    }).filter(Boolean);
    if (!content.length) return;
    const plainTextOnly = content.every((part) => part.type === "text");
    messages.push({
      role,
      content: plainTextOnly ? content.map((part) => part.text).join("") : content
    });
  });
  return messages;
}

export function mountProvider(context, service) {
  const root = element("section", "provider-settings");
  root.dataset.providerId = service.id;
  insertSettingsMarkup(root, context.settingsMarkup);

  const keyForm = element("form", "provider-key-form");
  const keyLabel = element("label", "", `${service.name} API key`);
  const keyInput = element("input", "provider-key-input");
  keyInput.type = "password";
  keyInput.id = `${service.id}-api-key`;
  keyLabel.htmlFor = keyInput.id;
  keyInput.autocomplete = "off";
  keyInput.spellcheck = false;
  keyInput.placeholder = "Paste a key, then add it to this session";
  const keyEntry = element("div", "provider-key-entry");
  const showKeyButton = element("button", "quiet-button", "Show");
  showKeyButton.type = "button";
  showKeyButton.setAttribute("aria-label", "Show API key");
  showKeyButton.setAttribute("aria-pressed", "false");
  keyEntry.append(keyInput, showKeyButton);
  const keyField = element("div", "provider-key-field");
  keyField.append(keyLabel, keyEntry);

  const fieldInputs = new Map();
  (service.fields || []).forEach((field, index) => {
    const label = element("label", "provider-field", field.label);
    const input = element("input", "provider-field-input");
    input.type = field.type || "text";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.placeholder = field.placeholder || "";
    input.id = `${service.id}-field-${index}`;
    label.htmlFor = input.id;
    label.append(input);
    fieldInputs.set(field.name, input);
    keyForm.append(label);
  });

  const keyActions = element("div", "provider-actions");
  const addKeyButton = element("button", "quiet-button", "Add key");
  addKeyButton.type = "button";
  const keySelectLabel = element("label", "provider-field", "Active key");
  const keySelect = element("select", "provider-key-select");
  keySelectLabel.append(keySelect);
  keyActions.append(addKeyButton, keySelectLabel);
  keyForm.append(keyField, keyActions);

  const csvImport = element("details", "provider-csv-import");
  csvImport.append(element("summary", "", `Bulk import ${service.name} keys from CSV`));
  csvImport.append(element("p", "field-help",
    `Choose a CSV with one key per row. Rows labeled for another provider or with conflicting labels are skipped. Unlabeled keys are treated as ${service.name}. Cloudflare rows require account_id. Import does not test keys or contact providers.`));
  const csvFileLabel = element("label", "provider-field provider-csv-file", "CSV file");
  const csvFileInput = element("input", "provider-field-input");
  csvFileInput.type = "file";
  csvFileInput.accept = ".csv,text/csv";
  csvFileInput.id = `${service.id}-api-key-csv`;
  csvFileLabel.htmlFor = csvFileInput.id;
  csvFileLabel.append(csvFileInput);
  const csvImportButton = element("button", "quiet-button", `Import ${service.name} keys`);
  csvImportButton.type = "button";
  csvImportButton.disabled = true;
  const csvImportStatus = element("p", "provider-csv-import-status", "Choose a CSV file.");
  csvImportStatus.setAttribute("role", "status");
  csvImportStatus.setAttribute("aria-live", "polite");
  const csvActions = element("div", "provider-actions");
  csvActions.append(csvImportButton);
  csvImport.append(csvFileLabel, csvActions, csvImportStatus);

  const controls = element("div", "provider-actions");
  const maxTokensLabel = element("label", "provider-field", "Maximum reply tokens");
  const maxTokensInput = element("input", "provider-field-input");
  maxTokensInput.type = "number";
  maxTokensInput.min = "32";
  maxTokensInput.max = "8192";
  maxTokensInput.step = "32";
  maxTokensInput.value = "512";
  maxTokensLabel.append(maxTokensInput);
  const checkButton = element("button", "quiet-button", "Refresh catalog");
  checkButton.type = "button";
  const removeKeyButton = element("button", "quiet-button", "Remove active key");
  removeKeyButton.type = "button";
  controls.append(maxTokensLabel, checkButton, removeKeyButton);

  const notice = element("p", "field-help", "Keys stay in memory for this tab. Use the Model Benchmark plugin to verify model access across provider keys. Tests send short reply requests and may use quota or incur charges; non-chat catalog tasks are not tested.");
  const status = element("p", "provider-status", "Add an API key to begin.");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  const rateStatus = element("p", "provider-rate-status",
    "Exact RPM appears only when the response reports a documented request limit and period. Provider limits may be shared across a project, account, organization, or model; the scanner paces each saved key separately.");
  rateStatus.setAttribute("role", "status");
  rateStatus.setAttribute("aria-live", "polite");
  const summary = element("p", "provider-summary", "A model appears in chat only after the Model Benchmark plugin confirms a usable reply.");
  const searchLabel = element("label", "provider-field", "Filter models");
  const modelSearch = element("input", "provider-model-search");
  modelSearch.type = "search";
  modelSearch.placeholder = "Search model names and task types";
  searchLabel.append(modelSearch);
  const results = element("div", "provider-model-results");
  root.append(keyForm, csvImport, controls, notice, status, rateStatus, summary, searchLabel, results);
  context.root.append(root);

  const keys = [];
  let activeKeyId = "";
  let keySequence = 0;
  let models = [];
  let selectedModel = "";
  let busy = false;
  let disposed = false;
  let requestController = null;
  let requestGeneration = 0;
  let showUnverified = false;
  let confirmedLimit = MODEL_PAGE_SIZE;
  let unverifiedLimit = MODEL_PAGE_SIZE;
  function activeKey() {
    return keys.find((entry) => entry.id === activeKeyId) || null;
  }

  function saveActiveKeyState() {
    const key = activeKey();
    if (!key) return;
    key.models = models;
    key.selectedModel = selectedModel;
    key.fields = readFieldValues();
  }

  function loadKeyState(key) {
    models = key && Array.isArray(key.models) ? key.models : [];
    selectedModel = key && typeof key.selectedModel === "string" ? key.selectedModel : "";
    for (const [name, input] of fieldInputs) {
      input.value = key && key.fields && typeof key.fields[name] === "string" ? key.fields[name] : "";
    }
    updateRateLimitStatus(key);
  }

  function readFieldValues() {
    const current = {};
    for (const [name, input] of fieldInputs) current[name] = input.value.trim();
    return current;
  }

  function updateRateLimitStatus(key = activeKey()) {
    if (!key || !key.rateLimitInfo) {
      rateStatus.textContent = "Exact RPM not reported yet. Scanner safety pace: up to four requests per minute for this saved key. Provider limits may be shared across projects, accounts, organizations, or models.";
      return;
    }
    const info = key.rateLimitInfo;
    const reported = info.requestsPerMinute
      ? `Response-reported RPM: ${info.requestsPerMinute.toLocaleString()} requests/minute.`
      : "Exact RPM not reported in this response.";
    const scannerRate = safeBenchmarkRate(info.requestsPerMinute);
    rateStatus.textContent = `${reported} Scanner safety pace: up to ${scannerRate} requests/minute for this saved key. Provider limits may be shared across projects, accounts, organizations, or models. ${info.summary}`;
  }

  function clearModelAccess() {
    models = [];
    selectedModel = "";
    const key = activeKey();
    if (key) {
      key.models = [];
      key.selectedModel = "";
    }
    results.replaceChildren();
    summary.textContent = activeKey()
      ? "Refresh the catalog, then use Model Benchmark to verify models."
      : "Add an API key to begin.";
    confirmedLimit = MODEL_PAGE_SIZE;
    unverifiedLimit = MODEL_PAGE_SIZE;
  }

  function updateKeySelect() {
    keySelect.replaceChildren();
    if (!keys.length) {
      const option = element("option", "", "No keys in this tab");
      option.value = "";
      keySelect.append(option);
      keySelect.disabled = true;
      removeKeyButton.disabled = true;
      return;
    }
    keys.forEach((key, index) => {
      const option = element("option", "", key.label);
      option.value = key.id;
      keySelect.append(option);
      if (key.id === activeKeyId) option.selected = true;
      if (index >= MAX_KEYS) return;
    });
    keySelect.disabled = false;
    removeKeyButton.disabled = busy || !activeKeyId;
  }

  function setStatus(message, isError) {
    status.textContent = message;
    status.classList.toggle("is-error", Boolean(isError));
  }

  function updateStatus() {
    const selected = models.find((model) => model.name === selectedModel);
    const chatModels = models.filter((model) => model.chatSupported);
    const passed = chatModels.filter((model) => model.benchmarkResult && model.benchmarkResult.status === "passed");
    if (busy) {
      checkButton.disabled = true;
      addKeyButton.disabled = true;
    } else {
      checkButton.disabled = !activeKey();
      addKeyButton.disabled = !keyInput.value.trim() || keys.length >= MAX_KEYS;
    }
    maxTokensInput.disabled = busy;
    fieldInputs.forEach((input) => {
      input.disabled = busy;
    });
    keySelect.disabled = busy || !keys.length;
    removeKeyButton.disabled = busy || !activeKeyId;
    if (selected) {
      setStatus(`${service.name}: ${selected.displayName} is confirmed for chat.`, false);
    } else if (passed.length) {
      setStatus(`${service.name}: ${passed.length} chat model${passed.length === 1 ? "" : "s"} confirmed. Choose one in the chat bar.`, false);
    } else if (!activeKey()) {
      setStatus(`Add a ${service.name} API key to begin.`, false);
    } else if (models.length) {
      setStatus("Catalog loaded. Only models that pass a live reply test appear as confirmed.", false);
    }
    updateRateLimitStatus();
    context.notifyProviderChange(service.id);
  }

  function renderModelRow(model, confirmed) {
    const row = element("article", "provider-model-row");
    const heading = element("div", "provider-model-heading");
    const name = element("strong", "provider-model-name", model.displayName);
    const result = model.benchmarkResult;
    const isInconclusive = result && result.status === "inconclusive";
    const stateLabel = element(
      "span",
      `provider-model-state${result && result.status === "failed" ? " is-error" : isInconclusive ? " is-warning" : !result ? " is-untested" : ""}`,
      result
        ? result.status === "passed" ? `Verified · ${result.latencyMs} ms`
          : isInconclusive ? "Inconclusive · retry later" : "No access"
        : model.chatSupported ? "Not tested" : "Not a chat model"
    );
    heading.append(name, stateLabel);
    row.append(heading);
    const details = [modelDetails(model)];
    if (result) {
      details.push(result.status === "passed"
        ? `Last test: ${result.usage}`
        : `Last test: ${result.error}`);
    }
    row.append(element("p", "provider-model-detail", details.join(" · ")));
    const actions = element("div", "provider-model-actions");
    if (model.chatSupported) {
      if (confirmed) {
        const selectButton = element("button", "quiet-button",
          selectedModel === model.name ? "Selected for chat" : "Use for chat");
        selectButton.type = "button";
        selectButton.setAttribute("aria-pressed", String(selectedModel === model.name));
        selectButton.disabled = busy;
        selectButton.addEventListener("click", () => selectConfirmedModel(model.name));
        actions.append(selectButton);
      }
    }
    if (actions.childElementCount) row.append(actions);
    return row;
  }

  function renderModelGroups(container, modelsToRender, limit, confirmed) {
    const ordered = sortModelsByUseAndRelease(modelsToRender);
    const visible = ordered.slice(0, limit);
    let activeCategory = "";
    visible.forEach((model) => {
      const category = normalizeModelCategory(model);
      if (category !== activeCategory) {
        activeCategory = category;
        container.append(element("h4", "provider-model-group-title", category));
      }
      container.append(renderModelRow(model, confirmed));
    });
    if (ordered.length > visible.length) {
      const more = element("button", "quiet-button provider-model-more",
        `Show ${Math.min(MODEL_PAGE_SIZE, ordered.length - visible.length)} more (${visible.length} of ${ordered.length})`);
      more.type = "button";
      more.addEventListener("click", () => {
        if (confirmed) confirmedLimit += MODEL_PAGE_SIZE;
        else unverifiedLimit += MODEL_PAGE_SIZE;
        renderModels();
      });
      container.append(more);
    }
  }

  function renderModels() {
    results.replaceChildren();
    const query = modelSearch.value.trim().toLowerCase();
    const matches = models.filter((model) =>
      !query || `${model.name} ${model.displayName} ${model.category}`.toLowerCase().includes(query));
    if (!matches.length) {
      results.append(element("p", "field-help", "No models match this search."));
      return;
    }
    const confirmed = matches.filter((model) => model.chatSupported &&
      model.benchmarkResult && model.benchmarkResult.status === "passed");
    const unverified = matches.filter((model) => !confirmed.includes(model));
    if (confirmed.length) {
      results.append(element("h3", "provider-model-section-title", `Confirmed for chat (${confirmed.length})`));
      renderModelGroups(results, confirmed, confirmedLimit, true);
    } else {
      results.append(element("p", "field-help provider-empty-state",
        "No verified chat models yet. Scan the catalog to confirm access."));
    }
    if (unverified.length) {
      const disclosure = element("details", "provider-unverified");
      disclosure.open = showUnverified;
      disclosure.addEventListener("toggle", () => {
        showUnverified = disclosure.open;
        renderModels();
      });
      disclosure.append(element("summary", "",
        `Other catalog entries (${unverified.length}) · not confirmed for chat`));
      if (showUnverified) renderModelGroups(disclosure, unverified, unverifiedLimit, false);
      results.append(disclosure);
    }
  }

  function updateSummary() {
    const chatModels = models.filter((model) => model.chatSupported).length;
    const passed = models.filter((model) => model.chatSupported &&
      model.benchmarkResult && model.benchmarkResult.status === "passed").length;
    const selected = models.find((model) => model.name === selectedModel);
    summary.textContent = models.length
      ? `${models.length} catalog models; ${chatModels} support chat; ${passed} verified for chat.${selected ? ` ${selected.displayName} is selected.` : ""} Only HTTP 200 replies with usable text count as verified.`
      : activeKey()
        ? "Refresh the catalog, then use Model Benchmark to verify models."
        : "Add an API key to begin.";
  }

  function setRateLimit(info, key) {
    if (key && info) key.rateLimitInfo = info;
    if (!key || key.id === activeKeyId) updateRateLimitStatus(key || activeKey());
  }

  function readFields(key = activeKey()) {
    const current = key && key.fields ? { ...key.fields } : readFieldValues();
    if (key && key.id === activeKeyId) Object.assign(current, readFieldValues());
    for (const name of service.requiredFields || []) {
      if (!current[name]) {
        const field = (service.fields || []).find((entry) => entry.name === name);
        throw new Error(`Enter ${field ? field.label.toLowerCase() : name} before checking models.`);
      }
    }
    return current;
  }

  async function sendRequest(builder, options) {
    const key = options.keyId
      ? keys.find((entry) => entry.id === options.keyId)
      : activeKey();
    if (!key) throw new Error(`Add a ${service.name} API key first.`);
    const request = builder({
      key: key.secret,
      fields: readFields(key),
      model: options.model,
      history: options.history,
      instructions: options.instructions || "",
      maxTokens: options.maxTokens
    });
    const result = await requestJSON(service, request, {
      benchmark: Boolean(options.benchmark),
      benchmarkKey: `${service.id || service.name}:${key.id}`,
      signal: options.signal,
      timeoutMs: options.timeoutMs,
      providerId: service.id || service.name,
      cooldownMs: options.cooldownMs,
      onWait: options.onWait
    });
    setRateLimit(result.rateLimitInfo, key);
    return result;
  }

  async function checkModels() {
    if (busy) return false;
    if (!activeKey()) {
      setStatus(`Add a ${service.name} API key first.`, true);
      keyInput.focus();
      return false;
    }
    busy = true;
    clearModelAccess();
    setStatus("Loading the model catalog. This does not test model replies.", false);
    updateStatus();
    requestController = new AbortController();
    try {
      const result = await sendRequest(service.buildModelsRequest, {
        signal: requestController.signal,
        timeoutMs: 30000
      });
      const listed = service.parseModels(result.data);
      if (!Array.isArray(listed)) throw new Error(`${service.name} returned an invalid model list.`);
      if (listed.length > MAX_MODELS) throw new Error(`${service.name} returned more than ${MAX_MODELS} models.`);
      const normalized = listed.map((raw) => normalizeModel(raw, service));
      if (normalized.some((model) => !model)) {
        throw new Error(`${service.name} returned a model without a usable name.`);
      }
      models = normalized;
      const seen = new Set();
      models = models.filter((model) => {
        if (seen.has(model.name)) return false;
        seen.add(model.name);
        return true;
      });
      saveActiveKeyState();
      updateSummary();
      renderModels();
      if (!models.length) setStatus(`${service.name} returned no models for this key. Check your account and key permissions.`, false);
      return Boolean(models.length);
    } catch (error) {
      if (error.code !== "REQUEST_CANCELLED") setStatus(error.message, true);
      return false;
    } finally {
      busy = false;
      requestController = null;
      updateStatus();
      renderModels();
    }
  }

  async function runModelTest(model, options = {}) {
    requestController = new AbortController();
    const cancel = () => requestController && requestController.abort();
    if (options.signal) {
      if (options.signal.aborted) cancel();
      else options.signal.addEventListener("abort", cancel, { once: true });
    }
    let startedAt = performance.now();
    try {
      const result = await sendRequest(service.buildChatRequest, {
        benchmark: true,
        signal: requestController.signal,
        model: model.name,
        history: [{ role: "user", parts: [{ text: TEST_PROMPT }] }],
        maxTokens: getBenchmarkOutputLimit(options.outputRetryCount, model.maxOutputTokens),
        onStart: (time) => { startedAt = time; },
        onWait: options.onWait || ((seconds, rate) => setStatus(
          `Waiting ${seconds} seconds. The scanner is pacing this key at up to ${rate} requests per minute.`,
          false
        ))
      });
      if (result.status !== 200) {
        const error = new Error(`${service.name} returned HTTP ${result.status}; only HTTP 200 counts as verified.`);
        error.status = result.status;
        error.code = `HTTP_${result.status}`;
        throw error;
      }
      if (isTruncatedProviderReply(result.data)) {
        const error = new Error(`${service.name} stopped before returning a complete reply because the output limit was reached.`);
        error.code = "MODEL_OUTPUT_TRUNCATED";
        throw error;
      }
      const text = service.parseChatReply(result.data);
      if (!text) throw new Error(`${service.name} returned no text for this model.`);
      model.benchmarkResult = {
        status: "passed",
        latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
        usage: usageSummary(result.data),
        rateLimit: result.rateLimit
      };
      if (!selectedModel) selectedModel = model.name;
      saveActiveKeyState();
    } finally {
      if (options.signal) options.signal.removeEventListener("abort", cancel);
      requestController = null;
    }
  }

  function activateKey(keyId) {
    if (!keys.some((entry) => entry.id === keyId)) {
      throw new Error(`The selected ${service.name} API key is no longer available.`);
    }
    saveActiveKeyState();
    activeKeyId = keyId;
    loadKeyState(activeKey());
    updateKeySelect();
    updateSummary();
    renderModels();
    updateStatus();
  }

  async function withActiveKey(keyId, operation) {
    if (busy) throw new Error(`${service.name} is already handling a request.`);
    const previousKeyId = activeKeyId;
    if (keyId !== activeKeyId) activateKey(keyId);
    try {
      return await operation();
    } finally {
      if (previousKeyId && previousKeyId !== activeKeyId &&
        keys.some((entry) => entry.id === previousKeyId)) {
        activateKey(previousKeyId);
      }
    }
  }

  function selectConfirmedModel(modelName) {
    if (busy) return false;
    saveActiveKeyState();
    const confirmedModel = getConfirmedModelsAcrossKeys(
      keys,
      activeKeyId,
      (entry) => entry.chatSupported && entry.benchmarkResult &&
        entry.benchmarkResult.status === "passed",
      (entry) => ({ name: entry.name })
    ).find((entry) => entry.name === modelName);
    if (confirmedModel && confirmedModel.keyId !== activeKeyId) activateKey(confirmedModel.keyId);
    const model = models.find((entry) => entry.name === modelName && entry.chatSupported &&
      entry.benchmarkResult && entry.benchmarkResult.status === "passed");
    if (!model) return false;
    selectedModel = model.name;
    saveActiveKeyState();
    updateSummary();
    renderModels();
    updateStatus();
    return true;
  }

  function addKey() {
    const secret = keyInput.value.trim();
    if (!secret) {
      setStatus("Paste an API key before adding it.", true);
      keyInput.focus();
      return;
    }
    if (keys.some((entry) => entry.secret === secret)) {
      setStatus("That key is already in this session.", true);
      keyInput.value = "";
      updateStatus();
      return;
    }
    if (keys.length >= MAX_KEYS) {
      setStatus(`Keep no more than ${MAX_KEYS} keys for this provider in one tab.`, true);
      return;
    }
    const id = `${service.id}-${Date.now()}-${keySequence}`;
    keySequence += 1;
    saveActiveKeyState();
    keys.push({
      id,
      label: `${service.name} key ${keySequence}`,
      secret,
      fields: readFieldValues(),
      models: [],
      selectedModel: "",
      rateLimitInfo: null
    });
    activeKeyId = id;
    keyInput.value = "";
    keyInput.type = "password";
    showKeyButton.textContent = "Show";
    showKeyButton.setAttribute("aria-label", "Show API key");
    showKeyButton.setAttribute("aria-pressed", "false");
    clearModelAccess();
    updateKeySelect();
    updateSummary();
    setStatus("Key added to this tab. Refresh the catalog or use Model Benchmark.", false);
    updateStatus();
  }

  function removeKey() {
    if (busy) return;
    const index = keys.findIndex((entry) => entry.id === activeKeyId);
    if (index < 0) return;
    saveActiveKeyState();
    const removed = keys.splice(index, 1)[0];
    removed.secret = "";
    removed.fields = {};
    activeKeyId = keys.length ? keys[Math.min(index, keys.length - 1)].id : "";
    loadKeyState(activeKey());
    results.replaceChildren();
    updateKeySelect();
    updateSummary();
    setStatus(activeKey() ? "Key removed. Scan models for the selected key." : "Active key removed from this tab.", false);
    updateStatus();
  }

  function importKeys(records) {
    if (busy) {
      return {
        results: records.map((_, index) => ({ index, status: "busy" }))
      };
    }
    const prepared = prepareProviderKeyImports(keys, records, service);
    if (!prepared.accepted.length) return { results: prepared.results };

    saveActiveKeyState();
    const imported = prepared.accepted.map(({ secret, fields }) => {
      keySequence += 1;
      const entry = {
        id: `${service.id}-${Date.now()}-${keySequence}`,
        label: `${service.name} key ${keySequence}`,
        secret,
        fields,
        models: [],
        selectedModel: "",
        rateLimitInfo: null
      };
      keys.push(entry);
      return entry;
    });
    activeKeyId = imported[imported.length - 1].id;
    loadKeyState(activeKey());
    keyInput.value = "";
    keyInput.type = "password";
    showKeyButton.textContent = "Show";
    showKeyButton.setAttribute("aria-label", "Show API key");
    showKeyButton.setAttribute("aria-pressed", "false");
    clearModelAccess();
    updateKeySelect();
    updateSummary();
    setStatus(`${imported.length} key${imported.length === 1 ? "" : "s"} imported into this tab. Use Model Benchmark to test them.`, false);
    updateStatus();
    return { results: prepared.results };
  }

  async function importCSVKeys() {
    const file = csvFileInput.files && csvFileInput.files[0];
    if (!file) {
      csvImportStatus.textContent = "Choose a CSV file first.";
      return;
    }
    if (!file.name.toLowerCase().endsWith(".csv")) {
      csvImportStatus.textContent = "Choose a .csv file.";
      csvFileInput.value = "";
      csvImportButton.disabled = true;
      return;
    }
    if (file.size > MAX_API_KEY_CSV_FILE_BYTES) {
      csvImportStatus.textContent = "CSV exceeds the 1 MB file limit.";
      csvFileInput.value = "";
      csvImportButton.disabled = true;
      return;
    }

    csvImportButton.disabled = true;
    csvImportStatus.textContent = "Reading and importing CSV locally…";
    try {
      const source = await readCSVFile(file);
      if (disposed) return;
      const records = parseKeyCSV(source);
      if (disposed) return;
      const candidates = [];
      let otherProviderCount = 0;
      let reviewCount = 0;
      records.forEach((record) => {
        if (record.source === "conflict" || record.source === "unrecognized-label") {
          reviewCount += 1;
          return;
        }
        const rowProviderId = record.providerId || record.detectedProviderId;
        if (rowProviderId && rowProviderId !== service.id) {
          otherProviderCount += 1;
          return;
        }
        candidates.push({ key: record.key, fields: { accountId: record.accountId } });
      });

      const batch = importKeys(candidates);
      const counts = batch.results.reduce((total, result) => {
        total[result.status] = (total[result.status] || 0) + 1;
        return total;
      }, {});
      const messages = [];
      if (counts.added) messages.push(`${counts.added} added`);
      if (counts.duplicate) messages.push(`${counts.duplicate} already present`);
      if (counts.limit) messages.push(`${counts.limit} at the ${MAX_KEYS}-key limit`);
      if (counts["missing-fields"]) messages.push(`${counts["missing-fields"]} missing required settings`);
      if (counts.busy) messages.push(`${counts.busy} deferred while this provider is busy`);
      if (otherProviderCount) messages.push(`${otherProviderCount} for other providers skipped`);
      if (reviewCount) messages.push(`${reviewCount} conflicting or unknown labels skipped for review`);
      csvImportStatus.textContent =
        `CSV import finished: ${messages.join(", ") || "no matching keys"}. No provider requests were made.`;
    } catch (error) {
      csvImportStatus.textContent = error instanceof Error ? error.message : "The CSV could not be imported.";
    } finally {
      csvFileInput.value = "";
      csvImportButton.disabled = true;
    }
  }

  keyInput.addEventListener("input", updateStatus);
  csvFileInput.addEventListener("change", () => {
    const file = csvFileInput.files && csvFileInput.files[0];
    csvImportButton.disabled = !file;
    csvImportStatus.textContent = file
      ? `${file.name} selected. Click Import ${service.name} keys to continue.`
      : "Choose a CSV file.";
  });
  csvImportButton.addEventListener("click", importCSVKeys);
  keyForm.addEventListener("submit", (event) => event.preventDefault());
  addKeyButton.addEventListener("click", addKey);
  showKeyButton.addEventListener("click", () => {
    const visible = keyInput.type === "password";
    keyInput.type = visible ? "text" : "password";
    showKeyButton.textContent = visible ? "Hide" : "Show";
    showKeyButton.setAttribute("aria-label", visible ? "Hide API key" : "Show API key");
    showKeyButton.setAttribute("aria-pressed", String(visible));
  });
  checkButton.addEventListener("click", checkModels);
  removeKeyButton.addEventListener("click", removeKey);
  keySelect.addEventListener("change", () => {
    if (busy) return;
    saveActiveKeyState();
    activeKeyId = keySelect.value;
    loadKeyState(activeKey());
    confirmedLimit = MODEL_PAGE_SIZE;
    unverifiedLimit = MODEL_PAGE_SIZE;
    showUnverified = false;
    renderModels();
    updateSummary();
    setStatus("Key changed. Scan models to see its catalog.", false);
    updateStatus();
  });
  modelSearch.addEventListener("input", () => {
    confirmedLimit = MODEL_PAGE_SIZE;
    unverifiedLimit = MODEL_PAGE_SIZE;
    renderModels();
  });
  fieldInputs.forEach((input) => {
    input.addEventListener("input", () => {
      const key = activeKey();
      if (key) key.fields = readFieldValues();
      if (models.length || selectedModel) {
        clearModelAccess();
        setStatus("Provider details changed. Scan models again.", false);
      }
      updateStatus();
    });
  });

  updateKeySelect();
  updateStatus();
  return {
    benchmarkProvider: {
      importKeys,
      getKeys() {
        return keys.map((key) => ({ id: key.id, label: key.label, active: key.id === activeKeyId }));
      },
      getModels(keyId) {
        const key = keys.find((entry) => entry.id === keyId);
        const keyModels = key && (key.models || []);
        return keyModels.map((model) => ({
          name: model.name,
          displayName: model.displayName,
          chatSupported: model.chatSupported,
          status: model.benchmarkResult && model.benchmarkResult.status,
          latencyMs: model.benchmarkResult && model.benchmarkResult.latencyMs
        }));
      },
      async refreshModels(keyId) {
        return withActiveKey(keyId, async () => {
          const previousModels = models;
          const previousSelected = selectedModel;
          const previousResults = new Map(models.map((model) => [model.name, model.benchmarkResult]));
          const loaded = await checkModels();
          if (!loaded) {
            const catalogError = status.textContent || `${service.name} couldn't load its model catalog.`;
            models = previousModels;
            selectedModel = previousSelected;
            saveActiveKeyState();
            renderModels();
            updateSummary();
            updateStatus();
            throw new Error(catalogError);
          }
          models.forEach((model) => {
            if (previousResults.has(model.name)) model.benchmarkResult = previousResults.get(model.name);
          });
          selectedModel = models.some((model) => model.name === previousSelected &&
            model.benchmarkResult && model.benchmarkResult.status === "passed") ? previousSelected : "";
          saveActiveKeyState();
          updateSummary();
          renderModels();
          updateStatus();
          return models.map((model) => ({
            name: model.name,
            displayName: model.displayName,
            chatSupported: model.chatSupported,
            status: model.benchmarkResult && model.benchmarkResult.status,
            latencyMs: model.benchmarkResult && model.benchmarkResult.latencyMs
          }));
        });
      },
      async verifyModel(keyId, modelName, options = {}) {
        return withActiveKey(keyId, async () => {
          const model = models.find((entry) => entry.name === modelName && entry.chatSupported);
          if (!model) throw new Error(`The ${service.name} model is no longer available for chat.`);
          busy = true;
          updateStatus();
          try {
            await runModelTest(model, options);
            return { ...model.benchmarkResult };
          } catch (error) {
            if (error.code !== "REQUEST_CANCELLED") {
              model.benchmarkResult = {
                status: isInconclusiveProviderError(error) ? "inconclusive" : "failed",
                error: error.message,
                retryAt: error.retryAt || null
              };
              saveActiveKeyState();
            }
            throw error;
          } finally {
            busy = false;
            updateStatus();
            renderModels();
          }
        });
      }
    },
    chatProvider: {
      isReady() {
        return Boolean(activeKey() && selectedModel && !busy &&
          models.some((model) => model.name === selectedModel && model.chatSupported &&
            model.benchmarkResult && model.benchmarkResult.status === "passed"));
      },
      getConfirmedModels() {
        saveActiveKeyState();
        return sortModelsByUseAndRelease(getConfirmedModelsAcrossKeys(
          keys,
          activeKeyId,
          (model) => model.chatSupported && model.benchmarkResult &&
            model.benchmarkResult.status === "passed",
          (model) => ({
            name: model.name,
            displayName: model.displayName,
            category: normalizeModelCategory(model),
            contextWindow: model.contextWindow,
            inputTokenLimit: model.inputTokenLimit,
            maxOutputTokens: model.maxOutputTokens,
            releaseDate: model.releaseDate,
            catalogDate: model.catalogDate,
            details: model.details
          })
        ));
      },
      getSelectedModel() {
        return selectedModel;
      },
      canSelectConfirmedModel() {
        return !busy && this.getConfirmedModels().length > 0;
      },
      selectConfirmedModel,
      getRotationSlots() {
        saveActiveKeyState();
        return keys.map((key) => ({
          keyId: key.id,
          keyLabel: key.label,
          models: (key.models || [])
            .filter((model) => model.chatSupported && model.benchmarkResult &&
              model.benchmarkResult.status === "passed")
            .map((model) => ({
              name: model.name,
              displayName: model.displayName,
              contextWindow: model.contextWindow,
              inputTokenLimit: model.inputTokenLimit,
              maxOutputTokens: model.maxOutputTokens
            }))
        }));
      },
      async sendWithSlot({ keyId, modelName, history, instructions, signal }) {
        if (busy) throw new Error(`${service.name} is handling another request.`);
        const key = keys.find((entry) => entry.id === keyId);
        const model = key && (key.models || []).find((entry) =>
          entry.name === modelName && entry.chatSupported && entry.benchmarkResult &&
          entry.benchmarkResult.status === "passed");
        if (!key || !model) throw new Error("The requested provider key and model are not confirmed.");
        busy = true;
        updateStatus();
        requestController = new AbortController();
        const cancel = () => requestController.abort();
        if (signal) {
          if (signal.aborted) cancel();
          else signal.addEventListener("abort", cancel, { once: true });
        }
        try {
          const startedAt = performance.now();
          const result = await sendRequest(service.buildChatRequest, {
            keyId,
            signal: requestController.signal,
            model: modelName,
            history,
            instructions,
            maxTokens: Math.max(32, Math.min(8192, Number(maxTokensInput.value) || 512)),
            timeoutMs: 60000,
            cooldownMs: 30000
          });
          const text = service.parseChatReply(result.data);
          if (!text) throw new Error(`${service.name} returned an empty reply. Try another confirmed model.`);
          model.benchmarkResult = {
            status: "passed",
            latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
            usage: usageSummary(result.data),
            rateLimit: result.rateLimit
          };
          if (keyId === activeKeyId) {
            saveActiveKeyState();
            updateSummary();
            renderModels();
          }
          return {
            text,
            usage: usageSummary(result.data),
            providerId: service.id || service.name,
            providerName: service.name,
            keyLabel: key.label,
            modelName
          };
        } finally {
          if (signal) signal.removeEventListener("abort", cancel);
          busy = false;
          requestController = null;
          updateStatus();
        }
      },
      async send({ history, instructions }) {
        if (!this.isReady()) throw new Error(`${service.name} is not ready. Test and select a chat model in Plugins.`);
        const model = models.find((entry) => entry.name === selectedModel);
        busy = true;
        updateStatus();
        requestController = new AbortController();
        try {
          const result = await sendRequest(service.buildChatRequest, {
            signal: requestController.signal,
            model: selectedModel,
            history,
            instructions,
            maxTokens: Math.max(32, Math.min(8192, Number(maxTokensInput.value) || 512)),
            timeoutMs: 60000
          });
          const text = service.parseChatReply(result.data);
          if (!text) throw new Error(`${service.name} returned an empty reply. Try another confirmed model.`);
          model.benchmarkResult = {
            status: "passed",
            latencyMs: 0,
            usage: usageSummary(result.data),
            rateLimit: result.rateLimit
          };
          updateSummary();
          renderModels();
          return { text, usage: usageSummary(result.data) };
        } finally {
          busy = false;
          requestController = null;
          updateStatus();
        }
      },
      label() {
        if (this.isReady()) return "Model ready";
        return activeKey() ? "Use Model Benchmark" : "Set up a provider";
      }
    },
    dispose() {
      disposed = true;
      if (requestController) requestController.abort();
      csvFileInput.value = "";
      keys.forEach((entry) => { entry.secret = ""; });
      keys.length = 0;
      activeKeyId = "";
      selectedModel = "";
    }
  };
}
