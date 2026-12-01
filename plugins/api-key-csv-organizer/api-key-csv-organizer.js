export const MAX_FILE_BYTES = 1024 * 1024;
const MAX_SOURCE_CHARACTERS = 1024 * 1024;
const MAX_RECORDS = 200;
const IDLE_CLEAR_MS = 5 * 60 * 1000;

export const PROVIDERS = Object.freeze([
  { id: "gemini", name: "Google AI Studio (Gemini)", aliases: ["google", "google ai studio", "gemini"] },
  { id: "groq", name: "GroqCloud", aliases: ["groqcloud", "groq"] },
  { id: "openrouter", name: "OpenRouter", aliases: ["open router"] },
  { id: "cloudflare-workers-ai", name: "Cloudflare Workers AI", aliases: ["cloudflare", "workers ai"] },
  { id: "mistral", name: "Mistral AI", aliases: ["mistral ai"] },
  { id: "nvidia-nim", name: "NVIDIA NIM", aliases: ["nvidia", "nim"] },
  { id: "vercel-ai-gateway", name: "Vercel AI Gateway", aliases: ["vercel", "ai gateway"] },
  { id: "zai", name: "Z.ai (GLM)", aliases: ["z.ai", "glm"] },
  { id: "cohere", name: "Cohere", aliases: [] },
  { id: "cerebras", name: "Cerebras", aliases: [] }
]);

const KEY_PREFIXES = [
  { id: "gemini", pattern: /^AIza[A-Za-z0-9_-]{8,}$/ },
  { id: "groq", pattern: /^gsk_[A-Za-z0-9_-]{8,}$/ },
  { id: "openrouter", pattern: /^sk-or-v1-[A-Fa-f0-9]{12,}$/ },
  { id: "nvidia-nim", pattern: /^nvapi-[A-Za-z0-9_-]{8,}$/ }
];

const KEY_HEADERS = new Set([
  "api_key",
  "api_keys",
  "apikey",
  "api_token",
  "key",
  "key_value",
  "token",
  "secret",
  "secret_key",
  "access_token"
]);
const PROVIDER_HEADERS = new Set([
  "provider",
  "provider_name",
  "service",
  "service_name",
  "service_provider"
]);
const ACCOUNT_HEADERS = new Set(["account_id", "accountid", "account"]);

function normalizeLabel(value) {
  return String(value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function normalizeHeader(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export function detectProvider(key) {
  if (typeof key !== "string") return "";
  const value = key.trim();
  if (value.length < 12) return "";
  return KEY_PREFIXES.find((entry) => entry.pattern.test(value))?.id || "";
}

function providerIdFromLabel(value) {
  const normalized = normalizeLabel(value);
  if (!normalized) return "";
  const provider = PROVIDERS.find((entry) =>
    [entry.id, entry.name, ...entry.aliases].some((candidate) => normalizeLabel(candidate) === normalized)
  );
  return provider?.id || "";
}

export function classifyProvider(key, providerHint = "") {
  const hint = String(providerHint || "").trim();
  const labeledProviderId = providerIdFromLabel(hint);
  const detectedProviderId = detectProvider(key);

  if (hint && !labeledProviderId) {
    return {
      providerId: "",
      detectedProviderId,
      source: detectedProviderId ? "unrecognized-label" : "unknown"
    };
  }
  if (labeledProviderId && detectedProviderId && labeledProviderId !== detectedProviderId) {
    return { providerId: "", detectedProviderId, source: "conflict" };
  }
  if (labeledProviderId) {
    return {
      providerId: labeledProviderId,
      detectedProviderId,
      source: detectedProviderId ? "label-and-prefix" : "label"
    };
  }
  if (detectedProviderId) {
    return { providerId: detectedProviderId, detectedProviderId, source: "prefix" };
  }
  return { providerId: "", detectedProviderId: "", source: "unknown" };
}

function parseCsvMatrix(source) {
  if (typeof source !== "string") throw new Error("CSV content must be text.");
  if (source.length > MAX_SOURCE_CHARACTERS) throw new Error("CSV is larger than the 1 MB limit.");

  const text = source.replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  let afterQuote = false;

  const pushField = () => {
    row.push(field);
    field = "";
    afterQuote = false;
  };
  const pushRow = () => {
    pushField();
    if (row.some((value) => value.trim())) {
      rows.push(row);
      if (rows.length > MAX_RECORDS + 1) throw new Error("CSV has more than 200 key rows.");
    }
    row = [];
  };

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
          afterQuote = true;
        }
      } else {
        field += character;
      }
      continue;
    }

    if (afterQuote) {
      if (character === ",") {
        pushField();
      } else if (character === "\n" || character === "\r") {
        if (character === "\r" && text[index + 1] === "\n") index += 1;
        pushRow();
      } else if (!/\s/.test(character)) {
        throw new Error("CSV contains unexpected text after a quoted value.");
      }
      continue;
    }

    if (character === '"') {
      if (field.length) throw new Error("CSV contains a quote inside an unquoted value.");
      quoted = true;
    } else if (character === ",") {
      pushField();
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && text[index + 1] === "\n") index += 1;
      pushRow();
    } else {
      field += character;
    }
  }

  if (quoted) throw new Error("CSV contains an unclosed quoted value.");
  if (field.length || row.length || afterQuote) pushRow();
  return rows;
}

export function parseKeyCSV(source) {
  const rows = parseCsvMatrix(source);
  if (!rows.length) throw new Error("CSV contains no API key rows.");

  const firstRowHeaders = rows[0].map(normalizeHeader);
  const hasHeader = firstRowHeaders.some((value) =>
    KEY_HEADERS.has(value) || PROVIDER_HEADERS.has(value) || ACCOUNT_HEADERS.has(value)
  );
  let keyIndex = 0;
  let providerIndex = rows[0].length > 1 ? 1 : -1;
  let accountIndex = rows[0].length > 2 ? 2 : -1;
  let dataStart = 0;

  if (hasHeader) {
    keyIndex = firstRowHeaders.findIndex((value) => KEY_HEADERS.has(value));
    providerIndex = firstRowHeaders.findIndex((value) => PROVIDER_HEADERS.has(value));
    accountIndex = firstRowHeaders.findIndex((value) => ACCOUNT_HEADERS.has(value));
    if (keyIndex < 0) throw new Error("CSV needs an api_key or key column.");
    dataStart = 1;
  }

  const records = [];
  for (let rowIndex = dataStart; rowIndex < rows.length; rowIndex += 1) {
    const values = rows[rowIndex];
    const key = String(values[keyIndex] || "").trim();
    if (!key) continue;

    if (records.length >= MAX_RECORDS) throw new Error("CSV has more than 200 key rows.");
    const providerHint = String(values[providerIndex] || "").trim();
    const accountId = String(values[accountIndex] || "").trim();
    const classification = classifyProvider(key, providerHint);
    records.push({
      rowNumber: rowIndex + 1,
      key,
      providerHint,
      accountId,
      providerId: classification.providerId,
      detectedProviderId: classification.detectedProviderId,
      source: classification.source,
      classificationSource: classification.source
    });
  }

  if (!records.length) throw new Error("CSV contains no API key rows.");
  return records;
}

function maskKey(key) {
  if (!key) return "Key cleared from review";
  const suffix = key.slice(-4);
  return suffix ? `Hidden · ends with ${suffix}` : "Hidden key";
}

export function readFile(file) {
  if (typeof file.text === "function") return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(String(reader.result || "")), { once: true });
    reader.addEventListener("error", () => reject(new Error("File read failed.")), { once: true });
    reader.readAsText(file);
  });
}

function findProvider(providerId) {
  return PROVIDERS.find((provider) => provider.id === providerId);
}

function getDescription(record) {
  if (record.importStatus === "imported") {
    return "Imported to this provider's tab memory. The key was cleared from the CSV review and has not been tested.";
  }
  if (record.importStatus === "duplicate") {
    return "Already present in this provider's tab memory. The duplicate CSV copy was cleared.";
  }
  if (record.importStatus === "limit") return "This provider already has the maximum number of keys. Remove a key, then retry.";
  if (record.importStatus === "provider-disabled") return "Enable this provider add-on, then retry the import.";
  if (record.importStatus === "missing-fields") return "A required provider setting is missing. Complete it in the row or provider settings, then retry.";
  if (record.importStatus === "busy") return "This provider is busy. Wait for its current request to finish, then retry.";
  if (record.importStatus === "failed") return "The provider could not import this row. Its key remains available for retry.";
  const detectedName = findProvider(record.detectedProviderId)?.name;
  const selectedName = findProvider(record.providerId)?.name;
  const labeledName = findProvider(providerIdFromLabel(record.providerHint))?.name;

  if (record.source === "conflict") {
    const hintedName = findProvider(providerIdFromLabel(record.providerHint))?.name || record.providerHint;
    return `CSV label says ${hintedName}, but the key format suggests ${detectedName}. Choose the correct provider.`;
  }
  if (record.source === "unrecognized-label") {
    return `CSV service label was not recognized${detectedName ? `; the key format suggests ${detectedName}` : ""}. Choose a provider.`;
  }
  if (record.source === "prefix") {
    return `Likely ${detectedName || selectedName}, based on a recognizable key prefix.`;
  }
  if (record.source === "label-and-prefix") {
    return `CSV label and key format both suggest ${labeledName || detectedName}.`;
  }
  if (record.source === "label") {
    return `${labeledName || selectedName} was named in the CSV; the key format does not independently identify a provider.`;
  }
  if (record.source === "manual") return `You selected ${selectedName}. The key has not been tested.`;
  return "Provider not identified. Select a service to review this key.";
}

export function mount(context) {
  if (!context?.root || typeof context.settingsMarkup !== "string") {
    throw new Error("API Key CSV Organizer requires its settings view.");
  }

  const root = context.root;
  root.innerHTML = context.settingsMarkup;
  const fileInput = root.querySelector("#api-key-csv-file");
  const status = root.querySelector("#api-key-csv-status");
  const summary = root.querySelector("#api-key-csv-summary");
  const results = root.querySelector("#api-key-csv-results");
  const clearButton = root.querySelector("#api-key-csv-clear");
  const importButton = root.querySelector("#api-key-csv-import");
  if (!fileInput || !status || !summary || !results || !clearButton || !importButton) {
    throw new Error("API Key CSV Organizer settings markup is incomplete.");
  }

  let records = [];
  let loadGeneration = 0;
  let idleTimer = 0;
  let disposed = false;

  function isReadyForImport(record) {
    return Boolean(record.key && record.providerId &&
      (record.providerId !== "cloudflare-workers-ai" || record.accountId.trim()));
  }

  function updateImportButton() {
    importButton.disabled = !records.some(isReadyForImport);
  }

  function updateSummary() {
    const assigned = records.filter((record) => record.providerId).length;
    const unresolved = records.length - assigned;
    const cloudflareMissingAccount = records.filter(
      (record) => record.key && record.providerId === "cloudflare-workers-ai" && !record.accountId.trim()
    ).length;
    const ready = records.filter(isReadyForImport).length;
    const imported = records.filter((record) => record.importStatus === "imported").length;
    const parts = [`${records.length} key row${records.length === 1 ? "" : "s"}`];
    if (assigned) parts.push(`${assigned} with a provider selection`);
    if (unresolved) parts.push(`${unresolved} need${unresolved === 1 ? "s" : ""} review`);
    if (ready) parts.push(`${ready} ready to import`);
    if (imported) parts.push(`${imported} imported`);
    if (cloudflareMissingAccount) {
      parts.push(`${cloudflareMissingAccount} Cloudflare row${cloudflareMissingAccount === 1 ? "" : "s"} need an account ID`);
    }
    summary.textContent = parts.join(" · ");
  }

  function renderRows() {
    results.replaceChildren();
    records.forEach((record) => {
      const article = document.createElement("article");
      article.className = "api-key-csv-row";
      article.setAttribute("role", "listitem");

      const meta = document.createElement("div");
      meta.className = "api-key-csv-row-meta";
      const keyLabel = document.createElement("div");
      keyLabel.className = "api-key-csv-row-key";
      keyLabel.textContent = `Row ${record.rowNumber} · ${maskKey(record.key)}`;
      const description = document.createElement("p");
      description.textContent = getDescription(record);
      meta.append(keyLabel, description);

      const service = document.createElement("div");
      service.className = "api-key-csv-row-service";
      const label = document.createElement("label");
      const select = document.createElement("select");
      const selectId = `api-key-csv-provider-${record.rowNumber}`;
      label.htmlFor = selectId;
      label.textContent = `Provider for row ${record.rowNumber}`;
      select.id = selectId;
      const placeholder = document.createElement("option");
      placeholder.value = "";
      placeholder.textContent = "Choose a provider";
      select.append(placeholder);
      PROVIDERS.forEach((provider) => {
        const option = document.createElement("option");
        option.value = provider.id;
        option.textContent = provider.name;
        select.append(option);
      });
      select.value = record.providerId;

      const accountNote = document.createElement("p");
      accountNote.className = "api-key-csv-account-note";
      accountNote.hidden = true;
      accountNote.textContent = "Cloudflare Workers AI requires an account ID for each key.";
      const accountLabel = document.createElement("label");
      const accountInput = document.createElement("input");
      const accountInputId = `api-key-csv-account-${record.rowNumber}`;
      accountLabel.htmlFor = accountInputId;
      accountLabel.textContent = `Cloudflare account ID for row ${record.rowNumber}`;
      accountInput.id = accountInputId;
      accountInput.type = "text";
      accountInput.autocomplete = "off";
      accountInput.spellcheck = false;
      accountInput.value = record.accountId;
      accountInput.placeholder = "Enter account ID";
      accountInput.setAttribute("aria-required", "true");
      const updateDetails = () => {
        description.textContent = getDescription(record);
        const isCloudflare = record.providerId === "cloudflare-workers-ai";
        accountNote.hidden = !isCloudflare || Boolean(record.accountId.trim());
        accountLabel.hidden = !isCloudflare || record.importStatus === "imported" || record.importStatus === "duplicate";
        accountInput.hidden = accountLabel.hidden;
      };
      select.addEventListener("change", () => {
        record.providerId = select.value;
        record.source = select.value ? "manual" : record.classificationSource;
        if (record.key) record.importStatus = "";
        updateDetails();
        updateSummary();
        updateImportButton();
        resetIdleTimer();
      });
      accountInput.addEventListener("input", () => {
        record.accountId = accountInput.value.trim();
        if (record.key) record.importStatus = "";
        updateDetails();
        updateSummary();
        updateImportButton();
        resetIdleTimer();
      });
      updateDetails();
      service.append(label, select, accountNote, accountLabel, accountInput);
      article.append(meta, service);
      results.append(article);
    });
    clearButton.disabled = records.length === 0;
    updateSummary();
    updateImportButton();
  }

  function forgetRecords(message) {
    loadGeneration += 1;
    if (idleTimer) window.clearTimeout(idleTimer);
    idleTimer = 0;
    records.forEach((record) => {
      record.key = "";
      record.accountId = "";
      record.providerHint = "";
    });
    records = [];
    results.replaceChildren();
    summary.textContent = "No rows to review.";
    clearButton.disabled = true;
    importButton.disabled = true;
    fileInput.value = "";
    status.textContent = message;
  }

  function resetIdleTimer() {
    if (idleTimer) window.clearTimeout(idleTimer);
    if (!records.length || disposed) return;
    idleTimer = window.setTimeout(() => {
      forgetRecords("Keys cleared after five minutes without activity.");
    }, IDLE_CLEAR_MS);
  }

  async function handleFileChange() {
    const file = fileInput.files?.[0];
    if (!file) return;
    const generation = ++loadGeneration;
    records.forEach((record) => {
      record.key = "";
      record.accountId = "";
      record.providerHint = "";
    });
    records = [];
    results.replaceChildren();
    summary.textContent = "No rows to review.";
    clearButton.disabled = true;
    importButton.disabled = true;
    if (idleTimer) window.clearTimeout(idleTimer);
    idleTimer = 0;
    fileInput.value = "";

    if (!file.name.toLowerCase().endsWith(".csv")) {
      status.textContent = "Choose a .csv file.";
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      status.textContent = "CSV exceeds the 1 MB file limit. Choose a smaller file.";
      return;
    }

    status.textContent = "Reading CSV locally…";
    try {
      const content = await readFile(file);
      if (disposed || generation !== loadGeneration) return;
      records = parseKeyCSV(content);
      renderRows();
      status.textContent = "CSV reviewed locally. No provider requests were made.";
      resetIdleTimer();
    } catch (error) {
      if (disposed || generation !== loadGeneration) return;
      status.textContent = error instanceof Error ? error.message : "The CSV could not be read.";
    }
  }

  function handleActivity() {
    resetIdleTimer();
  }

  function handlePageHide() {
    forgetRecords("Keys cleared when the page closed.");
  }

  function handleClear() {
    forgetRecords("Loaded keys cleared from this tab.");
  }

  function importReadyKeys() {
    const readyRecords = records.filter(isReadyForImport);
    if (!readyRecords.length) {
      status.textContent = "Assign a provider to at least one key row before importing.";
      return;
    }

    if (typeof context.getApiKeyImportProviders !== "function") {
      status.textContent = "Provider import is unavailable in this app version.";
      return;
    }

    let providers;
    try {
      providers = context.getApiKeyImportProviders();
      if (!Array.isArray(providers)) throw new Error("The provider list is unavailable.");
    } catch (error) {
      status.textContent = error instanceof Error
        ? `Couldn't load provider import controls: ${error.message}`
        : "Couldn't load provider import controls.";
      return;
    }

    const providerMap = new Map(providers.map((provider) => [provider.id, provider]));
    const grouped = new Map();
    const outcomes = [];
    const failures = [];
    readyRecords.forEach((record) => {
      if (!grouped.has(record.providerId)) grouped.set(record.providerId, []);
      grouped.get(record.providerId).push(record);
    });

    for (const [providerId, providerRecords] of grouped) {
      const provider = providerMap.get(providerId);
      if (!provider || typeof provider.importKeys !== "function") {
        providerRecords.forEach((record) => {
          record.importStatus = "provider-disabled";
          outcomes.push(record.importStatus);
        });
        continue;
      }

      try {
        const batch = provider.importKeys(providerRecords.map((record) => ({
          key: record.key,
          fields: { accountId: record.accountId }
        })));
        if (!batch || !Array.isArray(batch.results)) {
          throw new Error("The provider returned an invalid import result.");
        }
        providerRecords.forEach((record, index) => {
          const result = batch.results.find((entry) => entry && entry.index === index);
          const outcome = result && result.status;
          record.importStatus = outcome === "added" ? "imported"
            : ["duplicate", "limit", "missing-fields", "busy"].includes(outcome) ? outcome
              : "failed";
          outcomes.push(record.importStatus);
          if (record.importStatus === "imported" || record.importStatus === "duplicate") {
            record.key = "";
            record.accountId = "";
          }
        });
      } catch (error) {
        providerRecords.forEach((record) => {
          record.importStatus = "failed";
          outcomes.push(record.importStatus);
        });
        failures.push(`${provider.name || providerId}: ${
          error instanceof Error ? error.message : "The provider could not import this batch."
        }`);
      }
    }

    const totals = outcomes.reduce((counts, outcome) => {
      counts[outcome] = (counts[outcome] || 0) + 1;
      return counts;
    }, {});
    const messages = [];
    if (totals.imported) messages.push(`${totals.imported} imported`);
    if (totals.duplicate) messages.push(`${totals.duplicate} already present`);
    if (totals.limit) messages.push(`${totals.limit} at provider key limits`);
    if (totals["provider-disabled"]) messages.push(`${totals["provider-disabled"]} provider add-ons disabled`);
    if (totals["missing-fields"]) messages.push(`${totals["missing-fields"]} missing provider settings`);
    if (totals.busy) messages.push(`${totals.busy} providers busy`);
    if (totals.failed) messages.push(`${totals.failed} failed`);
    const notReady = records.filter((record) => record.key && !isReadyForImport(record)).length;
    if (notReady) messages.push(`${notReady} unresolved row${notReady === 1 ? "" : "s"} skipped`);
    if (failures.length) messages.push(failures.join("; "));
    status.textContent = `Import finished: ${messages.join(", ") || "no keys imported"}. No provider requests were made; use Model Benchmark to test imported keys.`;
    renderRows();
    resetIdleTimer();
  }

  fileInput.addEventListener("change", handleFileChange);
  clearButton.addEventListener("click", handleClear);
  importButton.addEventListener("click", importReadyKeys);
  root.addEventListener("pointerdown", handleActivity, { passive: true });
  root.addEventListener("keydown", handleActivity);
  window.addEventListener("pagehide", handlePageHide);

  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      fileInput.removeEventListener("change", handleFileChange);
      clearButton.removeEventListener("click", handleClear);
      importButton.removeEventListener("click", importReadyKeys);
      root.removeEventListener("pointerdown", handleActivity);
      root.removeEventListener("keydown", handleActivity);
      window.removeEventListener("pagehide", handlePageHide);
      forgetRecords("Loaded keys cleared when leaving this settings view.");
    }
  };
}
