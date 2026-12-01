import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { classifyProvider, detectProvider, parseKeyCSV } from "./api-key-csv-organizer.js";

const pluginDirectory = path.dirname(fileURLToPath(import.meta.url));

test("parses quoted CSV fields, BOM, provider labels, and Cloudflare account IDs", () => {
  const rows = parseKeyCSV(
    "\uFEFFapi_key,provider,account_id\r\n" +
      '"AIzaAbcdefghijklmnop123456789",Google AI Studio,\r\n' +
      '"opaque,key,with commas",Cloudflare Workers AI,acct-123\r\n'
  );

  assert.equal(rows.length, 2);
  assert.equal(rows[0].providerId, "gemini");
  assert.equal(rows[0].source, "label-and-prefix");
  assert.equal(rows[1].key, "opaque,key,with commas");
  assert.equal(rows[1].providerId, "cloudflare-workers-ai");
  assert.equal(rows[1].accountId, "acct-123");
});

test("detects only supported distinctive prefixes and requires review for conflicts", () => {
  assert.equal(detectProvider("AIzaAbcdefghijklmnop123456789"), "gemini");
  assert.equal(detectProvider("gsk_abcdefghijk123456"), "groq");
  assert.equal(detectProvider("sk-or-v1-0123456789abcdef"), "openrouter");
  assert.equal(detectProvider("nvapi-abcdefghijk123456"), "nvidia-nim");
  assert.equal(detectProvider("opaque-provider-token"), "");
  assert.deepEqual(classifyProvider("gsk_abcdefghijk123456", "Mistral"), {
    providerId: "",
    detectedProviderId: "groq",
    source: "conflict"
  });
  assert.equal(classifyProvider("opaque-provider-token", "Cerebras").providerId, "cerebras");
});

test("accepts common plural key headers and service-provider column names", () => {
  const rows = parseKeyCSV("API Keys,Service Provider\nopaque-token-123,Cerebras\n");
  assert.equal(rows[0].key, "opaque-token-123");
  assert.equal(rows[0].providerId, "cerebras");
});

test("rejects malformed or oversized CSV and never guesses from generic key shapes", () => {
  assert.throws(() => parseKeyCSV('api_key\n"unfinished'), /unclosed quoted value/);
  assert.throws(() => parseKeyCSV(`api_key\n${"x".repeat(1024 * 1024 + 1)}`), /1 MB limit/);
  assert.equal(parseKeyCSV("plain-token")[0].providerId, "");
});

test("organizer code has no network or persistent-storage access", () => {
  const source = fs.readFileSync(path.join(pluginDirectory, "api-key-csv-organizer.js"), "utf8");
  assert.doesNotMatch(
    source,
    /\b(fetch|XMLHttpRequest|WebSocket|localStorage|sessionStorage|indexedDB)\b|document\.cookie/
  );
});
