// =========================================================================
// v9-notes.js — 50-POINT WEB APP STUDIO v9.1 — NOTES LIBRARY ENGINE
// Modular notes/*.json library (notes/index.json + notes/<topic>.json),
// hybrid deterministic + AI selective context pulling (zero always-include),
// single-call NOTES-PATCH application with the strict implementedIn citation
// rule, the standalone Notes-Audit engine (task verification, unused-note
// recovery, compaction & deduplication), the 3-strike usage-limit split,
// in-script AI Notice Board pruning, manual code-edit sync flags, the Global
// Reusable Notes Bank, Notes Library export/import, and the deterministic
// import scanner that bootstraps a library for uploaded projects.
//
// DOM-free (runs in Node for self-tests) — depends only on v9-core.js.
// Every v8.2.2 and v9.0 capability remains fully intact; this file layers
// the v9.1 Notes Library on top. Legacy notes.txt is NEVER auto-converted.
// =========================================================================

(function (global) {
  'use strict';

  const V9 = typeof global.V9 === 'object' && global.V9 ? global.V9 : (global.V9 = {});
  const U = V9.u;
  const VFS = V9.vfs;
  const DB = V9.db;
  const COMPILE = V9.compile;
  if (!U || !VFS) throw new Error('v9-notes.js requires v9-core.js to load first');

  const NOTES = V9.notes = {};

  NOTES.SCHEMA_VERSION = '1.0';
  NOTES.DOMAINS = ['architecture', 'ui-visual', 'state-data', 'module-spec', 'bug-audit', 'constraints'];
  NOTES.PRIORITIES = ['high', 'medium', 'low', 'completed'];
  NOTES.DIR = 'notes/';
  NOTES.INDEX_PATH = 'notes/index.json';

  // ------------------------------------------------------------- helpers --
  const norm = (s) => String(s == null ? '' : s);
  const nowIso = () => new Date().toISOString();

  NOTES.slugify = function (id) {
    let s = norm(id).toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    if (!s) s = 'note-' + Date.now().toString(36);
    return s.slice(0, 48);
  };

  NOTES.notePath = function (id) { return NOTES.DIR + NOTES.slugify(id) + '.json'; };

  // convenience text-file reader (returns '' for binary/missing files)
  NOTES.readFile = function (vfs, path) {
    const f = VFS.getFile(vfs, path);
    return f && f.kind === 'text' ? String(f.content || '') : null;
  };

  NOTES.estimateTokens = function (obj) {
    const s = typeof obj === 'string' ? obj : JSON.stringify(obj || {});
    return Math.max(1, Math.ceil(s.length / 4));
  };

  function taskSummaryOf(tasks) {
    const t = Array.isArray(tasks) ? tasks : [];
    return {
      total: t.length,
      done: t.filter((x) => x && x.status === 'done').length,
      open: t.filter((x) => x && x.status !== 'done').length
    };
  }

  function validPriority(p) { return NOTES.PRIORITIES.includes(p) ? p : 'medium'; }
  function validDomain(d) { return NOTES.DOMAINS.includes(d) ? d : 'module-spec'; }

  // ====================================================== 1. LIBRARY CRUD ==
  // Master index: notes/index.json — compact catalog of note descriptors.
  // Topic notes:  notes/<topic>.json — dense facts, decisions, citable tasks.

  NOTES.createIndex = function (vfs, opts) {
    opts = opts || {};
    const index = {
      schemaVersion: NOTES.SCHEMA_VERSION,
      projectId: norm(opts.projectId) || 'active-project',
      currentVersion: norm(opts.currentVersion) || 'V1',
      updatedAt: nowIso(),
      entries: []
    };
    VFS.setFile(vfs, NOTES.INDEX_PATH, JSON.stringify(index, null, 2) + '\n');
    return index;
  };

  NOTES.readIndex = function (vfs) {
    const f = VFS.getFile(vfs, NOTES.INDEX_PATH);
    if (!f || f.kind !== 'text') return null;
    try {
      const idx = JSON.parse(f.content);
      if (!idx || !Array.isArray(idx.entries)) return null;
      return idx;
    } catch (_) { return null; }
  };

  NOTES.hasLibrary = function (vfs) { return Boolean(NOTES.readIndex(vfs)); };

  NOTES.ensureIndex = function (vfs, opts) {
    return NOTES.readIndex(vfs) || NOTES.createIndex(vfs, opts);
  };

  NOTES.writeIndex = function (vfs, index) {
    index.schemaVersion = index.schemaVersion || NOTES.SCHEMA_VERSION;
    index.updatedAt = nowIso();
    if (!Array.isArray(index.entries)) index.entries = [];
    VFS.setFile(vfs, NOTES.INDEX_PATH, JSON.stringify(index, null, 2) + '\n');
    return index;
  };

  NOTES.setVersion = function (vfs, versionLabel) {
    const idx = NOTES.ensureIndex(vfs);
    if (versionLabel) idx.currentVersion = String(versionLabel);
    NOTES.writeIndex(vfs, idx);
    return idx.currentVersion;
  };

  // Normalize a topic note. STRICT CITATION RULE: a task can only be "done"
  // when it cites the exact file + function/symbol via implementedIn —
  // uncited "done" tasks are reopened with citationMissing set.
  NOTES.normalizeTask = function (t) {
    if (!t || typeof t !== 'object') return null;
    const text = norm(t.text).slice(0, 300);
    if (!text) return null;
    const status = ['open', 'done', 'blocked'].includes(t.status) ? t.status : 'open';
    const implementedIn = norm(t.implementedIn).slice(0, 160);
    const effective = status === 'done' && !implementedIn ? 'open' : status;
    return {
      id: norm(t.id) || ('t-' + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4)),
      text,
      status: effective,
      version: norm(t.version),
      implementedIn: effective === 'done' ? implementedIn : implementedIn,
      completedAtStep: t.completedAtStep || null,
      verified: Boolean(t.verified),
      citationMissing: (status === 'done' && !implementedIn) ? true : Boolean(t.citationMissing),
      flagged: Boolean(t.flagged),
      syncFlag: t.syncFlag || null
    };
  };

  NOTES.blankNote = function (def) {
    def = def || {};
    const id = NOTES.slugify(def.id || def.title || 'note');
    const base = {
      id,
      title: norm(def.title).slice(0, 60) || id,
      domain: validDomain(def.domain),
      tags: Array.isArray(def.tags) ? def.tags.map(norm).filter(Boolean).slice(0, 14) : [],
      modules: Array.isArray(def.modules) ? def.modules.map(U.normPath).filter(Boolean).slice(0, 14) : [],
      dependsOn: Array.isArray(def.dependsOn) ? def.dependsOn.map(NOTES.slugify).filter(Boolean).slice(0, 10) : [],
      priority: validPriority(def.priority),
      introducedInVersion: norm(def.introducedInVersion) || 'V1',
      updatedInVersion: norm(def.updatedInVersion) || norm(def.introducedInVersion) || 'V1',
      facts: (def.facts && typeof def.facts === 'object' && !Array.isArray(def.facts)) ? def.facts : {},
      decisions: Array.isArray(def.decisions) ? def.decisions.filter(Boolean).slice(0, 40) : [],
      tasks: Array.isArray(def.tasks) ? def.tasks.map(NOTES.normalizeTask).filter(Boolean).slice(0, 60) : [],
      syncFlags: Array.isArray(def.syncFlags) ? def.syncFlags.slice(0, 20) : []
    };
    // preserve extended keys (originProject, savedAt, __truncated, lastAudit, ...)
    if (def && typeof def === 'object') {
      Object.keys(def).forEach((k) => { if (!(k in base)) base[k] = def[k]; });
    }
    return base;
  };

  NOTES.entryFor = function (note) {
    return {
      id: note.id,
      title: note.title,
      domain: note.domain,
      tags: (note.tags || []).slice(),
      modules: (note.modules || []).slice(),
      dependsOn: (note.dependsOn || []).slice(),
      priority: note.priority,
      tokenEstimate: NOTES.estimateTokens(note),
      taskSummary: taskSummaryOf(note.tasks),
      filePath: NOTES.notePath(note.id)
    };
  };

  NOTES.readNote = function (vfs, id) {
    const f = VFS.getFile(vfs, NOTES.notePath(id));
    if (!f || f.kind !== 'text') return null;
    try {
      const n = JSON.parse(f.content);
      if (!n || !n.id) return null;
      return NOTES.blankNote(n);
    } catch (_) { return null; }
  };

  NOTES.writeNote = function (vfs, note) {
    const n = NOTES.blankNote(note);
    VFS.setFile(vfs, NOTES.notePath(n.id), JSON.stringify(n, null, 2) + '\n');
    const idx = NOTES.ensureIndex(vfs, { currentVersion: n.updatedInVersion });
    const entry = NOTES.entryFor(n);
    const i = idx.entries.findIndex((e) => e && e.id === n.id);
    if (i === -1) idx.entries.push(entry);
    else idx.entries[i] = entry;
    NOTES.writeIndex(vfs, idx);
    return n;
  };

  NOTES.removeNote = function (vfs, id) {
    const slug = NOTES.slugify(id);
    const idx = NOTES.readIndex(vfs);
    if (idx) {
      idx.entries = idx.entries.filter((e) => e && e.id !== slug);
      NOTES.writeIndex(vfs, idx);
    }
    return VFS.removeFile(vfs, NOTES.notePath(slug));
  };

  NOTES.listNotes = function (vfs) {
    const idx = NOTES.readIndex(vfs);
    if (!idx) return { index: null, notes: [] };
    const notes = [];
    const keepEntries = [];
    idx.entries.forEach((e) => {
      if (!e || !e.id) return;
      const n = NOTES.readNote(vfs, e.id);
      if (n) {
        notes.push({ entry: NOTES.entryFor(n), note: n });
        keepEntries.push(e);
      }
    });
    if (keepEntries.length !== idx.entries.length) {
      // drop orphaned index entries (note files removed outside the engine)
      idx.entries = keepEntries;
      NOTES.writeIndex(vfs, idx);
    }
    return { index: idx, notes };
  };

  NOTES.trimNote = function (note, tokenCap) {
    const trimmed = NOTES.blankNote(note);
    trimmed.tasks = trimmed.tasks.filter((t) => t.status !== 'done').slice(0, 10);
    trimmed.decisions = trimmed.decisions.slice(-3);
    trimmed.facts = Object.assign({}, note.facts || {});
    if (NOTES.estimateTokens(trimmed) <= tokenCap) return trimmed;
    const keys = Object.keys(trimmed.facts).slice().reverse();
    for (const k of keys) {
      delete trimmed.facts[k];
      if (NOTES.estimateTokens(trimmed) <= tokenCap) break;
    }
    trimmed.__truncated = true;
    return trimmed;
  };

  // ============================ 2.1 HYBRID SELECTIVE CONTEXT (zero always-include) ==
  // Stage 1 — deterministic pre-filter: score every index entry against the
  // current step's targetFile(s), module, domain, tags and dependsOn.
  // Stage 2 — AI exact-ID request: the candidate descriptors are shown to the
  // AI, which can request any of them via "requestNotes" in its NOTES-PATCH;
  // requested notes are force-injected into the next step.

  const PRIORITY_WEIGHT = { high: 3, medium: 1.5, low: 0, completed: 0.5 };
  const BUDGET_LIMITS = {
    saver: { maxNotes: 2, maxTokens: 1600 },
    balanced: { maxNotes: 3, maxTokens: 3200 },
    maxdepth: { maxNotes: 5, maxTokens: 6000 }
  };

  function stepDomainHints(step) {
    const hints = new Set();
    const key = step && step.key;
    const phase = step && step.phase;
    const type = step && step.type;
    if (phase === 'beginning') {
      hints.add('architecture'); hints.add('constraints'); hints.add('module-spec');
      if (key === 'B2' || key === 'B3' || key === 'B4') hints.add('ui-visual');
    } else if (phase === 'rd') {
      hints.add('module-spec'); hints.add('constraints'); hints.add('state-data');
    } else if (phase === 'build') {
      hints.add('module-spec'); hints.add('state-data'); hints.add('ui-visual');
    } else if (phase === 'checkpoint' || type === 'checkpoint' || type === 'notes-audit') {
      hints.add('bug-audit'); hints.add('architecture');
    } else if (phase === 'finale') {
      hints.add('bug-audit'); hints.add('architecture'); hints.add('ui-visual'); hints.add('state-data');
    } else {
      hints.add('module-spec'); hints.add('constraints');
    }
    return hints;
  }

  NOTES.selectForStep = function (vfs, step, opts) {
    opts = opts || {};
    const result = { candidates: [], injected: [], requested: [], budget: null, targetNotes: 0 };
    const idx = NOTES.readIndex(vfs);
    if (!idx || !idx.entries.length) return result;

    const stepFiles = new Set(((step && step.moduleFiles) || []).map(U.normPath));
    if (step && step.targetFile) stepFiles.add(U.normPath(step.targetFile));
    const stepText = [
      norm(step && step.role), norm(step && step.mainTask), norm(step && step.supportTask),
      norm(step && step.section), norm(step && step.moduleName), norm(step && step.stageName),
      Array.isArray(step && step.tags) ? step.tags.join(' ') : ''
    ].join(' ');
    const stepWords = new Set(U.words(stepText.toLowerCase()));
    const moduleNameWords = new Set(U.words(norm(step && step.moduleName).toLowerCase()));
    const domains = stepDomainHints(step);
    const limits = BUDGET_LIMITS[opts.budgetMode] || BUDGET_LIMITS.balanced;

    // Relaxable 2–3 note target: integration / finale / checkpoint steps that
    // genuinely need broader context get more headroom (Token Dynamics steer).
    let maxNotes = limits.maxNotes;
    let maxTokens = limits.maxTokens;
    const broadStep = step && (
      step.phase === 'finale' ||
      step.type === 'checkpoint' || step.type === 'notes-audit' ||
      step.key === 'B4' || step.key === 'B5' || step.key === 'F1' ||
      (step.v9QueryNoteId != null)
    );
    if (broadStep) {
      maxNotes = Math.min(limits.maxNotes + 2, 6);
      maxTokens = Math.floor(limits.maxTokens * 1.6);
    }
    result.budget = { maxNotes, maxTokens };
    result.targetNotes = maxNotes;

    const requested = new Set((opts.requestedNotes || []).map(NOTES.slugify));

    const scored = idx.entries.map((e) => {
      let score = 0;
      const mods = Array.isArray(e.modules) ? e.modules.map(U.normPath) : [];
      if (mods.some((m) => stepFiles.has(m))) score += 6;
      const tagHits = (e.tags || []).filter((t) => stepWords.has(String(t).toLowerCase())).length;
      if (tagHits) score += Math.min(6, tagHits * 2);
      const titleWords = U.words(norm(e.title).toLowerCase());
      if (titleWords.some((w) => w.length > 3 && moduleNameWords.has(w))) score += 3;
      if (domains.has(e.domain)) score += 2;
      score += (PRIORITY_WEIGHT[e.priority] || 0);
      if (e.priority === 'completed') score -= 2; // history matters less
      if (requested.has(e.id)) score += 50;       // AI exact-ID request always wins
      const openTasks = (e.taskSummary && e.taskSummary.open) || 0;
      if (openTasks > 0 && e.priority === 'high') score += 1.5;
      return { entry: e, score };
    }).filter((x) => x.score > 1.5 || requested.has(x.entry.id));

    scored.sort((a, b) => b.score - a.score);
    result.candidates = scored.slice(0, 12).map((x) => x.entry);

    let tokens = 0;
    const injectedIds = new Set();
    const injectOne = (x) => {
      if (injectedIds.size >= maxNotes) return false;
      const note = NOTES.readNote(vfs, x.entry.id);
      if (!note) return false;
      let payload = note;
      let est = NOTES.estimateTokens(note);
      const perNoteCap = Math.floor(maxTokens * 0.55);
      if (est > perNoteCap) {
        payload = NOTES.trimNote(note, perNoteCap);
        est = NOTES.estimateTokens(payload);
      }
      if (tokens + est > maxTokens && injectedIds.size > 0) return false; // keep at least one
      tokens += est;
      injectedIds.add(note.id);
      if (requested.has(note.id)) result.requested.push(note.id);
      result.injected.push({ id: note.id, note: payload, tokenEstimate: est, truncated: payload.__truncated === true });
      return true;
    };
    // requested notes first, then the deterministic pre-filter ranking
    scored.filter((x) => requested.has(x.entry.id)).forEach(injectOne);
    scored.forEach(injectOne);
    return result;
  };

  NOTES.renderContext = function (selection) {
    if (!selection || (!selection.injected.length && !selection.candidates.length)) {
      return 'NOTES LIBRARY: (empty — no notes/*.json exist yet; create the first topic notes with the NOTES-PATCH protocol below)';
    }
    const lines = [];
    lines.push('NOTES LIBRARY — hybrid selective context (nothing is force-included; only relevant topic notes are injected into this step):');
    if (selection.candidates.length) {
      lines.push('CANDIDATES from notes/index.json (deterministic pre-filter). Need the full content of one you did not receive? Add "requestNotes":["<id>"] to your NOTES-PATCH and it will be injected into the next step:');
      selection.candidates.forEach((e) => {
        const ts = e.taskSummary || { total: 0, done: 0, open: 0 };
        lines.push(`  - ${e.id} [${e.domain}|${e.priority}] "${e.title}" tags:${(e.tags || []).join(',') || '—'} modules:${(e.modules || []).join(',') || '—'} tasks:${ts.done}/${ts.total}done ~${e.tokenEstimate || 0}tok`);
      });
    }
    if (selection.injected.length) {
      lines.push(`INJECTED FULL NOTES (${selection.injected.length}/${selection.budget ? selection.budget.maxNotes : 3} note target — treat as ground truth for this step):`);
      selection.injected.forEach((n) => {
        lines.push(`--- ${NOTES.notePath(n.id)}${n.truncated ? ' (head-trimmed to fit the token budget — request more via requestNotes if needed)' : ''} ---`);
        lines.push(JSON.stringify(n.note));
      });
    } else {
      lines.push('INJECTED FULL NOTES: none matched this step (that is intentional — zero always-include).');
    }
    return lines.join('\n');
  };

  // ===================== 2.2 SINGLE-CALL NOTES PATCH (extract + apply) ==
  // Every pipeline step returns its primary output PLUS a compact JSON patch
  // for the relevant notes/<topic>.json (and notes/index.json) in the SAME
  // single API call:
  //   ===NOTES-PATCH===
  //   {"notes":[...],"newNotes":[...],"requestNotes":[...],"pruneNoticeBoard":[...]}
  //   ===END NOTES-PATCH===

  const PATCH_START_RE = /^[ \t]*=[ \t]*=[ \t]*=[ \t]*NOTES-PATCH[ \t]*=[ \t]*=[ \t]*=[ \t]*$/im;
  const PATCH_END_RE = /^[ \t]*=[ \t]*=[ \t]*=[ \t]*END[ \t]+NOTES-PATCH[ \t]*=[ \t]*=[ \t]*=[ \t]*$/im;

  NOTES.extractPatch = function (raw) {
    const src = String(raw || '');
    const out = { patch: null, clean: src, found: false };
    const sm = src.match(PATCH_START_RE);
    if (!sm) return out;
    out.found = true;
    const afterStart = src.slice(sm.index + sm[0].length);
    const em = afterStart.match(PATCH_END_RE);
    const body = em ? afterStart.slice(0, em.index) : afterStart;
    out.clean = (src.slice(0, sm.index) + (em ? afterStart.slice(em.index + em[0].length) : '')).replace(/\n{3,}/g, '\n\n').trim();
    let text = body.trim().replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
    const s = text.indexOf('{');
    const e = text.lastIndexOf('}');
    if (s !== -1 && e > s) {
      try { out.patch = JSON.parse(text.slice(s, e + 1)); } catch (_) { out.patch = null; }
    }
    return out;
  };

  NOTES.applyPatch = function (vfs, patch, ctx) {
    ctx = ctx || {};
    const summary = {
      notesUpdated: 0, notesCreated: 0, tasksOpened: 0, tasksDone: 0, factsMerged: 0,
      decisionsAdded: 0, priorityChanges: 0, citationsRejected: 0,
      requests: [], prunes: [], ids: []
    };
    if (!patch || typeof patch !== 'object') return summary;
    const version = norm(ctx.version) || (NOTES.ensureIndex(vfs) || {}).currentVersion || 'V1';
    const stepLabel = norm(ctx.stepLabel);

    // dynamic creation — new topic notes whenever new subsystems emerge
    (Array.isArray(patch.newNotes) ? patch.newNotes : []).slice(0, 12).forEach((def) => {
      if (!def || typeof def !== 'object') return;
      let id = NOTES.slugify(def.id || def.title);
      if (NOTES.readNote(vfs, id)) id = NOTES.slugify(id + '-' + Date.now().toString(36).slice(-4));
      const note = NOTES.blankNote(Object.assign({}, def, {
        id,
        priority: def.priority ? validPriority(def.priority) : 'medium',
        introducedInVersion: def.introducedInVersion || version,
        updatedInVersion: version
      }));
      note.tasks = note.tasks.map((t) => NOTES.normalizeTask(Object.assign({}, t, { version: t.version || version })));
      NOTES.writeNote(vfs, note);
      summary.notesCreated++;
      summary.ids.push(note.id);
    });

    // updates to existing notes (merged, never wholesale-replaced)
    (Array.isArray(patch.notes) ? patch.notes : []).slice(0, 16).forEach((p) => {
      if (!p || typeof p !== 'object' || !p.id) return;
      const id = NOTES.slugify(p.id);
      let note = NOTES.readNote(vfs, id);
      if (!note) {
        note = NOTES.blankNote({
          id, title: p.title || id, domain: p.domain, tags: p.tags, modules: p.modules,
          dependsOn: p.dependsOn, priority: p.priority || 'medium', introducedInVersion: version
        });
        summary.notesCreated++;
      }
      if (p.title) note.title = norm(p.title).slice(0, 60);
      if (p.domain) note.domain = validDomain(p.domain);
      if (Array.isArray(p.tags)) note.tags = Array.from(new Set(note.tags.concat(p.tags.map(norm).filter(Boolean)))).slice(0, 14);
      if (Array.isArray(p.modules)) note.modules = Array.from(new Set(note.modules.concat(p.modules.map(U.normPath).filter(Boolean)))).slice(0, 14);
      if (Array.isArray(p.dependsOn)) note.dependsOn = Array.from(new Set(note.dependsOn.concat(p.dependsOn.map(NOTES.slugify).filter(Boolean)))).slice(0, 10);
      if (p.priority && validPriority(p.priority) !== note.priority) {
        note.priority = validPriority(p.priority);
        summary.priorityChanges++;
      }
      if (p.facts && typeof p.facts === 'object' && !Array.isArray(p.facts)) {
        const fk = Object.keys(p.facts);
        if (fk.length) {
          note.facts = Object.assign({}, note.facts, p.facts);
          summary.factsMerged += fk.length;
        }
      }
      if (Array.isArray(p.decisions)) {
        p.decisions.slice(0, 10).forEach((d) => {
          if (!d || !d.decision) return;
          note.decisions.push({
            decision: norm(d.decision).slice(0, 300),
            rationale: norm(d.rationale).slice(0, 300),
            version: norm(d.version) || version,
            step: norm(d.step) || stepLabel
          });
          summary.decisionsAdded++;
        });
        if (note.decisions.length > 40) note.decisions = note.decisions.slice(-40);
      }
      if (Array.isArray(p.tasks)) {
        p.tasks.slice(0, 20).forEach((t) => {
          const nt = NOTES.normalizeTask(Object.assign({}, t, { version: t.version || version, completedAtStep: t.completedAtStep || stepLabel || null }));
          if (!nt) return;
          let at = nt.id ? note.tasks.findIndex((x) => x.id === nt.id) : -1;
          if (at === -1) at = note.tasks.findIndex((x) => x.text === nt.text);
          if (at === -1) {
            note.tasks.push(nt);
            summary.tasksOpened++;
            // a "done" claim that arrived without a citation was reopened by
            // the strict citation rule — count it as a rejected citation
            if (nt.citationMissing) summary.citationsRejected++;
          } else {
            const prev = note.tasks[at];
            if (nt.status === 'done' && prev.status !== 'done') {
              summary.tasksDone++;
              if (nt.citationMissing) summary.citationsRejected++;
            }
            note.tasks[at] = Object.assign({}, prev, nt, { id: prev.id });
          }
        });
      }
      note.updatedInVersion = version;
      NOTES.writeNote(vfs, note);
      summary.notesUpdated++;
      if (!summary.ids.includes(note.id)) summary.ids.push(note.id);
    });

    // explicit in-script notice-board prune requests
    (Array.isArray(patch.pruneNoticeBoard) ? patch.pruneNoticeBoard : []).slice(0, 12).forEach((pr) => {
      if (!pr || !pr.file) return;
      if (NOTES.applyNoticeBoardPrune(vfs, pr.file, pr.removeSubstring || pr.removeLines)) summary.prunes.push(pr.file);
    });

    if (Array.isArray(patch.requestNotes)) {
      summary.requests = patch.requestNotes.map(NOTES.slugify).filter(Boolean).slice(0, 6);
    }
    return summary;
  };

  // ============================ citation parsing & verification ==========
  NOTES.parseCitation = function (implementedIn) {
    const s = norm(implementedIn).trim();
    if (!s) return { file: '', symbol: '' };
    const parts = s.split(/::|=>|->|@|\s+in\s+/i).map((x) => x.trim()).filter(Boolean);
    let file = parts[0] || '';
    let symbol = parts[1] || '';
    if (parts.length === 1) {
      const m = s.match(/^([^\s(]+)\s*\(\s*([A-Za-z_$][\w$]*)\s*\)$/) || s.match(/^([^\s:]+):\s*([A-Za-z_$][\w$#.\-]*)/);
      if (m) { file = m[1]; symbol = m[2]; }
    }
    symbol = symbol.replace(/\(\s*\)\s*$/, '').trim();
    return { file: U.normPath(file), symbol };
  };

  NOTES.verifyCitation = function (vfs, implementedIn) {
    const c = NOTES.parseCitation(implementedIn);
    if (!c.file) return { ok: false, reason: 'missing file citation' };
    const f = VFS.getFile(vfs, c.file);
    if (!f) return { ok: false, reason: `cited file "${c.file}" not found in the VFS` };
    if (f.kind !== 'text') return { ok: true, reason: 'binary file accepted' };
    if (!c.symbol) return { ok: true, reason: 'file-level citation' };
    const content = String(f.content || '');
    const ext = U.ext(c.file);
    let found = false;
    if (ext === 'css') found = content.includes(c.symbol) || content.includes(c.symbol.replace(/^\./, ''));
    else if (ext === 'html' || ext === 'htm') found = content.includes(c.symbol);
    else {
      try {
        const re = new RegExp('(^|[^\\w$])' + U.escapeRe(c.symbol) + '($|[^\\w$])');
        found = re.test(content);
      } catch (_) { found = content.includes(c.symbol); }
    }
    return found ? { ok: true, reason: 'symbol verified' } : { ok: false, reason: `symbol "${c.symbol}" not found in ${c.file}` };
  };

  // ==================== 3.1 STANDALONE NOTES-AUDIT ENGINE ================
  // 100% local & deterministic (zero AI calls). Verifies tasks[] against the
  // live VFS code, marks verified notes completed, recovers unused notes by
  // raising priority + proposing queue insertions, and compacts duplicates.

  NOTES.audit = function (vfs, opts) {
    opts = opts || {};
    const changes = {
      notesAudited: 0, tasksVerified: 0, tasksDowngraded: 0, notesCompleted: 0,
      prioritiesRaised: 0, unusedRecovered: 0, merged: 0, orphansRemoved: 0,
      filesRewritten: false, queueEdits: []
    };
    const lines = [];
    const usage = opts.usage || {};
    const version = norm(opts.version) || (NOTES.ensureIndex(vfs) || {}).currentVersion || 'V1';
    const { notes } = NOTES.listNotes(vfs);
    if (!notes.length) {
      return {
        reportText: 'Notes-Audit: this project has no notes/*.json library yet — nothing to audit. The pipeline creates one through the NOTES-PATCH protocol (legacy notes.txt is never auto-converted).',
        changes
      };
    }

    // dynamic priority-level sweep: pick the level with the most unused work
    let sweepTarget = opts.priority;
    if (!sweepTarget || sweepTarget === 'auto') {
      const counts = { high: 0, medium: 0, low: 0 };
      notes.forEach(({ note }) => {
        const hasOpen = note.tasks.some((t) => t.status !== 'done');
        if (note.priority !== 'completed' && hasOpen && !usage[note.id]) {
          counts[note.priority] = (counts[note.priority] || 0) + 1;
        }
      });
      sweepTarget = ['high', 'medium', 'low'].sort((a, b) => (counts[b] || 0) - (counts[a] || 0))[0];
      lines.push(`Sweep target chosen dynamically: "${sweepTarget}" (unused unfinished notes — high:${counts.high} medium:${counts.medium} low:${counts.low}).`);
    }

    const doneTaskTexts = [];

    notes.forEach(({ note }) => {
      changes.notesAudited++;
      let noteChanged = false;

      // --- strict task verification against the live VFS code
      note.tasks.forEach((t, i) => {
        if (t.status !== 'done') return;
        const v = NOTES.verifyCitation(vfs, t.implementedIn);
        if (v.ok) {
          if (!t.verified) { note.tasks[i].verified = true; noteChanged = true; }
          changes.tasksVerified++;
          doneTaskTexts.push(t.text);
        } else {
          note.tasks[i].status = 'open';
          note.tasks[i].verified = false;
          note.tasks[i].citationMissing = true;
          noteChanged = true;
          changes.tasksDowngraded++;
          lines.push(`✗ ${note.id} / "${t.text.slice(0, 64)}" reopened — ${v.reason}.`);
        }
      });

      // --- verified completion
      const allDone = note.tasks.length > 0 && note.tasks.every((t) => t.status === 'done' && t.verified);
      if (allDone && note.priority !== 'completed') {
        note.priority = 'completed';
        noteChanged = true;
        changes.notesCompleted++;
        lines.push(`✓ ${note.id}: every task citation verified against the code — note marked completed.`);
      }

      // --- unused / unrecognized note recovery (this sweep's priority level)
      const used = (usage[note.id] || 0) > 0;
      const hasOpen = note.tasks.some((t) => t.status !== 'done');
      if (!used && hasOpen && note.priority !== 'completed' && note.priority === sweepTarget) {
        if (note.priority !== 'high') { note.priority = 'high'; changes.prioritiesRaised++; }
        changes.unusedRecovered++;
        noteChanged = true;
        const openTexts = note.tasks.filter((t) => t.status !== 'done').slice(0, 4).map((t) => `"${t.text.slice(0, 90)}"`).join('; ');
        changes.queueEdits.push({
          title: `Recover unused note: ${note.title}`,
          mainTask: `The note "notes/${note.id}.json" (${note.title}; files: ${(note.modules || []).join(', ') || '—'}) has never been pulled into any pipeline step and still has open tasks: ${openTexts}. Apply its facts and decisions to the actual code, then close each task with an exact implementedIn citation via the NOTES-PATCH.`,
          output: 'files'
        });
        lines.push(`↻ ${note.id}: unused so far — priority raised to high and a recovery step proposed for the queue.`);
      } else if (!used && hasOpen && note.priority !== 'completed') {
        lines.push(`· ${note.id}: not used yet (priority "${note.priority}") — left for a later sweep.`);
      }

      if (noteChanged) {
        note.updatedInVersion = version;
        NOTES.writeNote(vfs, note);
        changes.filesRewritten = true;
      }
    });

    // cap recovery steps (queue health beats exhaustive recovery)
    if (changes.queueEdits.length > 3) changes.queueEdits = changes.queueEdits.slice(0, 3);

    // --- missed open tasks on high-priority notes near the end of the run
    if (opts.finaleSweep) {
      notes.forEach(({ note }) => {
        if (changes.queueEdits.length >= 5) return;
        if (note.priority !== 'high' && note.priority !== 'medium') return;
        const open = note.tasks.filter((t) => t.status !== 'done');
        if (!open.length) return;
        if (changes.queueEdits.some((q) => q.title.includes(note.title))) return;
        changes.queueEdits.push({
          title: `Close open tasks: ${note.title}`,
          mainTask: `The note "notes/${note.id}.json" still has ${open.length} open task(s) before release: ${open.slice(0, 4).map((t) => `"${t.text.slice(0, 90)}"`).join('; ')}. Implement or explicitly defer each one, then close them with exact implementedIn citations via the NOTES-PATCH.`,
          output: 'files'
        });
        lines.push(`! ${note.id}: ${open.length} open task(s) at finale time — follow-up step proposed.`);
      });
    }

    // --- compaction & deduplication
    if (opts.compact) {
      const seen = [];
      notes.forEach(({ note }) => {
        if (!VFS.hasFile(vfs, NOTES.notePath(note.id))) return; // already merged away
        for (const prior of seen) {
          if (!VFS.hasFile(vfs, NOTES.notePath(prior.id))) continue;
          if (NOTES.areDuplicates(prior, note)) {
            NOTES.mergeInto(vfs, prior, note, version);
            changes.merged++;
            lines.push(`⇄ merged duplicate note "${note.id}" into "${prior.id}" (overlapping tags/modules).`);
            return;
          }
        }
        seen.push(note);
      });
      if (changes.merged) changes.filesRewritten = true;
      const after = NOTES.listNotes(vfs).notes.length;
      lines.push(`Compaction pass: ${notes.length} → ${after} notes.`);
    }

    // --- in-script notice board pruning for verified completions
    if (doneTaskTexts.length) {
      const pruned = NOTES.pruneNoticeBoards(vfs, doneTaskTexts);
      if (pruned > 0) {
        changes.filesRewritten = true;
        lines.push(`🧹 pruned completed items from ${pruned} in-script AI Notice Board(s).`);
      }
    }

    const head = `Notes-Audit (${sweepTarget} sweep) — ${changes.notesAudited} notes audited · ${changes.tasksVerified} task citations verified · ${changes.tasksDowngraded} reopened (missing/invalid citations) · ${changes.notesCompleted} completed · ${changes.unusedRecovered} unused recovered · ${changes.merged} merged.`;
    return { reportText: [head].concat(lines).join('\n'), changes };
  };

  NOTES.areDuplicates = function (a, b) {
    const ta = new Set((a.tags || []).map((t) => String(t).toLowerCase()));
    const tb = (b.tags || []).map((t) => String(t).toLowerCase());
    if (!ta.size || !tb.length) return false;
    const overlap = tb.filter((t) => ta.has(t)).length / Math.max(1, tb.length);
    if (overlap < 0.6) return false;
    const sharedModules = (a.modules || []).some((m) => (b.modules || []).includes(m));
    const titleA = new Set(U.words(norm(a.title).toLowerCase()));
    const titleOverlap = U.words(norm(b.title).toLowerCase()).filter((w) => w.length > 3 && titleA.has(w)).length;
    return sharedModules || titleOverlap >= 1;
  };

  NOTES.mergeInto = function (vfs, target, dup, version) {
    target.tags = Array.from(new Set(target.tags.concat(dup.tags))).slice(0, 14);
    target.modules = Array.from(new Set(target.modules.concat(dup.modules))).slice(0, 14);
    target.dependsOn = Array.from(new Set(target.dependsOn.concat(dup.dependsOn))).slice(0, 10);
    target.facts = Object.assign({}, target.facts, dup.facts);
    target.decisions = target.decisions.concat(dup.decisions).slice(-40);
    const texts = new Set(target.tasks.map((t) => t.text));
    dup.tasks.forEach((t) => { if (!texts.has(t.text)) target.tasks.push(t); });
    target.tasks = target.tasks.slice(0, 60);
    if (dup.priority === 'high' && target.priority !== 'completed') target.priority = 'high';
    target.updatedInVersion = version;
    NOTES.writeNote(vfs, target);
    NOTES.removeNote(vfs, dup.id);
    return target;
  };

  // ============================ 2.2 3-STRIKE USAGE-LIMIT SPLIT ===========
  // A notes/<topic>.json is ONLY split into smaller topic files after it has
  // been part of the context of 3 failed (usage/token limit) attempts.
  NOTES.splitNote = function (vfs, id) {
    const note = NOTES.readNote(vfs, id);
    if (!note) return null;
    const stamp = Date.now().toString(36).slice(-4);
    const mkId = (base) => {
      let i2 = NOTES.slugify(base);
      if (VFS.hasFile(vfs, NOTES.notePath(i2)) && i2 !== note.id) i2 = NOTES.slugify(base + '-' + stamp);
      return i2;
    };
    const facts = Object.keys(note.facts || {});
    const midF = Math.ceil(facts.length / 2);
    const pick = (obj, keys) => {
      const out = {};
      keys.forEach((k) => { out[k] = obj[k]; });
      return out;
    };
    const aId = mkId(note.id + '-a');
    const bId = mkId(note.id + '-b');
    const a = NOTES.blankNote(Object.assign({}, note, {
      id: aId,
      title: (note.title + ' — Part A').slice(0, 60),
      facts: pick(note.facts, facts.slice(0, midF)),
      tasks: note.tasks.filter((_, i) => i % 2 === 0),
      dependsOn: Array.from(new Set(note.dependsOn.concat([bId]))).slice(0, 10),
      priority: note.priority === 'completed' ? 'completed' : 'high'
    }));
    const b = NOTES.blankNote(Object.assign({}, note, {
      id: bId,
      title: (note.title + ' — Part B').slice(0, 60),
      facts: pick(note.facts, facts.slice(midF)),
      tasks: note.tasks.filter((_, i) => i % 2 === 1),
      dependsOn: Array.from(new Set(note.dependsOn.concat([aId]))).slice(0, 10),
      priority: note.priority === 'completed' ? 'completed' : 'high'
    }));
    NOTES.writeNote(vfs, a);
    NOTES.writeNote(vfs, b);
    NOTES.removeNote(vfs, note.id);
    return { a, b };
  };

  // ============ 2.3 IN-SCRIPT AI NOTICE BOARD PRUNING & EDIT SYNC ========
  // The top-of-file AI Notice Board stays focused strictly on ACTIVE work:
  // completed items are removed the moment they finish (the notes library,
  // not the board, keeps the history).

  const DONE_MARKERS = /^\s*(?:\/\/|\/\*+|<!--|#)?\s*(?:[-*+]\s*)?\[(?:x|X|done|DONE|completed|COMPLETE)\]/;
  const DONE_PREFIX = /^\s*(?:\/\/|\/\*+|<!--|#)?\s*(?:[-*+]\s*)?(?:DONE|SHIPPED|COMPLETE|COMPLETED)\b/i;

  NOTES.applyNoticeBoardPrune = function (vfs, file, remove) {
    const f = VFS.getFile(vfs, file);
    if (!f || f.kind !== 'text') return false;
    const removeList = (Array.isArray(remove) ? remove : [remove]).map(norm).filter((x) => x.length > 6);
    if (!removeList.length) return false;
    const lines = String(f.content || '').split('\n');
    let inBoard = false;
    let changed = false;
    const out = [];
    for (const line of lines) {
      if (/===\s*AI NOTICE BOARD\s*===/.test(line)) { inBoard = true; out.push(line); continue; }
      if (inBoard && (/^\s*={4,}\s*$/.test(line) || /^\s*={4,}\s*(?:-->|\*\/)\s*$/.test(line))) { inBoard = false; out.push(line); continue; }
      if (inBoard) {
        const raw = line.trim();
        if (raw) {
          const isDoneMarker = DONE_MARKERS.test(raw) || DONE_PREFIX.test(raw);
          const matchesRemove = removeList.some((r) => raw.toLowerCase().includes(r.toLowerCase().slice(0, 60)));
          if (isDoneMarker || matchesRemove) { changed = true; continue; }
        }
      }
      out.push(line);
    }
    if (changed) VFS.setFile(vfs, file, out.join('\n'));
    return changed;
  };

  NOTES.pruneNoticeBoards = function (vfs, doneTaskTexts) {
    const texts = (Array.isArray(doneTaskTexts) ? doneTaskTexts : []).map(norm).filter((t) => t.length > 8);
    if (!texts.length) return 0;
    let count = 0;
    VFS.listPaths(vfs).forEach((p) => {
      if (p.startsWith('notes/')) return;
      if (!/\.(js|mjs|jsx|css|html|htm)$/i.test(p)) return;
      if (NOTES.applyNoticeBoardPrune(vfs, p, texts)) count++;
    });
    return count;
  };

  // Manual Code Edit Sync Flag — after a user edits a file in the File
  // Explorer, flag any note tasks/contracts that may now be out of sync.
  NOTES.flagManualEdit = function (vfs, path) {
    const p = U.normPath(path);
    if (!p || p.startsWith('notes/')) return { flags: 0, syncFlagsAdded: 0, notes: [] };
    const { notes } = NOTES.listNotes(vfs);
    let flags = 0;
    let syncFlagsAdded = 0;
    const touched = [];
    notes.forEach(({ note }) => {
      const owns = (note.modules || []).includes(p);
      const cites = note.tasks.some((t) => NOTES.parseCitation(t.implementedIn).file === p);
      if (!owns && !cites) return;
      let changed = false;
      note.tasks.forEach((t, i) => {
        if (t.status === 'done' && !t.flagged && NOTES.parseCitation(t.implementedIn).file === p) {
          note.tasks[i].flagged = true;
          note.tasks[i].syncFlag = { file: p, at: nowIso(), reason: 'manually edited after this task was marked done' };
          changed = true;
          flags++;
        }
      });
      if (owns) {
        note.syncFlags = Array.isArray(note.syncFlags) ? note.syncFlags : [];
        const last = note.syncFlags[note.syncFlags.length - 1];
        if (!last || last.file !== p || (Date.now() - new Date(last.at).getTime()) > 60000) {
          note.syncFlags.push({ file: p, at: nowIso(), reason: 'manual edit in the File Explorer' });
          changed = true;
          syncFlagsAdded++;
        }
      }
      if (changed) {
        NOTES.writeNote(vfs, note);
        touched.push(note.id);
      }
    });
    return { flags, syncFlagsAdded, notes: touched };
  };

  // ============ import scanner — uploaded projects without notes/ ========
  // NO legacy notes.txt auto-conversion: the scanner reads the CODE and
  // bootstraps a fresh notes/*.json library deterministically (zero AI).
  NOTES.scanGenerate = function (vfs, opts) {
    opts = opts || {};
    if (NOTES.readIndex(vfs)) return { created: 0, notes: [], reason: 'library already exists' };
    const version = norm(opts.version) || 'V1';
    const created = [];
    const paths = VFS.listPaths(vfs);
    const textFiles = paths.filter((p) => !p.startsWith('notes/') && VFS.getFile(vfs, p).kind === 'text');
    if (!textFiles.length) return { created: 0, notes: [], reason: 'no text files to scan' };
    const htmlEntry = paths.find((p) => /^index\.html$/i.test(p)) || paths.find((p) => /\.html?$/i.test(p));

    const verifyTask = (label) => ({
      text: `Verify & enrich the auto-scanned ${label} during the pipeline (deterministic import scan — zero AI)`,
      status: 'open',
      version
    });

    // 1) architecture & boot overview
    if (htmlEntry) {
      let refs = { styles: [], scripts: [] };
      try { if (COMPILE && COMPILE.htmlRefs) refs = COMPILE.htmlRefs(VFS.readFile(vfs, htmlEntry)); } catch (_) {}
      created.push(NOTES.blankNote({
        id: 'architecture-overview',
        title: 'Architecture & Boot Overview',
        domain: 'architecture',
        tags: ['architecture', 'boot', 'structure', 'auto-scan'],
        modules: [htmlEntry],
        priority: 'high',
        introducedInVersion: version,
        facts: {
          generatedBy: 'import-scan (deterministic, zero AI)',
          entryFile: htmlEntry,
          stylesheetOrder: (refs.styles || []).join(' -> ') || '—',
          scriptLoadOrder: (refs.scripts || []).join(' -> ') || '—',
          totalFiles: String(paths.length)
        },
        tasks: [verifyTask('architecture spec')]
      }));
    }

    // 2) per-JS-module specs (symbols, DOM ids, storage keys, events)
    const jsFiles = paths.filter((p) => /\.(js|mjs|jsx)$/i.test(p) && VFS.getFile(vfs, p).kind === 'text');
    jsFiles.slice(0, 10).forEach((jp) => {
      const content = String(VFS.readFile(vfs, jp) || '');
      let symbols = [];
      try { if (COMPILE && COMPILE.topLevelNames) symbols = COMPILE.topLevelNames(content).map((s) => s.name); } catch (_) {}
      const domIds = Array.from(new Set((content.match(/getElementById\(\s*['"]([^'"]+)['"]/g) || [])
        .map((m) => m.replace(/.*['"](.*)['"]\s*\)$/, '$1')))).slice(0, 12);
      const storageKeys = Array.from(new Set((content.match(/(?:localStorage|sessionStorage)\.(?:getItem|setItem|removeItem)\(\s*['"]([^'"]+)['"]/g) || [])
        .map((m) => m.replace(/.*['"](.*)['"]\s*,?.*$/, '$1')))).slice(0, 10);
      const events = Array.from(new Set((content.match(/addEventListener\(\s*['"]([a-z-]+)['"]/g) || [])
        .map((m) => m.replace(/.*['"](.*)['"].*$/, '$1')))).slice(0, 10);
      created.push(NOTES.blankNote({
        id: 'mod-' + U.stem(jp).replace(/[^a-z0-9]+/gi, '-').toLowerCase(),
        title: ('Module Spec: ' + U.basename(jp)).slice(0, 60),
        domain: 'module-spec',
        tags: ['module', U.stem(jp).toLowerCase(), 'auto-scan'],
        modules: [jp],
        priority: 'medium',
        introducedInVersion: version,
        facts: {
          generatedBy: 'import-scan (deterministic, zero AI)',
          topLevelSymbols: symbols.slice(0, 18).join(', ') || '—',
          domIdsUsed: domIds.join(', ') || '—',
          storageKeys: storageKeys.join(', ') || '—',
          events: events.join(', ') || '—'
        },
        tasks: [verifyTask('module spec for ' + jp)]
      }));
    });

    // 3) UI visual system (css files + design tokens)
    const cssFiles = paths.filter((p) => /\.css$/i.test(p) && VFS.getFile(vfs, p).kind === 'text');
    if (cssFiles.length) {
      const tokens = [];
      cssFiles.slice(0, 6).forEach((cp) => {
        const c = String(VFS.readFile(vfs, cp) || '');
        (c.match(/--[a-z][\w-]*\s*:/gi) || []).slice(0, 30).forEach((m) => {
          const t = m.replace(/\s*:$/i, '').trim();
          if (!tokens.includes(t)) tokens.push(t);
        });
      });
      created.push(NOTES.blankNote({
        id: 'ui-visual-system',
        title: 'UI Visual System & Tokens',
        domain: 'ui-visual',
        tags: ['css', 'tokens', 'theme', 'auto-scan'],
        modules: cssFiles.slice(0, 8),
        priority: 'medium',
        introducedInVersion: version,
        facts: {
          generatedBy: 'import-scan (deterministic, zero AI)',
          stylesheets: cssFiles.join(', '),
          designTokens: tokens.slice(0, 24).join(', ') || '—'
        },
        tasks: [verifyTask('visual system spec')]
      }));
    }

    // 4) data & JSON contracts
    const dataFiles = paths.filter((p) => /\.json$/i.test(p) && !p.startsWith('notes/') && VFS.getFile(vfs, p).kind === 'text');
    if (dataFiles.length) {
      created.push(NOTES.blankNote({
        id: 'data-contracts',
        title: 'Data & JSON Contracts',
        domain: 'state-data',
        tags: ['data', 'json', 'schema', 'auto-scan'],
        modules: dataFiles.slice(0, 8),
        priority: 'low',
        introducedInVersion: version,
        facts: { generatedBy: 'import-scan (deterministic, zero AI)', dataFiles: dataFiles.join(', ') },
        tasks: [verifyTask('data contracts')]
      }));
    }

    // 5) PWA / offline contract
    const hasSw = paths.some((p) => /(^|\/)sw\.js$/i.test(p));
    const hasManifest = paths.some((p) => /(^|\/)manifest\.json$/i.test(p));
    if (hasSw || hasManifest) {
      created.push(NOTES.blankNote({
        id: 'pwa-offline-contract',
        title: 'PWA & Offline Contract',
        domain: 'constraints',
        tags: ['pwa', 'offline', 'service-worker', 'auto-scan'],
        modules: [hasSw ? paths.find((p) => /(^|\/)sw\.js$/i.test(p)) : hasManifest ? paths.find((p) => /(^|\/)manifest\.json$/i.test(p)) : ''].filter(Boolean),
        priority: 'low',
        introducedInVersion: version,
        facts: { generatedBy: 'import-scan (deterministic, zero AI)', serviceWorker: hasSw ? 'present' : 'absent', manifest: hasManifest ? 'present' : 'absent' },
        tasks: [verifyTask('PWA contract')]
      }));
    }

    if (!created.length) return { created: 0, notes: [], reason: 'nothing importable found' };
    NOTES.createIndex(vfs, { projectId: opts.projectId, currentVersion: version });
    created.forEach((n) => NOTES.writeNote(vfs, n));
    return { created: created.length, notes: created.map((n) => n.id) };
  };

  // ==================== 1.3 EXPORT / IMPORT + GLOBAL NOTES BANK ==========
  NOTES.exportLibrary = function (vfs) {
    const idx = NOTES.readIndex(vfs);
    const notes = idx ? idx.entries.map((e) => NOTES.readNote(vfs, e.id)).filter(Boolean) : [];
    return JSON.stringify({
      kind: 'wbs-notes-library',
      schemaVersion: NOTES.SCHEMA_VERSION,
      exportedAt: nowIso(),
      index: idx,
      notes
    }, null, 2);
  };

  NOTES.importLibrary = function (vfs, text, opts) {
    const data = JSON.parse(String(text || '{}'));
    if (!data || data.kind !== 'wbs-notes-library' || !Array.isArray(data.notes)) {
      throw new Error('Not a Notes Library export (expected kind "wbs-notes-library")');
    }
    opts = opts || {};
    const version = norm(opts.version) || (data.index && data.index.currentVersion) || 'V1';
    NOTES.ensureIndex(vfs, { currentVersion: version });
    let added = 0;
    let updated = 0;
    data.notes.slice(0, 60).forEach((n) => {
      if (!n || !n.id) return;
      const existing = NOTES.readNote(vfs, n.id);
      if (existing && !opts.overwrite) {
        existing.facts = Object.assign({}, existing.facts, n.facts || {});
        const texts = new Set(existing.tasks.map((t) => t.text));
        (n.tasks || []).forEach((t) => { if (t && t.text && !texts.has(t.text)) existing.tasks.push(NOTES.normalizeTask(t)); });
        existing.decisions = existing.decisions.concat(n.decisions || []).slice(-40);
        existing.tags = Array.from(new Set(existing.tags.concat(n.tags || []))).slice(0, 14);
        existing.updatedInVersion = version;
        NOTES.writeNote(vfs, existing);
        updated++;
      } else {
        NOTES.writeNote(vfs, NOTES.blankNote(Object.assign({}, n, { updatedInVersion: version })));
        added++;
      }
    });
    return { added, updated };
  };

  const BANK_KEY = 'wbs9_notes_bank';
  NOTES.bank = {
    async list() {
      try {
        if (!DB || !DB.kvGet) return [];
        const row = await DB.kvGet(BANK_KEY);
        if (!row) return [];
        const notes = Array.isArray(row) ? row : (Array.isArray(row.notes) ? row.notes : []);
        return notes.filter((n) => n && n.id);
      } catch (_) { return []; }
    },
    async save(note, originProject) {
      const notes = await NOTES.bank.list();
      const copy = NOTES.blankNote(note);
      copy.tags = Array.from(new Set(copy.tags.concat(['bank']))).slice(0, 14);
      const entry = Object.assign({}, copy, { originProject: norm(originProject), savedAt: nowIso() });
      const i = notes.findIndex((n) => n.id === copy.id);
      if (i === -1) notes.push(entry);
      else notes[i] = entry;
      await DB.kvSet(BANK_KEY, { notes });
      return entry;
    },
    async remove(id) {
      const notes = await NOTES.bank.list();
      const next = notes.filter((n) => n.id !== NOTES.slugify(id));
      await DB.kvSet(BANK_KEY, { notes: next });
      return notes.length - next.length;
    },
    async pullInto(vfs, id, opts) {
      opts = opts || {};
      const notes = await NOTES.bank.list();
      const src = notes.find((n) => n.id === NOTES.slugify(id));
      if (!src) throw new Error('Bank note not found: ' + id);
      let targetId = src.id;
      if (NOTES.readNote(vfs, targetId)) targetId = NOTES.slugify(targetId + '-' + Date.now().toString(36).slice(-4));
      const note = NOTES.blankNote(Object.assign({}, src, {
        id: targetId,
        priority: opts.priority || 'medium',
        introducedInVersion: opts.version || 'V1',
        updatedInVersion: opts.version || 'V1',
        tasks: (src.tasks || []).map((t) => Object.assign({}, t, { status: 'open', verified: false, implementedIn: '', flagged: false, syncFlag: null }))
      }));
      note.tags = Array.from(new Set(note.tags.concat(['from-bank']))).slice(0, 14);
      note.syncFlags = [];
      NOTES.writeNote(vfs, note);
      return note;
    }
  };

  // ==================== 3.2 USER QUERY → DYNAMIC TASK INJECTION ==========
  NOTES.analyzeQuery = function (vfs, text) {
    const q = norm(text).trim();
    const words = U.words(q.toLowerCase()).filter((w) => w.length > 2);
    const { notes } = NOTES.listNotes(vfs);
    const scored = notes.map(({ note }) => {
      let score = 0;
      const hay = [
        note.title, (note.tags || []).join(' '), (note.modules || []).join(' '),
        Object.keys(note.facts || {}).join(' '), note.tasks.map((t) => t.text).join(' ')
      ].join(' ').toLowerCase();
      words.forEach((w) => { if (hay.includes(w)) score += 2; });
      (note.modules || []).forEach((m) => {
        const stem = U.stem(m).toLowerCase();
        if (stem.length > 3 && q.toLowerCase().includes(stem)) score += 3;
      });
      if (note.priority === 'high') score += 1;
      return { note, score };
    }).sort((a, b) => b.score - a.score);
    const matches = scored.filter((x) => x.score >= 4).slice(0, 3).map((x) => x.note);
    const isQuestion = /^(check|verify|does|do|is|are|can|will|would|should|how|what|why|confirm|ensure|make sure|test)\b/i.test(q);
    const looksLikeChange = /\b(add|make|fix|change|update|remove|rename|refactor|improve|support|handle|enable|disable|allow|prevent|don'?t|stop)\b/i.test(q);
    return { query: q, matches, isQuestion: isQuestion && !looksLikeChange, keywords: words.slice(0, 10) };
  };

  NOTES.upsertQueryTask = function (vfs, text, analysis, opts) {
    opts = opts || {};
    const version = norm(opts.version) || 'V1';
    const q = norm(text).trim().slice(0, 300);
    if (analysis.matches && analysis.matches.length) {
      const note = NOTES.readNote(vfs, analysis.matches[0].id) || analysis.matches[0];
      if (note.tasks.some((t) => t.text.toLowerCase() === q.toLowerCase())) {
        return { noteId: note.id, taskId: null, created: false, note };
      }
      const task = NOTES.normalizeTask({ text: `[User request] ${q}`, status: 'open', version });
      note.tasks.push(task);
      if (note.priority !== 'completed' && note.priority !== 'high') note.priority = 'high';
      note.updatedInVersion = version;
      NOTES.writeNote(vfs, note);
      return { noteId: note.id, taskId: task.id, created: true, note };
    }
    const id = NOTES.slugify('query-' + ((analysis.keywords || []).slice(0, 3).join('-') || Date.now().toString(36)));
    const note = NOTES.blankNote({
      id,
      title: ('User Request: ' + q).slice(0, 60),
      domain: analysis.isQuestion ? 'bug-audit' : 'constraints',
      tags: ['user-request'].concat((analysis.keywords || []).slice(0, 5)),
      modules: [],
      priority: 'high',
      introducedInVersion: version,
      facts: { query: q, submittedAt: nowIso() },
      tasks: [{ text: `[User request] ${q}`, status: 'open', version }]
    });
    note.tasks = note.tasks.map((t) => NOTES.normalizeTask(t));
    NOTES.writeNote(vfs, note);
    return { noteId: note.id, taskId: note.tasks[0] ? note.tasks[0].id : null, created: true, note };
  };

  // =============== self-tests (extend the v9-core suite in place) ========
  if (V9.selfTest && V9.selfTest.run) {
    const origRun = V9.selfTest.run;
    V9.selfTest.run = async function (extra) {
      const base = await origRun(extra);
      const mkVfs = () => {
        const v = VFS.create();
        VFS.setFile(v, 'scripts/app.js', 'function saveTasks(){ localStorage.setItem("tasks","[]"); }\nfunction renderList(){ var x = document.getElementById("list"); }\n');
        VFS.setFile(v, 'styles/tokens.css', ':root{--accent:#6366f1}\n.card{color:var(--accent)}\n');
        VFS.setFile(v, 'index.html', '<html><link rel="stylesheet" href="./styles/tokens.css"><script defer src="./scripts/app.js"></script></html>');
        return v;
      };
      await V9.selfTest.check('Notes: index + note round-trip', () => {
        const v = mkVfs();
        if (NOTES.hasLibrary(v)) throw new Error('false library detection');
        const n = NOTES.writeNote(v, NOTES.blankNote({ id: 'storage-schema', title: 'Storage Schema', domain: 'state-data', tags: ['storage'], modules: ['scripts/app.js'], facts: { key: 'tasks' } }));
        if (!NOTES.hasLibrary(v)) throw new Error('library not detected');
        const back = NOTES.readNote(v, 'storage-schema');
        if (!back || back.title !== 'Storage Schema') throw new Error('round-trip failed');
        const { notes } = NOTES.listNotes(v);
        if (notes.length !== 1) throw new Error('listNotes count');
        if (!(notes[0].entry.tokenEstimate > 0)) throw new Error('tokenEstimate missing');
        return 'ok';
      });
      await V9.selfTest.check('Notes: strict citation rule', () => {
        const t = NOTES.normalizeTask({ text: 'do it', status: 'done' });
        if (t.status !== 'open' || !t.citationMissing) throw new Error('uncited done task accepted');
        const t2 = NOTES.normalizeTask({ text: 'do it', status: 'done', implementedIn: 'scripts/app.js :: saveTasks()' });
        if (t2.status !== 'done') throw new Error('cited done task rejected');
        return 'ok';
      });
      await V9.selfTest.check('Notes: patch extract + apply', () => {
        const raw = [
          'Some prose.',
          '===FILE: scripts/app.js===',
          'function saveTasks(){ localStorage.setItem("tasks","[]"); }',
          '===END FILE===',
          '===NOTES-PATCH===',
          '{"notes":[{"id":"storage-schema","facts":{"format":"json-array"},"tasks":[{"id":"t1","text":"persist tasks","status":"done","implementedIn":"scripts/app.js :: saveTasks()"},{"id":"t2","text":"no cite done","status":"done"}]}],"newNotes":[{"id":"canvas-physics","title":"Canvas Physics","domain":"module-spec","tasks":[{"text":"simulate"}]}],"requestNotes":["ui-visual-system"]}',
          '===END NOTES-PATCH==='
        ].join('\n');
        const { patch, clean, found } = NOTES.extractPatch(raw);
        if (!found || !patch) throw new Error('patch not extracted');
        if (clean.includes('NOTES-PATCH')) throw new Error('patch not stripped from clean output');
        const v = mkVfs();
        NOTES.writeNote(v, NOTES.blankNote({
          id: 'storage-schema', title: 'Storage Schema', domain: 'state-data',
          tags: ['storage'], modules: ['scripts/app.js'], priority: 'medium',
          facts: { key: 'tasks' },
          tasks: [{ id: 't1', text: 'persist tasks', status: 'open' }]
        }));
        const sum = NOTES.applyPatch(v, patch, { version: 'V2', stepLabel: 'Step 1' });
        if (sum.notesCreated !== 1 || sum.notesUpdated !== 1) throw new Error('counts: ' + JSON.stringify(sum));
        const n = NOTES.readNote(v, 'storage-schema');
        if (!n.facts.format) throw new Error('facts not merged');
        if (n.tasks.find((t) => t.id === 't1').status !== 'done') throw new Error('cited task not done');
        if (n.tasks.find((t) => t.id === 't2').status !== 'open') throw new Error('uncited done task not reopened');
        if (!NOTES.readNote(v, 'canvas-physics')) throw new Error('newNote not created');
        if (sum.requests[0] !== 'ui-visual-system') throw new Error('requestNotes lost');
        if (sum.citationsRejected !== 1) throw new Error('citation rejection not counted');
        return 'ok';
      });
      await V9.selfTest.check('Notes: audit verification + recovery', () => {
        const v = mkVfs();
        NOTES.writeNote(v, NOTES.blankNote({
          id: 'storage-schema', title: 'Storage', domain: 'state-data', tags: ['storage'], modules: ['scripts/app.js'], priority: 'medium',
          facts: { key: 'tasks' },
          tasks: [
            { id: 'a', text: 'persist tasks to localStorage', status: 'done', implementedIn: 'scripts/app.js :: saveTasks()' },
            { id: 'b', text: 'bogus citation', status: 'done', implementedIn: 'scripts/missing.js :: nope()' }
          ]
        }));
        NOTES.writeNote(v, NOTES.blankNote({ id: 'ui-visual-system', title: 'UI Visual System', domain: 'ui-visual', tags: ['ui'], modules: ['styles/tokens.css'], priority: 'low', tasks: [{ id: 'c', text: 'define tokens', status: 'open' }] }));
        const res = NOTES.audit(v, { priority: 'low', usage: {} });
        const n = NOTES.readNote(v, 'storage-schema');
        if (n.tasks.find((t) => t.id === 'a').status !== 'done' || !n.tasks.find((t) => t.id === 'a').verified) throw new Error('valid citation not verified');
        if (n.tasks.find((t) => t.id === 'b').status !== 'open') throw new Error('invalid citation not downgraded');
        if (n.priority === 'completed') throw new Error('note completed with open task');
        if (res.changes.unusedRecovered < 1) throw new Error('unused note not recovered');
        if (!res.changes.queueEdits.length) throw new Error('recovery step not proposed');
        return 'ok';
      });
      await V9.selfTest.check('Notes: selective context (zero always-include)', () => {
        const v = mkVfs();
        NOTES.writeNote(v, NOTES.blankNote({ id: 'storage-schema', title: 'Storage', domain: 'state-data', tags: ['storage'], modules: ['scripts/app.js'], priority: 'high', facts: { a: 1 } }));
        NOTES.writeNote(v, NOTES.blankNote({ id: 'ui-visual-system', title: 'UI Visual System', domain: 'ui-visual', tags: ['ui'], modules: ['styles/tokens.css'], priority: 'low', facts: { b: 2 } }));
        const step = { moduleFiles: ['scripts/app.js'], phase: 'build', role: 'Build storage', mainTask: 'persist tasks', moduleName: 'Data Model' };
        const sel = NOTES.selectForStep(v, step, { budgetMode: 'balanced' });
        if (!sel.injected.length) throw new Error('nothing injected');
        if (sel.injected.some((x) => x.id === 'ui-visual-system') && !sel.injected.some((x) => x.id === 'storage-schema')) throw new Error('wrong ranking');
        const sel2 = NOTES.selectForStep(v, step, { budgetMode: 'balanced', requestedNotes: ['ui-visual-system'] });
        if (!sel2.injected.some((x) => x.id === 'ui-visual-system')) throw new Error('AI exact-ID request not honoured');
        const empty = NOTES.selectForStep(v, { moduleFiles: [], phase: 'rd', role: 'x', mainTask: 'unrelated quantum topic' }, {});
        if (empty.injected.length > 2) throw new Error('relaxable target exceeded');
        return `injected=${sel.injected.length} requested=${sel2.injected.length}`;
      });
      await V9.selfTest.check('Notes: 3-strike split', () => {
        const v = mkVfs();
        NOTES.writeNote(v, NOTES.blankNote({
          id: 'big-note', title: 'Big Note', domain: 'module-spec', tags: ['x'], priority: 'high',
          facts: { a: 1, b: 2, c: 3, d: 4 },
          tasks: [{ id: 't1', text: 'one', status: 'open' }, { id: 't2', text: 'two', status: 'open' }, { id: 't3', text: 'three', status: 'open' }, { id: 't4', text: 'four', status: 'open' }]
        }));
        const res = NOTES.splitNote(v, 'big-note');
        if (!res) throw new Error('split failed');
        if (NOTES.readNote(v, 'big-note')) throw new Error('original not removed');
        const { notes } = NOTES.listNotes(v);
        if (notes.length !== 2) throw new Error('expected 2 split notes');
        const totalTasks = notes.reduce((s, x) => s + x.note.tasks.length, 0);
        if (totalTasks !== 4) throw new Error('tasks lost in split: ' + totalTasks);
        return 'ok';
      });
      await V9.selfTest.check('Notes: import scanner (no notes.txt conversion)', () => {
        const v = mkVfs();
        VFS.setFile(v, 'notes.txt', 'legacy flat ledger that must never be converted');
        const scan = NOTES.scanGenerate(v, { version: 'V2' });
        if (!scan.created) throw new Error('scan created nothing');
        if (!NOTES.readNote(v, 'architecture-overview')) throw new Error('architecture note missing');
        if (!NOTES.readNote(v, 'mod-app')) throw new Error('module-spec note missing');
        if (!NOTES.readNote(v, 'ui-visual-system')) throw new Error('visual note missing');
        if (NOTES.readNote(v, 'mod-app').facts.storageKeys !== 'tasks') throw new Error('storage key not scanned: ' + NOTES.readNote(v, 'mod-app').facts.storageKeys);
        if (NOTES.readFile(v, 'notes.txt') !== 'legacy flat ledger that must never be converted') throw new Error('notes.txt was touched!');
        const again = NOTES.scanGenerate(v, {});
        if (again.created !== 0) throw new Error('scanner re-ran on existing library');
        return `${scan.created} notes`;
      });
      await V9.selfTest.check('Notes: notice board pruning', () => {
        const v = mkVfs();
        VFS.setFile(v, 'scripts/app.js', [
          '// === AI NOTICE BOARD ===',
          '// File: scripts/app.js',
          '// - [x] persist tasks to localStorage',
          '// - [ ] render the list nicely',
          '// DONE: legacy cleanup',
          '// ====================================',
          'function saveTasks(){}'
        ].join('\n'));
        const pruned = NOTES.pruneNoticeBoards(v, ['persist tasks to localStorage']);
        if (pruned !== 1) throw new Error('prune count ' + pruned);
        const c = String(VFS.readFile(v, 'scripts/app.js'));
        if (c.includes('[x] persist')) throw new Error('done item survived');
        if (c.includes('DONE: legacy cleanup')) throw new Error('done-prefixed line survived');
        if (!c.includes('[ ] render the list nicely')) throw new Error('active item was pruned!');
        if (!c.includes('function saveTasks(){}')) throw new Error('code damaged');
        return 'ok';
      });
      await V9.selfTest.check('Notes: export / import round-trip', () => {
        const v = mkVfs();
        NOTES.writeNote(v, NOTES.blankNote({ id: 'storage-schema', title: 'Storage', domain: 'state-data', tags: ['storage'], modules: ['scripts/app.js'], priority: 'high', facts: { key: 'tasks' } }));
        const json = NOTES.exportLibrary(v);
        const v2 = mkVfs();
        const res = NOTES.importLibrary(v2, json, { version: 'V3' });
        if (res.added !== 1) throw new Error('import count');
        if (!NOTES.readNote(v2, 'storage-schema')) throw new Error('imported note missing');
        return 'ok';
      });
      await V9.selfTest.check('Notes: manual edit sync flags', () => {
        const v = mkVfs();
        NOTES.writeNote(v, NOTES.blankNote({
          id: 'storage-schema', title: 'Storage', domain: 'state-data', tags: ['storage'], modules: ['scripts/app.js'], priority: 'high',
          tasks: [{ id: 'a', text: 'persist tasks', status: 'done', implementedIn: 'scripts/app.js :: saveTasks()' }]
        }));
        const res = NOTES.flagManualEdit(v, 'scripts/app.js');
        if (res.flags !== 1) throw new Error('task not flagged: ' + JSON.stringify(res));
        const n = NOTES.readNote(v, 'storage-schema');
        if (!n.tasks[0].flagged) throw new Error('flag not persisted');
        const again = NOTES.flagManualEdit(v, 'styles/tokens.css');
        if (again.flags !== 0) throw new Error('false flag on unrelated file');
        return 'ok';
      });
      await V9.selfTest.check('Notes: standalone Notes-Audit steps scheduled in the dynamic queue', () => {
        const Q = V9.queue;
        if (!Q) throw new Error('queue engine missing');
        const upd = Q.buildInitial('update');
        if (!upd.some((s) => s.type === 'notes-audit')) throw new Error('update queue missing the beginning Notes-Audit');
        if (Q.buildInitial('build').some((s) => s.type === 'notes-audit')) throw new Error('build queue should not carry a beginning Notes-Audit');
        const mods = Q.defaultModules({ projectType: 'app', complexity: 'balanced-complete' });
        const expanded = Q.expandQueue(Q.buildInitial('build'), mods, 1000);
        const audits = expanded.filter((s) => s.type === 'notes-audit');
        if (audits.length < 2) throw new Error('expanded queue missing the mid/pre-finale Notes-Audits: ' + audits.length);
        if (!expanded.some((s) => s.type === 'notes-audit' && s.finaleSweep)) throw new Error('pre-finale sweep missing');
        const st = Q.stats(expanded);
        if (st.total < 50) throw new Error('queue fell below the 50-step minimum: ' + st.total);
        if (st.checkpoint < 10) throw new Error('10+ checkpoint guarantee broken: ' + st.checkpoint);
        return `${audits.length} notes-audit steps · ${st.total} total steps · ${st.checkpoint} checkpoints`;
      });
      await V9.selfTest.check('Notes: 3-file compiler strips notes/*.json from the bundle', () => {
        const v = VFS.create();
        VFS.setFile(v, 'index.html', '<html><head><link rel="stylesheet" href="./style.css"></head><body><script defer src="./app.js"></script></body></html>');
        VFS.setFile(v, 'style.css', 'body{color:red}');
        VFS.setFile(v, 'app.js', 'function a(){}');
        VFS.setFile(v, 'notes/index.json', '{"schemaVersion":"1.0","entries":[]}');
        VFS.setFile(v, 'notes/storage-schema.json', '{"id":"storage-schema","tasks":[]}');
        if (!COMPILE || !COMPILE.toThreeFiles) throw new Error('compiler missing');
        const res = COMPILE.toThreeFiles(v);
        if (!res.ok) throw new Error('compile failed');
        if (res.js.includes('storage-schema') || res.css.includes('storage-schema') || res.html.includes('storage-schema')) throw new Error('notes leaked into the compiled bundle');
        if (res.cssPaths.concat(res.jsPaths).some((p) => p.startsWith('notes/'))) throw new Error('notes path merged into the compiled refs');
        return 'ok';
      });
      const failed = V9.selfTest.results.filter((r) => !r.pass);
      return { passed: V9.selfTest.results.length - failed.length, failed: failed.length, results: V9.selfTest.results };
    };
  }
})(typeof window !== 'undefined' ? window : globalThis);