import assert from "node:assert/strict";
import test from "node:test";
import {
  extractModelCatalogDate,
  extractModelReleaseDate,
  getBenchmarkOutputLimit,
  getSafeBenchmarkRate,
  isInconclusiveProviderError,
  isTruncatedProviderReply,
  normalizeModelCategory,
  parseRateLimitHeaders,
  reportBenchmarkRateLimit,
  scheduleProviderRequest,
  shouldStopBenchmark,
  sortModelsByUseAndRelease
} from "../plugins/provider-host.js";

test("rate-limit parsing reports RPM only with documented request-limit semantics", () => {
  const standard = parseRateLimitHeaders(new Headers({
    "ratelimit-limit": "120;w=60",
    "ratelimit-remaining": "37"
  }), {
    limitHeader: "ratelimit-limit",
    requestLimitIsPerMinute: true
  });
  assert.equal(standard.requestsPerMinute, 120);
  assert.equal(standard.remainingRequests, 37);

  const undocumentedStandard = parseRateLimitHeaders(new Headers({
    "ratelimit-limit": "120;w=60"
  }));
  assert.equal(undocumentedStandard.requestsPerMinute, null);

  const unavailable = parseRateLimitHeaders(new Headers());
  assert.equal(unavailable.hasHeaders, false);
  assert.match(unavailable.summary, /did not expose rate-limit headers/);

  const unwindowed = parseRateLimitHeaders(new Headers({
    "x-ratelimit-limit-requests": "60",
    "x-ratelimit-remaining-requests": "12"
  }));
  assert.equal(unwindowed.requestsPerMinute, null);
  assert.equal(unwindowed.remainingRequests, 12);

  const providerDocumented = parseRateLimitHeaders(new Headers({
    "x-ratelimit-limit-requests": "30"
  }), {
    limitHeader: "x-ratelimit-limit-requests",
    requestLimitIsPerMinute: true
  });
  assert.equal(providerDocumented.requestsPerMinute, 30);

  const groqHeaders = parseRateLimitHeaders(new Headers({
    "x-ratelimit-limit-requests": "14400",
    "x-ratelimit-limit-tokens": "18000"
  }));
  assert.equal(groqHeaders.requestsPerMinute, null);
  assert.match(groqHeaders.summary, /x-ratelimit-limit-tokens: 18000/);
});

test("benchmark output retries grow only to the model's declared output limit", () => {
  assert.deepEqual([0, 1, 2, 3].map((attempt) => getBenchmarkOutputLimit(attempt)), [32, 128, 512, 512]);
  assert.equal(getBenchmarkOutputLimit(2, 128), 128);
  assert.equal(getBenchmarkOutputLimit(1, 16), 16);
  assert.equal(getBenchmarkOutputLimit(-1), 32);
  assert.equal(getBenchmarkOutputLimit(Number.NaN), 32);
});

test("truncated replies are recognized across OpenAI-compatible and Cohere-style responses", () => {
  assert.equal(isTruncatedProviderReply({ choices: [{ finish_reason: "length" }] }), true);
  assert.equal(isTruncatedProviderReply({ message: { finish_reason: "MAX_TOKENS" } }), true);
  assert.equal(isTruncatedProviderReply({ result: { finishReason: "max_tokens" } }), true);
  assert.equal(isTruncatedProviderReply({ choices: [{ finish_reason: "stop" }] }), false);
  assert.equal(isTruncatedProviderReply({}), false);
});

test("model sorting distinguishes explicit release dates from catalog creation dates", () => {
  const models = [
    { name: "release-old", category: "Text generation", providerName: "Provider A", releaseDate: "2024-01-01" },
    { name: "release-new", category: "Text generation", providerName: "Provider A", releaseDate: "2025-01-01" },
    { name: "catalog-old", category: "Text generation", providerName: "Provider A", catalogDate: "2024-02-01" },
    { name: "catalog-new", category: "Text generation", providerName: "Provider A", catalogDate: "2025-02-01" },
    { name: "undated", category: "Text generation", providerName: "Provider A" }
  ];

  assert.deepEqual(sortModelsByUseAndRelease(models).map((model) => model.name), [
    "release-new",
    "release-old",
    "catalog-new",
    "catalog-old",
    "undated"
  ]);
  assert.match(extractModelReleaseDate({ release_date: "2025-01-01" }), /^2025-01-01T/);
  assert.equal(extractModelReleaseDate({ created: 1735689600 }), "");
  assert.match(extractModelCatalogDate({ created: 1735689600 }), /^2025-01-01T/);
  assert.equal(extractModelReleaseDate({ releaseDate: "999999999999999999" }), "");
});

test("model sorting groups by task and provider, then known release date newest-first", () => {
  const models = [
    { name: "text-old", category: "Text generation", providerName: "Provider A", releaseDate: "2024-01-01" },
    { name: "text-new", category: "Text generation", providerName: "Provider A", releaseDate: "2025-01-01" },
    { name: "text-unknown", category: "Text generation", providerName: "Provider A" },
    { name: "image", category: "Image generation", providerName: "Provider A", releaseDate: "2025-02-01" },
    { name: "qwen-coder", category: "Text generation", providerName: "Provider A", releaseDate: "2025-03-01" },
    { name: "o3", category: "Text generation", providerName: "Provider A", releaseDate: "2025-04-01" },
    { name: "text-other-provider", category: "Text generation", providerName: "Provider B", releaseDate: "2026-01-01" }
  ];

  assert.equal(normalizeModelCategory(models[4]), "Coding");
  assert.equal(normalizeModelCategory(models[5]), "Reasoning and decision-making");
  assert.deepEqual(sortModelsByUseAndRelease(models).map((model) => model.name), [
    "text-new",
    "text-old",
    "text-unknown",
    "text-other-provider",
    "image",
    "qwen-coder",
    "o3"
  ]);
});

test("rate limits and transient failures stop a scan while model-specific denials remain isolated", () => {
  assert.equal(shouldStopBenchmark({ status: 429 }), true);
  assert.equal(shouldStopBenchmark({ status: 401 }), true);
  assert.equal(shouldStopBenchmark({ status: 500 }), true);
  assert.equal(shouldStopBenchmark({ code: "NETWORK_ERROR" }), true);
  assert.equal(shouldStopBenchmark({ status: 404 }), false);
  assert.equal(isInconclusiveProviderError({ status: 429 }), true);
  assert.equal(isInconclusiveProviderError({ status: 404 }), false);
});

test("benchmark pacing is independent per key and tightens when RPM is reported", async () => {
  const originalNow = Date.now;
  const originalWindow = globalThis.window;
  let now = 2000000000000;
  let timerId = 0;
  Date.now = () => now;
  globalThis.window = {
    setTimeout(callback, delay) {
      now += delay;
      const id = ++timerId;
      queueMicrotask(callback);
      return id;
    },
    clearTimeout() {}
  };

  try {
    const starts = [];
    await scheduleProviderRequest(() => starts.push(now), {
      benchmark: true,
      benchmarkKey: "provider:key-a"
    });

    await scheduleProviderRequest(() => starts.push(now), {
      benchmark: true,
      benchmarkKey: "provider:key-b"
    });
    assert.equal(starts[1], starts[0], "A different key should have its own rate window.");

    reportBenchmarkRateLimit("provider:key-fast", 40);
    await scheduleProviderRequest(() => starts.push(now), {
      benchmark: true,
      benchmarkKey: "provider:key-fast"
    });
    const fastStart = starts[starts.length - 1];
    await scheduleProviderRequest(() => starts.push(now), {
      benchmark: true,
      benchmarkKey: "provider:key-fast"
    });
    assert.ok(starts[starts.length - 1] - fastStart >= 6000);
    assert.equal(getSafeBenchmarkRate(40), 10);
    assert.equal(getSafeBenchmarkRate(null), 4);
  } finally {
    Date.now = originalNow;
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});
