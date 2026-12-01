import assert from "node:assert/strict";
import test from "node:test";
import { runBenchmarkSuite } from "../plugins/benchmark-engine.js";
import { extractResponseText } from "../plugins/gemini/gemini.js";

test("Google MAX_TOKENS responses are recognized for a larger-budget retry", () => {
  assert.throws(
    () => extractResponseText({
      candidates: [{ content: { parts: [] }, finishReason: "MAX_TOKENS" }]
    }),
    (error) => error.code === "MODEL_OUTPUT_TRUNCATED"
  );
  assert.equal(extractResponseText({
    candidates: [{ content: { parts: [{ text: "OK" }] }, finishReason: "STOP" }]
  }), "OK");
});

test("retries bounded transient failures and records the successful probe", async () => {
  const calls = [];
  const results = await runBenchmarkSuite({
    targets: [{ providerId: "provider", keyId: "key", modelName: "model" }],
    async verify(target, options) {
      calls.push(options.attempt);
      if (options.attempt === 0) {
        const error = new Error("Temporary network interruption.");
        error.code = "NETWORK_ERROR";
        throw error;
      }
      return { status: "passed", latencyMs: 120 };
    }
  });

  assert.deepEqual(calls, [0, 1]);
  assert.equal(results[0].status, "passed");
  assert.equal(results[0].latencyMs, 120);
});

test("retries truncated output with increasing attempt numbers", async () => {
  const attempts = [];
  const results = await runBenchmarkSuite({
    targets: [
      { providerId: "google", keyId: "key", modelName: "model" },
      { providerId: "google", keyId: "key", modelName: "next-model" }
    ],
    async verify(target, options) {
      attempts.push(`${target.modelName}:${options.attempt}:${options.outputRetryCount}`);
      if (target.modelName === "model" && options.attempt < 2) {
        const error = new Error("Google stopped before replying (MAX_TOKENS).");
        error.code = "MODEL_OUTPUT_TRUNCATED";
        throw error;
      }
      return { status: "passed", latencyMs: 200 };
    }
  });

  assert.deepEqual(attempts, [
    "model:0:0",
    "model:1:1",
    "model:2:2",
    "next-model:0:0"
  ]);
  assert.deepEqual(results.map((result) => result.status), ["passed", "passed"]);
});

test("a rate limit stops further probes for that key but allows other keys and providers", async () => {
  const calls = [];
  const results = await runBenchmarkSuite({
    targets: [
      { providerId: "limited", keyId: "key-a", modelName: "one" },
      { providerId: "limited", keyId: "key-a", modelName: "two" },
      { providerId: "limited", keyId: "key-b", modelName: "three" },
      { providerId: "healthy", keyId: "key-c", modelName: "four" }
    ],
    async verify(target) {
      calls.push(`${target.providerId}:${target.modelName}`);
      if (target.keyId === "key-a") {
        const error = new Error("Rate limited.");
        error.status = 429;
        error.retryAt = Date.now() + 60000;
        throw error;
      }
      return { status: "passed" };
    }
  });

  assert.deepEqual(calls, ["limited:one", "limited:three", "healthy:four"]);
  assert.deepEqual(results.map((result) => result.status), ["inconclusive", "skipped", "passed", "passed"]);
  assert.match(results[1].error, /other keys will still be tested/);
});

test("an exhausted transient failure stops further probes for that provider", async () => {
  const calls = [];
  const results = await runBenchmarkSuite({
    targets: [
      { providerId: "unstable", keyId: "key-a", modelName: "one" },
      { providerId: "unstable", keyId: "key-a", modelName: "two" },
      { providerId: "unstable", keyId: "key-b", modelName: "three" },
      { providerId: "healthy", keyId: "key-c", modelName: "four" }
    ],
    async verify(target, options) {
      calls.push(`${target.providerId}:${target.modelName}:${options.attempt}`);
      if (target.providerId === "unstable") {
        const error = new Error("Provider temporarily unavailable.");
        error.status = 503;
        throw error;
      }
      return { status: "passed" };
    }
  });

  assert.deepEqual(calls, [
    "unstable:one:0",
    "unstable:one:1",
    "unstable:one:2",
    "healthy:four:0"
  ]);
  assert.deepEqual(results.map((result) => result.status), ["inconclusive", "skipped", "skipped", "passed"]);
});

test("an invalid key skips its remaining models without blocking another key", async () => {
  const calls = [];
  const results = await runBenchmarkSuite({
    targets: [
      { providerId: "provider", keyId: "bad-key", modelName: "one" },
      { providerId: "provider", keyId: "bad-key", modelName: "two" },
      { providerId: "provider", keyId: "good-key", modelName: "three" }
    ],
    async verify(target) {
      calls.push(`${target.keyId}:${target.modelName}`);
      if (target.keyId === "bad-key") {
        const error = new Error("Invalid API key.");
        error.status = 401;
        throw error;
      }
      return { status: "passed" };
    }
  });

  assert.deepEqual(calls, ["bad-key:one", "good-key:three"]);
  assert.deepEqual(results.map((result) => result.status), ["failed", "skipped", "passed"]);
});

test("model-specific errors are isolated and do not retry the model", async () => {
  const calls = [];
  const results = await runBenchmarkSuite({
    targets: [
      { providerId: "provider", keyId: "key", modelName: "unavailable" },
      { providerId: "provider", keyId: "key", modelName: "available" }
    ],
    async verify(target) {
      calls.push(target.modelName);
      if (target.modelName === "unavailable") {
        const error = new Error("Model not found.");
        error.status = 404;
        throw error;
      }
      return { status: "passed" };
    }
  });

  assert.deepEqual(calls, ["unavailable", "available"]);
  assert.deepEqual(results.map((result) => result.status), ["failed", "passed"]);
});
