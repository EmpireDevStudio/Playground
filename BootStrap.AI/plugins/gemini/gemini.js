import {
  extractModelCatalogDate,
  extractModelReleaseDate,
  getSafeBenchmarkRate,
  isInconclusiveProviderError,
  normalizeModelCategory,
  parseRateLimitHeaders,
  reportBenchmarkRateLimit,
  scheduleProviderRequest,
  shouldStopBenchmark,
  sortModelsByUseAndRelease
} from "../provider-host.js";

const API_ROOT = "https://generativelanguage.googleapis.com/v1beta";
const MAX_MODEL_PAGES = 100;
const MAX_MODELS = 5000;
const MODEL_PAGE_SIZE = 100;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function apiErrorMessage(status, data) {
  const message = data && data.error && data.error.message
    ? data.error.message
    : "Google returned an error.";
  if (status === 400 || status === 401 || status === 403) {
    return `Google couldn't accept this key or request. Check the key and project settings. ${message}`;
  }
  if (status === 429) return `Google is receiving too many requests. Wait before trying again. ${message}`;
  if (status >= 500) return `Google's service is having a problem. Try again later. ${message}`;
  return `Google couldn't complete the request. ${message}`;
}

function extractResponseText(result) {
  const candidate = result.candidates && result.candidates[0];
  if (!candidate || !candidate.content || !Array.isArray(candidate.content.parts)) {
    const reason = candidate && candidate.finishReason
      ? `Google stopped before replying (${candidate.finishReason}). Try another model or prompt.`
      : "Google couldn't return a reply. Try another model or prompt.";
    throw new Error(reason);
  }
  const text = candidate.content.parts.map((part) => part.text || "").join("").trim();
  if (!text) throw new Error("Google returned an empty reply. Try another model or prompt.");
  return text;
}

function usageDescription(usage) {
  if (!usage) return "Token counts weren't provided.";
  const prompt = Number.isFinite(usage.promptTokenCount) ? usage.promptTokenCount : "—";
  const output = Number.isFinite(usage.candidatesTokenCount) ? usage.candidatesTokenCount : "—";
  const total = Number.isFinite(usage.totalTokenCount) ? usage.totalTokenCount : "—";
  return `${prompt} input · ${output} output · ${total} total tokens`;
}

function modelDetails(model) {
  const bits = [];
  if (model.baseModelId) bits.push(`Based on: ${model.baseModelId}`);
  if (model.version) bits.push(`Version: ${model.version}`);
  const releaseDate = extractModelReleaseDate(model);
  const catalogDate = extractModelCatalogDate(model);
  const formatter = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
  bits.push(releaseDate
    ? `Release date: ${formatter.format(Date.parse(releaseDate))}`
    : catalogDate
      ? `Catalog date: ${formatter.format(Date.parse(catalogDate))}; release date not reported`
      : "Release date not reported");
  if (Array.isArray(model.supportedGenerationMethods) && model.supportedGenerationMethods.length) {
    const labels = {
      generateContent: "Text generation",
      embedContent: "Text embeddings"
    };
    bits.push(`Available features: ${model.supportedGenerationMethods.map((method) => labels[method] || method).join(", ")}`);
  }
  if (Number.isFinite(model.inputTokenLimit)) bits.push(`Input limit: ${model.inputTokenLimit.toLocaleString()} tokens`);
  else bits.push("Input limit not reported");
  if (Number.isFinite(model.outputTokenLimit)) bits.push(`Reply limit: ${model.outputTokenLimit.toLocaleString()} tokens`);
  ["temperature", "topP", "topK", "maxTemperature"].forEach((key) => {
    if (Number.isFinite(model[key])) bits.push(`${key}: ${model[key]}`);
  });
  if (model.thinking && typeof model.thinking === "object") {
    const settings = Object.entries(model.thinking).map(([key, value]) => `${key} ${String(value)}`).join(", ");
    if (settings) bits.push(`Thinking: ${settings}`);
  }
  if (model.description) bits.push(model.description);
  return bits.join(" · ") || "No extra details available.";
}

function modelCount(count) {
  return `${count} ${count === 1 ? "model" : "models"}`;
}

export async function mount(context) {
  const root = element("section", "gemini-plugin");
  const heading = element("div", "section-heading");
  const title = element("h3", "", "Gemini provider");
  const status = element("span", "small-status", "Add your Google AI Studio API key");
  heading.append(title, status);

  const connection = element("section", "gemini-card");
  connection.append(
    element("h4", "", "Connect Google AI Studio"),
    element("p", "field-help", "Keys stay in memory for this tab and can be switched without re-entering them. Listing models is separate from verifying replies. Each scan sends one short prompt per model, up to 25 at a time; requests may use quota.")
  );
  const keyForm = element("form", "gemini-key-form");
  const keyLabel = element("label", "", "Google AI Studio API key");
  const keyRow = element("div", "gemini-key-entry");
  const keyInput = element("input");
  keyInput.type = "password";
  keyInput.id = "gemini-api-key";
  keyInput.name = "apiKey";
  keyInput.autocomplete = "off";
  keyInput.spellcheck = false;
  keyInput.placeholder = "Paste your API key";
  keyLabel.htmlFor = keyInput.id;
  const showKey = element("button", "quiet-button", "Show");
  showKey.type = "button";
  showKey.setAttribute("aria-label", "Show API key");
  showKey.setAttribute("aria-pressed", "false");
  keyRow.append(keyInput, showKey);
  const keySelectLabel = element("label", "", "Active key");
  const keySelect = element("select");
  keySelect.id = "gemini-active-key";
  keySelectLabel.htmlFor = keySelect.id;
  keySelectLabel.append(keySelect);
  const keyActions = element("div", "gemini-actions");
  const addKeyButton = element("button", "quiet-button", "Add key to this tab");
  addKeyButton.type = "button";
  const listButton = element("button", "primary-button", "List models");
  listButton.type = "submit";
  const clearButton = element("button", "quiet-button", "Remove active key");
  clearButton.type = "button";
  clearButton.disabled = true;
  keyActions.append(addKeyButton, listButton, clearButton);
  keyForm.append(keyLabel, keyRow, keySelectLabel, keyActions);
  connection.append(keyForm);

  const privacy = element("p", "field-help", "Google doesn't provide a complete usage or quota report here. Limits vary by model and project, and some models may cost money. On Google's free plan, prompts may be used to improve its products. Don't send private information.");
  const quotaLink = element("a", "", "Check AI Studio limits");
  quotaLink.href = "https://aistudio.google.com/rate-limit?timeRange=last-28-days";
  quotaLink.target = "_blank";
  quotaLink.rel = "noopener noreferrer";
  privacy.append(document.createTextNode(" "), quotaLink);
  connection.append(privacy);
  const rateStatus = element("p", "field-help",
    "Google rate limits apply to the project, not an individual API key. Exact RPM appears only when the response reports a documented request limit and period.");
  rateStatus.setAttribute("role", "status");
  connection.append(rateStatus);

  const modelSection = element("section", "gemini-card");
  const modelHeader = element("div", "section-heading");
  const modelTitleGroup = document.createElement("div");
  modelTitleGroup.append(element("h4", "", "Available models"));
  const modelSummary = element("p", "field-help", "Add an API key to see available models.");
  modelTitleGroup.append(modelSummary);
  const benchmarkButton = element("button", "primary-button", "Scan & verify text models");
  benchmarkButton.type = "button";
  benchmarkButton.disabled = true;
  modelHeader.append(modelTitleGroup, benchmarkButton);
  modelSection.append(modelHeader);
  modelSection.append(element("p", "field-help", "Only a usable reply from HTTP 200 counts as verified. Scans test every untested text model in this catalog, one at a time; the per-key pace starts conservatively and stops when Google reports throttling. Limits vary by model and project; requests may incur charges."));
  const modelSearchLabel = element("label", "provider-field", "Filter models");
  const modelSearch = element("input", "provider-model-search");
  modelSearch.type = "search";
  modelSearch.placeholder = "Search model names and task types";
  modelSearchLabel.append(modelSearch);
  modelSection.append(modelSearchLabel);
  const modelResults = element("div", "model-results");
  modelResults.setAttribute("aria-live", "polite");
  const benchmarkResults = element("div", "benchmark-results");
  benchmarkResults.hidden = true;
  modelSection.append(modelResults, benchmarkResults);

  root.append(heading, connection, modelSection);
  context.root.append(root);

  let apiKey = "";
  const apiKeys = [];
  let activeApiKeyId = "";
  let models = [];
  let selectedModel = "";
  let checking = false;
  let busy = false;
  let benchmarking = false;
  let cancelBenchmark = false;
  let showUnverified = false;
  let confirmedLimit = MODEL_PAGE_SIZE;
  let unverifiedLimit = MODEL_PAGE_SIZE;
  let requestGeneration = 0;
  let requestCancellationMessage = "The request was cancelled.";
  const abortControllers = new Set();

  function activeKey() {
    return apiKeys.find((entry) => entry.id === activeApiKeyId) || null;
  }

  function updateRateLimitStatus(key = activeKey()) {
    if (!key || !key.rateLimitInfo) {
      rateStatus.textContent = "Google did not report an exact RPM in this response. Limits are project-scoped, not per-key; check AI Studio for current project limits.";
      return;
    }
    const info = key.rateLimitInfo;
    const reported = info.requestsPerMinute
      ? `Response-reported RPM: ${info.requestsPerMinute.toLocaleString()} requests/minute.`
      : "Exact RPM not reported in this response.";
    const scannerRate = getSafeBenchmarkRate(info.requestsPerMinute);
    rateStatus.textContent = `${reported} Scanner safety pace: up to ${scannerRate} requests/minute for this saved key. Google limits are project-scoped, not per-key. ${info.summary}`;
  }

  function saveActiveKeyState() {
    const key = activeKey();
    if (!key) return;
    key.models = models;
    key.selectedModel = selectedModel;
  }

  function loadActiveKeyState() {
    const key = activeKey();
    apiKey = key ? key.secret : "";
    models = key && Array.isArray(key.models) ? key.models : [];
    selectedModel = key && typeof key.selectedModel === "string" ? key.selectedModel : "";
    updateRateLimitStatus(key);
  }

  function clearActiveKeyModelAccess() {
    models = [];
    selectedModel = "";
    const key = activeKey();
    if (key) {
      key.models = [];
      key.selectedModel = "";
    }
  }

  function updateKeyOptions() {
    keySelect.replaceChildren();
    if (!apiKeys.length) {
      const empty = element("option", "", "No keys in this tab");
      empty.value = "";
      keySelect.append(empty);
      keySelect.disabled = true;
    } else {
      apiKeys.forEach((entry) => {
        const option = element("option", "", entry.label);
        option.value = entry.id;
        keySelect.append(option);
      });
      keySelect.value = activeApiKeyId;
      keySelect.disabled = busy || checking;
    }
    addKeyButton.disabled = busy || !keyInput.value.trim() || apiKeys.length >= 20;
    listButton.disabled = checking || busy || (!apiKey && !keyInput.value.trim());
    clearButton.disabled = busy || !activeApiKeyId;
  }

  function hideKeyInput() {
    keyInput.type = "password";
    showKey.textContent = "Show";
    showKey.setAttribute("aria-label", "Show API key");
    showKey.setAttribute("aria-pressed", "false");
  }

  function storeKey(secret) {
    saveActiveKeyState();
    const existing = apiKeys.find((entry) => entry.secret === secret);
    if (existing) {
      activeApiKeyId = existing.id;
      apiKey = existing.secret;
      loadActiveKeyState();
    } else {
      if (apiKeys.length >= 20) {
        context.report("Keep no more than 20 Google AI Studio keys in this tab.", true);
        return false;
      }
      const entry = {
        id: `google-key-${Date.now()}-${apiKeys.length}`,
        label: `Google AI Studio key ${apiKeys.length + 1}`,
        secret,
        models: [],
        selectedModel: "",
        rateLimitInfo: null
      };
      apiKeys.push(entry);
      activeApiKeyId = entry.id;
      apiKey = entry.secret;
      loadActiveKeyState();
    }
    keyInput.value = "";
    hideKeyInput();
    updateKeyOptions();
    saveActiveKeyState();
    return true;
  }

  function cancelRequests(message) {
    requestGeneration += 1;
    requestCancellationMessage = message;
    abortControllers.forEach((controller) => controller.abort());
  }

  function cancelledRequestError() {
    const error = new Error(requestCancellationMessage);
    error.code = "REQUEST_CANCELLED";
    return error;
  }

  function isReady() {
    return Boolean(apiKey && selectedModel && !busy && models.some((model) =>
      model.name === selectedModel && model.supportsGeneration &&
      model.benchmarkResult && model.benchmarkResult.status === "passed"));
  }

  function updateStatus() {
    const selected = models.find((model) => model.name === selectedModel);
    const testableModels = models.filter((model) => model.supportsGeneration);
    const hasUntestedModels = testableModels.some((model) =>
      !model.benchmarkResult || model.benchmarkResult.status === "inconclusive");
    status.textContent = selected
      ? busy ? `Using ${selected.displayName || selected.name}...` : `${selected.displayName || selected.name} selected`
      : apiKey ? "Choose a model" : "Add your API key";
    updateKeyOptions();
    benchmarkButton.textContent = benchmarking
      ? "Stop testing"
      : !apiKey
        ? "Add a key to scan"
        : !models.length
          ? "Scan & verify text models"
          : !testableModels.length
          ? "No text models to test"
          : hasUntestedModels
            ? "Verify remaining models"
            : "All text models tested";
    benchmarkButton.disabled = checking || !apiKey ||
      (busy && !benchmarking) || (!benchmarking && models.length > 0 && !hasUntestedModels);
    updateRateLimitStatus();
    context.notifyProviderChange("gemini");
  }

  function googleRequest(path, body, timeoutMs, requestOptions) {
    const generation = requestGeneration;
    const options = requestOptions || {};
    const requestKey = options.key || apiKey;
    const keyEntry = apiKeys.find((entry) => entry.secret === requestKey);
    const benchmarkKey = `gemini:${keyEntry ? keyEntry.id : "unregistered-key"}`;
    const isCancelled = () =>
      generation !== requestGeneration || Boolean(options.shouldCancel && options.shouldCancel()) ||
      Boolean(options.signal && options.signal.aborted);
    return scheduleProviderRequest(async () => {
      if (isCancelled()) throw cancelledRequestError();
      if (!requestKey) throw new Error("Add your Google AI Studio API key first.");
      if (options.onStart) options.onStart(performance.now());
      const controller = new AbortController();
      abortControllers.add(controller);
      const cancel = () => controller.abort();
      if (options.signal) {
        if (options.signal.aborted) cancel();
        else options.signal.addEventListener("abort", cancel, { once: true });
      }
      let timedOut = false;
      const timer = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs || 45000);
      let response;
      let data;
      rateStatus.textContent = "Waiting for a response from Google.";
      try {
        response = await fetch(`${API_ROOT}/${path}`, {
          method: body ? "POST" : "GET",
          headers: {
            "x-goog-api-key": requestKey,
            ...(body ? { "Content-Type": "application/json" } : {})
          },
          body: body ? JSON.stringify(body) : undefined,
          signal: controller.signal,
          cache: "no-store",
          referrerPolicy: "no-referrer"
        });
        const rateLimitInfo = parseRateLimitHeaders(response.headers);
        if (keyEntry) keyEntry.rateLimitInfo = rateLimitInfo;
        reportBenchmarkRateLimit(benchmarkKey, rateLimitInfo.requestsPerMinute);
        if (!keyEntry || keyEntry.id === activeApiKeyId) updateRateLimitStatus(keyEntry);
        data = await response.json();
      } catch (error) {
        if (isCancelled()) throw cancelledRequestError();
        if (timedOut) {
          const timeoutError = new Error("The request timed out. Check your connection and try again.");
          timeoutError.code = "REQUEST_TIMEOUT";
          throw timeoutError;
        }
        if (controller.signal.aborted) throw cancelledRequestError();
        if (response) {
          const parseError = new Error(`Google sent an unreadable reply (HTTP ${response.status}). Try again later.`);
          parseError.code = "INVALID_JSON";
          parseError.status = response.status;
          throw parseError;
        }
        rateStatus.textContent = "No response was received, so rate-limit details aren't available.";
        const networkError = new Error("Couldn't reach Google. Check your connection and try again.");
        networkError.code = "NETWORK_ERROR";
        throw networkError;
      } finally {
        window.clearTimeout(timer);
        abortControllers.delete(controller);
        if (options.signal) options.signal.removeEventListener("abort", cancel);
      }
      if (isCancelled()) throw cancelledRequestError();
      if (!response.ok) {
        const message = `${apiErrorMessage(response.status, data)} ${rateStatus.textContent}`;
        const error = new Error(message.replaceAll(requestKey, "[redacted]"));
        error.code = `HTTP_${response.status}`;
        error.status = response.status;
        error.rateLimit = rateLimitInfo.text || rateLimitInfo.summary;
        error.rateLimitInfo = rateLimitInfo;
        const retryAfter = response.headers.get("retry-after");
        if (retryAfter) {
          const seconds = Number(retryAfter);
          const retryAt = Number.isFinite(seconds)
            ? Date.now() + Math.max(0, seconds) * 1000
            : Date.parse(retryAfter);
          if (Number.isFinite(retryAt)) error.retryAt = retryAt;
        }
        throw error;
      }
      if (options.requireStatus200 && response.status !== 200) {
        const statusError = new Error(`Google returned HTTP ${response.status}; only HTTP 200 counts as verified.`);
        statusError.code = `HTTP_${response.status}`;
        statusError.status = response.status;
        throw statusError;
      }
      return data;
    }, {
      benchmark: Boolean(options.benchmark),
      shouldCancel: () =>
        generation !== requestGeneration || (options.shouldCancel && options.shouldCancel()),
      onCancel: () => generation !== requestGeneration
        ? cancelledRequestError()
        : cancelledRequestError(),
      onWait: options.onWait,
      providerId: "gemini",
      benchmarkKey,
      cooldownMs: options.cooldownMs
    });
  }

  async function fetchAllModels(key = apiKey) {
    const result = [];
    let pageToken = "";
    const seenTokens = new Set();
    let pages = 0;
    do {
      if (pageToken && seenTokens.has(pageToken)) {
        throw new Error("Google repeated part of the model list. Stopped loading models.");
      }
      if (pageToken) seenTokens.add(pageToken);
      if (++pages > MAX_MODEL_PAGES) {
        throw new Error(`The model list is too long to load. Stopped after ${MAX_MODEL_PAGES} pages.`);
      }
      const params = new URLSearchParams({ pageSize: "1000" });
      if (pageToken) params.set("pageToken", pageToken);
      const response = await googleRequest(`models?${params.toString()}`, null, 30000, { key });
      if (!response || typeof response !== "object" || Array.isArray(response) ||
        (response.models !== undefined && !Array.isArray(response.models))) {
        throw new Error("Google returned an invalid model list. Try again later.");
      }
      result.push(...(response.models || []));
      if (result.length > MAX_MODELS) {
        throw new Error(`Google returned more than ${MAX_MODELS.toLocaleString()} models. Stopped loading the list.`);
      }
      if (response.nextPageToken !== undefined && typeof response.nextPageToken !== "string") {
        throw new Error("Google returned an invalid page marker. Stopped loading models.");
      }
      pageToken = response.nextPageToken || "";
    } while (pageToken);
    return result;
  }

  function renderModelRow(model, confirmed) {
    const row = element("article", "model-row");
    const top = element("div", "model-row-top");
    const name = element("span", "model-name", model.displayName || model.name);
    const result = model.benchmarkResult;
    const inconclusive = result && result.status === "inconclusive";
    const stateLabel = element(
      "span",
      `model-state${result && result.status === "failed" ? " is-error" : inconclusive ? " is-warning" : !result ? " is-untested" : ""}`,
      result
        ? result.status === "passed" ? `Verified · ${result.latencyMs} ms`
          : inconclusive ? "Inconclusive · retry later" : "No access"
        : model.supportsGeneration ? "Not tested" : "Can't generate text"
    );
    top.append(name, stateLabel);
    const details = [modelDetails(model)];
    if (result) {
      details.push(result.status === "passed"
        ? `Latest test: ${usageDescription(result.usage)}`
        : `Latest test: ${result.error}`);
    }
    row.append(top, element("p", "model-detail", details.join(" · ")));
    if (model.supportsGeneration) {
      const actions = element("div", "model-actions");
      const testButton = element("button", "quiet-button",
        result && result.status === "passed" ? "Test again" : "Test model");
      testButton.type = "button";
      testButton.disabled = busy;
      testButton.addEventListener("click", () => testSingleModel(model));
      actions.append(testButton);
      if (confirmed) {
        const select = element("button", "quiet-button",
          selectedModel === model.name ? "Selected for chat" : "Use for chat");
        select.type = "button";
        select.setAttribute("aria-pressed", String(selectedModel === model.name));
        select.disabled = busy;
        select.addEventListener("click", () => selectConfirmedModel(model.name));
        actions.append(select);
      }
      row.append(actions);
    }
    return row;
  }

  function renderModelGroups(container, entries, limit, confirmed) {
    const ordered = sortModelsByUseAndRelease(entries);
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
    modelResults.replaceChildren();
    const query = modelSearch.value.trim().toLowerCase();
    const matches = models.filter((model) =>
      !query || `${model.name} ${model.displayName} ${normalizeModelCategory(model)}`.toLowerCase().includes(query));
    if (!matches.length) {
      modelResults.append(element("p", "field-help",
        models.length ? "No models match this search." : "Scan the catalog to find models available to this key."));
      return;
    }
    const confirmed = matches.filter((model) => model.supportsGeneration &&
      model.benchmarkResult && model.benchmarkResult.status === "passed");
    const unverified = matches.filter((model) => !confirmed.includes(model));
    if (confirmed.length) {
      modelResults.append(element("h3", "provider-model-section-title",
        `Confirmed for chat (${confirmed.length})`));
      renderModelGroups(modelResults, confirmed, confirmedLimit, true);
    } else {
      modelResults.append(element("p", "field-help provider-empty-state",
        "No verified text models yet. Scan the catalog to confirm access."));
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
      modelResults.append(disclosure);
    }
  }

  async function testSingleModel(model) {
    if (busy || checking || !model.supportsGeneration) return;
    busy = true;
    modelSummary.textContent = `Testing ${model.displayName || model.name}. This sends one short prompt.`;
    updateStatus();
    renderModels();
    let startedAt = performance.now();
    try {
      const response = await googleRequest(`${model.name}:generateContent`, {
        contents: [{ parts: [{ text: "Reply with OK." }] }],
        generationConfig: { maxOutputTokens: 3 }
      }, 45000, {
        benchmark: true,
        requireStatus200: true,
        onStart: (time) => { startedAt = time; },
        onWait: (seconds, rate) => {
          modelSummary.textContent = `Waiting ${seconds}s. Scanner pace for this key: up to ${rate} requests/minute.`;
        }
      });
      extractResponseText(response);
      model.benchmarkResult = {
        status: "passed",
        latencyMs: Math.round(performance.now() - startedAt),
        usage: response.usageMetadata || null
      };
      modelSummary.textContent = `${model.displayName || model.name} passed a live reply test.`;
    } catch (error) {
      if (error.code !== "REQUEST_CANCELLED") {
        const temporary = isInconclusiveProviderError(error);
        model.benchmarkResult = {
          status: temporary ? "inconclusive" : "failed",
          error: error.message,
          retryAt: error.retryAt || null
        };
        modelSummary.textContent = `${model.displayName || model.name} ${temporary ? "was inconclusive" : "failed"}: ${error.message}`;
      }
    } finally {
      busy = false;
      updateSummary();
      updateStatus();
      renderModels();
    }
  }

  function updateSummary() {
    const selected = models.find((model) => model.name === selectedModel);
    const generationCount = models.filter((model) => model.supportsGeneration).length;
    const passed = models.filter((model) => model.supportsGeneration && model.benchmarkResult &&
      model.benchmarkResult.status === "passed").length;
    modelSummary.textContent = models.length
      ? `${modelCount(models.length)} in the catalog; ${generationCount} support text generation; ${passed} verified with HTTP 200 and a usable reply. ${selected
        ? `${selected.displayName || selected.name} is selected. ${selected.benchmarkResult && selected.benchmarkResult.status === "passed"
          ? "A recent test passed."
          : "Test it before using it in chat."}`
        : generationCount ? "Scan to confirm key access before chat." : "None can generate text."}`
      : apiKey ? "No models were found for this key." : "Add your API key to see available models.";
  }

  function getConfirmedModels() {
    return sortModelsByUseAndRelease(models
      .filter((model) => model.supportsGeneration && model.benchmarkResult &&
        model.benchmarkResult.status === "passed")
      .map((model) => ({
        name: model.name,
        displayName: model.displayName,
        category: normalizeModelCategory(model),
        releaseDate: extractModelReleaseDate(model),
        catalogDate: extractModelCatalogDate(model),
        inputTokenLimit: model.inputTokenLimit,
        contextWindow: model.inputTokenLimit,
        maxOutputTokens: model.outputTokenLimit,
        details: modelDetails(model)
      })));
  }

  function selectConfirmedModel(modelName) {
    if (busy) return false;
    const model = models.find((entry) => entry.name === modelName && entry.supportsGeneration &&
      entry.benchmarkResult && entry.benchmarkResult.status === "passed");
    if (!model) return false;
    selectedModel = model.name;
    saveActiveKeyState();
    updateSummary();
    renderModels();
    updateStatus();
    return true;
  }

  async function checkModels() {
    if (checking || busy) return false;
    const key = keyInput.value.trim();
    if (key) {
      if (!storeKey(key)) return false;
      clearActiveKeyModelAccess();
    }
    if (!key && activeApiKeyId) {
      const active = apiKeys.find((entry) => entry.id === activeApiKeyId);
      apiKey = active ? active.secret : "";
    }
    if (!apiKey) {
      context.report("Enter your Google AI Studio API key first.", true);
      keyInput.focus();
      return false;
    }
    checking = true;
    clearActiveKeyModelAccess();
    showUnverified = false;
    confirmedLimit = MODEL_PAGE_SIZE;
    unverifiedLimit = MODEL_PAGE_SIZE;
    modelSummary.textContent = "Loading models. This won't test text generation.";
    modelResults.replaceChildren();
    benchmarkResults.hidden = true;
    updateStatus();
    try {
      const listed = await fetchAllModels();
      models = listed.map((model) => {
        if (!model || typeof model !== "object" || typeof model.name !== "string" ||
          !/^models\/[a-z0-9._-]+$/i.test(model.name)) {
          throw new Error("Google returned a model with an invalid name. Try listing models again.");
        }
        const methods = Array.isArray(model.supportedGenerationMethods)
          ? model.supportedGenerationMethods.filter((method) => typeof method === "string")
          : [];
        return {
          ...model,
          displayName: typeof model.displayName === "string" && model.displayName.trim()
            ? model.displayName.trim()
            : model.name,
          supportedGenerationMethods: methods,
          supportsGeneration: methods.includes("generateContent"),
          category: normalizeModelCategory({
            name: model.name,
            displayName: model.displayName,
            category: methods.includes("generateContent") ? "Text generation" : "Other",
            chatSupported: methods.includes("generateContent")
          }),
          benchmarkResult: null
        };
      });
      models = models.filter((model, index, entries) =>
        entries.findIndex((candidate) => candidate.name === model.name) === index);
      updateSummary();
      renderModels();
      context.report(
        models.length
          ? `Found ${modelCount(models.length)}; ${models.filter((model) => model.supportsGeneration).length} can generate text.`
          : "No models were found for this key.",
        !models.length
      );
      return Boolean(models.length);
    } catch (error) {
      if (error.code !== "REQUEST_CANCELLED") {
        modelSummary.textContent = error.message;
        context.report(error.message, true);
      }
      return false;
    } finally {
      checking = false;
      updateStatus();
    }
  }

  async function runBenchmark() {
    if (benchmarking) {
      cancelBenchmark = true;
      abortControllers.forEach((controller) => controller.abort());
      benchmarkButton.disabled = true;
      benchmarkButton.textContent = "Stopping tests...";
      return;
    }
    if (!apiKey) {
      context.report("Add a Google AI Studio API key before scanning models.", true);
      keyInput.focus();
      return;
    }
    if (!models.length) {
      const loaded = await checkModels();
      if (!loaded || busy) return;
    }
    const untestedModels = models.filter((model) => model.supportsGeneration &&
      (!model.benchmarkResult || model.benchmarkResult.status === "inconclusive"));
    const targets = untestedModels;
    if (!targets.length || busy) return;
    const active = activeKey();
    const safeRate = getSafeBenchmarkRate(active && active.rateLimitInfo &&
      active.rateLimitInfo.requestsPerMinute);
    const estimatedMinutes = Math.ceil(targets.length / safeRate);
    if (!window.confirm(
      `This sends one short prompt to all ${targets.length} untested text models, one at a time. ` +
      `At the current safety pace of up to ${safeRate} requests per minute, this could take about ${estimatedMinutes} minute${estimatedMinutes === 1 ? "" : "s"}. ` +
      `You can stop at any time. The scan stops on rate limits or transient errors; requests may use quota or incur charges. Continue?`
    )) return;
    busy = true;
    benchmarking = true;
    cancelBenchmark = false;
    benchmarkResults.hidden = false;
    benchmarkResults.replaceChildren(element("h4", "", "Test results"));
    const progress = element("p", "field-help", "");
    progress.setAttribute("role", "status");
    benchmarkResults.append(progress);
    let completed = 0;
    let failures = 0;
    let inconclusive = 0;
    let rateLimited = false;
    let stopReason = "";
    updateStatus();
    try {
      for (let index = 0; index < targets.length; index += 1) {
        const model = targets[index];
        if (cancelBenchmark) break;
        progress.textContent = `Testing model ${index + 1} of ${targets.length}: ${model.displayName || model.name}`;
        let result;
        let startedAt = 0;
        let stopAfterError = false;
        try {
          const response = await googleRequest(`${model.name}:generateContent`, {
            contents: [{ parts: [{ text: "Reply with OK." }] }],
            generationConfig: { maxOutputTokens: 3 }
          }, 45000, {
            benchmark: true,
            requireStatus200: true,
            onStart: (time) => { startedAt = time; },
            onWait: (seconds, rate) => {
              progress.textContent = `Waiting ${seconds}s. Scanner pace for this key: up to ${rate} requests/minute.`;
            },
            shouldCancel: () => cancelBenchmark
          });
          extractResponseText(response);
          result = {
            status: "passed",
            latencyMs: Math.round(performance.now() - startedAt),
            usage: response.usageMetadata || null
          };
        } catch (error) {
          if (cancelBenchmark) break;
          const temporary = isInconclusiveProviderError(error);
          stopAfterError = shouldStopBenchmark(error);
          result = {
            status: temporary ? "inconclusive" : "failed",
            error: error.message,
            retryAt: error.retryAt || null
          };
          if (temporary) inconclusive += 1;
          else failures += 1;
          if (error.status === 429) {
            rateLimited = true;
            stopReason = `Google rate-limited the key. ${error.message}`;
          } else if (error.status === 401) {
            stopReason = "Google rejected this API key (HTTP 401). Check the key and project settings before scanning again.";
          } else if (error.status === 400) {
            stopReason = `Google rejected the test request (HTTP 400). The scan stopped to avoid repeating it. ${error.message}`;
          } else if (temporary) {
            stopReason = `The scan paused after a temporary failure. ${error.message}`;
          }
        }
        completed += 1;
        model.benchmarkResult = result;
        renderModels();
        const line = element("div", "benchmark-row");
        line.append(
          element("span", "", model.displayName || model.name),
          element("span", "", result.status === "passed"
            ? `${result.latencyMs} ms · ${usageDescription(result.usage)}`
            : result.error)
        );
        benchmarkResults.append(line);
        if (rateLimited || cancelBenchmark || stopReason || stopAfterError) break;
      }
    } finally {
      const wasCancelled = cancelBenchmark;
      benchmarking = false;
      cancelBenchmark = false;
      busy = false;
      progress.textContent = stopReason
        ? `Paused after ${completed} of ${modelCount(targets.length)}. ${stopReason} No remaining models were requested.`
        : wasCancelled
          ? `Stopped. Tested ${completed} of ${modelCount(targets.length)}.`
          : `Batch complete: ${completed} tested, ${failures} denied, ${inconclusive} inconclusive. Only HTTP 200 replies with usable text are verified.`;
      updateStatus();
      updateSummary();
    }
  }

  keyForm.addEventListener("submit", (event) => {
    event.preventDefault();
    checkModels();
  });
  keyInput.addEventListener("input", updateKeyOptions);
  addKeyButton.addEventListener("click", () => {
    const secret = keyInput.value.trim();
    if (!secret || busy || checking) return;
    cancelRequests("The request was stopped because the active key changed.");
    if (!storeKey(secret)) return;
    clearActiveKeyModelAccess();
    modelSearch.value = "";
    showUnverified = false;
    confirmedLimit = MODEL_PAGE_SIZE;
    unverifiedLimit = MODEL_PAGE_SIZE;
    modelResults.replaceChildren();
    benchmarkResults.replaceChildren();
    benchmarkResults.hidden = true;
    updateSummary();
    updateStatus();
    context.report("Key added to this tab. Scan & verify text models when you're ready.", false);
  });
  keySelect.addEventListener("change", () => {
    if (busy || checking) return;
    const active = apiKeys.find((entry) => entry.id === keySelect.value);
    if (!active) return;
    cancelRequests("The request was stopped because the active key changed.");
    saveActiveKeyState();
    activeApiKeyId = active.id;
    loadActiveKeyState();
    modelSearch.value = "";
    showUnverified = false;
    confirmedLimit = MODEL_PAGE_SIZE;
    unverifiedLimit = MODEL_PAGE_SIZE;
    modelResults.replaceChildren();
    benchmarkResults.replaceChildren();
    benchmarkResults.hidden = true;
    hideKeyInput();
    updateSummary();
    updateStatus();
    context.report("Active key changed. Scan models to check access.", false);
  });
  modelSearch.addEventListener("input", () => {
    confirmedLimit = MODEL_PAGE_SIZE;
    unverifiedLimit = MODEL_PAGE_SIZE;
    renderModels();
  });
  showKey.addEventListener("click", () => {
    const visible = keyInput.type === "password";
    keyInput.type = visible ? "text" : "password";
    showKey.textContent = visible ? "Hide" : "Show";
    showKey.setAttribute("aria-label", visible ? "Hide API key" : "Show API key");
    showKey.setAttribute("aria-pressed", String(visible));
  });
  clearButton.addEventListener("click", () => {
    const index = apiKeys.findIndex((entry) => entry.id === activeApiKeyId);
    if (index < 0 || busy || checking) return;
    cancelRequests("The request was stopped because the API key was cleared.");
    saveActiveKeyState();
    const removed = apiKeys.splice(index, 1)[0];
    removed.secret = "";
    const next = apiKeys[Math.min(index, apiKeys.length - 1)];
    activeApiKeyId = next ? next.id : "";
    loadActiveKeyState();
    keyInput.value = "";
    hideKeyInput();
    models = [];
    selectedModel = "";
    cancelBenchmark = true;
    modelResults.replaceChildren();
    benchmarkResults.replaceChildren();
    benchmarkResults.hidden = true;
    updateKeyOptions();
    updateSummary();
    updateStatus();
    context.report("Active key removed from this tab. Chat history is unchanged.", false);
  });
  benchmarkButton.addEventListener("click", runBenchmark);

  updateStatus();
  return {
    chatProvider: {
      isReady,
      getConfirmedModels,
      getSelectedModel() {
        return selectedModel;
      },
      canSelectConfirmedModel() {
        return !busy && getConfirmedModels().length > 0;
      },
      selectConfirmedModel,
      getRotationSlots() {
        saveActiveKeyState();
        return apiKeys.map((key) => ({
          keyId: key.id,
          keyLabel: key.label,
          models: (key.models || [])
            .filter((model) => model.supportsGeneration && model.benchmarkResult &&
              model.benchmarkResult.status === "passed")
            .map((model) => ({
              name: model.name,
              displayName: model.displayName || model.name,
              contextWindow: model.inputTokenLimit,
              maxOutputTokens: model.outputTokenLimit
            }))
        }));
      },
      async sendWithSlot({ keyId, modelName, history, instructions, signal }) {
        if (busy) throw new Error("Gemini is handling another request.");
        const key = apiKeys.find((entry) => entry.id === keyId);
        const model = key && (key.models || []).find((entry) =>
          entry.name === modelName && entry.supportsGeneration && entry.benchmarkResult &&
          entry.benchmarkResult.status === "passed");
        if (!key || !model) throw new Error("The requested Google AI Studio key and model are not confirmed.");
        busy = true;
        updateStatus();
        try {
          const body = {
            contents: history,
            generationConfig: { maxOutputTokens: 1024 }
          };
          if (instructions) body.systemInstruction = { parts: [{ text: instructions }] };
          const startedAt = performance.now();
          const response = await googleRequest(`${modelName}:generateContent`, body, 60000, {
            key: key.secret,
            signal,
            cooldownMs: 30000
          });
          const text = extractResponseText(response);
          model.benchmarkResult = {
            status: "passed",
            latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
            usage: response.usageMetadata || null
          };
          if (key.id === activeApiKeyId) {
            saveActiveKeyState();
            updateSummary();
            renderModels();
          }
          return {
            text,
            usage: response.usageMetadata ? usageDescription(response.usageMetadata) : "",
            providerId: "gemini",
            providerName: "Google AI Studio",
            keyLabel: key.label,
            modelName
          };
        } finally {
          busy = false;
          updateStatus();
        }
      },
      async send({ history, instructions }) {
        if (!isReady() || busy) throw new Error("Gemini isn't ready. Check its setup in Plugins.");
        busy = true;
        updateStatus();
        try {
          const body = {
            contents: history,
            generationConfig: { maxOutputTokens: 1024 }
          };
          if (instructions) body.systemInstruction = { parts: [{ text: instructions }] };
          const startedAt = performance.now();
          const response = await googleRequest(`${selectedModel}:generateContent`, body, 60000);
          const text = extractResponseText(response);
          const selected = models.find((model) => model.name === selectedModel);
          if (selected) {
            selected.benchmarkResult = {
              status: "passed",
              latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
              usage: response.usageMetadata || null
            };
            updateSummary();
            renderModels();
          }
          return {
            text,
            usage: response.usageMetadata ? usageDescription(response.usageMetadata) : ""
          };
        } finally {
          busy = false;
          updateStatus();
        }
      },
      label() {
        return isReady() ? "Model ready" : "Set up a provider";
      }
    },
    dispose() {
      cancelBenchmark = true;
      cancelRequests("The request was stopped because Gemini was turned off.");
      apiKey = "";
      apiKeys.forEach((entry) => { entry.secret = ""; });
      apiKeys.length = 0;
      activeApiKeyId = "";
      selectedModel = "";
      models = [];
      keyInput.value = "";
      hideKeyInput();
      root.remove();
      context.notifyProviderChange("gemini");
    }
  };
}
