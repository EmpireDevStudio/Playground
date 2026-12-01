export function classifyProviderError(error) {
  const status = Number(error && error.status);
  const code = String(error && error.code || "");
  const message = String(error && error.message || "").toLowerCase();

  if (code === "REQUEST_CANCELLED") return { kind: "cancelled", retryable: false };
  if (code === "SERVICE_COOLDOWN") return { kind: "cooldown", retryable: true };
  if (status === 401 || status === 403) return { kind: "auth", retryable: true };
  if (status === 429 || /rate.?limit|quota exceeded|too many requests/.test(message)) {
    return { kind: "rate-limit", retryable: true };
  }
  if ((status === 400 || status === 413 || status === 422) &&
    /context|payload|token limit|too large|maximum input|request size/.test(message)) {
    return { kind: "payload", retryable: true };
  }
  if (code === "INVALID_JSON") return { kind: "invalid-json", retryable: true };
  if (status === 502 || status === 503 || status === 504 || status === 529 ||
    code === "REQUEST_TIMEOUT" || code === "NETWORK_ERROR") {
    return { kind: "transient", retryable: true };
  }
  if (status >= 500) return { kind: "server", retryable: true };
  if (status >= 400) return { kind: "request", retryable: true };
  return { kind: "unknown", retryable: true };
}

export function retryAtForError(error, now, fallbackMs = 30000) {
  const retryAt = Number(error && error.retryAt);
  return Number.isFinite(retryAt) && retryAt > now ? retryAt : now + fallbackMs;
}

export function projectStatusLabel(kind) {
  const labels = {
    auth: "Key needs attention",
    cooldown: "Service cooldown",
    "rate-limit": "Rate limited",
    payload: "Reducing request size",
    "invalid-json": "Repairing structured reply",
    transient: "Switching provider",
    server: "Provider unavailable",
    request: "Trying another model",
    unknown: "Trying another provider"
  };
  return labels[kind] || "Working";
}
