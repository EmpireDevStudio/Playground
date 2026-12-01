import { isInconclusiveProviderError } from "./provider-host.js";

const MAX_TRANSIENT_RETRIES = 2;
const MAX_RATE_LIMIT_WAIT_MS = 30000;

function isCancelled(signal) {
  return Boolean(signal && signal.aborted);
}

function cancellationError() {
  const error = new Error("Benchmarking was cancelled.");
  error.code = "REQUEST_CANCELLED";
  return error;
}

function isRetryable(error) {
  return Boolean(error && (
    error.status === 429 ||
    error.status >= 500 ||
    ["NETWORK_ERROR", "REQUEST_TIMEOUT", "INVALID_JSON", "MODEL_OUTPUT_TRUNCATED"].includes(error.code)
  ));
}

function retryDelay(error, attempt) {
  if (error.status === 429) {
    const delay = Number.isFinite(error.retryAt) ? Math.max(0, error.retryAt - Date.now()) : Infinity;
    return delay <= MAX_RATE_LIMIT_WAIT_MS ? delay : null;
  }
  return Math.min(4000, 500 * (2 ** attempt));
}

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (isCancelled(signal)) {
      reject(cancellationError());
      return;
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener("abort", cancel);
      resolve();
    }, ms);
    function cancel() {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      reject(cancellationError());
    }
    if (signal) signal.addEventListener("abort", cancel, { once: true });
  });
}

export async function runBenchmarkSuite(options) {
  const results = [];
  let stoppedProvider = "";
  const stoppedKeys = new Set();

  for (const target of options.targets) {
    if (isCancelled(options.signal)) throw cancellationError();
    if (stoppedProvider && stoppedProvider === target.providerId) continue;
    if (stoppedKeys.has(`${target.providerId}:${target.keyId}`)) continue;

    options.onProgress?.({ state: "testing", target });
    let result;
    let outputRetryCount = 0;
    for (let attempt = 0; attempt <= MAX_TRANSIENT_RETRIES; attempt += 1) {
      try {
        result = await options.verify(target, {
          signal: options.signal,
          attempt,
          outputRetryCount,
          onWait: (seconds) => options.onProgress?.({ state: "waiting", target, seconds })
        });
        break;
      } catch (error) {
        if (error && error.code === "REQUEST_CANCELLED") throw error;
        if (error && error.code === "MODEL_OUTPUT_TRUNCATED") outputRetryCount += 1;
        if (!isRetryable(error) || attempt === MAX_TRANSIENT_RETRIES) {
          result = {
            status: isRetryable(error) ? "inconclusive" : "failed",
            error: error.message || "The provider request failed.",
            retryAt: error.retryAt || null
          };
          if (isInconclusiveProviderError(error)) stoppedProvider = target.providerId;
          if (error.status === 401) stoppedKeys.add(`${target.providerId}:${target.keyId}`);
          break;
        }

        const delay = retryDelay(error, attempt);
        if (delay === null) {
          result = {
            status: "inconclusive",
            error: error.message || "The provider is rate-limiting this key.",
            retryAt: error.retryAt || null
          };
          stoppedProvider = target.providerId;
          break;
        }
        options.onProgress?.({ state: "retrying", target, attempt: attempt + 1, delay });
        await wait(delay, options.signal);
      }
    }

    const completed = { ...target, ...result };
    results.push(completed);
    options.onProgress?.({ state: "result", target, result: completed });
  }

  return results;
}

