/* ============================================================================
   A.I Dev Studio — v9-team.js
   Live Per-Key Gemini Model Benchmark & Stress-Test Engine +
   Harmonious Multi-Model AI Team Coordinator (Strict Single-Writer File Law).
   Classic script (no ES modules) — attaches to window.V9Team & window.V9.team.
   ============================================================================ */
(function (global) {
  'use strict';

  const V9 = global.V9 || (global.V9 = {});
  const DB = V9.db;
  const U = V9.u || {
    clamp: (n, lo, hi) => Math.max(lo, Math.min(hi, n)),
    uid: (p = 'id') => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    safeJsonParse: (s, fb = null) => { try { return JSON.parse(s); } catch (_) { return fb; } }
  };

  const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
  const LS_BENCHMARK_KEY = 'ai_dev_studio_benchmark_profile_v1';
  const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

  // Curated popular-order Gemini model catalog
  const CURATED_MODELS = [
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', family: '2.5', modalities: ['text', 'code', 'json', 'reasoning'], supportsThinking: true, rankBias: 10 },
    { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', family: '2.5', modalities: ['text', 'code', 'json', 'reasoning'], supportsThinking: true, rankBias: 8 },
    { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite', family: '2.5', modalities: ['text', 'code', 'json'], supportsThinking: true, rankBias: 6 },
    { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash', family: '2.0', modalities: ['text', 'code', 'json'], supportsThinking: false, rankBias: 7 },
    { id: 'gemini-2.0-flash-lite', label: 'Gemini 2.0 Flash-Lite', family: '2.0', modalities: ['text', 'json'], supportsThinking: false, rankBias: 4 },
    { id: 'gemini-2.0-flash-preview-image-generation', label: 'Gemini 2.0 Flash Image Gen', family: '2.0-img', modalities: ['text', 'image-gen'], supportsThinking: false, rankBias: 5 },
    { id: 'gemini-1.5-pro', label: 'Gemini 1.5 Pro', family: '1.5', modalities: ['text', 'code', 'json', 'reasoning'], supportsThinking: false, rankBias: 7 },
    { id: 'gemini-1.5-flash', label: 'Gemini 1.5 Flash', family: '1.5', modalities: ['text', 'code', 'json'], supportsThinking: false, rankBias: 5 },
    { id: 'imagen-3.0-generate-002', label: 'Imagen 3.0', family: 'imagen', modalities: ['image-gen'], supportsThinking: false, rankBias: 5 }
  ];

  const SKILL_TAGS = [
    'architecture-skeleton',
    'r-and-d-research',
    'code-editing',
    'css-visual-craft',
    'bug-review',
    'note-patching',
    'short-summaries',
    'grand-scheme-audit',
    'image-generation'
  ];

  function createEmptyProfile() {
    return {
      id: 'active_benchmark_profile',
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
      updatedAt: null,
      lastBenchmarkAt: 0,
      lastPromptDismissedAt: 0,
      customModels: [],
      models: {},   // modelId -> model benchmark record
      matrix: {},   // keyId -> { [modelId]: cell }
      teamOverrides: {
        lockedEditorModelId: null, // optional user pin; null = auto-pick #1 code-editing
        coordinatorModelId: null
      }
    };
  }

  let _profile = createEmptyProfile();
  let _benchAbort = null;
  let _isBenchmarking = false;

  // ---------------------------------------------------------------------------
  // Dynamic Error Interpretation (Never confuse RPM/TPM/Input with Daily Quota)
  // ---------------------------------------------------------------------------
  function parseRetryAfterMs(headers, payload) {
    try {
      if (headers && typeof headers.get === 'function') {
        const ra = headers.get('retry-after');
        if (ra) {
          const sec = Number(ra);
          if (Number.isFinite(sec) && sec > 0) return Math.ceil(sec * 1000);
          const dt = Date.parse(ra);
          if (Number.isFinite(dt) && dt > Date.now()) return dt - Date.now();
        }
      }
      const details = payload && payload.error && Array.isArray(payload.error.details) ? payload.error.details : [];
      for (const d of details) {
        if (d && d.retryDelay) {
          const m = String(d.retryDelay).match(/^(\d+(?:\.\d+)?)s$/i);
          if (m) return Math.ceil(Number(m[1]) * 1000);
        }
      }
      const msg = (payload && payload.error && payload.error.message) || '';
      const msgMatch = msg.match(/retry in\s+(\d+(?:\.\d+)?)\s*(s|sec|seconds|ms|m|min|minutes)/i);
      if (msgMatch) {
        const val = Number(msgMatch[1]);
        const unit = msgMatch[2].toLowerCase();
        if (unit.startsWith('ms')) return Math.ceil(val);
        if (unit.startsWith('m')) return Math.ceil(val * 60000);
        return Math.ceil(val * 1000);
      }
    } catch (_) {}
    return 0;
  }

  function classifyGeminiError(status, payload, headers) {
    const errObj = (payload && payload.error) || {};
    const msg = String(errObj.message || '').toLowerCase();
    const gStatus = String(errObj.status || '').toUpperCase();
    const detailsText = JSON.stringify(errObj.details || []).toLowerCase();
    const combined = `${msg} ${detailsText}`;
    const retryAfterMs = parseRetryAfterMs(headers, payload);

    if (status === 401 || status === 403 || /api key not valid|permission_denied|unauthenticated/i.test(combined)) {
      return { kind: 'invalid_key', fatalForKey: true, fatalForModel: false, retryable: false, retryAfterMs: 0, summary: 'Invalid or unauthorized API key' };
    }
    if (status === 404 || gStatus === 'NOT_FOUND' || /is not found for api version|not supported for generatecontent/i.test(combined)) {
      return { kind: 'model_not_found', fatalForKey: false, fatalForModel: true, retryable: false, retryAfterMs: 0, summary: 'Model unavailable or unsupported for generateContent' };
    }
    if (status === 400 || gStatus === 'INVALID_ARGUMENT') {
      if (/thinking|thinkingbudget|thinkinglevel|thinking_config/i.test(combined)) {
        return { kind: 'thinking_unsupported', fatalForKey: false, fatalForModel: false, retryable: true, retryAfterMs: 0, adjust: 'omit_thinking', summary: 'Thinking config unsupported — retrying without thinkingConfig' };
      }
      if (/max_output_tokens|maxoutputtokens|output token/i.test(combined)) {
        return { kind: 'output_ceiling', fatalForKey: false, fatalForModel: false, retryable: true, retryAfterMs: 0, adjust: 'halve_output', summary: 'maxOutputTokens exceeded model cap — halving output ceiling' };
      }
      if (/token|context|too large|exceeds the maximum number of tokens|input.*limit/i.test(combined)) {
        return { kind: 'oversized_input', fatalForKey: false, fatalForModel: false, retryable: true, retryAfterMs: 0, adjust: 'halve_input', summary: 'Input exceeded context window — halving input size' };
      }
      if (/modality|image|response_mime_type|unsupported/i.test(combined)) {
        return { kind: 'modality_mismatch', fatalForKey: false, fatalForModel: false, retryable: true, retryAfterMs: 0, adjust: 'fallback_text', summary: 'Modality parameter mismatch — adapting request' };
      }
      return { kind: 'invalid_argument', fatalForKey: false, fatalForModel: false, retryable: false, retryAfterMs: 0, summary: errObj.message || 'Bad request (400)' };
    }
    if (status === 429 || gStatus === 'RESOURCE_EXHAUSTED') {
      const isDaily = /per[\s_-]*day|daily|rpd|tpd|requests_per_day|tokens_per_day|generativelanguage\.googleapis\.com\/generate_requests_per_model_per_day/i.test(combined);
      if (isDaily) {
        return {
          kind: 'daily_quota',
          fatalForKey: false,
          fatalForModel: false,
          stopImmediately: true,
          retryable: false,
          retryAfterMs: retryAfterMs || 60 * 60 * 1000,
          summary: 'Confirmed daily quota exhausted (RPD/TPD)'
        };
      }
      return {
        kind: 'short_term_rate_limit',
        fatalForKey: false,
        fatalForModel: false,
        stopImmediately: retryAfterMs > 60000,
        retryable: retryAfterMs <= 60000,
        retryAfterMs: retryAfterMs || 4000,
        adjust: 'pace_and_shrink',
        summary: 'Short-term RPM/TPM rate limit — pacing & adjusting load'
      };
    }
    if (status >= 500) {
      return { kind: 'transient_server', fatalForKey: false, fatalForModel: false, retryable: true, retryAfterMs: 2000, adjust: 'pace', summary: `Server ${status} — retrying` };
    }
    return { kind: 'unknown_error', fatalForKey: false, fatalForModel: false, retryable: false, retryAfterMs, summary: errObj.message || `HTTP ${status}` };
  }

  // ---------------------------------------------------------------------------
  // Skill Scoring & Transparent Reasoning
  // ---------------------------------------------------------------------------
  function computeSkillProfile(rec) {
    const modalities = new Set(rec.modalities || ['text']);
    const latency = rec.latencyMs || 2500;
    const speedScore = latency <= 900 ? 10 : latency <= 1800 ? 8 : latency <= 3500 ? 6 : latency <= 6500 ? 4 : 2;
    const inCap = rec.safeInputTokens || 8192;
    const outCap = rec.safeOutputTokens || 2048;
    const cert = U.clamp(Math.round((rec.certainty || 50) / 10), 1, 10);
    const hasThink = Boolean(rec.safeThinking && rec.safeThinking !== 'none');
    const codeOk = Boolean(rec.probes && rec.probes.codePass);
    const jsonOk = Boolean(rec.probes && rec.probes.jsonPass);
    const reasonOk = Boolean(rec.probes && rec.probes.reasoningPass);
    const imgOk = modalities.has('image-gen') && Boolean(rec.probes && rec.probes.imagePass);
    const familyBias = /2\.5-pro/i.test(rec.id) ? 2 : /pro/i.test(rec.id) ? 1.5 : /2\.5-flash(?!-lite)/i.test(rec.id) ? 1 : /lite/i.test(rec.id) ? -0.5 : 0;

    const skills = {};
    const reasoning = {};

    const mk = (val, why) => {
      const s = U.clamp(Math.round(val), 1, 10);
      return { score: s, why };
    };

    if (modalities.has('text') || modalities.has('code')) {
      const arch = mk(
        4 + (hasThink ? 2 : 0) + (inCap >= 65536 ? 1.5 : inCap >= 16384 ? 0.5 : 0) + (outCap >= 8192 ? 1 : 0) + (reasonOk ? 1 : 0) + familyBias * 0.6,
        `Thinking=${rec.safeThinking || 'none'}, Input=${inCap.toLocaleString()} tok, Output=${outCap.toLocaleString()} tok, Certainty=${rec.certainty}%`
      );
      skills['architecture-skeleton'] = arch.score;
      reasoning['architecture-skeleton'] = arch.why;

      const rd = mk(
        4 + (inCap >= 32768 ? 1.5 : 0.5) + (outCap >= 8192 ? 1 : 0) + (hasThink ? 1.5 : 0) + (reasonOk ? 1 : 0) + familyBias * 0.5,
        `Context=${inCap.toLocaleString()} tok, Reasoning=${reasonOk ? 'pass' : 'basic'}, Speed=${latency}ms`
      );
      skills['r-and-d-research'] = rd.score;
      reasoning['r-and-d-research'] = rd.why;

      const codeEdit = mk(
        (codeOk ? 5 : 2) + (outCap >= 16384 ? 2 : outCap >= 8192 ? 1 : 0) + (hasThink ? 1.5 : 0) + (cert >= 8 ? 0.5 : 0) + familyBias * 0.8,
        `Code probe=${codeOk ? 'pass' : 'unverified'}, Output ceiling=${outCap.toLocaleString()} tok, Thinking=${rec.safeThinking || 'none'}, Certainty=${rec.certainty}%`
      );
      skills['code-editing'] = codeEdit.score;
      reasoning['code-editing'] = codeEdit.why;

      const cssCraft = mk(
        (codeOk ? 4.5 : 2) + (outCap >= 8192 ? 1.5 : 0.5) + (hasThink ? 1.5 : 0) + (speedScore >= 6 ? 1 : 0) + familyBias * 0.6,
        `Code probe=${codeOk ? 'pass' : 'unverified'}, Output=${outCap.toLocaleString()} tok, Latency=${latency}ms`
      );
      skills['css-visual-craft'] = cssCraft.score;
      reasoning['css-visual-craft'] = cssCraft.why;

      const bugRev = mk(
        4 + (reasonOk ? 2 : 0) + (hasThink ? 1.5 : 0) + (inCap >= 32768 ? 1 : 0) + familyBias * 0.6,
        `Reasoning=${reasonOk ? 'pass' : 'basic'}, Input=${inCap.toLocaleString()} tok, Thinking=${rec.safeThinking || 'none'}`
      );
      skills['bug-review'] = bugRev.score;
      reasoning['bug-review'] = bugRev.why;

      const notePatch = mk(
        (jsonOk ? 5.5 : 2.5) + (speedScore * 0.35) + (cert >= 7 ? 1 : 0),
        `Strict JSON probe=${jsonOk ? 'pass' : 'unverified'}, Speed=${latency}ms`
      );
      skills['note-patching'] = notePatch.score;
      reasoning['note-patching'] = notePatch.why;

      const summaries = mk(
        4 + (speedScore * 0.45) + (cert >= 7 ? 1 : 0),
        `Fast response (${latency}ms), Certainty=${rec.certainty}%`
      );
      skills['short-summaries'] = summaries.score;
      reasoning['short-summaries'] = summaries.why;

      const grandAudit = mk(
        3.5 + (inCap >= 65536 ? 2.5 : inCap >= 32768 ? 1.5 : 0) + (hasThink ? 1.5 : 0) + (reasonOk ? 1 : 0) + familyBias * 0.6,
        `Large context=${inCap.toLocaleString()} tok, Reasoning=${reasonOk ? 'pass' : 'basic'}`
      );
      skills['grand-scheme-audit'] = grandAudit.score;
      reasoning['grand-scheme-audit'] = grandAudit.why;
    }

    if (modalities.has('image-gen')) {
      const imgScore = mk(imgOk ? 8.5 : 2, imgOk ? 'Passed lightweight image-gen probe' : 'Image-gen probe unverified/failed');
      skills['image-generation'] = imgScore.score;
      reasoning['image-generation'] = imgScore.why;
    }

    return { skills, reasoning };
  }

  // ---------------------------------------------------------------------------
  // Persistence (IndexedDB benchmarkProfiles + localStorage fallback)
  // ---------------------------------------------------------------------------
  async function loadProfile() {
    let loaded = null;
    if (DB && typeof DB.get === 'function') {
      try {
        loaded = await DB.get('benchmarkProfiles', 'active_benchmark_profile');
      } catch (_) {}
    }
    if (!loaded && typeof localStorage !== 'undefined') {
      try {
        loaded = U.safeJsonParse(localStorage.getItem(LS_BENCHMARK_KEY), null);
      } catch (_) {}
    }
    if (loaded && typeof loaded === 'object') {
      _profile = Object.assign(createEmptyProfile(), loaded);
      if (!_profile.models) _profile.models = {};
      if (!_profile.matrix) _profile.matrix = {};
      if (!_profile.customModels) _profile.customModels = [];
      if (!_profile.teamOverrides) _profile.teamOverrides = { lockedEditorModelId: null, coordinatorModelId: null };
    }
    return _profile;
  }

  async function saveProfile() {
    _profile.updatedAt = new Date().toISOString();
    if (typeof localStorage !== 'undefined') {
      try { localStorage.setItem(LS_BENCHMARK_KEY, JSON.stringify(_profile)); } catch (_) {}
    }
    if (DB && typeof DB.put === 'function') {
      try { await DB.put('benchmarkProfiles', _profile); } catch (_) {}
    }
    return _profile;
  }

  function exportBenchmarkJson() {
    return JSON.stringify(_profile, null, 2);
  }

  async function importBenchmarkJson(jsonText) {
    const parsed = typeof jsonText === 'string' ? U.safeJsonParse(jsonText, null) : jsonText;
    if (!parsed || typeof parsed !== 'object' || !parsed.models || !parsed.matrix) {
      throw new Error('Invalid Benchmark Profile JSON.');
    }
    _profile = Object.assign(createEmptyProfile(), parsed, { id: 'active_benchmark_profile' });
    await saveProfile();
    return _profile;
  }

  // ---------------------------------------------------------------------------
  // Low-level Probe with 5-Attempt Experimentation
  // ---------------------------------------------------------------------------
  function buildFillerTokens(approxTokens) {
    const wordsNeeded = Math.max(10, Math.round(approxTokens * 0.72));
    const unit = 'architecture module dependency state verification token ';
    const repeats = Math.ceil(wordsNeeded / 6);
    return unit.repeat(repeats).slice(0, approxTokens * 4);
  }

  async function executeProbeWithExperiments(apiKey, modelId, probeCfg, logFn, signal) {
    let inputTokens = probeCfg.inputTokens || 256;
    let outputTokens = probeCfg.outputTokens || 512;
    let thinkingBudget = probeCfg.thinkingBudget; // null/undefined = omit, 0/1024/4096/8192
    let useJsonMime = Boolean(probeCfg.expectJson);
    const maxAttempts = 5;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (signal && signal.aborted) throw new DOMException('Aborted', 'AbortError');
      const promptText = probeCfg.buildPrompt
        ? probeCfg.buildPrompt(inputTokens)
        : `Respond concisely.\n${inputTokens > 512 ? buildFillerTokens(inputTokens) + '\n' : ''}${probeCfg.prompt || 'Reply with OK.'}`;

      const generationConfig = { maxOutputTokens: outputTokens };
      if (useJsonMime) generationConfig.responseMimeType = 'application/json';
      if (typeof thinkingBudget === 'number' && thinkingBudget > 0) {
        generationConfig.thinkingConfig = { thinkingBudget };
      }

      const body = {
        contents: [{ role: 'user', parts: [{ text: promptText }] }],
        generationConfig
      };
      if (probeCfg.systemPrompt) {
        body.systemInstruction = { parts: [{ text: probeCfg.systemPrompt }] };
      }

      const url = `${GEMINI_API_BASE}/${encodeURIComponent(modelId)}:generateContent`;
      const t0 = Date.now();
      let res;
      let payload = null;
      try {
        res = await fetch(url, {
          method: 'POST',
          signal,
          headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        payload = await res.json().catch(() => null);
      } catch (netErr) {
        if (netErr && netErr.name === 'AbortError') throw netErr;
        if (attempt === maxAttempts) {
          return { ok: false, errorKind: 'network_error', summary: netErr.message || 'Network error', attempts: attempt };
        }
        await new Promise((r) => setTimeout(r, 1200 * attempt));
        continue;
      }

      const latencyMs = Date.now() - t0;

      if (res.ok) {
        const cand = payload && payload.candidates && payload.candidates[0];
        const parts = (cand && cand.content && cand.content.parts) || [];
        const text = parts.map((p) => p.text || '').join('');
        const hasImage = parts.some((p) => p.inlineData && p.inlineData.data);
        const usage = (payload && payload.usageMetadata) || {};
        return {
          ok: true,
          latencyMs,
          text,
          hasImage,
          usage,
          attempts: attempt,
          settledInputTokens: inputTokens,
          settledOutputTokens: outputTokens,
          settledThinkingBudget: thinkingBudget || 0
        };
      }

      const diag = classifyGeminiError(res.status, payload, res.headers);
      if (logFn) logFn(`[${modelId}] Attempt ${attempt}/${maxAttempts}: ${diag.summary}`);

      if (diag.fatalForKey || diag.fatalForModel || diag.stopImmediately || !diag.retryable) {
        return {
          ok: false,
          errorKind: diag.kind,
          fatalForKey: diag.fatalForKey,
          fatalForModel: diag.fatalForModel,
          retryAfterMs: diag.retryAfterMs || 0,
          summary: diag.summary,
          attempts: attempt
        };
      }

      // Adapt experimental parameters for next attempt
      if (diag.adjust === 'omit_thinking') {
        thinkingBudget = undefined;
      } else if (diag.adjust === 'halve_output') {
        outputTokens = Math.max(512, Math.floor(outputTokens / 2));
      } else if (diag.adjust === 'halve_input') {
        inputTokens = Math.max(512, Math.floor(inputTokens / 2));
      } else if (diag.adjust === 'fallback_text') {
        useJsonMime = false;
      } else if (diag.adjust === 'pace_and_shrink') {
        inputTokens = Math.max(512, Math.floor(inputTokens * 0.75));
        await new Promise((r) => setTimeout(r, Math.min(8000, diag.retryAfterMs || 2500)));
      } else {
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      }
    }

    return { ok: false, errorKind: 'exhausted_experiments', summary: 'Exhausted 5 experimental probe attempts', attempts: maxAttempts };
  }

  // ---------------------------------------------------------------------------
  // Model Discovery
  // ---------------------------------------------------------------------------
  async function discoverModelsForKey(apiKey, signal) {
    const discovered = [];
    try {
      const res = await fetch(`${GEMINI_API_BASE}?pageSize=100`, {
        method: 'GET',
        signal,
        headers: { 'x-goog-api-key': apiKey }
      });
      if (res.ok) {
        const data = await res.json();
        const list = Array.isArray(data.models) ? data.models : [];
        for (const m of list) {
          const rawName = String(m.name || '').replace(/^models\//, '');
          if (!rawName || !/gemini|imagen/i.test(rawName)) continue;
          const methods = Array.isArray(m.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
          if (methods.length && !methods.includes('generateContent') && !methods.includes('predict')) continue;
          const modalities = ['text'];
          if (/imagen|image-generation/i.test(rawName)) modalities.push('image-gen');
          else modalities.push('code', 'json', 'reasoning');
          discovered.push({
            id: rawName,
            label: m.displayName || rawName,
            modalities,
            inputTokenLimit: m.inputTokenLimit || 0,
            outputTokenLimit: m.outputTokenLimit || 0,
            supportsThinking: /2\.5|thinking/i.test(rawName)
          });
        }
      }
    } catch (_) {}

    // Merge curated popular-order + discovered + customModels
    const byId = new Map();
    for (const c of CURATED_MODELS) byId.set(c.id, Object.assign({ source: 'curated' }, c));
    for (const d of discovered) {
      if (byId.has(d.id)) {
        const prev = byId.get(d.id);
        byId.set(d.id, Object.assign({}, prev, d, { modalities: prev.modalities || d.modalities }));
      } else {
        byId.set(d.id, Object.assign({ source: 'discovered', rankBias: 3 }, d));
      }
    }
    for (const cm of (_profile.customModels || [])) {
      if (!byId.has(cm)) {
        byId.set(cm, { id: cm, label: cm, modalities: ['text', 'code', 'json'], supportsThinking: /2\.5|thinking/i.test(cm), source: 'custom', rankBias: 5 });
      }
    }
    return Array.from(byId.values());
  }

  // ---------------------------------------------------------------------------
  // Benchmark Runner (Quick & Deep Stress)
  // ---------------------------------------------------------------------------
  async function runBenchmark({ keys, mode = 'quick', modelIds = null, onProgress = null }) {
    if (_isBenchmarking) throw new Error('Benchmark already in progress.');
    if (!Array.isArray(keys) || keys.length === 0) throw new Error('Add at least one API key before running Benchmark.');
    if (keys.some((key) => !key || typeof key.key !== 'string' || !key.key.trim())) {
      throw new Error('Benchmark cannot start because the API key pool contains an invalid entry. Remove or re-add the affected key.');
    }

    _isBenchmarking = true;
    _benchAbort = new AbortController();
    const signal = _benchAbort.signal;
    const log = (msg) => { if (onProgress) onProgress({ type: 'log', message: msg }); };

    try {
      await loadProfile();
      // Discover models using first non-empty key
      const firstKey = keys[0];
      log(`Discovering Gemini models via ${firstKey.label || firstKey.id}...`);
      let catalog = await discoverModelsForKey(firstKey.key, signal);
      if (Array.isArray(modelIds) && modelIds.length > 0) {
        const allow = new Set(modelIds);
        catalog = catalog.filter((m) => allow.has(m.id));
      } else if (mode === 'quick') {
        // Quick mode tests curated + custom + top discovered (up to 10)
        catalog = catalog.slice(0, 10);
      }
      if (!catalog.length) throw new Error('No supported Gemini models matched this benchmark selection.');
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

      const totalCells = keys.length * catalog.length;
      let doneCells = 0;

      for (const keyObj of keys) {
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
        const keyId = keyObj.id || keyObj.label || 'key_0';
        if (!_profile.matrix[keyId]) _profile.matrix[keyId] = {};

        for (const modelMeta of catalog) {
          if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
          const mId = modelMeta.id;
          doneCells += 1;
          if (onProgress) onProgress({ type: 'cell_start', keyId, modelId: mId, done: doneCells, total: totalCells });

          const existingRec = _profile.models[mId] || {
            id: mId,
            label: modelMeta.label || mId,
            enabled: true,
            customTags: [],
            modalities: modelMeta.modalities || ['text'],
            probes: {}
          };

          const cell = {
            status: 'testing',
            lastTestedAt: Date.now(),
            cooldownUntil: 0,
            cooldownReason: '',
            latencyMs: 0,
            safeInputTokens: modelMeta.inputTokenLimit ? Math.min(modelMeta.inputTokenLimit, 32768) : 8192,
            safeOutputTokens: modelMeta.outputTokenLimit ? Math.min(modelMeta.outputTokenLimit, 8192) : 2048,
            safeThinking: modelMeta.supportsThinking ? 'medium' : 'none',
            certainty: 40
          };

          const isImageModel = (modelMeta.modalities || []).includes('image-gen') && !(modelMeta.modalities || []).includes('code');

          // 1. Connectivity & Baseline Probe
          const baseProbe = await executeProbeWithExperiments(keyObj.key, mId, {
            inputTokens: 128,
            outputTokens: isImageModel ? 256 : 512,
            thinkingBudget: modelMeta.supportsThinking ? 1024 : undefined,
            prompt: isImageModel
              ? 'Generate a minimal geometric blue circle icon on dark slate background.'
              : 'Reply with exact JSON: {"ok":true,"lang":"js"}',
            expectJson: !isImageModel
          }, log, signal);

          if (!baseProbe.ok) {
            cell.status = baseProbe.errorKind === 'daily_quota' ? 'daily_limited'
              : baseProbe.errorKind === 'short_term_rate_limit' ? 'cooldown'
              : 'failed';
            cell.cooldownUntil = baseProbe.retryAfterMs ? Date.now() + baseProbe.retryAfterMs : 0;
            cell.cooldownReason = baseProbe.summary;
            cell.certainty = baseProbe.fatalForModel ? 95 : 50;
            _profile.matrix[keyId][mId] = cell;
            if (baseProbe.fatalForKey) {
              log(`Key ${keyObj.label || keyId} failed auth — skipping remaining models for this key.`);
              break;
            }
            continue;
          }

          cell.status = 'ready';
          cell.latencyMs = baseProbe.latencyMs;
          cell.certainty = mode === 'quick' ? 72 : 80;
          existingRec.probes.jsonPass = !isImageModel && /"ok"\s*:\s*true/i.test(baseProbe.text || '');
          existingRec.probes.imagePass = isImageModel && Boolean(baseProbe.hasImage || baseProbe.text);
          if (baseProbe.settledThinkingBudget === 0) cell.safeThinking = 'none';

          // 2. Code & Reasoning Probe (text/code models)
          if (!isImageModel) {
            const codeProbe = await executeProbeWithExperiments(keyObj.key, mId, {
              inputTokens: 256,
              outputTokens: 1024,
              thinkingBudget: cell.safeThinking === 'none' ? undefined : 2048,
              prompt: 'Write a 5-line pure JS function sumUnique(arr) and state its time complexity in 1 short sentence.'
            }, log, signal);
            if (codeProbe.ok) {
              existingRec.probes.codePass = /function\s+sumUnique|const\s+sumUnique/i.test(codeProbe.text || '');
              existingRec.probes.reasoningPass = /O\(n\)/i.test(codeProbe.text || '');
              cell.latencyMs = Math.round((cell.latencyMs + codeProbe.latencyMs) / 2);
              cell.certainty = Math.min(92, cell.certainty + 8);
            }
          }

          // 3. Deep Stress Mode: Progressive Input, Thinking & Output Ceiling Probes
          if (mode === 'deep' && !isImageModel) {
            const inputLadder = [4096, 16384, 65536];
            let maxIn = 2048;
            for (const targetIn of inputLadder) {
              if (signal.aborted) break;
              const pIn = await executeProbeWithExperiments(keyObj.key, mId, {
                inputTokens: targetIn,
                outputTokens: 256,
                thinkingBudget: undefined,
                prompt: 'Reply with ONLY the word VERIFIED.'
              }, log, signal);
              if (pIn.ok) {
                maxIn = pIn.settledInputTokens;
              } else {
                break;
              }
            }
            cell.safeInputTokens = maxIn;

            const outLadder = [4096, 8192, 16384];
            let maxOut = 2048;
            for (const targetOut of outLadder) {
              if (signal.aborted) break;
              const pOut = await executeProbeWithExperiments(keyObj.key, mId, {
                inputTokens: 256,
                outputTokens: targetOut,
                thinkingBudget: cell.safeThinking === 'none' ? undefined : 2048,
                prompt: `List numbers 1 to ${Math.min(200, Math.floor(targetOut / 16))} separated by commas.`
              }, log, signal);
              if (pOut.ok) {
                maxOut = pOut.settledOutputTokens;
              } else {
                break;
              }
            }
            cell.safeOutputTokens = maxOut;
            cell.certainty = 95;
          } else if (!isImageModel) {
            // Quick mode uses advertised limits capped conservatively
            cell.safeInputTokens = modelMeta.inputTokenLimit ? Math.min(modelMeta.inputTokenLimit, 65536) : 32768;
            cell.safeOutputTokens = modelMeta.outputTokenLimit ? Math.min(modelMeta.outputTokenLimit, 8192) : 8192;
          }

          _profile.matrix[keyId][mId] = cell;

          // Aggregate model-level summary across ready keys
          const readyCells = Object.values(_profile.matrix)
            .map((row) => row[mId])
            .filter((c) => c && c.status === 'ready');

          if (readyCells.length > 0) {
            existingRec.status = 'ready';
            existingRec.latencyMs = Math.round(readyCells.reduce((a, c) => a + (c.latencyMs || 2000), 0) / readyCells.length);
            existingRec.safeInputTokens = Math.min(...readyCells.map((c) => c.safeInputTokens || 8192));
            existingRec.safeOutputTokens = Math.min(...readyCells.map((c) => c.safeOutputTokens || 2048));
            existingRec.safeThinking = readyCells.some((c) => c.safeThinking !== 'none') ? 'medium' : 'none';
            existingRec.certainty = Math.round(readyCells.reduce((a, c) => a + (c.certainty || 70), 0) / readyCells.length);
            existingRec.lastBenchmarkedAt = Date.now();
            const scored = computeSkillProfile(existingRec);
            existingRec.skills = scored.skills;
            existingRec.reasoning = scored.reasoning;
            _profile.models[mId] = existingRec;
          }

          if (onProgress) onProgress({ type: 'cell_done', keyId, modelId: mId, cell, done: doneCells, total: totalCells });
        }
      }

      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      _profile.lastBenchmarkAt = Date.now();
      await saveProfile();
      if (onProgress) onProgress({ type: 'complete', profile: _profile });
      return _profile;
    } catch (err) {
      if (_benchAbort && _benchAbort.signal.aborted) {
        await saveProfile();
        throw new DOMException('Aborted', 'AbortError');
      }
      throw err;
    } finally {
      _isBenchmarking = false;
      _benchAbort = null;
    }
  }

  function cancelBenchmark() {
    if (_benchAbort) _benchAbort.abort();
  }

  function isProfileStale(days = 30) {
    if (!_profile.lastBenchmarkAt) return false; // Never force before user runs first benchmark
    if (_profile.lastPromptDismissedAt && (Date.now() - _profile.lastPromptDismissedAt) < THIRTY_DAYS_MS) return false;
    return (Date.now() - _profile.lastBenchmarkAt) >= (days * 24 * 60 * 60 * 1000);
  }

  async function dismiss30DayPrompt() {
    _profile.lastPromptDismissedAt = Date.now();
    await saveProfile();
  }

  async function addCustomModel(modelId) {
    const clean = String(modelId || '').trim();
    if (!clean) return false;
    if (!_profile.customModels.includes(clean)) _profile.customModels.push(clean);
    await saveProfile();
    return true;
  }

  async function setModelEnabled(modelId, enabled) {
    if (_profile.models[modelId]) {
      _profile.models[modelId].enabled = Boolean(enabled);
      await saveProfile();
    }
  }

  async function addCustomTag(modelId, tag) {
    const clean = String(tag || '').trim();
    if (!clean || !_profile.models[modelId]) return;
    if (!Array.isArray(_profile.models[modelId].customTags)) _profile.models[modelId].customTags = [];
    if (!_profile.models[modelId].customTags.includes(clean)) {
      _profile.models[modelId].customTags.push(clean);
      await saveProfile();
    }
  }

  async function removeCustomTag(modelId, tag) {
    if (!_profile.models[modelId] || !Array.isArray(_profile.models[modelId].customTags)) return;
    _profile.models[modelId].customTags = _profile.models[modelId].customTags.filter((t) => t !== tag);
    await saveProfile();
  }

  // ---------------------------------------------------------------------------
  // Harmonious Multi-Model AI Team Coordinator (Strict Single-Writer File Law)
  // ---------------------------------------------------------------------------
  function getEnabledBenchmarkedModels() {
    return Object.values(_profile.models || {}).filter((m) => m && m.enabled !== false && m.status === 'ready');
  }

  function getBestCodeEditor(fallbackModelId = 'gemini-2.5-pro') {
    const override = _profile.teamOverrides && _profile.teamOverrides.lockedEditorModelId;
    const ready = getEnabledBenchmarkedModels();
    if (override && ready.some((m) => m.id === override)) return override;
    if (ready.length === 0) return fallbackModelId;

    const sorted = ready.slice().sort((a, b) => {
      const sa = (a.skills && a.skills['code-editing']) || 0;
      const sb = (b.skills && b.skills['code-editing']) || 0;
      if (sb !== sa) return sb - sa;
      if ((b.certainty || 0) !== (a.certainty || 0)) return (b.certainty || 0) - (a.certainty || 0);
      return (a.latencyMs || 9999) - (b.latencyMs || 9999);
    });
    return sorted[0].id;
  }

  function selectModelForSkill(skillTag, opts = {}) {
    const { isCodeWrite = false, estimatedInputTokens = 4096, fallbackModelId = 'gemini-2.5-pro' } = opts;
    // STRICT SINGLE-WRITER LAW: Code writes MUST use the single Best-AI Code Editor
    if (isCodeWrite) {
      return { modelId: getBestCodeEditor(fallbackModelId), role: 'Best-AI Code Editor (Single-Writer)', isCodeWrite: true };
    }
    const ready = getEnabledBenchmarkedModels().filter((m) => (m.safeInputTokens || 8192) >= estimatedInputTokens);
    if (ready.length === 0) {
      return { modelId: fallbackModelId, role: `Lead Fallback (${skillTag})`, isCodeWrite: false };
    }
    const sorted = ready.slice().sort((a, b) => {
      const sa = (a.skills && a.skills[skillTag]) || 0;
      const sb = (b.skills && b.skills[skillTag]) || 0;
      if (sb !== sa) return sb - sa;
      return (a.latencyMs || 9999) - (b.latencyMs || 9999);
    });
    return { modelId: sorted[0].id, role: `Specialist (${skillTag})`, isCodeWrite: false };
  }

  function pickCompatibleKeyForModel(modelId, keyPool) {
    const now = Date.now();
    const candidates = (keyPool || []).filter((k) => {
      if (!k || !k.key) return false;
      if (k.cooldownUntil && k.cooldownUntil > now) return false;
      const keyId = k.id || k.label;
      const cell = _profile.matrix[keyId] && _profile.matrix[keyId][modelId];
      if (cell && cell.cooldownUntil && cell.cooldownUntil > now) return false;
      if (cell && cell.status === 'daily_limited') return false;
      return true;
    });
    if (candidates.length > 0) {
      candidates.sort((a, b) => (a.calls || 0) - (b.calls || 0));
      return { keyObj: candidates[0], wait: false, waitUntil: 0 };
    }
    // Check earliest cooldown reset across keys for this model
    let earliest = Infinity;
    for (const k of (keyPool || [])) {
      const keyId = k.id || k.label;
      const cell = _profile.matrix[keyId] && _profile.matrix[keyId][modelId];
      const t1 = k.cooldownUntil && k.cooldownUntil > now ? k.cooldownUntil : Infinity;
      const t2 = cell && cell.cooldownUntil && cell.cooldownUntil > now ? cell.cooldownUntil : Infinity;
      earliest = Math.min(earliest, t1, t2);
    }
    return { keyObj: null, wait: Number.isFinite(earliest), waitUntil: Number.isFinite(earliest) ? earliest : now + 60000 };
  }

  // Cooldown Patience: If Best-AI Code Editor is cooling down, return wait=true instead of downgrading!
  function acquireRouteForTask(taskSpec, keyPool, fallbackModelId = 'gemini-2.5-pro') {
    const isCodeWrite = Boolean(taskSpec && taskSpec.isCodeWrite);
    const skillTag = (taskSpec && taskSpec.skillTag) || (isCodeWrite ? 'code-editing' : 'r-and-d-research');
    const selection = selectModelForSkill(skillTag, {
      isCodeWrite,
      estimatedInputTokens: (taskSpec && taskSpec.estimatedInputTokens) || 4096,
      fallbackModelId
    });
    const keyPick = pickCompatibleKeyForModel(selection.modelId, keyPool);
    if (isCodeWrite && !keyPick.keyObj && keyPick.wait) {
      return {
        modelId: selection.modelId,
        role: selection.role,
        isCodeWrite: true,
        keyObj: null,
        wait: true,
        waitUntil: keyPick.waitUntil,
        reason: `Strict Single-Writer Law: waiting for Best-AI Code Editor (${selection.modelId}) cooldown rather than downgrading.`
      };
    }
    return {
      modelId: selection.modelId,
      role: selection.role,
      isCodeWrite,
      keyObj: keyPick.keyObj,
      wait: keyPick.wait,
      waitUntil: keyPick.waitUntil
    };
  }

  // Parallel Read-Only Specialist Queue + Deterministic Sequential notes/*.json Merge
  async function runParallelSpecialists(tasks, executorFn, opts) {
    const safeTasks = (tasks || []).map((t) => {
      const sel = (!t.modelId && t.skillTag) ? selectModelForSkill(t.skillTag, Object.assign({}, opts || {}, { isCodeWrite: false })) : null;
      return Object.assign({}, t, { isCodeWrite: false, modelId: t.modelId || (sel && sel.modelId) || (opts && opts.fallbackModelId) || undefined });
    });
    const results = await Promise.all(safeTasks.map(async (t) => {
      try {
        const out = await executorFn(t);
        return { ok: true, task: t, output: out };
      } catch (err) {
        return { ok: false, task: t, error: err && err.message ? err.message : String(err) };
      }
    }));
    return results;
  }

  function mergeSpecialistNotePatches(vfs, specialistResults, notesEngine, opts) {
    const merged = [];
    if (!notesEngine || !vfs) return merged;
    // Deterministic sequential order by specialist task id/index
    for (const res of (specialistResults || [])) {
      if (!res || !res.ok || !res.output) continue;
      const ctx = {
        version: (opts && opts.version) || 'V1',
        stepLabel: (res.task && (res.task.role || res.task.skillTag)) || 'Specialist',
        authorModel: res.task && res.task.modelId,
        specialistRole: res.task && res.task.skillTag
      };
      if (typeof notesEngine.extractPatch === 'function' && typeof notesEngine.applyPatch === 'function') {
        const extracted = notesEngine.extractPatch(res.output);
        if (extracted && extracted.found && extracted.patch) {
          const applied = notesEngine.applyPatch(vfs, extracted.patch, ctx);
          if (applied) merged.push(applied);
        }
      } else if (typeof notesEngine.applyPatchText === 'function') {
        const applied = notesEngine.applyPatchText(vfs, res.output, ctx);
        if (applied) merged.push(applied);
      }
    }
    return merged;
  }

  const _vetoLog = [];
  function recordEditorVeto(moduleName, specialistModel, reason) {
    const entry = { id: U.uid('veto'), ts: new Date().toISOString(), moduleName, specialistModel, reason };
    _vetoLog.push(entry);
    return entry;
  }

  function getTeamSummary(fallbackModelId = 'gemini-2.5-pro') {
    const ready = getEnabledBenchmarkedModels();
    const bestEditor = getBestCodeEditor(fallbackModelId);
    return {
      benchmarkedCount: Object.keys(_profile.models || {}).length,
      readyCount: ready.length,
      bestCodeEditor: bestEditor,
      lastBenchmarkAt: _profile.lastBenchmarkAt || 0,
      isStale30Days: isProfileStale(30),
      roles: {
        codeEditor: bestEditor,
        architect: selectModelForSkill('architecture-skeleton', { fallbackModelId }).modelId,
        researcher: selectModelForSkill('r-and-d-research', { fallbackModelId }).modelId,
        bugReviewer: selectModelForSkill('bug-review', { fallbackModelId }).modelId,
        notePatcher: selectModelForSkill('note-patching', { fallbackModelId }).modelId,
        grandAuditor: selectModelForSkill('grand-scheme-audit', { fallbackModelId }).modelId
      },
      vetoes: _vetoLog.slice(-20)
    };
  }

  // ---------------------------------------------------------------------------
  // Self-Test Suite (Node & Browser)
  // ---------------------------------------------------------------------------
  function selfTest() {
    const checks = [];
    const assert = (name, cond) => checks.push({ name, pass: Boolean(cond) });

    // 1. Error classification: RPM vs Daily Quota
    const rpmErr = classifyGeminiError(429, { error: { status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded for quota metric GenerateContentRequests per minute.' } }, null);
    assert('RPM 429 is short_term_rate_limit', rpmErr.kind === 'short_term_rate_limit' && !rpmErr.stopImmediately);

    const dailyErr = classifyGeminiError(429, { error: { status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded for generate_requests_per_model_per_day.' } }, null);
    assert('RPD 429 is daily_quota', dailyErr.kind === 'daily_quota' && dailyErr.stopImmediately);

    const thinkErr = classifyGeminiError(400, { error: { status: 'INVALID_ARGUMENT', message: 'thinkingBudget is not supported by this model' } }, null);
    assert('Thinking 400 triggers omit_thinking', thinkErr.kind === 'thinking_unsupported' && thinkErr.adjust === 'omit_thinking');

    // 2. Skill scoring & Single-Writer Law
    const prevProfile = JSON.parse(JSON.stringify(_profile));
    _profile.models = {
      'gemini-2.5-pro': {
        id: 'gemini-2.5-pro', enabled: true, status: 'ready', latencyMs: 1800,
        safeInputTokens: 65536, safeOutputTokens: 16384, safeThinking: 'medium', certainty: 95,
        modalities: ['text', 'code', 'json', 'reasoning'],
        probes: { codePass: true, jsonPass: true, reasoningPass: true }
      },
      'gemini-2.0-flash-lite': {
        id: 'gemini-2.0-flash-lite', enabled: true, status: 'ready', latencyMs: 500,
        safeInputTokens: 16384, safeOutputTokens: 2048, safeThinking: 'none', certainty: 85,
        modalities: ['text', 'json'],
        probes: { codePass: false, jsonPass: true, reasoningPass: false }
      }
    };
    _profile.models['gemini-2.5-pro'].skills = computeSkillProfile(_profile.models['gemini-2.5-pro']).skills;
    _profile.models['gemini-2.0-flash-lite'].skills = computeSkillProfile(_profile.models['gemini-2.0-flash-lite']).skills;

    assert('Best code editor is gemini-2.5-pro', getBestCodeEditor() === 'gemini-2.5-pro');

    // 3. Cooldown patience: if Pro key is cooling, code write waits rather than downgrading to flash-lite
    const coolingKeys = [{ id: 'k1', key: 'fake', cooldownUntil: Date.now() + 60000 }];
    const route = acquireRouteForTask({ isCodeWrite: true, skillTag: 'code-editing' }, coolingKeys);
    assert('Code write waits for Best-AI Editor cooldown', route.wait === true && route.modelId === 'gemini-2.5-pro');

    _profile = prevProfile;
    return { ok: checks.every((c) => c.pass), checks };
  }

  const V9Team = {
    CURATED_MODELS,
    SKILL_TAGS,
    getProfile: () => _profile,
    isBenchmarking: () => _isBenchmarking,
    loadProfile,
    saveProfile,
    exportBenchmarkJson,
    importBenchmarkJson,
    classifyGeminiError,
    computeSkillProfile,
    discoverModelsForKey,
    runBenchmark,
    cancelBenchmark,
    isProfileStale,
    dismiss30DayPrompt,
    addCustomModel,
    setModelEnabled,
    addCustomTag,
    removeCustomTag,
    getBestCodeEditor,
    selectModelForSkill,
    pickCompatibleKeyForModel,
    acquireRouteForTask,
    runParallelSpecialists,
    mergeSpecialistNotePatches,
    recordEditorVeto,
    getTeamSummary,
    selfTest
  };

  global.V9Team = V9Team;
  V9.team = V9Team;
})(typeof window !== 'undefined' ? window : globalThis);