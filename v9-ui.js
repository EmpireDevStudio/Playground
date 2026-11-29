// =========================================================================
// v9-ui.js — Part 1: v9 UI state & settings, the v8.2.2 integration wrappers
// (zero-loss bridging), and the DYNAMIC PIPELINE ENGINE: 5 Beginning cycles,
// expandable middle with the 20-step module model, 10+ live checkpoints with
// the 5-minute auto-accept popup, Token Dynamics with MAX_TOKENS retry and
// 3-strike auto-split, and VFS file-block application.
// =========================================================================

(function (global) {
  'use strict';

  if (typeof document === 'undefined') return;
  const V9 = global.V9;
  if (!V9) return;

  const U = V9.u, VFS = V9.vfs, QUEUE = V9.queue, TOK = V9.tok, PARSE = V9.parse;
  const NOTES = V9.notes; // v9.1 Notes Library engine (v9-notes.js — loaded before this file)

  // Guard: this layer requires the v8 script to have booted first.
  if (typeof el === 'undefined' || typeof state === 'undefined') {
    console.warn('[v9] v8 studio core missing — v9 layer inactive.');
    return;
  }

  // ------------------------------------------------------------- v9 state
  const LS_SETTINGS = 'wbs9_settings';
  const LS_DYN = 'wbs9_dynamic_run';

  const V9UI = global.V9UI = {
    settings: {
      stepCap: 1000,
      budgetMode: 'balanced',
      checkpointMode: 'interactive',   // 'interactive' | 'auto'
      diskAutoSave: false,
      zipFallback: false,
      autoPreviewOnComplete: true,
      screen: 'studio',
      railCollapsed: false,
      fileTreeOpen: false,
      classicMode: false
    },
    dyn: {
      queue: [],
      pos: 0,
      kind: 'build',
      modules: [],
      strikes: {},
      tokenBoost: {},
      notesUsage: {},      // v9.1: noteId -> times injected into a step's context
      notesStrikes: {},    // v9.1: noteId -> usage-limit failures (3-strike split rule)
      requestedNotes: [],  // v9.1: AI exact-ID requests carried into the next step
      notesVersion: 'V1',  // v9.1: notes library version label for this run (V1, V2, ...)
      checkpointLive: null,
      running: false,
      restored: false
    },
    compiledPreviewOn: false,
    compiledResult: null,
    openFiles: [],          // extra VFS files currently open as tabs
    activeFileTab: null,
    idbSyncTimer: null
  };

  function loadSettings() {
    try {
      const raw = localStorage.getItem(LS_SETTINGS);
      if (raw) Object.assign(V9UI.settings, JSON.parse(raw));
    } catch (_) {}
    V9UI.settings.stepCap = U.clamp(V9UI.settings.stepCap, 50, 1000);
  }
  function saveSettings() {
    try { localStorage.setItem(LS_SETTINGS, JSON.stringify(V9UI.settings)); } catch (_) {}
  }

  function lsGet(k, f) { try { const v = localStorage.getItem(k); return v === null ? f : v; } catch (_) { return f; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (_) {} }

  // --------------------------------------------------------- VFS bridging
  function activeVfs() {
    if (!state.v9Vfs) state.v9Vfs = VFS.fromLegacy({ notes: state.notesText, html: state.htmlCode, css: state.cssCode, js: state.jsCode });
    return state.v9Vfs;
  }
  V9UI.activeVfs = activeVfs;

  function syncCoreToVfs() {
    const vfs = activeVfs();
    const cur = (p) => {
      const f = VFS.getFile(vfs, p);
      return f && f.kind === 'text' ? f.content : null;
    };
    if (state.htmlCode !== (cur('index.html') ?? state.htmlCode)) VFS.setFile(vfs, 'index.html', state.htmlCode || '');
    if (state.cssCode !== (cur('style.css') ?? state.cssCode)) VFS.setFile(vfs, 'style.css', state.cssCode || '');
    if (state.jsCode !== (cur('script.js') ?? state.jsCode)) VFS.setFile(vfs, 'script.js', state.jsCode || '');
    if (state.notesText !== (cur('notes.txt') ?? state.notesText)) VFS.setFile(vfs, 'notes.txt', state.notesText || '');
  }

  function syncVfsToCore() {
    const l = VFS.legacyOf(activeVfs());
    if (l.html !== state.htmlCode) state.htmlCode = l.html;
    if (l.css !== state.cssCode) state.cssCode = l.css;
    if (l.js !== state.jsCode) state.jsCode = l.js;
    if (l.notes !== state.notesText) state.notesText = l.notes;
    if (typeof updateEditorsAndBadges === 'function') updateEditorsAndBadges();
  }
  V9UI.syncVfsToCore = syncVfsToCore;

  function saveDyn() {
    try {
      const d = V9UI.dyn;
      lsSet(LS_DYN, JSON.stringify({
        queue: d.queue, pos: d.pos, kind: d.kind, modules: d.modules,
        strikes: d.strikes, tokenBoost: d.tokenBoost,
        notesUsage: d.notesUsage || {}, notesStrikes: d.notesStrikes || {},
        requestedNotes: d.requestedNotes || [], notesVersion: d.notesVersion || 'V1',
        classicMode: V9UI.settings.classicMode
      }));
      lsSet('wbs9_dyn_active', d.running ? '1' : '0');
    } catch (_) {}
  }

  function restoreDyn() {
    try {
      const raw = lsGet(LS_DYN, '');
      if (!raw) return false;
      const d = JSON.parse(raw);
      if (!d || !Array.isArray(d.queue) || !d.queue.length) return false;
      Object.assign(V9UI.dyn, {
        queue: d.queue, pos: d.pos || 0, kind: d.kind || 'build',
        modules: d.modules || [], strikes: d.strikes || {}, tokenBoost: d.tokenBoost || {},
        notesUsage: d.notesUsage || {}, notesStrikes: d.notesStrikes || {},
        requestedNotes: d.requestedNotes || [], notesVersion: d.notesVersion || 'V1'
      });
      V9UI.dyn.running = false;
      V9UI.dyn.restored = true;
      return true;
    } catch (_) { return false; }
  }

  function isDynamicActive() {
    const d = V9UI.dyn;
    return Boolean(d.queue && d.queue.length && (state.pipelineMode === 'dynamic' || d.running || d.restored));
  }

  // =========================================================== v8 WRAPPERS
  // Every original v8 function stays intact; captured here and delegated to.

  const V8 = V9UI.V8 = {};
  const capturable = [
    'renderChecklist', 'getActiveSteps', 'getPipelineModeLabels', 'applyPipelineModeLabels',
    'switchTab', 'buildCombinedPreviewHtml', 'handleUploadedFiles', 'createVersion',
    'switchVersion', 'syncActiveVersionFromEditors', 'getActiveNotepadData', 'renderUpdateHub',
    'runBugScan', 'setDesktopLayout', 'setMobileView', 'saveWorkspaceSnapshot',
    'appendToNotes', 'renderLivePreview', 'openUpdateStudio'
  ];
  capturable.forEach((name) => {
    try { V8[name] = eval(name); } catch (_) { V8[name] = null; }
  });

  // ---- progress source: the dynamic queue when it is active --------------
  getActiveSteps = function () {
    if (isDynamicActive()) return V9UI.dyn.queue.filter((s) => s.type !== 'expand-middle');
    if (state.pipelineMode === 'polish' && typeof POLISH_PIPELINE_STEPS !== 'undefined') return POLISH_PIPELINE_STEPS;
    return QUEUE.buildInitial(state.pipelineMode === 'update' ? 'update' : 'build').filter((s) => s.type !== 'expand-middle');
  };

  getPipelineModeLabels = function () {
    if (state.pipelineMode === 'dynamic' || state.pipelineMode === 'build' || state.pipelineMode === 'update') {
      const st = QUEUE.stats(V9UI.dyn.queue);
      return {
        all: `All ${st.total}`,
        stages: ['1. Beginning', '2. R&D Middle', '3. Build Middle', '4. Checkpoints', '5. Finale'],
        stepper: [
          `1. Beginning (B1–B5)`,
          `2. Module R&D (10/module)`,
          `3. Module Build (10/module)`,
          `4. Checkpoints (${st.checkpoint})`,
          `5. Finale (F1–F5)`
        ],
        badge: `Dynamic ${st.total}`
      };
    }
    return V8.getPipelineModeLabels();
  };

  // ---- checklist: dynamic renderer when the v9 queue is active -----------
  renderChecklist = function (activeStepNum = 0, retryingStep = false) {
    if (state.pipelineMode === 'polish' && typeof V8.renderChecklist === 'function') {
      V8.renderChecklist(activeStepNum, retryingStep);
      return;
    }
    if (!V9UI.dyn.queue || !V9UI.dyn.queue.length) {
      V9UI.dyn.queue = QUEUE.buildInitial(state.pipelineMode === 'update' ? 'update' : 'build');
    }
    renderV9Checklist(activeStepNum, retryingStep);
  };

  function renderV9Checklist(activeStepNum = 0, retryingStep = false) {
    const stageColors = {
      1: 'text-indigo-300 bg-indigo-500/10 border-indigo-500/25',
      2: 'text-cyan-300 bg-cyan-500/10 border-cyan-500/25',
      3: 'text-amber-300 bg-amber-500/10 border-amber-500/25',
      4: 'text-fuchsia-300 bg-fuchsia-500/10 border-fuchsia-500/25',
      5: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/25'
    };
    const d = V9UI.dyn;
    const steps = d.queue;
    const filter = String(state.activeFilter || 'all');
    const modFilterEl = $('v9ModuleFilter');
    const mdlFilterEl = $('v9ModelFilter');
    const modFilter = modFilterEl ? modFilterEl.value : 'all';
    const mdlFilter = mdlFilterEl ? mdlFilterEl.value : 'all';

    if (modFilterEl) {
      const mods = [...new Set(steps.map((s) => s.moduleKey).filter(Boolean))];
      const prev = modFilterEl.value;
      modFilterEl.innerHTML = '<option value="all">All Modules</option>' + mods.map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
      if (mods.includes(prev)) modFilterEl.value = prev;
    }
    if (mdlFilterEl) {
      const mdls = [...new Set(steps.map((s) => s.assignedModel).filter(Boolean))];
      const prev = mdlFilterEl.value;
      mdlFilterEl.innerHTML = '<option value="all">All Models</option>' + mdls.map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
      if (mdls.includes(prev)) mdlFilterEl.value = prev;
    }

    const filtered = steps.filter((s) => {
      if (s.type === 'expand-middle') return false;
      if (filter !== 'all' && String(s.stage) !== filter) return false;
      if (modFilter !== 'all' && s.moduleKey !== modFilter) return false;
      if (mdlFilter !== 'all' && s.assignedModel !== mdlFilter) return false;
      return true;
    });
    el.checklistContainer.innerHTML = '';
    const frag = document.createDocumentFragment();

    filtered.forEach((step) => {
      const doneInfo = state.completedSteps[step.qid];
      const isActive = step.num === activeStepNum;
      const isRetry = isActive && retryingStep;

      const card = document.createElement('div');
      card.id = `step-card-${step.qid}`;
      let cls = 'v9-step-card';
      if (doneInfo) cls += ' v9-done';
      if (isActive) cls += isRetry ? ' v9-retry' : ' v9-active';
      if (step.type === 'checkpoint' || step.type === 'notes-audit') cls += ' v9-checkpoint';
      if (step.qid && step.qid.includes('-part')) cls += ' v9-split';
      card.className = cls;

      const statusBadge = doneInfo
        ? (doneInfo.local
          ? '<span class="px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">Done (Local • 0 tok)</span>'
          : '<span class="px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">Done</span>')
        : step.type === 'notes-audit'
        ? '<span class="px-1.5 py-0.5 rounded text-[10px] font-medium bg-violet-500/15 text-violet-200 border border-violet-500/30">Notes-Audit</span>'
        : step.type === 'checkpoint'
        ? '<span class="px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-500/15 text-amber-200 border border-amber-500/30">Checkpoint</span>'
        : isRetry
        ? '<span class="px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-500/15 text-amber-300 border border-amber-500/30 animate-pulse-soft">Cooldown</span>'
        : isActive
        ? '<span class="px-1.5 py-0.5 rounded text-[10px] font-medium bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 animate-pulse-soft">Thinking...</span>'
        : '<span class="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-800 text-slate-500">Queued</span>';

      const fileTags = (step.moduleFiles || []).slice(0, 3).map((f) =>
        `<span class="px-1.5 py-0.5 rounded text-[10px] font-mono-code bg-slate-800 text-cyan-300 border border-slate-700">${escapeHtml(U.basename(f))}</span>`).join('');
      const modelBadge = step.assignedModel
        ? `<span class="px-1.5 py-0.5 rounded text-[10px] font-mono-code bg-violet-500/10 text-violet-200 border border-violet-500/30" title="${escapeHtml(step.assignedRole || 'Assigned Model')}">${escapeHtml(step.assignedModel)}</span>`
        : '';

      // v9.1 — "Context Used" badge: the exact notes/<topic>.json files injected
      // into this step by the hybrid selective context engine (no token counter).
      const ctxUsed = (step.v9NotesUsed && step.v9NotesUsed.length)
        ? `<div class="v9-ctx-badge mt-1" title="notes/*.json files injected into this step (hybrid selective context — zero always-include)"><i data-lucide="notebook-pen" class="w-3 h-3 shrink-0"></i><span>Context Used:</span>${step.v9NotesUsed.map((id) => `<span class="font-mono-code">notes/${escapeHtml(id)}.json</span>`).join('')}</div>`
        : '';

      const headerWrap = document.createElement('div');
      headerWrap.className = 'flex items-start justify-between gap-2';

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'flex-1 text-left flex items-start gap-2.5 min-w-0';
      toggleBtn.innerHTML = `
        <span class="shrink-0 w-6 h-6 rounded-md bg-slate-900 border border-slate-700/80 flex items-center justify-center text-[11px] font-mono-code font-semibold ${doneInfo ? 'text-emerald-300 border-emerald-500/40' : isActive ? 'text-indigo-300 border-indigo-500/50' : 'text-slate-400'}">${step.num}</span>
        <div class="min-w-0">
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="px-1.5 py-0.5 rounded text-[10px] font-medium border ${stageColors[step.stage] || stageColors[1]}">${escapeHtml(step.section || step.stageName || '')}</span>
            ${modelBadge}
            ${fileTags}
            <span class="text-xs font-semibold text-slate-100">${escapeHtml(step.role)}</span>
          </div>
          <p class="text-[11px] text-slate-300 mt-1 leading-snug"><strong class="text-indigo-300 font-medium">Main &amp; Supporting:</strong> ${escapeHtml(step.mainTask)} &amp; ${escapeHtml(step.supportTask || '')}</p>
          ${ctxUsed}
        </div>`;

      const rightActions = document.createElement('div');
      rightActions.className = 'shrink-0 flex items-center gap-1.5';
      rightActions.innerHTML = statusBadge;

      if (!state.isRunning && state.userPrompt && (doneInfo || (step.num != null && step.num <= (V9UI.dyn.pos || 0) + 1))) {
        const rerunBtn = document.createElement('button');
        rerunBtn.type = 'button';
        rerunBtn.title = `Run from Step ${step.num}`;
        rerunBtn.className = 'px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-800 hover:bg-indigo-600/30 text-slate-300 hover:text-indigo-200 border border-slate-700 transition';
        rerunBtn.textContent = 'Run from here';
        rerunBtn.addEventListener('click', (e) => { e.stopPropagation(); rerunFromDynamicStep(step); });
        rightActions.appendChild(rerunBtn);
      }

      headerWrap.appendChild(toggleBtn);
      headerWrap.appendChild(rightActions);
      card.appendChild(headerWrap);

      if (doneInfo && doneInfo.output) {
        const previewBox = document.createElement('div');
        const isExpanded = state.expandedSteps.has(step.qid);
        previewBox.className = `${isExpanded ? '' : 'hidden '}mt-2.5 pt-2.5 border-t border-slate-800/80 text-[11px] font-mono-code text-slate-300 whitespace-pre-wrap max-h-60 overflow-y-auto bg-[#070a10] rounded-lg p-2.5`;
        previewBox.textContent = String(doneInfo.output).slice(0, 20000);
        toggleBtn.addEventListener('click', () => {
          const nowHidden = previewBox.classList.toggle('hidden');
          if (nowHidden) state.expandedSteps.delete(step.qid);
          else state.expandedSteps.add(step.qid);
        });
        card.appendChild(previewBox);
      } else {
        toggleBtn.addEventListener('click', () => {});
      }

      frag.appendChild(card);
    });

    el.checklistContainer.appendChild(frag);

    if (activeStepNum > 0 && state.lastScrolledStep !== activeStepNum) {
      state.lastScrolledStep = activeStepNum;
      const d2 = V9UI.dyn;
      const activeStep = d2.queue.find((s) => s.num === activeStepNum);
      if (activeStep) {
        const activeEl = document.getElementById(`step-card-${activeStep.qid}`);
        if (activeEl) activeEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }
  }

  function rerunFromDynamicStep(step) {
    if (state.isRunning) return;
    const d = V9UI.dyn;
    const idx = d.queue.findIndex((s) => s.qid === step.qid);
    if (idx === -1) return;
    d.queue.forEach((s, i) => { if (i >= idx && s.qid) delete state.completedSteps[s.qid]; });
    d.pos = idx;
    saveDyn();
    runDynamicPipeline(d.kind, true);
  }

  // ---- tab switching: extend to VFS file tabs ----------------------------
  switchTab = function (tabName) {
    if (['html', 'css', 'js', 'notes'].includes(tabName)) V9UI.lastCodeTab = tabName;
    if (typeof tabName === 'string' && tabName.startsWith('file:')) {
      state.activeTab = tabName;
      const path = tabName.slice(5);
      document.querySelectorAll('#workspaceTabs .ws-tab').forEach((btn) => {
        const isCurrent = btn.dataset.tab === tabName;
        btn.className = isCurrent
          ? 'ws-tab shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-indigo-600/20 text-indigo-200 border border-indigo-500/40 transition'
          : 'ws-tab shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-900/70 text-slate-400 border border-slate-800 hover:text-slate-200 transition';
      });
      hideAllPanels();
      const panel = document.getElementById(v9FilePanelId(path));
      if (panel) panel.classList.remove('hidden');
      el.downloadActiveLabel.textContent = 'Download ' + U.basename(path);
      V9UI.activeFileTab = path;
      return;
    }
    V9UI.activeFileTab = null;
    V8.switchTab(tabName);
  };

  function hideAllPanels() {
    [el.notesEditor, el.htmlEditor, el.cssEditor, el.jsEditor, el.previewPanel].forEach((p) => p && p.classList.add('hidden'));
    document.querySelectorAll('#editorStack .v9-file-panel').forEach((p) => p.classList.add('hidden'));
    el.notesSubBar.classList.add('hidden');
    el.notesSubBar.classList.remove('flex');
    el.previewSubBar.classList.add('hidden');
    el.previewSubBar.classList.remove('flex');
  }

  function v9FilePanelId(path) { return 'v9fp-' + U.normPath(path).replace(/[^a-zA-Z0-9_-]/g, '_'); }

  // ---- notepad: honour the active VFS file tab ---------------------------
  getActiveNotepadData = function () {
    if (V9UI.activeFileTab) {
      const f = VFS.getFile(activeVfs(), V9UI.activeFileTab);
      const name = U.basename(V9UI.activeFileTab);
      if (f && f.kind === 'binary') return { name, content: '', mime: f.mime || 'application/octet-stream' };
      return { name, content: (f && f.content) || '', mime: VFS.mimeFor(V9UI.activeFileTab) + ';charset=utf-8' };
    }
    return V8.getActiveNotepadData();
  };

  // ---- versions: carry VFS snapshots --------------------------------------
  createVersion = function (label, files, notes, source, activate) {
    syncCoreToVfs();
    const version = V8.createVersion(label, files, notes, source, activate);
    try {
      version.vfs = JSON.parse(JSON.stringify(activeVfs()));
      version.vfsManifest = VFS.listPaths(version.vfs);
      if (typeof persistVersions === 'function') persistVersions();
    } catch (_) {}
    scheduleProjectSync();
    return version;
  };

  switchVersion = function (versionId) {
    V8.switchVersion(versionId);
    const v = (state.versions || []).find((x) => x.id === versionId);
    state.v9Vfs = v && v.vfs && v.vfs.files ? VFS.clone(v.vfs) : VFS.fromLegacy({ notes: state.notesText, html: state.htmlCode, css: state.cssCode, js: state.jsCode });
    V9UI.renderExplorer();
  };

  syncActiveVersionFromEditors = function () {
    syncCoreToVfs();
    V8.syncActiveVersionFromEditors();
    const cur = (state.versions || []).find((v) => v.id === state.activeVersionId);
    if (cur) {
      try { cur.vfs = JSON.parse(JSON.stringify(activeVfs())); } catch (_) {}
    }
  };

  // ---- uploads: multi-type / structured imports route into the VFS -------
  handleUploadedFiles = async function (fileList) {
    const files = Array.from(fileList || []);
    const classic = files.every((f) => /\.(html?|css|mjs|jsx|js|txt|md)$/i.test(f.name) && !(f.webkitRelativePath && f.webkitRelativePath.includes('/')));
    if (classic && files.length && files.every((f) => !/\.zip$/i.test(f.name))) {
      return V8.handleUploadedFiles(fileList);
    }
    await importFilesAsVfs(files, 'Upload');
  };

  async function importFilesAsVfs(files, sourceLabel) {
    if (state.isRunning) { showToast('Pause the running pipeline before importing files.', 'warn'); return; }
    if (!files.length) return;
    const vfs = VFS.create();
    let usedZip = false;
    for (const f of files) {
      try {
        if (/\.zip$/i.test(f.name)) {
          const entries = await V9.zipRead.fromBlob(f);
          entries.forEach((e) => {
            const path = e.name;
            if (VFS.isTextPath(path)) VFS.setFile(vfs, path, V9.zipRead.text(e.bytes));
            else {
              let bin = '';
              const CH = 0x8000;
              for (let i = 0; i < e.bytes.length; i += CH) bin += String.fromCharCode.apply(null, e.bytes.subarray(i, i + CH));
              VFS.setBinary(vfs, path, 'data:' + VFS.mimeFor(path) + ';base64,' + btoa(bin));
            }
          });
          usedZip = true;
          continue;
        }
        const rel = (f.webkitRelativePath && f.webkitRelativePath.includes('/')) ? f.webkitRelativePath : f.name;
        if (VFS.isTextPath(rel)) {
          VFS.setFile(vfs, rel, await f.text());
        } else {
          const dataUrl = await new Promise((res) => {
            const r = new FileReader();
            r.onload = () => res(String(r.result || ''));
            r.onerror = () => res('');
            r.readAsDataURL(f);
          });
          if (dataUrl) VFS.setBinary(vfs, rel, dataUrl);
        }
      } catch (_) { /* skip unreadable file */ }
    }
    if (!VFS.count(vfs)) { showToast('No importable files found.', 'error'); return; }
    VFS.ensureCore(vfs, U.stem(files[0].name) || 'Imported App');

    // Import lands in a NEW version tab of the active project (v8 behaviour preserved).
    syncActiveVersionFromEditors();
    const label = `V${(state.versions || []).length + 1} • ${sourceLabel || 'Upload'}${usedZip ? ' (ZIP)' : ''}`;
    const version = createVersion(label, null, state.notesText, 'upload', true);
    state.v9Vfs = vfs;
    syncVfsToCore();
    persistVersions();
    renderVersionStrip();
    V9UI.renderExplorer();
    saveWorkspaceSnapshot();
    if (state.activeTab === 'preview' || V9UI.settings.autoPreviewOnComplete) renderLivePreview();
    showToast(`${label}: imported ${VFS.count(vfs)} file(s) — previous version kept safe in its tab.`, 'success');
    scheduleProjectSync();
  }
  V9UI.importFilesAsVfs = importFilesAsVfs;

  // ---- bug scan: append multi-file link integrity findings ---------------
  runBugScan = function () {
    const findings = V8.runBugScan();
    try {
      const vfs = activeVfs();
      if (VFS.count(vfs) > 4) {
        V9.integrity.check(vfs).forEach((f) => {
          findings.push({
            file: f.file || 'vfs',
            line: null,
            severity: f.severity === 'error' ? 'error' : 'warning',
            title: `Link integrity: ${f.kind} → ${f.ref}`,
            detail: f.detail,
            snippet: ''
          });
        });
      }
    } catch (_) {}
    return findings;
  };

  // ---- persistence hooks: mirror everything into the project library -----
  // The active project's identity (id/name/tags) is cached so background
  // snapshots never overwrite it with defaults.
  V9UI.activeProjectMeta = null;

  function scheduleProjectSync() {
    if (V9UI.idbSyncTimer) return;
    V9UI.idbSyncTimer = setTimeout(() => {
      V9UI.idbSyncTimer = null;
      Promise.resolve().then(async () => {
        try {
          const meta = V9UI.activeProjectMeta || {};
          const snap = V9.projects.snapshotFromState({
            id: meta.id || undefined,
            name: meta.name || undefined,
            tags: meta.tags || undefined,
            createdAt: meta.createdAt || undefined
          });
          await V9.projects.save(snap);
          V9UI.renderProjectStrip();
        } catch (_) {}
      });
    }, 1600);
  }
  V9UI.scheduleProjectSync = scheduleProjectSync;

  saveWorkspaceSnapshot = function () {
    syncCoreToVfs();
    V8.saveWorkspaceSnapshot();
    scheduleProjectSync();
  };

  // capture the active project's identity once the library is ready
  V9UI.rememberActiveProject = function (project) {
    if (!project) return;
    V9UI.activeProjectMeta = {
      id: project.id,
      name: project.name,
      tags: project.tags || [],
      createdAt: project.createdAt
    };
  };

  appendToNotes = async function (chunk) {
    await V8.appendToNotes(chunk);
    try { VFS.setFile(activeVfs(), 'notes.txt', state.notesText); } catch (_) {}
  };

  // ---- desktop / mobile layout: v9 navigation owns the panes now ---------
  setDesktopLayout = function (mode) {
    state.desktopLayout = mode;
    document.querySelectorAll('#layoutModeSwitcher .layout-mode-btn').forEach((btn) => {
      const active = btn.dataset.layout === mode;
      btn.className = active
        ? 'layout-mode-btn px-2.5 py-1 rounded-md text-[11px] font-medium bg-indigo-600/25 text-indigo-200 border border-indigo-500/40 transition'
        : 'layout-mode-btn px-2.5 py-1 rounded-md text-[11px] font-medium text-slate-400 hover:text-slate-200 border border-transparent transition';
    });
    if (mode === 'steps') { V9UI.setScreen('pipeline'); }
    else if (mode === 'workspace') { V9UI.setScreen('files'); }
    else { V9UI.setArrangement('split'); }
  };

  setMobileView = function (view) {
    if (view === 'build') V9UI.setScreen('studio');
    else if (view === 'notes') { V9UI.setScreen('files'); switchTab('notes'); }
    else if (view === 'code') { V9UI.setScreen('files'); }
    else if (view === 'preview') { V9UI.setScreen('preview'); }
  };

  // ---- Token Dynamics observation hook (called by the patched script.js) -
  global.__v9ObserveGeminiResponse = function (data, stepObj, ctx) {
    try {
      const usage = (data && data.usageMetadata) || {};
      const category = (stepObj && stepObj.v9Category) || TOK.categoryForStep(stepObj);
      const startedAt = stepObj && stepObj.v9CallStartedAt;
      TOK.observe(
        (ctx && ctx.model) || state.model,
        state.studioConfig && state.studioConfig.projectType,
        category,
        {
          promptTokenCount: usage.promptTokenCount,
          thoughtsTokenCount: usage.thoughtsTokenCount,
          candidatesTokenCount: usage.candidatesTokenCount,
          finishReason: (data && data.candidates && data.candidates[0] && data.candidates[0].finishReason) || 'UNKNOWN',
          grantedMax: state.maxOutputTokens
        },
        startedAt ? Math.max(0, Date.now() - startedAt) : 0
      );
    } catch (_) {}
  };

  // =========================================================================
  // DYNAMIC PIPELINE ENGINE
  // =========================================================================

  const PROTOCOL_FILES = [
    'OUTPUT PROTOCOL — follow exactly:',
    'Emit every file you create or change as a block:',
    '===FILE: <path>===',
    '<the complete final file content, nothing omitted>',
    '===END FILE===',
    'Rules: whole files only (never fragments, never "...rest unchanged"); keep or update the === AI NOTICE BOARD === header comment in each file; classic <script defer> tags only (no ES modules); JSON files are allowed and encouraged for data.',
    'After the file blocks you may add a short ===NOTES=== ... ===END NOTES=== summary for the engineering ledger.'
  ].join('\n');

  const PROTOCOL_NOTES = 'OUTPUT PROTOCOL: dense, concrete engineering notes only (no file blocks needed for this step). Keep it under the output limit — bullet-dense, zero filler.';

  const PROTOCOL_PLAN = 'OUTPUT PROTOCOL: STRICT JSON ONLY — no prose, no markdown fences.';

  const PROTOCOL_CHECKPOINT = [
    'OUTPUT PROTOCOL: a compact checkpoint verdict (3-8 lines) for the user.',
    'If (and only if) the pipeline queue should change, append STRICT JSON on its own lines:',
    '{"queueEdit":{"insertAfter":"<qid of a step>","note":"why","addSteps":[{"title":"...","mainTask":"...","output":"notes|files"}]}}',
    'Return NO queueEdit JSON when the queue is healthy.'
  ].join('\n');

  // v9.1 — single-call NOTES-PATCH protocol. Every pipeline step returns its
  // primary output PLUS a compact JSON patch for the relevant notes/<topic>.json
  // (and notes/index.json) in the SAME single API call.
  const PROTOCOL_NOTES_PATCH = [
    'NOTES LIBRARY PATCH (v9.1) — after your primary output, append exactly this block:',
    '===NOTES-PATCH===',
    '{"notes":[{"id":"<topic>","facts":{"key":"dense value"},"decisions":[{"decision":"...","rationale":"..."}],"tasks":[{"id":"t-1","text":"...","status":"open|done|blocked","implementedIn":"scripts/app.js :: functionName()"}],"priority":"high|medium|low|completed"}],"newNotes":[{"id":"new-topic","title":"...","domain":"architecture|ui-visual|state-data|module-spec|bug-audit|constraints","tags":["..."],"modules":["scripts/x.js"],"facts":{},"tasks":[]}],"requestNotes":["candidate-id"],"pruneNoticeBoard":[{"file":"scripts/app.js","removeLines":["completed notice-board item"]}]}',
    '===END NOTES-PATCH===',
    'Rules: facts are compact key:value engineering details (ids, contracts, tokens, signatures, edge-case rules) — no prose bloat; create new topic notes freely (newNotes) whenever a new module or subsystem emerges; a task may ONLY be marked "done" when you cite the exact file and function/symbol via implementedIn (uncited done tasks are reopened automatically); requestNotes pulls the full content of a listed candidate note into your next step; pruneNoticeBoard removes finished items from a file\'s in-script === AI NOTICE BOARD === so it stays focused on ACTIVE work. The NOTES-PATCH never replaces your primary output — it rides along in the same reply.'
  ].join('\n');

  function v9KindContext(kind) {
    if (kind !== 'update') return '';
    const goal = (state.evoUi && state.evoUi.goal) || state.userPrompt || '';
    const vfs = activeVfs();
    const tree = VFS.listPaths(vfs).map((p) => `  ${p} (${VFS.getFile(vfs, p).kind === 'binary' ? 'binary' : String(VFS.getFile(vfs, p).content.length) + ' ch'})`).join('\n');
    const integrity = V9.integrity.check(vfs).slice(0, 8).map((f) => `  [${f.severity}] ${f.detail}`).join('\n') || '  (clean)';
    return [
      'UPDATE MODE: you are evolving an EXISTING multi-file project, not starting from scratch.',
      'UPDATE GOAL:', goal, '',
      'CURRENT PROJECT FILES:', tree || '  (empty)', '',
      'LINK INTEGRITY SNAPSHOT:', integrity, '',
      'Beginning cycles therefore mean: B1 deconstruct the update request against the current app; B2 map the impact skeleton (what changes, what must not); B3 expand every change detail; B4 adjust the folder/file map (new files, modified files); B5 schedule the update modules. Preserve existing behaviour unless the goal asks for a change.'
    ].join('\n');
  }

  function buildV9StepPrompts(step) {
    const cfg = state.studioConfig;
    const vfs = activeVfs();
    const kind = V9UI.dyn.kind || 'build';

    let blueprint = '';
    try { blueprint = compileDynamicStepBlueprint(step); } catch (_) { blueprint = ''; }

    const moduleCtx = step.moduleKey ? [
      `MODULE: ${step.moduleName}`,
      `MODULE SCOPE: ${step.moduleScope || ''}`,
      `MODULE FILES: ${(step.moduleFiles || []).join(', ') || 'assigned by you in the file map'}`
    ].join('\n') : '';

    // Bounded VFS context: file list + heads of the most relevant files
    const paths = VFS.listPaths(vfs);
    const priority = (step.moduleFiles || []).concat(['index.html', 'style.css', 'script.js', 'notes.txt']);
    const relevant = priority.filter((p) => VFS.hasFile(vfs, p)).slice(0, 5);
    const fileCtx = [
      'PROJECT FILE SYSTEM (VFS):',
      paths.map((p) => `  ${p}`).join('\n') || '  (empty)',
      '',
      'RELEVANT FILE EXCERPTS (heads only — you may request more in your notes):',
      relevant.map((p) => {
        const f = VFS.getFile(vfs, p);
        if (f.kind === 'binary') return `--- ${p} (binary ${f.mime}) ---`;
        return `--- ${p} ---\n${String(f.content).slice(0, 1800)}${String(f.content).length > 1800 ? '\n…(truncated head)' : ''}`;
      }).join('\n\n')
    ].join('\n');

    // Notes ledger tail
    const ledgerTail = ('' + (state.notesText || '')).slice(-3500);

    // v9.1 — hybrid deterministic + AI selective notes context (zero always-include).
    // Stage 1: deterministic pre-filter against notes/index.json. Stage 2: the AI
    // can request exact note IDs via requestNotes (honoured on the next step).
    let notesCtx = '';
    if (NOTES) {
      try {
        const req = (V9UI.dyn.requestedNotes || []).slice();
        if (step.v9QueryNoteId && !req.includes(step.v9QueryNoteId)) req.push(step.v9QueryNoteId);
        const selection = NOTES.selectForStep(vfs, step, {
          budgetMode: V9UI.settings.budgetMode,
          requestedNotes: req
        });
        step.v9NotesUsed = selection.injected.map((x) => x.id);
        notesCtx = NOTES.renderContext(selection);
      } catch (_) { step.v9NotesUsed = []; notesCtx = ''; }
    }

    // Upstream outputs (previous 2 completed steps of this module or phase)
    const upstream = V9UI.dyn.queue
      .filter((s) => s.num != null && s.num < step.num && state.completedSteps[s.qid])
      .slice(-2)
      .map((s) => ({ step: s.num, role: s.role, output: String(state.completedSteps[s.qid].output || '').slice(0, 1600) }));

    const protocol = step.output === 'files' ? PROTOCOL_FILES
      : step.output === 'plan' ? PROTOCOL_PLAN
      : step.output === 'checkpoint' ? PROTOCOL_CHECKPOINT
      : PROTOCOL_NOTES;

    const systemPrompt = [
      `You are the ${step.role}, executing Step ${step.num}/${step.total} of a ${kind === 'update' ? 'dynamic UPDATE' : 'dynamic BUILD'} pipeline (${step.stageName} phase).`,
      `Quality gate: ${step.qualityGate || 'complete, concrete, immediately usable output.'}`,
      protocol,
      NOTES ? PROTOCOL_NOTES_PATCH : '',
      step.half === 'rd' ? 'This is a RESEARCH step: think deeply, verify feasibility, and write findings — do not emit code files yet.' : '',
      step.half === 'build' && step.output !== 'files' ? 'This is a BLUEPRINT/CONTRACT step: freeze specs, ids, schemas and signatures with zero ambiguity.' : ''
    ].filter(Boolean).join('\n');

    const userPrompt = [
      `INITIAL USER PROMPT:\n${state.userPrompt}`,
      '',
      v9KindContext(kind),
      moduleCtx,
      '',
      `DYNAMIC BLUEPRINT:\n${blueprint}`.slice(0, 6000),
      '',
      fileCtx,
      '',
      notesCtx ? notesCtx : '',
      notesCtx ? '' : '',
      `ENGINEERING LEDGER (tail):\n${ledgerTail || '(empty)'}`,
      '',
      upstream.length ? `IMMEDIATE UPSTREAM OUTPUTS:\n${JSON.stringify(upstream)}` : '',
      '',
      `MISSION:\n${step.mainTask}\n${step.supportTask || ''}\n${step.directive || ''}`,
      step.criticalDeliverables ? `DELIVERABLES: ${step.criticalDeliverables}` : ''
    ].filter(Boolean).join('\n');

    return { systemPrompt, userPrompt };
  }

  function isMaxTokensError(err) {
    return /token output limit/i.test(String(err && err.message || ''));
  }

  async function callWithTokenDynamics(systemPrompt, userPrompt, step, category) {
    const d = V9UI.dyn;
    const boost = d.tokenBoost[step.qid];
    const granted = boost || TOK.suggestMaxOutput(state.model, state.studioConfig && state.studioConfig.projectType, category, V9UI.settings.budgetMode, state.maxOutputTokens);
    const originalMax = state.maxOutputTokens;
    state.maxOutputTokens = granted;
    step.v9Category = category;
    step.v9CallStartedAt = Date.now();
    const isCodeWrite = QUEUE.isCodeWriteStep ? QUEUE.isCodeWriteStep(step) : (step.output === 'files');
    const skillTag = QUEUE.skillTagForStep ? QUEUE.skillTagForStep(step) : 'r-and-d-research';
    if (global.V9Team && typeof global.V9Team.selectModelForSkill === 'function') {
      const sel = global.V9Team.selectModelForSkill(skillTag, { isCodeWrite, fallbackModelId: state.model });
      step.assignedModel = sel.modelId;
      step.assignedRole = sel.role;
    }
    try {
      return await callPrimaryModelRespectful(systemPrompt, userPrompt, step, { isCodeWrite, skillTag });
    } finally {
      state.maxOutputTokens = originalMax;
    }
  }

  function splitCurrentStep(step) {
    const d = V9UI.dyn;
    const idx = d.queue.findIndex((s) => s.qid === step.qid);
    if (idx === -1) return;
    const partA = Object.assign({}, step, {
      qid: step.qid + '-partA-' + Date.now().toString(36),
      role: step.role + ' — Part A (first half)',
      mainTask: step.mainTask + ' [3-STRIKE AUTO-SPLIT: produce ONLY the first half of this step\'s scope; Part B will follow]',
      output: step.output
    });
    const partB = Object.assign({}, step, {
      qid: step.qid + '-partB-' + Date.now().toString(36),
      role: step.role + ' — Part B (second half)',
      mainTask: step.mainTask + ' [CONTINUATION: Part A\'s output is in the ledger — produce the remaining half now]',
      output: step.output
    });
    d.queue.splice(idx + 1, 0, partA, partB);
    QUEUE.renumber(d.queue);
    delete state.completedSteps[step.qid];
    saveDyn();
    renderV9PhaseMap();
    showV9Info('3-Strike Auto-Split', `"${step.role}" hit the token ceiling three times, so it was split into two smaller continuation steps (inserted next in the queue).`);
  }

  async function executeDynamicStep(step) {
    const category = TOK.categoryForStep(step);
    let strike = V9UI.dyn.strikes[step.qid] || 0;
    for (;;) {
      const { systemPrompt, userPrompt } = buildV9StepPrompts(step);
      let raw;
      try {
        raw = await callWithTokenDynamics(systemPrompt, userPrompt, step, category);
      } catch (err) {
        if (isMaxTokensError(err)) {
          strike += 1;
          V9UI.dyn.strikes[step.qid] = strike;
          // v9.1 — 3-STRIKE USAGE-LIMIT SPLIT for notes: a notes/<topic>.json is
          // ONLY split into smaller topic files after it has been part of the
          // context of 3 failed (usage/token limit) attempts — never on a fixed
          // static threshold.
          if (NOTES) {
            const d = V9UI.dyn;
            (step.v9NotesUsed || []).forEach((id) => {
              d.notesStrikes[id] = (d.notesStrikes[id] || 0) + 1;
              if (d.notesStrikes[id] >= 3) {
                const note = NOTES.readNote(activeVfs(), id);
                if (note && NOTES.estimateTokens(note) > 600) {
                  const res = NOTES.splitNote(activeVfs(), id);
                  if (res) {
                    delete d.notesStrikes[id];
                    showV9Info('Notes 3-Strike Split', `"${note.title}" was part of the context of 3 usage-limit failures, so it was split into "${res.a.title}" and "${res.b.title}" — smaller topic files keep future context within the token budget.`);
                    updateEditorsAndBadges();
                    V9UI.renderExplorer();
                  }
                } else {
                  delete d.notesStrikes[id]; // too small to benefit — reset the counter
                }
              }
            });
          }
          const plan = TOK.retryPlan(strike, state.maxOutputTokens, state.maxOutputTokens);
          if (plan.action === 'retry') {
            V9UI.dyn.tokenBoost[step.qid] = plan.maxOutputTokens;
            showV9Info('MAX_TOKENS — smart retry', `"${step.role}" was cut off at the token limit (strike ${strike}). Retrying with a larger output budget (${U.fmtInt(plan.maxOutputTokens)} tokens).`);
            saveDyn();
            continue;
          }
          splitCurrentStep(step);
          return null;
        }
        throw err;
      }
      delete V9UI.dyn.tokenBoost[step.qid];
      return raw;
    }
  }

  function applyStepOutput(step, raw) {
    const vfs = activeVfs();
    // v9.1 — extract + apply the single-call NOTES-PATCH first, so the patch
    // never leaks into the file parser or the ledger prose.
    let patchLine = '';
    if (NOTES) {
      try {
        const np = NOTES.extractPatch(raw);
        if (np.found) {
          raw = np.clean;
          const psum = NOTES.applyPatch(vfs, np.patch, {
            version: V9UI.dyn.notesVersion || 'V1',
            stepLabel: `Step ${step.num} (${step.role})`
          });
          V9UI.dyn.requestedNotes = (psum.requests || []).slice(0, 6);
          const bits = [];
          if (psum.notesCreated) bits.push(`+${psum.notesCreated} new note(s)`);
          if (psum.notesUpdated) bits.push(`${psum.notesUpdated} updated`);
          if (psum.tasksDone) bits.push(`${psum.tasksDone} task(s) done`);
          if (psum.tasksOpened) bits.push(`+${psum.tasksOpened} task(s) opened`);
          if (psum.factsMerged) bits.push(`${psum.factsMerged} fact(s) merged`);
          if (psum.decisionsAdded) bits.push(`${psum.decisionsAdded} decision(s)`);
          if (psum.citationsRejected) bits.push(`${psum.citationsRejected} uncited done rejected`);
          if (psum.prunes.length) bits.push(`${psum.prunes.length} notice-board prune(s)`);
          if (psum.requests.length) bits.push(`AI requested next: ${psum.requests.join(', ')}`);
          if (bits.length) patchLine = `\n[NOTES-PATCH applied] ${bits.join(' · ')}`;
          if (psum.notesCreated || psum.notesUpdated) {
            updateEditorsAndBadges();
            V9UI.renderExplorer();
            if (document.body.dataset.v9Screen === 'notes') renderNotesScreen();
          }
        }
        // usage tracking powers the unused-note recovery sweep of the audits
        (step.v9NotesUsed || []).forEach((id) => {
          V9UI.dyn.notesUsage[id] = (V9UI.dyn.notesUsage[id] || 0) + 1;
        });
        if (!np.found) V9UI.dyn.requestedNotes = [];
      } catch (_) {}
    }
    const parsed = PARSE.fileBlocks(raw);
    const written = Object.keys(parsed.files);
    written.forEach((path) => {
      VFS.setFile(vfs, path, parsed.files[path]);
      V9UI.markFileTouched(path);
    });
    syncVfsToCore();
    const filesNote = written.length ? `\nFILES WRITTEN: ${written.join(', ')}` : '';
    const summary = parsed.prose || '(file output only)';
    const ledger = `\n--- [STEP ${step.num}/${step.total} | ${step.stageName.toUpperCase()} (${step.section}): ${step.role}] ---\n${summary}${filesNote}${patchLine}\n`;
    state.notesText += ledger;
    try { VFS.setFile(vfs, 'notes.txt', state.notesText); } catch (_) {}
    updateEditorsAndBadges();
    state.completedSteps[step.qid] = {
      output: raw,
      files: written,
      timestamp: new Date().toISOString()
    };
    if (written.length) {
      V9UI.renderExplorer();
      if (V9UI.settings.autoPreviewOnComplete && written.includes('index.html')) { /* preview refresh stays manual per Reload */ }
    }
    return written;
  }

  // ------------------------------------------------------ checkpoint popup
  let checkpointResolver = null;
  let checkpointTimer = null;

  function showCheckpointModal(step, verdict, queueEdit) {
    return new Promise((resolve) => {
      const modal = document.getElementById('v9CheckpointModal');
      if (!modal) { resolve('accept'); return; }
      checkpointResolver = resolve;
      document.getElementById('v9CheckpointTitle').textContent = `${step.num}/${step.total} — ${step.role}`;
      document.getElementById('v9CheckpointKind').textContent = V9UI.settings.checkpointMode === 'auto' ? 'auto' : 'review';
      document.getElementById('v9CheckpointDetail').textContent = verdict || '(no verdict text returned)';
      const filesWrap = document.getElementById('v9CheckpointFilesWrap');
      const filesBox = document.getElementById('v9CheckpointFiles');
      const qWrap = document.getElementById('v9CheckpointQueueWrap');
      const qBox = document.getElementById('v9CheckpointQueue');
      const vfs = activeVfs();
      const files = VFS.listPaths(vfs);
      filesWrap.classList.toggle('hidden', files.length === 0);
      filesBox.innerHTML = files.map((p) => `<div>• ${escapeHtml(p)}</div>`).join('');
      if (queueEdit && queueEdit.addSteps && queueEdit.addSteps.length) {
        qWrap.classList.remove('hidden');
        qBox.innerHTML = queueEdit.addSteps.map((s, i) =>
          `<div>${i + 1}. <strong>${escapeHtml(s.title || 'Extra step')}</strong> — ${escapeHtml((s.mainTask || '').slice(0, 140))}</div>`).join('')
          + `<div class="text-slate-500 mt-1">Reason: ${escapeHtml(queueEdit.note || '—')}</div>`;
      } else {
        qWrap.classList.add('hidden');
      }
      modal.classList.remove('hidden');
      refreshIcons();

      // 5-minute auto-accept countdown
      let remain = 300;
      const cd = document.getElementById('v9CheckpointCountdown');
      const renderTime = () => {
        const m = Math.floor(remain / 60);
        const s = remain % 60;
        cd.textContent = `${m}:${String(s).padStart(2, '0')}`;
        cd.classList.toggle('v9-count-urgent', remain <= 60);
      };
      renderTime();
      if (checkpointTimer) clearInterval(checkpointTimer);
      checkpointTimer = setInterval(() => {
        remain -= 1;
        renderTime();
        if (remain <= 0) {
          clearInterval(checkpointTimer);
          checkpointTimer = null;
          closeCheckpointModal('timeout-accept');
        }
      }, 1000);
    });
  }

  function closeCheckpointModal(result) {
    const modal = document.getElementById('v9CheckpointModal');
    if (modal) modal.classList.add('hidden');
    if (checkpointTimer) { clearInterval(checkpointTimer); checkpointTimer = null; }
    const r = checkpointResolver;
    checkpointResolver = null;
    if (r) r(result);
  }

  function parseQueueEdit(verdict) {
    try {
      const s = String(verdict || '').indexOf('{');
      const e = String(verdict || '').lastIndexOf('}');
      if (s !== -1 && e > s) {
        const parsed = JSON.parse(String(verdict).slice(s, e + 1));
        if (parsed && parsed.queueEdit) return parsed.queueEdit;
      }
    } catch (_) {}
    return null;
  }

  async function runCheckpoint(step) {
    let verdict = await executeDynamicStep(step);
    if (verdict === null) return; // was split
    // v9.1 — checkpoints may also ride a NOTES-PATCH along in the same call
    if (NOTES) {
      try {
        const np = NOTES.extractPatch(verdict);
        if (np.found) {
          verdict = np.clean;
          const psum = NOTES.applyPatch(activeVfs(), np.patch, {
            version: V9UI.dyn.notesVersion || 'V1',
            stepLabel: `Step ${step.num} (${step.role})`
          });
          V9UI.dyn.requestedNotes = (psum.requests || []).slice(0, 6);
          if (psum.notesCreated || psum.notesUpdated) {
            updateEditorsAndBadges();
            V9UI.renderExplorer();
            if (document.body.dataset.v9Screen === 'notes') renderNotesScreen();
          }
        }
      } catch (_) {}
    }
    state.completedSteps[step.qid] = { output: verdict, timestamp: new Date().toISOString() };
    const queueEdit = parseQueueEdit(verdict);
    if (V9UI.settings.checkpointMode === 'auto') {
      showV9Info(`Checkpoint ${step.num}/${step.total} (auto)`, (verdict || '').split('\n').slice(0, 6).join('\n'));
      if (queueEdit) applyQueueEdit(step, queueEdit);
      return;
    }
    const result = await showCheckpointModal(step, verdict, queueEdit);
    if (result === 'pause') {
      if (state.abortController) state.abortController.abort();
      throw new DOMException('Aborted', 'AbortError');
    }
    if (result === 'auto') {
      V9UI.settings.checkpointMode = 'auto';
      saveSettings();
      V9UI.renderCheckpointToggle();
      showToast('Checkpoints switched to Automatic mode for the rest of this run.', 'info');
    }
    if (queueEdit) applyQueueEdit(step, queueEdit);
  }

  function applyQueueEdit(step, edit) {
    const d = V9UI.dyn;
    let insertAt = d.queue.findIndex((s) => s.qid === (edit.insertAfter || step.qid));
    if (insertAt === -1) insertAt = d.pos;
    const add = (edit.addSteps || []).slice(0, 8).map((s, i) => ({
      qid: 'q-edit-' + Date.now().toString(36) + '-' + i,
      type: 'step',
      phase: 'rd',
      stage: 2,
      stageName: 'Research',
      section: `Checkpoint insert: ${String(s.title || 'Extra step').slice(0, 40)}`,
      role: String(s.title || 'Extra step').slice(0, 80),
      mainTask: String(s.mainTask || s.title || 'Complete the checkpoint-requested work.'),
      supportTask: 'Inserted dynamically by a pipeline checkpoint.',
      output: s.output === 'files' ? 'files' : 'notes',
      moduleKey: step.moduleKey || null,
      moduleName: step.moduleName || null,
      moduleFiles: step.moduleFiles || [],
      dynamicSignals: ['mode-lens'],
      adaptiveFocus: V9.catalog.ADAPTIVE_ALL
    }));
    if (d.queue.length + add.length > V9UI.settings.stepCap) {
      showV9Info('Queue edit trimmed', `The checkpoint wanted to add ${add.length} steps but the cap (${V9UI.settings.stepCap}) only leaves room for ${Math.max(0, V9UI.settings.stepCap - d.queue.length)}. Extra steps were trimmed.`);
      add.length = Math.max(0, V9UI.settings.stepCap - d.queue.length);
    }
    if (add.length) {
      d.queue.splice(insertAt + 1, 0, ...add);
      QUEUE.renumber(d.queue);
      saveDyn();
      renderV9PhaseMap();
      showV9Info('Queue updated by checkpoint', `${add.length} step(s) inserted: ${add.map((a) => a.role).join('; ')}`);
    }
  }

  // ------------------------------------------- v9.1 standalone Notes-Audit
  // Executed 100% locally (deterministic engine, zero AI calls). Read-only
  // audit reports use the NON-BLOCKING info popup; queue-editing recoveries
  // honor the live checkpoint toggle (auto-apply, or the 5-minute countdown
  // confirmation popup in interactive mode).
  async function runNotesAuditStep(step) {
    const d = V9UI.dyn;
    const vfs = activeVfs();
    let bootLine = '';
    try {
      if (NOTES && !NOTES.hasLibrary(vfs)) {
        // Update-pipeline Beginning Cycles contract: an uploaded multi-file
        // project without a notes/ folder gets a deterministic import scan
        // (zero AI) — legacy notes.txt is NEVER auto-converted.
        const scan = NOTES.scanGenerate(vfs, {
          version: d.notesVersion || 'V1',
          projectId: (V9UI.activeProjectMeta && V9UI.activeProjectMeta.name) || (state.userPrompt || 'project').slice(0, 40)
        });
        if (scan.created) {
          bootLine = `Bootstrap (deterministic import scan): no notes/ folder existed, so ${scan.created} initial topic notes were generated from the code (${(scan.notes || []).join(', ')}). Legacy notes.txt was left untouched.\n\n`;
          updateEditorsAndBadges();
          V9UI.renderExplorer();
        }
      }
    } catch (_) {}

    let reportText = 'Notes-Audit: the v9.1 notes engine is unavailable in this session.';
    let queueEdits = [];
    if (NOTES) {
      try {
        const res = NOTES.audit(vfs, {
          usage: d.notesUsage || {},
          priority: step.auditPriority || 'auto',
          finaleSweep: Boolean(step.finaleSweep),
          compact: step.compact !== false,
          version: d.notesVersion || 'V1'
        });
        reportText = bootLine + res.reportText;
        queueEdits = (res.changes && res.changes.queueEdits) || [];
        if (res.changes && (res.changes.notesAudited || res.changes.filesRewritten)) {
          updateEditorsAndBadges();
          V9UI.renderExplorer();
          if (document.body.dataset.v9Screen === 'notes') renderNotesScreen();
        }
      } catch (err) {
        reportText = 'Notes-Audit failed: ' + (err && err.message);
      }
    }

    state.completedSteps[step.qid] = { output: reportText, local: true, timestamp: new Date().toISOString() };

    if (queueEdits.length) {
      const edit = {
        insertAfter: step.qid,
        note: 'Notes-Audit recovery steps (unused-note recovery / open-task follow-up)',
        addSteps: queueEdits.map((e) => ({
          title: e.title,
          mainTask: e.mainTask,
          output: e.output === 'files' ? 'files' : 'notes'
        }))
      };
      if (V9UI.settings.checkpointMode === 'auto') {
        showV9Info(`Notes-Audit ${step.num}/${step.total} (auto)`, reportText);
        applyQueueEdit(step, edit);
        return;
      }
      // pipeline edits honor the 5-minute countdown confirmation popup
      const result = await showCheckpointModal(step, reportText, edit);
      if (result === 'pause') {
        if (state.abortController) state.abortController.abort();
        throw new DOMException('Aborted', 'AbortError');
      }
      if (result === 'auto') {
        V9UI.settings.checkpointMode = 'auto';
        saveSettings();
        V9UI.renderCheckpointToggle();
        showToast('Checkpoints switched to Automatic mode for the rest of this run.', 'info');
      }
      applyQueueEdit(step, edit);
      return;
    }

    // read-only audit report: non-blocking popup, the pipeline never pauses
    showV9Info(`Notes-Audit ${step.num}/${step.total}`, reportText, { ttl: 15000 });
  }
  V9UI.runNotesAuditStep = runNotesAuditStep;

  // ------------------------------------------------------------- the run
  async function runDynamicPipeline(kind = 'build', resume = false) {
    if (V9UI.dyn.running) return;

    // v8-style preflight checks (identical guarantees)
    const stats = getKeyPoolStats();
    if (stats.total === 0) {
      showToast('Please add at least one Google AI Studio API key first.', 'warn');
      if (el.apiKeyInput && window.innerWidth >= 1280) el.apiKeyInput.focus();
      else el.manageKeysBtn.click();
      return;
    }
    if (stats.readyCount === 0 && stats.limitedCount === 0) {
      showErrorBanner(getInvalidApiKeyPoolError());
      showToast('Google rejected all saved API keys. Read the error details and update the key pool.', 'error');
      el.manageKeysBtn.click();
      return;
    }
    const promptText = el.promptInput.value.trim() || state.userPrompt;
    if (!promptText) {
      showToast('Please describe what you want to build first.', 'warn');
      el.promptInput.focus();
      return;
    }

    hideErrorBanner();
    await ensureNotificationPermission();

    const d = V9UI.dyn;

    if (!resume) {
      state.userPrompt = promptText;
      state.notesText = '';
      state.appIR = createEmptyAppIR();
      state.appIR.meta = {
        prompt: state.userPrompt,
        projectType: state.studioConfig.projectType,
        platform: state.studioConfig.targetPlatform,
        complexity: state.studioConfig.complexity,
        navStyle: state.studioConfig.navStyle,
        starterExp: state.studioConfig.starterExp,
        persistence: state.studioConfig.dataPersistence,
        sensory: state.studioConfig.sensoryAudio,
        a11y: state.studioConfig.a11yMotion
      };
      state.completedSteps = {};
      state.expandedSteps.clear();
      state.lastScrolledStep = 0;
      state.sessionCalls = 0;
      state.sessionRetries = 0;
      state.stepDurations = [];
      state.runStartedAt = Date.now();
      state.buildMetadata.createdAt = new Date(state.runStartedAt).toISOString();
      state.buildMetadata.model = state.model;
      state.buildMetadata.projectType = state.studioConfig.projectType;
      if (kind === 'build') {
        state.v9Vfs = VFS.create();
        VFS.ensureCore(state.v9Vfs, promptText.slice(0, 48) || 'Generated App');
      } else {
        VFS.ensureCore(activeVfs(), 'App');
      }
      d.queue = QUEUE.buildInitial(kind);
      d.pos = 0;
      d.kind = kind;
      d.strikes = {};
      d.tokenBoost = {};
      d.notesUsage = {};
      d.notesStrikes = {};
      d.requestedNotes = [];
      d.notesVersion = kind === 'update' ? ('V' + Math.max(2, (state.versions || []).length + 1)) : 'V1';
      d.restored = false;

      // v9.1 — Notes Library bootstrap for the run. For UPDATE runs on an
      // uploaded project without notes/, the Beginning Cycles contract scans
      // the codebase and generates the initial notes/*.json library (zero AI,
      // deterministic; legacy notes.txt is never converted).
      if (NOTES) {
        try {
          const nvfs = activeVfs();
          if (kind === 'update' && !NOTES.hasLibrary(nvfs)) {
            const scan = NOTES.scanGenerate(nvfs, {
              version: d.notesVersion,
              projectId: (V9UI.activeProjectMeta && V9UI.activeProjectMeta.name) || (state.userPrompt || 'project').slice(0, 40)
            });
            if (scan.created) {
              showV9Info('Notes Library bootstrapped (deterministic import scan)', `This uploaded project had no notes/ folder, so the Beginning Cycles scanned the codebase and generated ${scan.created} initial topic notes (${(scan.notes || []).join(', ')}). They will be pulled selectively into the steps that need them. Legacy notes.txt was left untouched.`);
            }
          }
          NOTES.ensureIndex(nvfs, { currentVersion: d.notesVersion });
          NOTES.setVersion(nvfs, d.notesVersion);
        } catch (_) {}
      }

      const ts = new Date().toISOString();
      const bpSummary = compileFullBlueprintSummaryText();
      await appendToNotes(
        `========================================================================\n` +
        `50-POINT STUDIO v9 DYNAMIC PIPELINE LEDGER (${ts})\n` +
        `MODE: ${kind.toUpperCase()} | MODEL: ${state.model} | THINKING: ${state.thinkingLevel}\n` +
        `BUDGET MODE: ${V9UI.settings.budgetMode} | STEP CAP: ${V9UI.settings.stepCap} | CHECKPOINTS: ${V9UI.settings.checkpointMode}\n` +
        `========================================================================\n` +
        `INITIAL USER PROMPT:\n${state.userPrompt}\n` +
        `========================================================================\n` +
        `PRE-PROMPT STUDIO CONFIGURATION:\n${bpSummary}\n` +
        `========================================================================\n`
      );
      updateEditorsAndBadges();
    } else if (!d.queue.length) {
      return;
    }

    state.pipelineMode = 'dynamic';
    applyPipelineModeLabels();
    state.activeFilter = 'all';
    document.querySelectorAll('#checklistFilterBar .filter-btn').forEach((b) => {
      b.className = b.dataset.filter === 'all'
        ? 'filter-btn shrink-0 px-2.5 py-1 rounded text-[11px] font-medium bg-indigo-600/25 text-indigo-200 border border-indigo-500/40'
        : 'filter-btn shrink-0 px-2.5 py-1 rounded text-[11px] font-medium bg-slate-900 text-slate-400 border border-slate-800 hover:text-slate-200';
    });

    d.running = true;
    state.isRunning = true;
    state.isPaused = false;
    state.isFrozen = false;
    state.abortController = new AbortController();
    saveWorkspaceSnapshot();
    saveDyn();
    updateControlButtons();
    renderV9PhaseMap();
    renderV9Checklist(0, false);
    if (window.innerWidth < 1024) V9UI.setScreen('pipeline');

    await acquireWakeLock();
    startBackgroundAudioKeepAlive();

    let deliberatelyPaused = false;

    const executeLoop = async () => {
      try {
        while (d.pos < d.queue.length) {
          if (state.abortController && state.abortController.signal.aborted) throw new DOMException('Aborted', 'AbortError');
          // Dynamic Dependency Ordering: if current step's module dependencies aren't ready, pull next ready step forward
          if (QUEUE.pickNextReadyIndex) {
            const readyIdx = QUEUE.pickNextReadyIndex(d.queue, d.pos, d.completedModules || []);
            if (readyIdx > d.pos && readyIdx < d.queue.length) {
              const [readyStep] = d.queue.splice(readyIdx, 1);
              d.queue.splice(d.pos, 0, readyStep);
              QUEUE.renumber(d.queue);
            }
          }
          const step = d.queue[d.pos];

          // Incremental Beta snapshot right before Finale (F1)
          if (step && step.phase === 'finale' && step.key === 'F1' && !d.betaSaved) {
            d.betaSaved = true;
            const snap = QUEUE.createSnapshot(d, activeVfs(), 'Beta — Pre-Finale');
            if (snap) renderSnapshotsBar();
          }

          if (step.type === 'expand-middle') {
            const planStep = state.completedSteps['q-B5'];
            const modules = QUEUE.parseModulePlan(planStep && planStep.output, state.studioConfig, V9UI.settings.scopePreset);
            d.completedModules = [];
            d.firstWorkingPos = 0;
            d.alphaSaved = false;
            d.betaSaved = false;
            d.dualHorizonDone = false;
            d.fixLoopCount = 0;
            d.queue = QUEUE.expandQueue(d.queue, modules, V9UI.settings.stepCap);
            d.modules = modules;
            saveDyn();
            renderV9PhaseMap();
            renderV9Checklist(0, false);
            updateProgressUI(0, false);
            const st = QUEUE.stats(d.queue);
            showV9Info('Dynamic Middle Expanded', `${modules.length} modules scheduled — every module runs the full 20-step R&D + Blueprint/Build model.\nQueue now: ${st.total} steps (${st.checkpoint} checkpoints). Cap: ${V9UI.settings.stepCap}.`);
            continue; // the marker was replaced in place; do not advance
          }

          const stepStartTs = Date.now();
          el.pipelineStatusText.textContent = `Step ${step.num}/${step.total} (${step.stageName}): ${step.role}...`;
          updateProgressUI(step.num, false);
          renderV9Checklist(step.num, false);
          updateLiveNotificationBar({
            mode: 'running',
            title: `Step ${step.num}/${step.total} • ${step.stageName}`,
            detail: step.role,
            stepNum: step.num,
            forceOs: true
          });

          if (step.type === 'checkpoint') {
            await runCheckpoint(step);
            d.pos += 1;
            state.nextStepIndex = d.pos;
            saveDyn();
            saveWorkspaceSnapshot();
            continue;
          }

          if (step.type === 'notes-audit') {
            // v9.1: standalone Notes-Audit checkpoint — local, deterministic, 0 AI calls
            await runNotesAuditStep(step);
            d.pos += 1;
            state.nextStepIndex = d.pos;
            saveDyn();
            saveWorkspaceSnapshot();
            continue;
          }

          const raw = await executeDynamicStep(step);
          if (raw === null) {
            // split happened: the step was replaced by two continuation steps
            d.queue = d.queue.filter((s) => s.qid !== step.qid);
            QUEUE.renumber(d.queue);
            saveDyn();
            continue;
          }
          applyStepOutput(step, raw);

          // Track completed modules, Alpha snapshot, Dual-Horizon prompts & Auto Off-Ramp
          if (step.moduleKey && step.phase === 'build' && (step.key === 'U10' || step.key === 'M10')) {
            if (!Array.isArray(d.completedModules)) d.completedModules = [];
            if (!d.completedModules.includes(step.moduleKey)) d.completedModules.push(step.moduleKey);
            if (!d.firstWorkingPos) d.firstWorkingPos = d.pos;
            const totalMods = (d.modules && d.modules.length) || 1;
            if (!d.alphaSaved && d.completedModules.length >= Math.max(1, Math.ceil(totalMods / 2))) {
              d.alphaSaved = true;
              const snap = QUEUE.createSnapshot(d, activeVfs(), 'Alpha — Core Modules');
              if (snap) renderSnapshotsBar();
            }
            if (!d.dualHorizonDone && d.completedModules.length >= Math.max(1, Math.ceil(totalMods / 2)) && d.queue.length + 2 <= V9UI.settings.stepCap) {
              d.dualHorizonDone = true;
              d.queue.splice(d.pos + 1, 0,
                {
                  qid: 'q-dh-micro-' + Date.now().toString(36),
                  type: 'step', phase: 'rd', stage: 2, stageName: 'Dual-Horizon Micro',
                  section: 'Micro-Detail Refinement', role: 'Micro-Detail UX/CSS/A11y Specialist',
                  mainTask: 'Inspect all generated modules for micro-details: keyboard focus, ARIA labels, responsive breakpoints, edge-case states, and CSS polish.',
                  supportTask: 'Emit targeted NOTES-PATCH tasks or surgical fixes.', output: 'notes', skillTag: 'css-visual-craft'
                },
                {
                  qid: 'q-dh-grand-' + Date.now().toString(36),
                  type: 'step', phase: 'rd', stage: 2, stageName: 'Dual-Horizon Grand',
                  section: 'Grand-Scheme Cross-Module Audit', role: 'Grand-Scheme System Auditor',
                  mainTask: 'Audit cross-module contracts, shared state keys, event hooks, and classic script load order across all modules.',
                  supportTask: 'Flag any mismatch in NOTES-PATCH for Best-AI Editor resolution.', output: 'notes', skillTag: 'grand-scheme-audit'
                }
              );
              QUEUE.renumber(d.queue);
            }
          }

          // Post-completion automatic Off-Ramp check
          const presetObj = QUEUE.SCOPE_PRESETS && QUEUE.SCOPE_PRESETS[V9UI.settings.scopePreset];
          const offRampCap = (presetObj && presetObj.offRampAfterWorking) || 60;
          if (step.phase !== 'finale' && d.firstWorkingPos && QUEUE.shouldAutoOffRamp && QUEUE.shouldAutoOffRamp(d.pos, d.firstWorkingPos, offRampCap)) {
            const jumped = QUEUE.jumpToEndingCycles(d.queue, d.pos + 1);
            d.queue = jumped.queue;
            d.pos = jumped.nextPos - 1;
            showV9Info('Automatic Post-Completion Off-Ramp', `Reached ${offRampCap} steps past first working build — transitioning cleanly to the 5 Ending Cycles.`);
          }

          // End 2 (F2): Multi-model parallel specialist review + sequential merge + Best-AI veto check
          if (step.phase === 'finale' && step.key === 'F2' && global.V9Team && typeof global.V9Team.runParallelSpecialists === 'function') {
            try {
              const keys = (global.__v8KeyPoolHooks && global.__v8KeyPoolHooks.getKeys()) || [];
              const vfs = activeVfs();
              const integrityIssues = V9.integrity.check(vfs);
              const specTasks = [
                { role: 'CSS & Visual Audit Specialist', skillTag: 'css-visual-craft', prompt: 'Audit styles and layout for responsiveness, contrast, and overlapping elements.' },
                { role: 'JS & Security Audit Specialist', skillTag: 'bug-review', prompt: 'Audit scripts for runtime errors, missing DOM IDs, and broken event hooks.' }
              ];
              const specResults = await global.V9Team.runParallelSpecialists(specTasks, async (t) => {
                return await callPrimaryModelRespectful('You are a read-only specialist auditor. Return concise findings and optional ===NOTES-PATCH===.', t.prompt + '\nIntegrity snapshot: ' + JSON.stringify(integrityIssues.slice(0, 5)), step, { isCodeWrite: false, skillTag: t.skillTag, quiet: true });
              }, { keys, fallbackModelId: state.model });
              if (NOTES && typeof global.V9Team.mergeSpecialistNotePatches === 'function') {
                global.V9Team.mergeSpecialistNotePatches(vfs, specResults, NOTES, { version: d.notesVersion || 'V1' });
              }
              if (integrityIssues.some((x) => x.severity === 'err') && typeof global.V9Team.recordEditorVeto === 'function') {
                const bestEd = typeof global.V9Team.getBestCodeEditor === 'function' ? global.V9Team.getBestCodeEditor(state.model) : state.model;
                global.V9Team.recordEditorVeto('F2-Integrity-Gate', bestEd, 'Integrity check flagged unresolved cross-file errors: ' + integrityIssues.slice(0, 3).map((x) => x.detail).join(' | '));
              }
              d.f2Findings = integrityIssues.filter((x) => x.severity === 'err').map((x) => x.detail);
            } catch (_) {}
          }

          // End 3 (F3): Fix-only re-looping if unresolved errors remain (up to 2 restarts)
          if (step.phase === 'finale' && step.key === 'F3' && QUEUE.injectFixOnlyLoop) {
            const remaining = V9.integrity.check(activeVfs()).filter((x) => x.severity === 'err').map((x) => x.detail);
            const fixes = (d.f2Findings || []).concat(remaining).filter(Boolean).slice(0, 3);
            if (fixes.length && (d.fixLoopCount || 0) < 2) {
              d.fixLoopCount = (d.fixLoopCount || 0) + 1;
              d.f2Findings = [];
              const reloop = QUEUE.injectFixOnlyLoop(d.queue, d.pos, fixes);
              d.queue = reloop.queue;
              showV9Info('End 3 Fix-Only Re-Loop', `Scheduled ${fixes.length} surgical Best-AI fix(es) and restarting Ending Cycles from End 1 (loop ${d.fixLoopCount}/2).`);
            }
          }

          // End 5 (F5): Release Candidate Lock & Live Preview Boot Gate
          if (step.phase === 'finale' && step.key === 'F5') {
            const finalErrors = V9.integrity.check(activeVfs()).filter((x) => x.severity === 'err');
            if (finalErrors.length === 0) {
              try { renderLivePreview(); } catch (_) {}
              showV9Info('Release Candidate Locked', 'Live Preview boot gate passed with 0 integrity errors.');
            } else {
              showV9Info('Release Candidate Warning', `Live Preview gate detected ${finalErrors.length} integrity issue(s) — check Diagnostics.`);
            }
          }

          state.stepDurations.push(Date.now() - stepStartTs);
          d.pos += 1;
          state.nextStepIndex = d.pos;
          saveDyn();
          saveWorkspaceSnapshot();
          updateProgressUI(step.num, false);
          renderV9Checklist(step.num, false);

          if (d.pos < d.queue.length) {
            await sleepWithAbort(state.delayMs, state.abortController.signal, (rem) => {
              const msg = `Completed Step ${step.num}/${step.total} — next step in ${(rem / 1000).toFixed(1)}s...`;
              el.pipelineStatusText.textContent = msg;
              updateLiveNotificationBar({
                mode: 'running',
                title: `Step ${step.num}/${step.total} Complete`,
                detail: msg,
                stepNum: step.num
              });
            });
          }
        }

        // ---- completion ----
        const st = QUEUE.stats(d.queue);
        el.pipelineStatusText.textContent = `All ${st.total} Dynamic Steps Complete! Live Preview ready.`;
        updateProgressUI(0, false);
        renderV9Checklist(0, false);
        if (V9UI.settings.autoPreviewOnComplete) switchTab('preview');
        updateLiveNotificationBar({
          mode: 'complete',
          title: `Dynamic ${kind === 'update' ? 'Update' : 'Build'} Complete!`,
          detail: `${st.total} steps • ${st.modules} modules • ${st.checkpoint} checkpoints. Live Preview, folder ZIP & the 3-file compiler are ready.`,
          stepNum: st.total,
          forceOs: true
        });
        showToast(`Dynamic pipeline complete — ${st.total} steps across ${st.modules} modules with ${st.checkpoint} checkpoints.`, 'success');

        try {
          syncActiveVersionFromEditors();
          const label = `V${(state.versions || []).length + 1} • Dynamic ${kind === 'update' ? 'Update' : 'Build'}`;
          createVersion(label, null, state.notesText, kind === 'update' ? 'update' : 'build', true);
        } catch (_) {}
        if (V9UI.settings.diskAutoSave) V9UI.diskAutoSaveNow();
        if (V9UI.settings.zipFallback) V9UI.zipFallbackNow(labelSafeName());

      } catch (err) {
        if (err && err.name === 'AbortError') {
          deliberatelyPaused = true;
          state.isPaused = true;
          el.pipelineStatusText.textContent = `Paused at Step ${state.nextStepIndex + 1} — click Resume to continue`;
          updateLiveNotificationBar({
            mode: 'paused',
            title: `Paused at Step ${state.nextStepIndex}/${QUEUE.stats(d.queue).total}`,
            detail: 'Tap Resume to continue building.',
            stepNum: state.nextStepIndex,
            forceOs: true
          });
          showToast(`Paused cleanly. Progress saved at Step ${state.nextStepIndex}.`, 'warn');
        } else {
          const msg = (err && err.message) || String(err);
          el.pipelineStatusText.textContent = `Stopped on Step ${state.nextStepIndex + 1} — see error details`;
          showErrorBanner(`Step ${state.nextStepIndex + 1}: ${msg}`);
          updateLiveNotificationBar({
            mode: 'error',
            title: `Stopped on Step ${state.nextStepIndex + 1}`,
            detail: msg,
            stepNum: state.nextStepIndex + 1,
            forceOs: true
          });
          showToast('Pipeline stopped due to API error.', 'error');
        }
      } finally {
        d.running = false;
        state.isRunning = false;
        state.isFrozen = false;
        state.isOfflineWaiting = false;
        state.freezeWakeResolver = null;
        state.networkWakeResolver = null;
        state.abortController = null;
        releaseWakeLock();
        stopBackgroundAudioKeepAlive();
        updateProgressUI(0, false);
        renderV9Checklist(0, false);
        updateControlButtons();
        saveWorkspaceSnapshot();
        saveDyn();
        lsSet('wbs9_dyn_active', deliberatelyPaused ? '1' : '0');
        if (!deliberatelyPaused) lsSet('wbs_was_running', '0');
        V9UI.renderProjectStrip();
      }
    };

    if (navigator.locks && typeof navigator.locks.request === 'function') {
      await navigator.locks.request('wbs-active-pipeline', executeLoop);
    } else {
      await executeLoop();
    }
  }

  function labelSafeName() {
    const n = (V9.projects && V9.projects.activeId && state.userPrompt ? state.userPrompt : 'app').slice(0, 32);
    return U.sanitizeFolder(n) || 'app';
  }

  V9UI.runDynamicPipeline = runDynamicPipeline;
  V9UI.showCheckpointModal = showCheckpointModal;
  V9UI.closeCheckpointModal = closeCheckpointModal;
  V9UI.executeDynamicStep = executeDynamicStep;
  V9UI.applyStepOutput = applyStepOutput;
  V9UI.buildV9StepPrompts = buildV9StepPrompts;
  V9UI.renderV9Checklist = renderV9Checklist;
  V9UI.runCheckpoint = runCheckpoint;
  V9UI.isDynamicActive = isDynamicActive;
  V9UI.renderV9PhaseMap = renderV9PhaseMap;

  // ---- hooks used by the patched v8 script.js -----------------------------
  global.__v9StartBuild = function (fresh) {
    V9UI.settings.classicMode = false;
    runDynamicPipeline('build', !fresh);
  };
  global.__v9StartUpdate = function (opts) {
    const resume = Boolean(opts && opts.resume);
    // Auto-migrate legacy Classic 50 project into Dynamic Engine if no VFS files exist yet
    const vfs = activeVfs();
    if (vfs && Object.keys(vfs.files || {}).length === 0 && (state.htmlCode || state.cssCode || state.jsCode)) {
      const mig = QUEUE.migrateClassic50ToDynamic({ htmlCode: state.htmlCode, cssCode: state.cssCode, jsCode: state.jsCode });
      Object.keys(mig.vfs.files).forEach((p) => VFS.setFile(vfs, p, mig.vfs.files[p].content));
      showToast('Migrated legacy Classic 50 project into Dynamic Project Engine.', 'info');
    }
    runDynamicPipeline('update', resume);
  };
  global.__v9ResumeBuild = function () {
    if (state.isRunning) return;
    if (state.pipelineMode === 'polish' && state.evoRun && state.evoRun.kind === 'polish') { runEvoPipeline('polish', true); return; }
    runDynamicPipeline(V9UI.dyn.kind || 'build', true);
  };
  global.__v9QueueTotal = function () {
    if (isDynamicActive()) return QUEUE.stats(V9UI.dyn.queue).total;
    return 50;
  };


  // ===== merged part 2 (screens, explorer, preview resolver, boot) =====



  const $ = (id) => document.getElementById(id);
  const esc = (s) => escapeHtml(String(s == null ? '' : s));

  // --------------------------------------------------------- info popup ---
  let infoTimer = null;
  let infoHideTimer = null;
  function showV9Info(title, body, opts) {
    const popup = $('v9InfoPopup');
    if (!popup) return;
    $('v9InfoPopupTitle').textContent = String(title || 'Notice');
    $('v9InfoPopupBody').textContent = String(body || '');
    const timer = $('v9InfoPopupTimer');
    popup.classList.remove('hidden');
    if (infoHideTimer) { clearTimeout(infoHideTimer); infoHideTimer = null; }
    const ttl = (opts && opts.ttl) || 7000;
    if (timer) { timer.style.transitionDuration = ttl + 'ms'; timer.style.width = '100%'; requestAnimationFrame(() => { timer.style.width = '0%'; }); }
    if (infoTimer) clearTimeout(infoTimer);
    infoTimer = setTimeout(() => hideV9Info(), ttl);
  }
  function hideV9Info() {
    const popup = $('v9InfoPopup');
    if (popup) popup.classList.add('hidden');
    if (infoTimer) { clearTimeout(infoTimer); infoTimer = null; }
  }
  V9UI.showV9Info = showV9Info;

  // ---------------------------------------------------------- phase map ---
  function renderV9PhaseMap() {
    const host = $('v9PhaseMap');
    if (!host) return;
    const d = V9UI.dyn;
    const st = QUEUE.stats(d.queue);
    const activeNum = state.nextStepIndex || d.pos || 0;
    const chip = (cls, label, count, done) =>
      `<span class="v9-phase-chip ${cls} ${done ? 'is-done' : ''}"><span>${label}</span><span class="v9-phase-count">${count}</span></span>`;
    const arrow = '<i data-lucide="chevron-right" class="w-3 h-3 v9-phase-arrow"></i>';
    let html = '';
    if (st.total === 0) {
      html = chip('v9-phase-begin', 'Beginning', 5, false) + arrow +
             chip('v9-phase-middle', 'Expandable Middle', 'modules × 20', false) + arrow +
             chip('v9-phase-check', 'Checkpoints', '10+', false) + arrow +
             chip('v9-phase-finale', 'Finale', 5, false) +
             `<span class="text-[10px] text-slate-500 ml-1">— the middle expands after Beginning Cycle 5 (queue is planned live from your prompt &amp; blueprint)</span>`;
    } else {
      const activePhase = (() => {
        const step = d.queue[Math.min(d.pos, d.queue.length - 1)];
        return step ? step.phase : '';
      })();
      html = chip('v9-phase-begin' + (activePhase === 'beginning' ? ' is-active' : ''), 'Beginning', 5, activeNum > 5) + arrow +
             chip('v9-phase-middle' + (activePhase === 'rd' ? ' is-active' : ''), 'R&D Cycles', st.rd, false) + arrow +
             chip('v9-phase-middle' + (activePhase === 'build' ? ' is-active' : ''), 'Build Cycles', st.build, false) + arrow +
             chip('v9-phase-check' + (activePhase === 'checkpoint' ? ' is-active' : ''), 'Checkpoints', st.checkpoint, false) + arrow +
             chip('v9-phase-finale' + (activePhase === 'finale' ? ' is-active' : ''), 'Finale', 5, false);
    }
    host.innerHTML = html;
    const badge = $('v9QueueCountBadge');
    if (badge) badge.textContent = st.total ? `queue: ${st.total} steps • ${st.modules} modules • cap ${V9UI.settings.stepCap}` : `queue: planning (cap ${V9UI.settings.stepCap})`;
    refreshIcons();
  }
  V9UI.renderV9PhaseMap = renderV9PhaseMap;

  // ----------------------------------------------------- file explorer ----
  const FILE_ICON = {
    html: 'file-code', htm: 'file-code', css: 'palette', js: 'braces', mjs: 'braces', jsx: 'braces',
    json: 'braces', webmanifest: 'braces', txt: 'file-text', md: 'file-text', svg: 'image',
    png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', gif: 'image', ico: 'image',
    woff2: 'type', woff: 'type', ttf: 'type', otf: 'type', mp3: 'music', wav: 'music',
    ogg: 'music', mp4: 'film', webm: 'film'
  };

  function fileIconCls(path) {
    const e = U.ext(path);
    if (['html', 'htm'].includes(e)) return 'text-orange-400';
    if (e === 'css') return 'text-sky-400';
    if (['js', 'mjs', 'jsx'].includes(e)) return 'text-amber-400';
    if (e === 'json' || e === 'webmanifest') return 'text-cyan-400';
    if (['txt', 'md'].includes(e)) return 'text-slate-400';
    return 'text-violet-300';
  }

  function noticeBoardState(content) {
    const text = String(content || '');
    if (!text.includes('=== AI NOTICE BOARD ===')) return 'none';
    if (/\b(WIP|STUB|IN-PROGRESS|TODO)\b/.test(text.slice(0, 1400))) return 'wip';
    return 'board';
  }

  function renderTreeInto(host, node, depth) {
    Object.keys(node.dirs).sort().forEach((dirName) => {
      const dir = node.dirs[dirName];
      const details = document.createElement('details');
      details.open = depth < 2;
      details.className = 'v9-tree-group';
      const summary = document.createElement('summary');
      summary.className = 'v9-tree-row v9-tree-folder';
      summary.style.paddingLeft = (6 + depth * 12) + 'px';
      summary.innerHTML = `<i data-lucide="folder" class="w-3.5 h-3.5 text-cyan-300 shrink-0"></i><span class="v9-tree-name">${esc(dirName)}/</span>`;
      details.appendChild(summary);
      const kids = document.createElement('div');
      kids.className = 'v9-tree-kids';
      renderTreeInto(kids, dir, depth + 1);
      details.appendChild(kids);
      host.appendChild(details);
    });
    node.files.sort((a, b) => a.path.localeCompare(b.path)).forEach((f) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'v9-tree-row';
      row.style.paddingLeft = (10 + depth * 12) + 'px';
      row.dataset.v9Path = f.path;
      const isActive = (V9UI.activeFileTab === f.path) || coreTabOf(f.path) === state.activeTab;
      if (isActive) row.classList.add('is-active');
      const board = f.kind === 'text' ? noticeBoardState(f.content) : 'none';
      const boardDot = board === 'none' ? '' : `<span class="v9-notice-dot" style="${board === 'wip' ? 'background:#fbbf24;box-shadow:0 0 6px rgba(251,191,36,.7)' : ''}" title="AI Notice Board: ${board === 'wip' ? 'work in progress' : 'release state'}"></span>`;
      const size = f.kind === 'binary'
        ? U.fmtBytes(Math.floor((String(f.dataUrl || '').split(',')[1] || '').length * 0.75))
        : U.fmtBytes(new TextEncoder().encode(String(f.content || '')).length);
      row.innerHTML = `<i data-lucide="${FILE_ICON[U.ext(f.path)] || 'file'}" class="w-3.5 h-3.5 shrink-0 ${fileIconCls(f.path)}"></i><span class="v9-tree-name truncate">${esc(U.basename(f.path))}</span>${boardDot}<span class="v9-tree-size">${size}</span>`;
      row.addEventListener('click', () => openVfsFile(f.path));
      host.appendChild(row);
    });
  }

  function coreTabOf(path) {
    if (path === 'index.html') return 'html';
    if (path === 'style.css') return 'css';
    if (path === 'script.js') return 'js';
    if (path === 'notes.txt') return 'notes';
    return null;
  }

  function renderExplorer() {
    const treeBody = $('v9TreeBody');
    const vfs = V9UI.activeVfs();
    if (treeBody) {
      treeBody.innerHTML = '';
      const tree = VFS.tree(vfs);
      if (!VFS.count(vfs)) {
        treeBody.innerHTML = '<div class="v9-tree-empty">No files yet — run the pipeline, upload files, or create a new file.</div>';
      } else {
        renderTreeInto(treeBody, tree, 0);
      }
      refreshIcons();
    }
    const stats = $('v9VfsStatsBadge');
    if (stats) stats.textContent = `vfs: ${VFS.count(vfs)} files • ${U.fmtBytes(VFS.size(vfs))}`;
    const rootName = $('v9TreeRootName');
    if (rootName) rootName.textContent = VFS.count(vfs) + ' items';
    syncCoreToVfsSafe();
    updateCoreTabBadges();
  }
  V9UI.renderExplorer = renderExplorer;

  function syncCoreToVfsSafe() { try { syncCoreToVfs(); } catch (_) {} }

  function updateCoreTabBadges() {
    const vfs = V9UI.activeVfs();
    const g = (p) => {
      const f = VFS.getFile(vfs, p);
      return f && f.kind === 'text' ? String(f.content || '').length : 0;
    };
    if (el.badgeNotes) el.badgeNotes.textContent = formatCompactChars(g('notes.txt'));
    if (el.badgeHtml) el.badgeHtml.textContent = formatCompactChars(g('index.html'));
    if (el.badgeCss) el.badgeCss.textContent = formatCompactChars(g('style.css'));
    if (el.badgeJs) el.badgeJs.textContent = formatCompactChars(g('script.js'));
  }

  function openVfsFile(path) {
    const core = coreTabOf(path);
    if (core) { switchTab(core); V9UI.renderExplorer(); return; }
    const vfs = V9UI.activeVfs();
    const f = VFS.getFile(vfs, path);
    if (!f) return;
    ensureFileTab(path, f);
    switchTab('file:' + path);
    V9UI.renderExplorer();
  }
  V9UI.openVfsFile = openVfsFile;

  function ensureFileTab(path, file) {
    const tabId = 'v9tab-' + U.normPath(path).replace(/[^a-zA-Z0-9_-]/g, '_');
    if ($(tabId)) return;
    const tabsRow = $('workspaceTabs');
    if (!tabsRow) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = tabId;
    btn.dataset.tab = 'file:' + path;
    btn.className = 'ws-tab shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-900/70 text-slate-400 border border-slate-800 hover:text-slate-200 transition';
    const size = file.kind === 'binary'
      ? U.fmtBytes(Math.floor((String(file.dataUrl || '').split(',')[1] || '').length * 0.75))
      : formatCompactChars(String(file.content || '').length);
    btn.innerHTML = `<i data-lucide="${FILE_ICON[U.ext(path)] || 'file'}" class="w-3.5 h-3.5 ${fileIconCls(path)}"></i><span class="font-mono-code truncate max-w-[9rem]">${esc(U.basename(path))}</span><span class="v9-tab-size text-[10px] text-slate-500 font-mono-code">${size}</span><span class="v9-tab-x" title="Close tab"><i data-lucide="x" class="w-3 h-3"></i></span>`;
    btn.title = path;
    btn.addEventListener('click', (e) => {
      if (e.target.closest('.v9-tab-x')) { closeFileTab(path); return; }
      switchTab(btn.dataset.tab);
    });
    tabsRow.appendChild(btn);

    // panel
    const stack = $('editorStack');
    const panelId = v9FilePanelId(path);
    let panel = $(panelId);
    if (!panel) {
      panel = document.createElement('div');
      panel.id = panelId;
      panel.className = 'v9-file-panel tab-panel hidden w-full flex-1 min-h-0';
      if (file.kind === 'binary') {
        panel.innerHTML = `
          <div class="v9-asset-view">
            <img src="${esc(file.dataUrl)}" alt="${esc(U.basename(path))}" />
            <div class="text-[11px] text-slate-400 font-mono-code">${esc(path)} — ${esc(file.mime || 'binary')}</div>
            <button type="button" class="px-3 py-1.5 rounded-lg bg-cyan-600/20 hover:bg-cyan-600/30 border border-cyan-500/40 text-cyan-200 text-xs font-medium transition v9-asset-dl">Download file</button>
          </div>`;
        panel.querySelector('.v9-asset-dl').addEventListener('click', () => {
          const a = document.createElement('a');
          a.href = file.dataUrl;
          a.download = U.basename(path);
          document.body.appendChild(a);
          a.click();
          a.remove();
        });
      } else {
        const ta = document.createElement('textarea');
        ta.spellcheck = false;
        ta.placeholder = `// ${path}`;
        ta.className = 'w-full h-full bg-[#070a10] text-slate-200 font-mono-code text-xs leading-relaxed p-3 sm:p-4 outline-none resize-none';
        ta.value = String(file.content || '');
        ta.addEventListener('input', U.debounce(() => {
          VFS.setFile(V9UI.activeVfs(), path, ta.value);
          // v9.1 — Manual Code Edit Sync: flag any note tasks / contracts that
          // may now be out of sync because the user hand-edited this file.
          if (NOTES && !path.startsWith('notes/')) {
            try {
              const fsync = NOTES.flagManualEdit(V9UI.activeVfs(), path);
              if (fsync.flags || fsync.syncFlagsAdded) {
                showToast(`Manual edit on ${path}: ${fsync.flags} task citation(s) + ${fsync.syncFlagsAdded} note contract(s) flagged for re-verification in the Notes Library.`, 'warn');
                if (document.body.dataset.v9Screen === 'notes') renderNotesScreen();
              }
            } catch (_) {}
          }
          if (coreTabOf(path)) { syncVfsToCore(); }
          updateCoreTabBadges();
          const sizeSpan = btn.querySelector('.v9-tab-size');
          if (sizeSpan) sizeSpan.textContent = formatCompactChars(String(ta.value).length);
          renderExplorerSoft();
          saveWorkspaceSnapshot();
        }, 350));
        panel.appendChild(ta);
      }
      stack.insertBefore(panel, $('previewPanel'));
    }
    refreshIcons();
  }

  let renderExplorerSoftTimer = null;
  function renderExplorerSoft() {
    if (renderExplorerSoftTimer) return;
    renderExplorerSoftTimer = setTimeout(() => { renderExplorerSoftTimer = null; renderExplorer(); }, 900);
  }

  function closeFileTab(path) {
    const tabId = 'v9tab-' + U.normPath(path).replace(/[^a-zA-Z0-9_-]/g, '_');
    const tab = $(tabId);
    const panel = $(v9FilePanelId(path));
    if (tab) tab.remove();
    if (panel) panel.remove();
    if (V9UI.activeFileTab === path) {
      V9UI.activeFileTab = null;
      switchTab('notes');
    }
  }

  V9UI.markFileTouched = function (path) {
    const tabId = 'v9tab-' + U.normPath(path).replace(/[^a-zA-Z0-9_-]/g, '_');
    const tab = $(tabId);
    const panel = $(v9FilePanelId(path));
    const f = VFS.getFile(V9UI.activeVfs(), path);
    if (tab && f) {
      const sizeSpan = tab.querySelector('.v9-tab-size');
      if (sizeSpan) sizeSpan.textContent = f.kind === 'binary' ? 'bin' : formatCompactChars(String(f.content || '').length);
    }
    if (panel && f && f.kind === 'text') {
      const ta = panel.querySelector('textarea');
      if (ta && ta.value !== f.content) ta.value = String(f.content || '');
    }
  };

  function newVfsFile() {
    const path = prompt('New file path (folders are created automatically), e.g. scripts/feature.js or data/presets.json:', 'scripts/new-file.js');
    if (!path) return;
    const p = U.normPath(path);
    if (!p) return;
    if (VFS.hasFile(V9UI.activeVfs(), p) && !confirm(`${p} already exists — overwrite it with an empty notice-board stub?`)) return;
    const ext = U.ext(p);
    const board = ext === 'html' || ext === 'htm'
      ? `<!-- === AI NOTICE BOARD ===\nFile: ${p}\nStatus: STUB — created manually by the user\n==================================== -->\n`
      : `/* === AI NOTICE BOARD ===\nFile: ${p}\nStatus: STUB — created manually by the user\n==================================== */\n`;
    VFS.setFile(V9UI.activeVfs(), p, board);
    renderExplorer();
    openVfsFile(p);
    saveWorkspaceSnapshot();
    showToast(`Created ${p}.`, 'success');
  }

  // --------------------------------------------- multi-file preview build --
  function assetDataUrl(vfs, path) {
    const f = VFS.getFile(vfs, path);
    if (!f) return null;
    if (f.kind === 'binary') return f.dataUrl;
    if (VFS.mimeFor(path) === 'image/svg+xml') return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(f.content);
    return null;
  }

  function inlineCssForPreview(vfs, cssPath, depth) {
    const f = VFS.getFile(vfs, cssPath);
    if (!f || f.kind !== 'text') return '';
    const dir = U.dirname(cssPath);
    let css = String(f.content);
    if (depth < 8) {
      css = css.replace(/@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?\s*([^;]*);/g, (whole, ref) => {
        if (/^(https?:)?\/\//i.test(ref) || /^data:/i.test(ref)) return whole;
        const target = U.normPath(dir ? dir + '/' + ref : ref);
        return inlineCssForPreview(vfs, target, depth + 1);
      });
    }
    css = css.replace(/url\(\s*["']?([^"')]+)["']?\s*\)/g, (whole, ref) => {
      if (/^(https?:)?\/\/|^data:|^#/.test(ref)) return whole;
      const target = U.normPath(dir ? dir + '/' + ref.replace(/^\.\//, '') : ref.replace(/^\.\//, ''));
      const du = assetDataUrl(vfs, target);
      return du ? `url("${du}")` : whole;
    });
    return css;
  }

  const PREVIEW_BRIDGE = `<scr` + `ipt>
(function () {
  function makeMemStorage() {
    var store = Object.create(null);
    return {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
      setItem: function (k, v) { store[String(k)] = String(v); },
      removeItem: function (k) { delete store[String(k)]; },
      clear: function () { store = Object.create(null); },
      key: function (i) { return Object.keys(store)[i] || null; },
      get length() { return Object.keys(store).length; }
    };
  }
  ['localStorage', 'sessionStorage'].forEach(function (name) {
    try {
      var s = window[name];
      var t = '__preview_probe__';
      s.setItem(t, '1');
      s.removeItem(t);
    } catch (_) {
      try { Object.defineProperty(window, name, { value: makeMemStorage(), configurable: true }); } catch (__) {}
    }
  });
  window.addEventListener('error', function (ev) {
    try {
      window.parent.postMessage({
        type: 'wbs-preview-error',
        message: (ev.message || 'Script error') + (ev.lineno ? ' (line ' + ev.lineno + ')' : '')
      }, '*');
    } catch (_) {}
  });
  window.addEventListener('unhandledrejection', function (ev) {
    try {
      var reason = ev.reason && ev.reason.message ? ev.reason.message : String(ev.reason || 'Unhandled rejection');
      window.parent.postMessage({ type: 'wbs-preview-error', message: reason }, '*');
    } catch (_) {}
  });
})();
</scr` + `ipt>`;

  function buildVfsPreviewHtml(vfs, opts) {
    const entry = VFS.hasFile(vfs, 'index.html') ? 'index.html' : VFS.listPaths(vfs).find((p) => /\.html?$/i.test(p));
    if (!entry) {
      return V8_buildCombinedPreviewHtmlSafe(opts);
    }
    let html = String(VFS.getFile(vfs, entry).content || '');
    const baseDir = U.dirname(entry);

    // fetch shim map: every text/json file becomes a data URL
    const shimFiles = {};
    VFS.listPaths(vfs).forEach((p) => {
      const f = vfs.files[p];
      if (f.kind === 'text') {
        const mime = VFS.mimeFor(p) || 'text/plain';
        if ((f.content || '').length < 2500000) shimFiles[p] = 'data:' + mime + ';charset=utf-8,' + encodeURIComponent(f.content);
      } else {
        shimFiles[p] = f.dataUrl;
      }
    });
    const fetchShim = `<scr` + `ipt>
(function () {
  var VFS_MAP = ${JSON.stringify(shimFiles)};
  function resolve(u) {
    var s = String(u == null ? '' : u);
    if (/^(https?:|data:|blob:)/i.test(s)) return null;
    s = s.replace(/^\\.\\//, '').replace(/^\\//, '');
    if (VFS_MAP[s]) return VFS_MAP[s];
    var keys = Object.keys(VFS_MAP);
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].endsWith('/' + s) || keys[i] === s) return VFS_MAP[keys[i]];
    }
    return null;
  }
  var origFetch = window.fetch ? window.fetch.bind(window) : null;
  window.fetch = function (input, init) {
    try {
      var url = (input && typeof input === 'object') ? input.url : input;
      var mapped = resolve(url);
      if (mapped) {
        if (origFetch) return origFetch(mapped, init);
        return Promise.reject(new Error('fetch unavailable'));
      }
    } catch (_) {}
    return origFetch ? origFetch(input, init) : Promise.reject(new Error('fetch unavailable'));
  };
})();
</scr` + `ipt>`;

    // inline stylesheets (in order)
    html = html.replace(/<link\b[^>]*rel\s*=\s*["']?stylesheet["']?[^>]*>/gi, (tag) => {
      const href = (tag.match(/href\s*=\s*["']([^"']+)["']/i) || [])[1];
      if (!href || /^(https?:)?\/\//i.test(href) || /^data:/i.test(href)) return tag;
      const target = U.normPath((baseDir ? baseDir + '/' : '') + href.replace(/^\.\//, '').replace(/^\//, ''));
      const css = inlineCssForPreview(vfs, target, 0);
      return css ? `<style>\n${css}\n</style>` : '';
    });

    // inline scripts (exact order, classic or module preserved)
    html = html.replace(/<script\b([^>]*)>\s*<\/script>/gi, (tag, attrs) => {
      const src = ((attrs.match(/src\s*=\s*["']([^"']+)["']/i) || [])[1]);
      if (!src || /^(https?:)?\/\//i.test(src) || /^data:/i.test(src)) return tag;
      const target = U.normPath((baseDir ? baseDir + '/' : '') + src.replace(/^\.\//, '').replace(/^\//, ''));
      const f = VFS.getFile(vfs, target);
      if (!f || f.kind !== 'text') return '';
      const isModule = /type\s*=\s*["']module["']/i.test(attrs);
      const safe = escapeScriptCloseInCode(String(f.content || ''));
      return `<script${isModule ? ' type="module"' : ''}>\n${safe}\n</script>`;
    });

    // inline asset references
    html = html.replace(/\b(src|poster|data)\s*=\s*["']([^"']+)["']/gi, (whole, attr, ref) => {
      if (/^(https?:)?\/\//i.test(ref) || /^data:/i.test(ref) || ref.startsWith('#')) return whole;
      const target = U.normPath((baseDir ? baseDir + '/' : '') + ref.replace(/^\.\//, '').replace(/^\//, ''));
      const du = assetDataUrl(vfs, target);
      return du ? `${attr}="${du.replace(/"/g, '&quot;')}"` : whole;
    });

    const headInject = PREVIEW_BRIDGE + '\n' + fetchShim;
    if (/<\/head>/i.test(html)) html = html.replace(/<\/head>/i, () => headInject + '\n</head>');
    else html = headInject + '\n' + html;
    return html;
  }

  function V8_buildCombinedPreviewHtmlSafe(opts) {
    try { return V9UI.V8.buildCombinedPreviewHtml(opts); } catch (_) { return '<!DOCTYPE html><html><body style="font-family:sans-serif;background:#0f172a;color:#94a3b8;display:flex;align-items:center;justify-content:center;height:100vh;margin:0"><div>Preview unavailable.</div></body></html>'; }
  }

  buildCombinedPreviewHtml = function (opts) {
    if (V9UI.compiledPreviewOn && V9UI.compiledResult && V9UI.compiledResult.ok) {
      const c = V9UI.compiledResult;
      let html = c.html;
      const styleTag = c.css ? `<style>\n${c.css}\n</style>` : '';
      const safeJs = c.js ? escapeScriptCloseInCode(c.js) : '';
      const scriptTag = safeJs ? `<script>\n${safeJs}\n</script>` : '';
      const inject = (V9UI.V8.buildCombinedPreviewHtml ? '' : '') + PREVIEW_BRIDGE;
      if (styleTag && /<\/head>/i.test(html)) html = html.replace(/<\/head>/i, () => styleTag + '\n</head>');
      if (scriptTag && /<\/body>/i.test(html)) html = html.replace(/<\/body>/i, () => scriptTag + '\n</body>');
      if (inject && /<\/head>/i.test(html)) html = html.replace(/<\/head>/i, () => inject + '\n</head>');
      return html;
    }
    const vfs = V9UI.activeVfs();
    const extra = VFS.listPaths(vfs).filter((p) => !['index.html', 'style.css', 'script.js', 'notes.txt'].includes(p));
    if (!extra.length) return V8_buildCombinedPreviewHtmlSafe(opts);
    return buildVfsPreviewHtml(vfs, opts);
  };

  // ------------------------------------------------------ compiler UI -----
  function runCompiler(showResult) {
    const vfs = V9UI.activeVfs();
    const result = V9.compile.toThreeFiles(vfs);
    V9UI.compiledResult = result;
    const inBytes = VFS.size(vfs);
    const outBytes = new TextEncoder().encode(result.html + result.css + result.js).length;
    const lines = [
      `3-File Compiler (deterministic, zero AI) — ${result.ok ? 'SUCCESS' : 'COMPLETED WITH WARNINGS'}`,
      `Entry: ${result.entry} • CSS files merged: ${result.cssPaths.length} • JS files merged: ${result.jsPaths.length}`,
      `Bundle size: ${U.fmtBytes(outBytes)} (from ${U.fmtBytes(inBytes)} across ${VFS.count(vfs)} VFS files)`
    ];
    result.log.forEach((l) => lines.push(`[${l.severity}] ${l.detail}`));
    if (showResult !== false) {
      showV9Info('Compiled 3-File Bundle', lines.join('\n'), { ttl: 12000 });
      showToast(`Compiled to 3 files — ${U.fmtBytes(outBytes)}. Use "Compiled" to preview it.`, result.ok ? 'success' : 'warn');
    }
    return result;
  }

  function download3FileZip() {
    if (!V9UI.compiledResult || !V9UI.compiledResult.ok) runCompiler(false);
    const c = V9UI.compiledResult;
    if (!c || !c.ok) { showToast('Compilation failed — check the log.', 'error'); return; }
    const files = [
      { name: 'index.html', content: c.html },
      { name: 'style.css', content: c.css },
      { name: 'script.js', content: c.js },
      { name: 'compile-log.txt', content: c.log.map((l) => `[${l.severity}] ${l.detail}`).join('\n') || 'clean build' }
    ];
    triggerDownloadBlob('compiled-3-file-bundle.zip', V9.zip.blobFromEntries(files));
    showToast('Downloaded the compiled 3-file ZIP.', 'success');
  }

  function downloadVfsFolderZip() {
    const vfs = V9UI.activeVfs();
    if (!VFS.count(vfs)) { showToast('No project files yet.', 'warn'); return; }
    const entries = V9.zip.entriesFromVfs(vfs, '');
    triggerDownloadBlob('app-folder-full.zip', V9.zip.blobFromEntries(entries));
    showToast(`Downloaded the full multi-file folder ZIP (${entries.length} files).`, 'success');
  }

  V9UI.zipFallbackNow = function (name) {
    downloadVfsFolderZip();
  };

  V9UI.diskAutoSaveNow = async function () {
    try {
      const res = await V9.disk.saveVersion(
        (state.userPrompt || 'app').slice(0, 32),
        'v' + ((state.versions || []).length + 1) + '-' + new Date().toISOString().slice(0, 10),
        V9UI.activeVfs()
      );
      if (res.failed.length === 0) showToast(`Device folder auto-save: ${res.written} files written.`, 'success');
      else showToast(`Device folder auto-save: ${res.written} written, ${res.failed.length} failed.`, 'warn');
    } catch (err) {
      showToast('Device folder auto-save failed: ' + (err && err.message), 'warn');
    }
  };

  // ------------------------------------------------------- projects hub ---
  let projectCache = [];

  async function refreshProjects() {
    try { projectCache = await V9.projects.list(); } catch (_) { projectCache = []; }
    renderProjects();
    renderProjectStrip();
  }
  V9UI.refreshProjects = refreshProjects;

  function renderProjectStrip() {
    const nameEl = $('v9ActiveProjectName');
    const metaEl = $('v9ActiveProjectMeta');
    const hubName = $('v9HubProjectName');
    const active = projectCache.find((p) => p.id === V9.projects.activeId());
    const label = active ? active.name : 'Unsaved workspace';
    if (nameEl) nameEl.textContent = label;
    if (hubName) hubName.textContent = 'Active project: ' + label;
    if (metaEl) {
      const done = Object.keys(state.completedSteps || {}).length;
      metaEl.textContent = active ? `• ${active.type} • ${active.versionCount || (state.versions || []).length} versions • ${done} steps done` : '';
    }
    const count = $('v9ProjectCountBadge');
    if (count) count.textContent = `${projectCache.length} project${projectCache.length === 1 ? '' : 's'}`;
  }
  V9UI.renderProjectStrip = renderProjectStrip;

  function renderProjects() {
    const grid = $('v9ProjectGrid');
    if (!grid) return;
    const q = ($('v9ProjectSearch') && $('v9ProjectSearch').value || '').toLowerCase().trim();
    const tagFilter = ($('v9ProjectTagFilter') && $('v9ProjectTagFilter').value) || 'all';
    const activeId = V9.projects.activeId();
    const allTags = Array.from(new Set(projectCache.flatMap((p) => p.tags || []))).sort();
    const sel = $('v9ProjectTagFilter');
    if (sel && sel.dataset.tags !== allTags.join(',')) {
      sel.dataset.tags = allTags.join(',');
      sel.innerHTML = '<option value="all">All tags</option>' + allTags.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join('');
      sel.value = tagFilter;
    }
    const list = projectCache.filter((p) => {
      if (tagFilter !== 'all' && !(p.tags || []).includes(tagFilter)) return false;
      if (!q) return true;
      return (p.name + ' ' + (p.tags || []).join(' ') + ' ' + (p.prompt || '')).toLowerCase().includes(q);
    });

    grid.innerHTML = '';
    if (!list.length) {
      grid.innerHTML = `<div class="col-span-full rounded-xl border border-dashed border-slate-700 bg-[#0d131f]/60 p-8 text-center">
        <i data-lucide="folder-plus" class="w-8 h-8 text-slate-600 mx-auto mb-2"></i>
        <div class="text-sm font-semibold text-slate-300">No projects yet</div>
        <div class="text-[11px] text-slate-500 mt-1">Create a new project, import files / a folder / a ZIP, or just start building — the active workspace is saved as a project automatically.</div>
      </div>`;
      refreshIcons();
      return;
    }

    list.forEach((p) => {
      const card = document.createElement('div');
      card.className = 'v9-proj-card' + (p.id === activeId ? ' is-active' : '');
      const typeLabel = { app: 'Web App', tool: 'Tool', game: 'Game', experimental: 'Sandbox', free: 'Free Create' }[p.type] || p.type;
      const updated = p.updatedAt ? new Date(p.updatedAt).toLocaleString() : '—';
      const steps = `${p.stepsDone || 0}/${p.stepsTotal || 50}`;
      card.innerHTML = `
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="text-sm font-bold text-slate-100 truncate" title="${esc(p.name)}">${esc(p.name)}</div>
            <div class="flex items-center gap-1.5 mt-1 flex-wrap">
              <span class="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-indigo-500/15 text-indigo-200 border border-indigo-500/30 uppercase">${esc(typeLabel)}</span>
              ${(p.tags || []).slice(0, 4).map((t) => `<span class="v9-proj-tag">${esc(t)}</span>`).join('')}
            </div>
          </div>
          ${p.id === activeId ? '<span class="px-1.5 py-0.5 rounded text-[9px] font-bold bg-cyan-500/15 text-cyan-200 border border-cyan-500/35 shrink-0">ACTIVE</span>' : ''}
        </div>
        <div class="v9-proj-meta">
          <span title="Last edited">${esc(updated)}</span><span>•</span>
          <span>steps ${esc(steps)}</span><span>•</span>
          <span>${p.versionCount || 0} versions</span><span>•</span>
          <span>${U.fmtBytes(p.vfsSize || 0)}</span><span>•</span>
          <span>${p.diskSync ? 'disk ✓' : 'browser'}</span>
        </div>
        ${p.prompt ? `<p class="text-[11px] text-slate-500 leading-snug line-clamp-2" style="display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden">${esc(String(p.prompt).slice(0, 140))}</p>` : ''}
        <div class="v9-proj-actions">
          <button data-act="open" class="px-2 py-1 rounded-lg bg-indigo-600/25 hover:bg-indigo-600/40 border border-indigo-500/40 text-indigo-100 text-[10px] font-semibold transition">${p.id === activeId ? 'Open (active)' : 'Open'}</button>
          <button data-act="fork" class="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[10px] font-medium transition">Fork</button>
          <button data-act="export" class="px-2 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-200 text-[10px] font-medium transition">ZIP</button>
          <button data-act="rename" class="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-[10px] font-medium transition">Rename</button>
          <button data-act="delete" class="px-2 py-1 rounded-lg bg-rose-600/15 hover:bg-rose-600/30 border border-rose-500/35 text-rose-200 text-[10px] font-medium transition ml-auto">Delete</button>
        </div>`;
      card.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-act]');
        if (!btn) return;
        const act = btn.dataset.act;
        if (act === 'open') switchProjectAndReload(p.id);
        else if (act === 'fork') {
          V9.projects.fork(p.id).then(() => { refreshProjects(); showToast(`Forked "${p.name}".`, 'success'); });
        } else if (act === 'export') {
          V9.projects.exportZip(p).then((blob) => {
            triggerDownloadBlob(U.sanitizeFolder(p.name) + '-project.zip', blob);
            showToast(`Exported "${p.name}" as ZIP.`, 'success');
          });
        } else if (act === 'rename') {
          const name = prompt('Project name:', p.name);
          if (name && name.trim()) {
            p.name = name.trim();
            V9.projects.save(p).then(() => refreshProjects());
          }
        } else if (act === 'delete') {
          if (p.id === V9.projects.activeId()) { showToast('The active project cannot be deleted — switch to another first.', 'warn'); return; }
          if (confirm(`Delete project "${p.name}"? Its saved snapshots will be removed from this browser (the active workspace is untouched).`)) {
            V9.projects.remove(p.id).then(() => { refreshProjects(); showToast('Project deleted.', 'info'); });
          }
        }
      });
      grid.appendChild(card);
    });
    refreshIcons();
  }

  async function switchProjectAndReload(id) {
    if (state.isRunning) { showToast('Pause the running pipeline before switching projects.', 'warn'); return; }
    try {
      const target = await V9.projects.switchTo(id);
      V9UI.rememberActiveProject(target);
      showToast('Switching project…', 'info');
      setTimeout(() => location.reload(), 250);
    } catch (err) {
      showToast('Could not switch: ' + (err && err.message), 'error');
    }
  }

  async function newProject() {
    if (state.isRunning) { showToast('Pause the running pipeline first.', 'warn'); return; }
    const name = prompt('Name your new project:', 'My New Project');
    if (!name) return;
    try {
      const currentId = V9.projects.activeId();
      if (currentId) {
        const existing = await V9.projects.get(currentId);
        const current = V9.projects.snapshotFromState({
          id: currentId,
          name: existing ? existing.name : undefined,
          tags: existing ? existing.tags : undefined,
          createdAt: existing ? existing.createdAt : undefined
        });
        await V9.projects.save(current);
      }
      // fresh workspace keys
      V9.projects.writeVault({});
      localStorage.removeItem('wbs_versions');
      localStorage.removeItem('wbs9_dynamic_run');
      localStorage.removeItem('wbs9_dyn_active');
      const fresh = {
        id: U.uid('proj'),
        name: name.trim(),
        tags: [],
        type: state.studioConfig.projectType || 'app',
        createdAt: U.nowIso(),
        updatedAt: U.nowIso(),
        prompt: '', stepsDone: 0, stepsTotal: 50, versionCount: 0,
        vfsSize: 0, vault: {}, vfs: { files: {} }, versions: []
      };
      await V9.projects.save(fresh);
      V9.projects.setActiveId(fresh.id);
      showToast('Created a fresh project — reloading…', 'success');
      setTimeout(() => location.reload(), 250);
    } catch (err) {
      showToast('Could not create project: ' + (err && err.message), 'error');
    }
  }

  async function linkDeviceFolder() {
    if (!V9.disk.supported()) {
      showToast('Device folders need Chrome/Edge. On mobile, enable the ZIP fallback in Tokens & Keys → v9 Settings instead.', 'warn');
      return;
    }
    try {
      await V9.disk.pickRoot();
      V9UI.settings.diskAutoSave = true;
      saveSettings();
      renderV9Settings();
      showToast('Device folder linked — versions will auto-save into <Project>/<Version>/…', 'success');
    } catch (err) {
      if (err && err.name !== 'AbortError') showToast('Could not link folder: ' + err.message, 'warn');
    }
  }

  // --------------------------------------------------------- diagnostics --
  function renderIntegrity(findings) {
    const host = $('v9IntegrityReport');
    if (!host) return;
    const badge = $('v9IntegrityBadge');
    const errs = findings.filter((f) => f.severity === 'error').length;
    const warns = findings.filter((f) => f.severity === 'warn').length;
    if (badge) {
      badge.textContent = errs ? `${errs} error${errs > 1 ? 's' : ''}` : (warns ? `${warns} warning${warns > 1 ? 's' : ''}` : 'all clear');
      badge.className = 'px-2 py-0.5 rounded font-mono-code text-[10px] border ' + (errs
        ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
        : warns ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
        : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300');
    }
    if (!findings.length) {
      host.innerHTML = '<div class="v9-finding-row v9-ok"><i data-lucide="check-circle-2" class="w-3.5 h-3.5 text-emerald-300 shrink-0"></i><span class="text-slate-300">Every link, script, fetch and asset resolves. The project is whole.</span></div>';
    } else {
      host.innerHTML = findings.slice(0, 60).map((f) => `
        <div class="v9-finding-row ${f.severity === 'error' ? 'v9-err' : 'v9-warn'}">
          <i data-lucide="${f.severity === 'error' ? 'octagon-alert' : 'triangle-alert'}" class="w-3.5 h-3.5 ${f.severity === 'error' ? 'text-rose-300' : 'text-amber-300'} shrink-0"></i>
          <span class="min-w-0"><strong class="text-slate-200 font-mono-code">${esc(f.file)}</strong> <span class="text-slate-400">→</span> <span class="font-mono-code text-cyan-200">${esc(f.ref || f.kind)}</span><span class="text-slate-400"> — ${esc(f.detail)}</span></span>
        </div>`).join('');
    }
    refreshIcons();
  }

  const ZERO_LOSS_INVENTORY = [
    ['Dynamic Studio Catalog (5 project types, all galleries & sub-menus)', () => typeof STUDIO_CATALOG !== 'undefined' && !!STUDIO_CATALOG.projectTypes && Object.keys(STUDIO_CATALOG.projectTypes).length === 5],
    ['Dynamic Project Engine (5 Start + 20-step Middle + 5 End)', () => !!V9.queue && typeof V9.queue.buildInitial === 'function' && V9.queue.buildInitial('build').length >= 10],
    ['Legacy Classic-50 Auto-Migration on Update', () => !!V9.queue && typeof V9.queue.migrateClassic50ToDynamic === 'function'],
    ['10-step design polish pipeline (POLISH_PIPELINE_STEPS)', () => typeof POLISH_PIPELINE_STEPS !== 'undefined' && POLISH_PIPELINE_STEPS.length === 10],
    ['Prompt Guider v2 (adaptive journey, specimens, vision summary)', () => !!$('promptGuiderModal') && typeof openPromptGuider === 'function'],
    ['Prompt Improver (5 methods, AI questions, sparkers)', () => !!$('promptImproverModal') && typeof openPromptImprover === 'function'],
    ['Pre-Prompt Studio Customizer (4 tabs + game studio)', () => !!$('blueprintModal') && !!$('bpTab-gamestudio')],
    ['Multi-API-key pool rotation + 429 cooldown tracker', () => typeof getNextAvailableKey === 'function' && typeof markKeyRateLimited === 'function'],
    ['TPM governor (countRequestTokens + paceTpmRequest)', () => typeof countRequestTokens === 'function' && typeof paceTpmRequest === 'function'],
    ['Background keep-alive (Wake Lock + silent audio + media session)', () => typeof acquireWakeLock === 'function' && typeof startBackgroundAudioKeepAlive === 'function'],
    ['OS notifications + lock-screen progress (sw.js)', () => typeof pushOsProgressNotification === 'function'],
    ['Battery & network monitors with auto-resume', () => typeof initBatteryMonitor === 'function' && typeof initNetworkMonitor === 'function'],
    ['Version tabs (V1/V2/V3…) with safe switching', () => typeof createVersion === 'function' && typeof renderVersionStrip === 'function'],
    ['Update Studio (questions, AI ideas, research weaving)', () => !!$('updateStudioModal') && typeof openUpdateStudio === 'function'],
    ['Bug Doctor (static scanners + AI repair)', () => !!$('bugScanModal') && typeof openBugScanModal === 'function'],
    ['Design Polish (10-step graphic refinement)', () => !!$('polishModal') && typeof openPolishModal === 'function'],
    ['GitHub Pages update checker for the studio itself', () => typeof checkForAppUpdates === 'function'],
    ['File upload into version tabs', () => typeof handleUploadedFiles === 'function' && !!$('uploadFileInput')],
    ['Live Preview (viewports, runtime error console, pop-out)', () => !!$('previewIframe') && typeof renderLivePreview === 'function'],
    ['ZIP bundle export with all versions', () => typeof downloadAllWithVersions === 'function'],
    ['Key pool CSV import/export', () => typeof exportApiKeysToCsv === 'function' && typeof parseCsvApiKeys === 'function'],
    ['Settings (model, thinking, tokens, delays, TPM, retries)', () => !!$('modelInput') && !!$('tpmLimitInput')],
    ['Mobile readiness checklist (lock-screen & background)', () => !!$('mobileReadinessModal') && typeof renderReadinessChecklist === 'function'],
    ['Stage stepper + checklist filters (all 5 stages)', () => !!$('stageStepper') && !!$('checklistFilterBar')],
    ['Layout switcher (Split / Focus Steps / Focus Output)', () => !!$('layoutModeSwitcher')],
    ['Toasts + error banner with Gemini guidance', () => typeof showToast === 'function' && !!$('errorBanner')],
    ['Texture / back-light / light-behaviour / live-background labs', () => !!$('textureGallery') && !!$('backlightStudioPanel') && !!$('lightBehaviourGallery') && !!$('liveBackgroundGallery')],
    ['Game Studio galleries (types, art, flows)', () => !!$('gameTypeGallery') && !!$('gameArtGallery') && !!$('gameFlowGallery')],
    ['v9: Virtual File System + multi-file explorer', () => !!$('v9FileTree') && !!V9.vfs],
    ['v9: Dynamic queue engine (20-step module model)', () => !!V9.queue],
    ['v9: 10+ interactive checkpoints with 5-min auto-accept', () => !!$('v9CheckpointModal')],
    ['v9: Token Dynamics (learned profiles + budget modes)', () => !!V9.tok],
    ['v9: Deterministic 3-file compiler', () => !!V9.compile],
    ['v9: Multi-project IndexedDB library', () => !!V9.db && !!V9.projects],
    ['v9: Multi-file upload (files / folder / ZIP)', () => !!$('v9ImportZipInput')],
    ['v9: Device folder auto-save + ZIP fallback', () => !!V9.disk],
    ['v9.1: Notes Library engine (notes/*.json, selective context, audits)', () => !!V9.notes && typeof V9.notes.selectForStep === 'function' && typeof V9.notes.audit === 'function' && typeof V9.notes.extractPatch === 'function'],
    ['v9.1: Notes Library screen (search, filters, JSON view, bank, query bar)', () => !!$('v9NotesScreen') && typeof V9UI.renderNotesScreen === 'function'],
    ['v9.1: Standalone Notes-Audit checkpoints + NOTES-PATCH protocol', () => typeof V9UI.runNotesAuditStep === 'function'],
    ['v9.1: Notes excluded from the 3-file compiler (dev-time asset only)', () => V9.compile && typeof V9.compile.toThreeFiles === 'function']
  ];

  function runZeroLossReview() {
    const host = $('v9ZeroLossReport');
    if (!host) return;
    let ok = 0;
    const rows = ZERO_LOSS_INVENTORY.map(([label, check]) => {
      let pass = false;
      try { pass = Boolean(check()); } catch (_) { pass = false; }
      if (pass) ok++;
      return `<div class="v9-finding-row ${pass ? 'v9-ok' : 'v9-err'}">
        <i data-lucide="${pass ? 'check-circle-2' : 'x-circle'}" class="w-3.5 h-3.5 ${pass ? 'text-emerald-300' : 'text-rose-300'} shrink-0"></i>
        <span class="text-slate-300">${esc(label)}</span>
      </div>`;
    }).join('');
    host.innerHTML = rows;
    const badge = $('v9ZeroLossBadge');
    if (badge) {
      badge.textContent = `${ok}/${ZERO_LOSS_INVENTORY.length} verified`;
      badge.className = 'px-2 py-0.5 rounded font-mono-code text-[10px] border ' + (ok === ZERO_LOSS_INVENTORY.length
        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
        : 'bg-rose-500/15 border-rose-500/40 text-rose-300');
    }
    refreshIcons();
    return ok === ZERO_LOSS_INVENTORY.length;
  }

  function renderVersionCompare() {
    const selA = $('v9CmpA'), selB = $('v9CmpB'), table = $('v9CmpTable');
    if (!selA || !selB || !table) return;
    const versions = Array.isArray(state.versions) ? state.versions : [];
    const opts = versions.map((v) => `<option value="${esc(v.id)}">${esc(v.label)}</option>`).join('');
    const prevA = selA.value, prevB = selB.value;
    selA.innerHTML = opts; selB.innerHTML = opts;
    if (versions.find((v) => v.id === prevA)) selA.value = prevA;
    if (versions.find((v) => v.id === prevB)) selB.value = prevB;
    if (versions.length >= 2 && !selB.value) selB.value = versions[versions.length - 1].id;
    if (versions.length >= 1 && !selA.value) selA.value = versions[0].id;

    const a = versions.find((v) => v.id === selA.value);
    const b = versions.find((v) => v.id === selB.value);
    if (!a || !b) {
      table.innerHTML = '<div class="text-slate-500 text-[11px]">Save at least two versions to compare them (every update / polish / bug-fix run creates one automatically).</div>';
      return;
    }
    const filesOf = (v) => {
      const map = Object.create(null);
      if (v.vfs && v.vfs.files) {
        Object.keys(v.vfs.files).forEach((p) => {
          const f = v.vfs.files[p];
          map[p] = f.kind === 'binary' ? Math.floor((String(f.dataUrl || '').split(',')[1] || '').length * 0.75) : new TextEncoder().encode(String(f.content || '')).length;
        });
      }
      if (v.html) map['index.html'] = new TextEncoder().encode(v.html).length;
      if (v.css) map['style.css'] = new TextEncoder().encode(v.css).length;
      if (v.js) map['script.js'] = new TextEncoder().encode(v.js).length;
      if (v.notes) map['notes.txt'] = new TextEncoder().encode(v.notes).length;
      return map;
    };
    const fa = filesOf(a), fb = filesOf(b);
    const paths = Array.from(new Set([...Object.keys(fa), ...Object.keys(fb)])).sort();
    const rows = paths.map((p) => {
      const sa = fa[p], sb = fb[p];
      const delta = (sb || 0) - (sa || 0);
      const deltaCls = delta > 0 ? 'v9-cmp-delta-pos' : delta < 0 ? 'v9-cmp-delta-neg' : 'text-slate-600';
      return `<tr>
        <td class="font-mono-code text-cyan-200">${esc(p)}</td>
        <td>${sa !== undefined ? U.fmtBytes(sa) : '<span class="text-slate-600">—</span>'}</td>
        <td>${sb !== undefined ? U.fmtBytes(sb) : '<span class="text-slate-600">—</span>'}</td>
        <td class="${deltaCls}">${delta === 0 ? '=' : (delta > 0 ? '+' : '') + U.fmtBytes(Math.abs(delta)).replace('B', 'B')}</td>
      </tr>`;
    }).join('');
    table.innerHTML = `
      <table class="v9-cmp-table w-full">
        <thead><tr><th>File</th><th>${esc(a.label)}</th><th>${esc(b.label)}</th><th>Δ</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>`;
  }

  // ------------------------------------------------------------ tokens ----
  function renderTokenTable() {
    const host = $('v9TokenTable');
    if (!host) return;
    const rows = TOK.tableRows();
    const obs = $('v9TokenObsCount');
    if (obs) obs.textContent = `${(TOK.load().observations || 0)} observations`;
    if (!rows.length) {
      host.innerHTML = '<div class="text-slate-500 text-[11px] py-2">No learned profiles yet — they grow automatically from Step 1 of your next run (per model × project type × step category).</div>';
      return;
    }
    const maxAvg = Math.max(...rows.map((r) => r.avgCandidates), 1);
    host.innerHTML = `
      <table class="v9-token-table">
        <thead><tr><th>Model</th><th>Type</th><th>Category</th><th>Runs</th><th>avg prompt</th><th>avg thoughts</th><th>avg output</th><th>output scale</th><th>MAX_TOKENS</th><th>top finish</th></tr></thead>
        <tbody>${rows.map((r) => `
          <tr>
            <td class="font-mono-code">${esc(r.model)}</td>
            <td>${esc(r.type)}</td>
            <td><span class="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700 text-[10px]">${esc(r.category)}</span></td>
            <td class="font-mono-code">${r.n}</td>
            <td class="font-mono-code">${U.fmtInt(r.avgPrompt)}</td>
            <td class="font-mono-code">${U.fmtInt(r.avgThoughts)}</td>
            <td class="font-mono-code">${U.fmtInt(r.avgCandidates)}</td>
            <td><div class="v9-bar-track"><div class="v9-bar-fill" style="width:${Math.round((r.avgCandidates / maxAvg) * 100)}%"></div></div></td>
            <td class="${r.maxTokensHits ? 'text-amber-300 font-mono-code' : 'text-slate-600 font-mono-code'}">${r.maxTokensHits}</td>
            <td class="font-mono-code text-slate-400">${esc(r.topFinish)}</td>
          </tr>`).join('')}
        </tbody>
      </table>`;
  }

  function renderBudgetModes() {
    document.querySelectorAll('#v9BudgetModes .v9-budget-card').forEach((card) => {
      card.classList.toggle('is-active', card.dataset.v9Budget === V9UI.settings.budgetMode);
    });
  }

  function renderV9Settings() {
    const cap = $('v9StepCapInput');
    if (cap) {
      cap.value = String(V9UI.settings.stepCap);
      const val = $('v9StepCapValue');
      if (val) val.textContent = String(V9UI.settings.stepCap);
    }
    const set = (id, v) => { const n = $(id); if (n) n.checked = Boolean(v); };
    set('v9DiskAutoToggle', V9UI.settings.diskAutoSave);
    set('v9ZipFallbackToggle', V9UI.settings.zipFallback);
    set('v9AutoPreviewToggle', V9UI.settings.autoPreviewOnComplete);
    renderBudgetModes();
    renderV9PhaseMap();
  }

  function renderKeysQuick() {
    const host = $('v9KeysQuick');
    if (!host) return;
    const stats = getKeyPoolStats();
    const tpmUsed = (state.tpmWindow || []).reduce((s, w) => s + (w && w.tokens || 0), 0);
    const cells = [
      ['Keys total', String(stats.total || 0), 'text-slate-200'],
      ['Ready', String(stats.readyCount || 0), 'text-emerald-300'],
      ['Cooling', String(stats.limitedCount || 0), (stats.limitedCount || 0) ? 'text-amber-300' : 'text-slate-400'],
      ['TPM limit', `${U.fmtInt(state.tpmLimit || 0)}${tpmUsed ? ` (~${U.fmtInt(tpmUsed)} in window)` : ''}`, 'text-cyan-300']
    ];
    host.innerHTML = cells.map(([k, v, cls]) => `
      <div class="rounded-lg bg-[#090d14] border border-slate-800 p-2.5">
        <div class="text-[10px] text-slate-500 uppercase tracking-wider">${esc(k)}</div>
        <div class="font-mono-code text-sm font-semibold ${cls}">${esc(v)}</div>
      </div>`).join('');
  }

  // ------------------------------------------------------------- nav -----
  const SCREENS = [
    { id: 'projects', label: 'Projects Hub', desc: 'Multi-project library, imports & device folder auto-save', icon: 'folder-kanban' },
    { id: 'studio', label: 'Studio & Prompt', desc: 'Describe your idea — Guider, Improver & Blueprint', icon: 'pen-line' },
    { id: 'pipeline', label: 'Dynamic Pipeline', desc: '5 Beginning cycles, 20-step modules, 10+ checkpoints, 5 Finale', icon: 'list-checks' },
    { id: 'files', label: 'Files & Code', desc: 'VFS folder tree, multi-file tabs, AI Notice Boards, compiler', icon: 'folder-tree' },
    { id: 'notes', label: 'Notes Library', desc: 'Modular notes/*.json, selective AI context, audits & Global Bank', icon: 'notebook-pen' },
    { id: 'preview', label: 'Live Preview', desc: 'Full-bleed responsive preview, compiled toggle, console', icon: 'monitor-play' },
    { id: 'team', label: 'AI Team & Benchmark', desc: 'Per-key Gemini benchmark, Single-Writer lock & skill matrix', icon: 'cpu' },
    { id: 'diagnostics', label: 'Diagnostics', desc: 'Update, Bug Doctor, link integrity, zero-loss, compare', icon: 'stethoscope' },
    { id: 'tokens', label: 'Tokens & Keys', desc: 'Learned token profiles, budget modes, keys & TPM', icon: 'gauge' }
  ];

  V9UI.setScreen = function (screenId) {
    if (!SCREENS.find((s) => s.id === screenId)) screenId = 'studio';
    V9UI.settings.screen = screenId;
    saveSettings();
    document.body.dataset.v9Screen = screenId;
    if (screenId !== 'files' && screenId !== 'preview') document.body.dataset.v9Arr = 'single';
    document.querySelectorAll('#v9RailButtons .v9-rail-btn').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.v9Nav === screenId);
    });
    document.querySelectorAll('#v9HubCards .v9-hub-card').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.v9Nav === screenId);
    });
    const layoutBtn = document.querySelector('#layoutModeSwitcher .layout-mode-btn[data-layout]');
    if (screenId === 'team' && typeof V9UI.renderTeamScreen === 'function') V9UI.renderTeamScreen();
    if (screenId === 'pipeline') syncLayoutSwitcher('steps');
    else if (screenId === 'files' || screenId === 'preview') syncLayoutSwitcher('workspace');
    if (screenId === 'tokens') { renderTokenTable(); renderV9Settings(); renderKeysQuick(); }
    if (screenId === 'diagnostics') { renderVersionCompare(); }
    if (screenId === 'projects') { refreshProjects(); }
    if (screenId === 'notes') { renderNotesScreen(); }
    if (screenId === 'studio') { renderIdeaGallery(); }
    if (screenId === 'preview') { switchTab('preview'); }
    if (screenId === 'files' && state.activeTab === 'preview') {
      switchTab(['html', 'css', 'js', 'notes'].includes(V9UI.lastCodeTab) ? V9UI.lastCodeTab : 'notes');
    }
  };

  function syncLayoutSwitcher(mode) {
    document.querySelectorAll('#layoutModeSwitcher .layout-mode-btn').forEach((btn) => {
      const active = btn.dataset.layout === mode;
      btn.className = active
        ? 'layout-mode-btn px-2.5 py-1 rounded-md text-[11px] font-medium bg-indigo-600/25 text-indigo-200 border border-indigo-500/40 transition'
        : 'layout-mode-btn px-2.5 py-1 rounded-md text-[11px] font-medium text-slate-400 hover:text-slate-200 border border-transparent transition';
    });
  }

  V9UI.setArrangement = function (arr) {
    document.body.dataset.v9Arr = arr === 'split' ? 'split' : 'single';
    if (arr === 'split') {
      state.desktopLayout = 'split';
      syncLayoutSwitcher('split');
      if (!['studio', 'pipeline', 'files', 'preview'].includes(V9UI.settings.screen)) V9UI.setScreen('studio');
    }
  };

  function renderHub() {
    const host = $('v9HubCards');
    if (!host) return;
    host.innerHTML = SCREENS.map((s) => `
      <button type="button" class="v9-hub-card" data-v9-nav="${s.id}">
        <span class="v9-hub-icon"><i data-lucide="${s.icon}" class="w-5 h-5"></i></span>
        <span class="min-w-0 flex-1">
          <span class="block text-sm font-semibold text-slate-100">${esc(s.label)}</span>
          <span class="block text-[11px] text-slate-400 leading-snug">${esc(s.desc)}</span>
        </span>
        <i data-lucide="chevron-right" class="w-4 h-4 text-slate-600 shrink-0"></i>
      </button>`).join('');
    refreshIcons();
    host.querySelectorAll('.v9-hub-card').forEach((card) => {
      card.addEventListener('click', () => {
        V9UI.setScreen(card.dataset.v9Nav);
        $('v9NavHub').classList.add('hidden');
      });
    });
  }

  function renderIdeaGallery() {
    const host = $('v9IdeaGallery');
    if (!host) return;
    const type = (state.studioConfig && state.studioConfig.projectType) || 'app';
    const mode = (typeof STUDIO_CATALOG !== 'undefined' && STUDIO_CATALOG.projectTypes[type]) || STUDIO_CATALOG.projectTypes.app;
    const badge = $('v9IdeaTypeBadge');
    if (badge) badge.textContent = mode.label || type;
    host.innerHTML = (mode.samplePrompts || []).map((sp) => `
      <button type="button" class="v9-idea-card" title="${esc(sp.prompt)}">
        <span class="flex items-center gap-1.5">
          <i data-lucide="lightbulb" class="w-3.5 h-3.5 text-amber-300 shrink-0"></i>
          <span class="text-xs font-bold text-slate-100">${esc(sp.label)}</span>
        </span>
        <span class="text-[11px] text-slate-400 leading-snug">${esc(sp.prompt.slice(0, 130))}${sp.prompt.length > 130 ? '…' : ''}</span>
        <span class="text-[10px] text-indigo-300 font-medium">Use this idea →</span>
      </button>`).join('');
    refreshIcons();
    host.querySelectorAll('.v9-idea-card').forEach((card, i) => {
      card.addEventListener('click', () => {
        const sp = (mode.samplePrompts || [])[i];
        if (!sp) return;
        el.promptInput.value = sp.prompt;
        state.userPrompt = sp.prompt;
        saveWorkspaceSnapshot();
        showToast(`Loaded the "${sp.label}" idea into your prompt box.`, 'success');
        el.promptInput.focus();
      });
    });
  }

  V9UI.renderCheckpointToggle = function () {
    const btn = $('v9CheckpointModeBtn');
    const knob = $('v9CheckpointModeKnob');
    const label = $('v9CheckpointModeLabel');
    if (!btn) return;
    const on = V9UI.settings.checkpointMode === 'interactive';
    btn.classList.toggle('v9-knob-on', on);
    btn.classList.toggle('v9-knob-off', !on);
    btn.className = 'relative w-8 h-4 rounded-full transition ' + (on ? 'bg-amber-500/70' : 'bg-slate-600/70');
    if (label) label.textContent = on ? 'popup' : 'auto';
    if (knob) knob.style.transform = on ? 'translateX(16px)' : 'translateX(0)';
  };

  // ---------------------------------------------------- update hub card ---
  const V8_renderUpdateHub = V9UI.V8.renderUpdateHub;
  if (V8_renderUpdateHub) {
    renderUpdateHub = function () {
      V8_renderUpdateHub();
      const body = $('updateStudioBody');
      if (!body || body.dataset.v9Card === '1') return;
      body.dataset.v9Card = '1';
      const card = document.createElement('div');
      card.className = 'rounded-xl border border-violet-500/45 bg-violet-950/15 p-3.5 space-y-2';
      card.innerHTML = `
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="text-xs font-bold text-violet-100 flex items-center gap-1.5">
              <i data-lucide="git-branch" class="w-3.5 h-3.5 text-violet-300"></i> v9 Dynamic Update Pipeline
              <span class="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-violet-500/20 text-violet-200 border border-violet-500/35">NEW</span>
            </div>
            <p class="text-[11px] text-slate-400 leading-snug mt-1">Updates your multi-file project through the full v9 architecture — 5 adaptive Beginning cycles (audit → impact map → change plan → file map → queue), a 20-step R&D + Build middle per update module, 10+ checkpoints with the 5-minute auto-accept popup, and 5 Finale cycles. Lands in a NEW version tab, just like the classic run.</p>
          </div>
        </div>
        <button type="button" id="v9DynamicUpdateBtn" class="w-full px-3 py-2 rounded-lg bg-violet-600/25 hover:bg-violet-600/40 border border-violet-500/50 text-violet-100 text-xs font-semibold transition">
          Run Dynamic Update (v9 architecture)
        </button>`;
      body.insertBefore(card, body.firstChild);
      refreshIcons();
      card.querySelector('#v9DynamicUpdateBtn').addEventListener('click', () => {
        const goal = (state.evoUi && state.evoUi.goal) || el.promptInput.value.trim() || state.userPrompt;
        if (!goal) { showToast('Describe what you want to change first (the update goal).', 'warn'); return; }
        el.updateStudioModal.classList.add('hidden');
        runDynamicPipeline('update', false);
      });
    };
  }

  // ============================================================== BOOT ====
  function bindV9Events() {
    // navigation
    document.querySelectorAll('#v9RailButtons .v9-rail-btn').forEach((btn) => {
      btn.addEventListener('click', () => V9UI.setScreen(btn.dataset.v9Nav));
    });
    const railSplit = $('v9RailSplitBtn');
    if (railSplit) railSplit.addEventListener('click', () => V9UI.setArrangement('split'));
    const railCollapse = $('v9RailCollapseBtn');
    if (railCollapse) railCollapse.addEventListener('click', () => {
      V9UI.settings.railCollapsed = !V9UI.settings.railCollapsed;
      saveSettings();
      document.body.classList.toggle('v9-rail-collapsed', V9UI.settings.railCollapsed);
      const ic = railCollapse.querySelector('i');
      if (ic) ic.setAttribute('data-lucide', V9UI.settings.railCollapsed ? 'chevrons-right' : 'chevrons-left');
      refreshIcons();
    });
    const hamburger = $('v9HamburgerBtn');
    if (hamburger) hamburger.addEventListener('click', () => { $('v9NavHub').classList.remove('hidden'); $('v9NavHub').classList.add('flex'); renderProjectStrip(); });
    const hubClose = $('v9HubCloseBtn');
    if (hubClose) hubClose.addEventListener('click', () => { $('v9NavHub').classList.add('hidden'); $('v9NavHub').classList.remove('flex'); });
    const hubKeys = $('v9HubKeysBtn');
    if (hubKeys) hubKeys.addEventListener('click', () => { renderKeysModalList(); el.keysModal.classList.remove('hidden'); $('v9NavHub').classList.add('hidden'); $('v9NavHub').classList.remove('flex'); });
    const hubSettings = $('v9HubSettingsBtn');
    if (hubSettings) hubSettings.addEventListener('click', () => { syncSettingsFormFromState(); el.settingsModal.classList.remove('hidden'); $('v9NavHub').classList.add('hidden'); $('v9NavHub').classList.remove('flex'); });
    const hubInstall = $('v9HubInstallBtn');
    if (hubInstall) hubInstall.addEventListener('click', () => { el.installAppBtn.click(); });

    // studio quick actions
    const qg = $('v9QuickGuiderBtn');
    if (qg) qg.addEventListener('click', () => el.openPromptGuiderBtn.click());
    const qi = $('v9QuickImproverBtn');
    if (qi) qi.addEventListener('click', () => el.openImproverBtn.click());
    const qb = $('v9QuickBlueprintBtn');
    if (qb) qb.addEventListener('click', () => el.openBlueprintModalBtn.click());

    // pipeline controls
    const classicBtn = $('v9ClassicToggleBtn');
    if (classicBtn) classicBtn.addEventListener('click', () => {
      V9UI.settings.classicMode = !V9UI.settings.classicMode;
      saveSettings();
      classicBtn.classList.toggle('bg-indigo-600/25', V9UI.settings.classicMode);
      classicBtn.classList.toggle('text-indigo-200', V9UI.settings.classicMode);
      classicBtn.classList.toggle('border-indigo-500/40', V9UI.settings.classicMode);
      const label = document.querySelector('#startBuildBtn span:last-child') || el.startBuildBtn;
      if (el.startBuildBtn) {
        const span = el.startBuildBtn.querySelector('span');
        if (span) span.textContent = V9UI.settings.classicMode ? 'Run 50-Point' : 'Run Dynamic Pipeline';
      }
      showToast(V9UI.settings.classicMode
        ? 'Classic mode: the Run button starts the original fixed 50-step pipeline.'
        : 'Dynamic mode: the Run button starts the v9 dynamic pipeline (50-step minimum, expandable middle).', 'info');
      if (!V9UI.settings.classicMode && !isDynamicActive()) { renderV9PhaseMap(); }
      if (V9UI.settings.classicMode) { state.pipelineMode = 'build'; applyPipelineModeLabels(); renderChecklist(0, false); }
    });
    const mdlF = $('v9ModelFilter');
    if (mdlF) mdlF.addEventListener('change', () => renderV9Checklist(0, false));
    const modF = $('v9ModuleFilter');
    if (modF) modF.addEventListener('change', () => renderV9Checklist(0, false));
    const ckBtn = $('v9CheckpointModeBtn');
    if (ckBtn) ckBtn.addEventListener('click', () => {
      V9UI.settings.checkpointMode = V9UI.settings.checkpointMode === 'interactive' ? 'auto' : 'interactive';
      saveSettings();
      V9UI.renderCheckpointToggle();
      showToast(`Checkpoints: ${V9UI.settings.checkpointMode === 'interactive' ? 'Interactive popups (5-min auto-accept)' : 'Automatic mode (non-blocking notices)'}.`, 'info');
    });

    // files toolbar
    const treeToggle = $('v9TreeToggleBtn');
    if (treeToggle) treeToggle.addEventListener('click', () => {
      const tree = $('v9FileTree');
      V9UI.settings.fileTreeOpen = !V9UI.settings.fileTreeOpen;
      saveSettings();
      tree.classList.toggle('is-open', V9UI.settings.fileTreeOpen);
    });
    const newFile = $('v9NewFileBtn');
    if (newFile) newFile.addEventListener('click', newVfsFile);
    const compile = $('v9CompileBtn');
    if (compile) compile.addEventListener('click', () => runCompiler(true));
    const compiledPrev = $('v9CompiledPreviewBtn');
    if (compiledPrev) compiledPrev.addEventListener('click', () => {
      if (!V9UI.compiledResult) runCompiler(false);
      V9UI.compiledPreviewOn = !V9UI.compiledPreviewOn;
      compiledPrev.classList.toggle('text-cyan-200', V9UI.compiledPreviewOn);
      compiledPrev.classList.toggle('bg-cyan-600/20', V9UI.compiledPreviewOn);
      compiledPrev.classList.toggle('border-cyan-500/45', V9UI.compiledPreviewOn);
      compiledPrev.classList.toggle('text-slate-400', !V9UI.compiledPreviewOn);
      if (V9UI.compiledPreviewOn) { runCompiler(false); V9UI.setScreen('preview'); }
      else renderLivePreview();
      showToast(V9UI.compiledPreviewOn ? 'Previewing the compiled minified 3-file build.' : 'Back to the full multi-file preview.', 'info');
    });
    const dl3 = $('v9Download3ZipBtn');
    if (dl3) dl3.addEventListener('click', download3FileZip);
    const dlv = $('v9DownloadVfsZipBtn');
    if (dlv) dlv.addEventListener('click', downloadVfsFolderZip);

    // projects
    const newProj = $('v9NewProjectBtn');
    if (newProj) newProj.addEventListener('click', newProject);
    const search = $('v9ProjectSearch');
    if (search) search.addEventListener('input', U.debounce(renderProjects, 200));
    const tagSel = $('v9ProjectTagFilter');
    if (tagSel) tagSel.addEventListener('change', renderProjects);
    const diskBtn = $('v9DiskLinkBtn');
    if (diskBtn) diskBtn.addEventListener('click', linkDeviceFolder);
    const importMenuBtn = $('v9ImportMenuBtn');
    const importMenu = $('v9ImportMenu');
    if (importMenuBtn && importMenu) {
      importMenu.innerHTML = `
        <button type="button" class="v9-import-opt" data-imp="files"><i data-lucide="file-up" class="w-3.5 h-3.5"></i> Multiple files (.html, .css, .js, .json, images, fonts…)</button>
        <button type="button" class="v9-import-opt" data-imp="folder"><i data-lucide="folder-up" class="w-3.5 h-3.5"></i> Whole folder (preserves subfolders)</button>
        <button type="button" class="v9-import-opt" data-imp="zip"><i data-lucide="file-archive" class="w-3.5 h-3.5"></i> ZIP archive (pure-JS inflater)</button>
        <span class="text-slate-500">Imports become a new project with the full folder structure intact.</span>`;
      refreshIcons();
      importMenuBtn.addEventListener('click', () => importMenu.classList.toggle('hidden'));
      importMenu.querySelectorAll('.v9-import-opt').forEach((opt) => {
        opt.addEventListener('click', () => {
          importMenu.classList.add('hidden');
          const kind = opt.dataset.imp;
          const input = kind === 'files' ? $('v9ImportFilesInput') : kind === 'folder' ? $('v9ImportFolderInput') : $('v9ImportZipInput');
          if (input) { input.value = ''; input.click(); }
        });
      });
      const wire = (inputId, handler) => {
        const input = $(inputId);
        if (input) input.addEventListener('change', (e) => { handler(e.target.files); });
      };
      wire('v9ImportFilesInput', (files) => { if (files && files.length) importAsNewProject(files); });
      wire('v9ImportFolderInput', (files) => { if (files && files.length) importAsNewProject(files); });
      wire('v9ImportZipInput', (files) => { if (files && files.length) importAsNewProject(files); });
    }

    // diagnostics
    const runInteg = $('v9RunIntegrityBtn');
    if (runInteg) runInteg.addEventListener('click', () => {
      const findings = V9.integrity.check(V9UI.activeVfs());
      renderIntegrity(findings);
      showToast(findings.length ? `${findings.length} integrity finding(s).` : 'Link integrity: all clear.', findings.some((f) => f.severity === 'error') ? 'error' : 'success');
    });
    const zl = $('v9ZeroLossBtn');
    if (zl) zl.addEventListener('click', () => {
      const ok = runZeroLossReview();
      showToast(ok ? 'Zero-Loss Review: every capability verified at full fidelity.' : 'Zero-Loss Review found gaps — see the report.', ok ? 'success' : 'error');
    });
    const toolUpdate = $('v9ToolUpdateBtn');
    if (toolUpdate) toolUpdate.addEventListener('click', () => { V9UI.setScreen('studio'); openUpdateStudio(); });
    const toolBug = $('v9ToolBugBtn');
    if (toolBug) toolBug.addEventListener('click', openBugScanModal);
    const toolPolish = $('v9ToolPolishBtn');
    if (toolPolish) toolPolish.addEventListener('click', openPolishModal);
    const cmpA = $('v9CmpA'), cmpB = $('v9CmpB');
    if (cmpA) cmpA.addEventListener('change', renderVersionCompare);
    if (cmpB) cmpB.addEventListener('change', renderVersionCompare);

    // tokens
    document.querySelectorAll('#v9BudgetModes .v9-budget-card').forEach((card) => {
      card.addEventListener('click', () => {
        V9UI.settings.budgetMode = card.dataset.v9Budget;
        saveSettings();
        renderBudgetModes();
        showToast(`Token budget mode: ${card.dataset.v9Budget}.`, 'info');
      });
    });
    const capInput = $('v9StepCapInput');
    if (capInput) capInput.addEventListener('input', () => {
      V9UI.settings.stepCap = U.clamp(Number(capInput.value) || 1000, 50, 1000);
      const val = $('v9StepCapValue');
      if (val) val.textContent = String(V9UI.settings.stepCap);
      saveSettings();
      renderV9PhaseMap();
    });
    const wireToggle = (id, key, onChange) => {
      const t = $(id);
      if (!t) return;
      t.addEventListener('change', () => {
        V9UI.settings[key] = Boolean(t.checked);
        saveSettings();
        if (onChange) onChange();
      });
    };
    wireToggle('v9DiskAutoToggle', 'diskAutoSave', () => { if (V9UI.settings.diskAutoSave && !V9.disk.supported()) showToast('File System Access unavailable — ZIP fallback recommended.', 'warn'); });
    wireToggle('v9ZipFallbackToggle', 'zipFallback');
    wireToggle('v9AutoPreviewToggle', 'autoPreviewOnComplete');
    const tokExport = $('v9ExportTokenBtn');
    if (tokExport) tokExport.addEventListener('click', () => {
      triggerDownload('token-dynamics-profiles.json', TOK.exportJson(), 'application/json;charset=utf-8');
      showToast('Exported learned Token Dynamics profiles.', 'success');
    });
    const tokImport = $('v9ImportTokenBtn');
    const tokFile = $('v9ImportTokenFile');
    if (tokImport && tokFile) {
      tokImport.addEventListener('click', () => { tokFile.value = ''; tokFile.click(); });
      tokFile.addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        try {
          TOK.importJson(await file.text());
          renderTokenTable();
          showToast('Imported Token Dynamics profiles.', 'success');
        } catch (err) {
          showToast('Import failed: ' + (err && err.message), 'error');
        }
      });
    }
    const openKeys = $('v9OpenKeysBtn');
    if (openKeys) openKeys.addEventListener('click', () => { renderKeysModalList(); el.keysModal.classList.remove('hidden'); });
    const openFullSettings = $('v9OpenFullSettingsBtn');
    if (openFullSettings) openFullSettings.addEventListener('click', () => { syncSettingsFormFromState(); el.settingsModal.classList.remove('hidden'); });

    // checkpoint modal buttons
    const ckAccept = $('v9CheckpointAcceptBtn');
    if (ckAccept) ckAccept.addEventListener('click', () => closeCheckpointModal('accept'));
    const ckAuto = $('v9CheckpointAutoBtn');
    if (ckAuto) ckAuto.addEventListener('click', () => closeCheckpointModal('auto'));
    const ckPause = $('v9CheckpointPauseBtn');
    if (ckPause) ckPause.addEventListener('click', () => closeCheckpointModal('pause'));
    const infoClose = $('v9InfoPopupClose');
    if (infoClose) infoClose.addEventListener('click', hideV9Info);

    // extended upload accept for the classic upload button
    if (el.uploadFileInput) {
      el.uploadFileInput.setAttribute('accept', '.html,.htm,.css,.js,.mjs,.jsx,.json,.svg,.png,.jpg,.jpeg,.webp,.gif,.woff2,.woff,.txt,.md,.zip');
    }

    // v9.1: Notes Library screen controls
    bindNotesScreenEvents();
  }

  async function importAsNewProject(files) {
    try {
      const arr = Array.from(files);
      const rootName = (arr[0].webkitRelativePath || arr[0].name).split('/')[0];
      const projectName = prompt('Name the imported project:', U.stem(rootName || 'Imported Project')) || U.stem(rootName) || 'Imported Project';
      // Build the VFS from the files
      const vfs = VFS.create();
      for (const f of arr) {
        try {
          if (/\.zip$/i.test(f.name)) {
            const entries = await V9.zipRead.fromBlob(f);
            entries.forEach((e) => {
              if (VFS.isTextPath(e.name)) VFS.setFile(vfs, e.name, V9.zipRead.text(e.bytes));
              else {
                let bin = '';
                const CH = 0x8000;
                for (let i = 0; i < e.bytes.length; i += CH) bin += String.fromCharCode.apply(null, e.bytes.subarray(i, i + CH));
                VFS.setBinary(vfs, e.name, 'data:' + VFS.mimeFor(e.name) + ';base64,' + btoa(bin));
              }
            });
            continue;
          }
          const rel = (f.webkitRelativePath && f.webkitRelativePath.includes('/')) ? f.webkitRelativePath : f.name;
          if (VFS.isTextPath(rel)) VFS.setFile(vfs, rel, await f.text());
          else {
            const dataUrl = await new Promise((res) => {
              const r = new FileReader();
              r.onload = () => res(String(r.result || ''));
              r.onerror = () => res('');
              r.readAsDataURL(f);
            });
            if (dataUrl) VFS.setBinary(vfs, rel, dataUrl);
          }
        } catch (_) {}
      }
      if (!VFS.count(vfs)) { showToast('Nothing importable found.', 'error'); return; }
      VFS.ensureCore(vfs, projectName);

      // Save current workspace, then activate the import as the new project.
      const currentId = V9.projects.activeId();
      if (currentId) {
        const existing = await V9.projects.get(currentId);
        const current = V9.projects.snapshotFromState({
          id: currentId,
          name: existing ? existing.name : undefined,
          tags: existing ? existing.tags : undefined,
          createdAt: existing ? existing.createdAt : undefined
        });
        await V9.projects.save(current);
      }
      const legacy = VFS.legacyOf(vfs);
      const vault = {
        wbs_prompt: projectName,
        wbs_notes: legacy.notes,
        wbs_html: legacy.html,
        wbs_css: legacy.css,
        wbs_js: legacy.js,
        wbs_studio_config: localStorage.getItem('wbs_studio_config') || ''
      };
      const project = {
        id: U.uid('proj'),
        name: projectName,
        tags: ['imported'],
        type: state.studioConfig.projectType || 'app',
        createdAt: U.nowIso(),
        updatedAt: U.nowIso(),
        prompt: projectName,
        stepsDone: 0, stepsTotal: 50, versionCount: 0,
        vfsSize: VFS.size(vfs),
        vault,
        vfs: JSON.parse(JSON.stringify(vfs)),
        versions: []
      };
      await V9.projects.save(project);
      V9.projects.setActiveId(project.id);
      V9.projects.writeVault(vault);
      showToast(`Imported "${projectName}" (${VFS.count(vfs)} files) — reloading…`, 'success');
      setTimeout(() => location.reload(), 350);
    } catch (err) {
      showToast('Import failed: ' + (err && err.message), 'error');
    }
  }

  // ========================================================================
  // v9.1 — NOTES LIBRARY SCREEN (dedicated screen: nav rail + mobile hub)
  // Searchable cards grid, priority/domain/tag filters, Human-Readable vs Raw
  // JSON view toggle, Global Notes Bank drawer, one-click Export/Import, the
  // natural-language Query bar (dynamic task/step injection) and per-note
  // detail with strict implementedIn citations.
  // ========================================================================

  const NOTE_PRIO_CLS = {
    high: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    medium: 'bg-amber-500/15 text-amber-200 border-amber-500/30',
    low: 'bg-slate-800 text-slate-400 border-slate-700',
    completed: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
  };
  const NOTE_DOMAIN_ICON = {
    architecture: 'layers', 'ui-visual': 'palette', 'state-data': 'database',
    'module-spec': 'braces', 'bug-audit': 'bug', constraints: 'shield-check'
  };

  const notesUi = {
    view: 'human',            // 'human' | 'raw'
    search: '', priority: 'all', domain: 'all', tag: '',
    expanded: {},             // noteId -> true (detail open)
    rawId: null,              // noteId -> inline raw JSON open
    bankOpen: false
  };

  function currentNotesVersion() {
    if (!NOTES) return 'V1';
    try {
      const idx = NOTES.readIndex(activeVfs());
      return (idx && idx.currentVersion) || 'V1';
    } catch (_) { return 'V1'; }
  }

  function notesScreenData() {
    if (!NOTES) return { available: false, index: null, notes: [] };
    try {
      return NOTES.listNotes(activeVfs());
    } catch (_) { return { available: false, index: null, notes: [] }; }
  }

  function noteTaskRow(t) {
    const icon = t.status === 'done' ? 'check-circle-2'
      : t.status === 'blocked' ? 'alert-triangle' : 'clock';
    const cls = t.status === 'done' ? 'text-emerald-300'
      : t.status === 'blocked' ? 'text-rose-300' : 'text-slate-500';
    const warn = [];
    if (t.citationMissing) warn.push('citation missing — reopened by the strict citation rule');
    if (t.flagged) warn.push('manually edited after completion — re-verify');
    return `
      <div class="flex items-start gap-1.5">
        <i data-lucide="${icon}" class="w-3 h-3 ${cls} shrink-0 mt-0.5"></i>
        <div class="min-w-0">
          <span class="text-[11px] text-slate-300 ${t.status === 'done' ? 'v9-task-done' : ''}">${esc(t.text)}</span>
          ${t.status === 'done' && t.implementedIn ? `<span class="block text-[10px] font-mono-code text-cyan-300 mt-0.5">${esc(t.implementedIn)}</span>` : ''}
          ${t.verified ? '<span class="block text-[10px] text-emerald-400">citation verified against the code</span>' : ''}
          ${warn.map((w) => `<span class="block text-[10px] text-amber-300">${esc(w)}</span>`).join('')}
        </div>
      </div>`;
  }

  function noteCardHtml(note, entry) {
    const id = note.id;
    const expanded = notesUi.expanded[id] === true;
    const showRaw = notesUi.rawId === id;
    const ts = (entry && entry.taskSummary) || { total: note.tasks.length, done: note.tasks.filter((t) => t.status === 'done').length, open: note.tasks.filter((t) => t.status !== 'done').length };
    const pct = ts.total ? Math.round((ts.done / ts.total) * 100) : 0;
    const verTag = note.introducedInVersion !== note.updatedInVersion
      ? `V${esc(note.introducedInVersion || 'V1')} → V${esc(note.updatedInVersion || 'V1')}`
      : `V${esc(note.introducedInVersion || 'V1')}`;
    const facts = Object.keys(note.facts || {});
    const decisions = (note.decisions || []).slice(-3).reverse();
    const syncFlags = Array.isArray(note.syncFlags) ? note.syncFlags.slice(-2) : [];

    const detail = expanded ? `
      <div class="mt-2.5 pt-2.5 border-t border-slate-800/80 space-y-2.5">
        ${syncFlags.length ? `<div class="rounded-lg border border-amber-500/30 bg-amber-950/15 px-2.5 py-2 text-[10px] text-amber-200 leading-snug">
          <i data-lucide="alert-triangle" class="w-3 h-3 inline-block"></i> Manual edits may have desynced this note:
          ${syncFlags.map((s) => esc(s.file) + ' (' + esc(String(s.at || '').slice(0, 10)) + ')').join(' · ')}
        </div>` : ''}
        ${facts.length ? `<div>
          <div class="text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">Facts</div>
          ${facts.slice(0, 12).map((k) => `<div class="text-[11px] leading-snug"><span class="font-mono-code text-cyan-200">${esc(k)}:</span> <span class="text-slate-300">${esc(String(note.facts[k]).slice(0, 220))}</span></div>`).join('')}
          ${facts.length > 12 ? `<div class="text-[10px] text-slate-500">+${facts.length - 12} more…</div>` : ''}
        </div>` : ''}
        ${decisions.length ? `<div>
          <div class="text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">Decisions</div>
          ${decisions.map((d) => `<div class="text-[11px] leading-snug text-slate-300"><span class="text-slate-100">${esc(String(d.decision || '').slice(0, 180))}</span>${d.rationale ? ` — <span class="text-slate-400">${esc(String(d.rationale).slice(0, 140))}</span>` : ''} <span class="text-[10px] font-mono-code text-slate-500">[${esc(d.version || '')}${d.step ? ' · ' + esc(d.step) : ''}]</span></div>`).join('')}
        </div>` : ''}
        ${note.tasks.length ? `<div>
          <div class="text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">Tasks (${ts.done}/${ts.total} done)</div>
          <div class="space-y-1.5">${note.tasks.slice(0, 10).map(noteTaskRow).join('')}${note.tasks.length > 10 ? `<div class="text-[10px] text-slate-500">+${note.tasks.length - 10} more…</div>` : ''}</div>
        </div>` : ''}
        ${showRaw ? `<pre class="rounded-lg bg-[#070a10] border border-slate-800 p-2.5 text-[10px] font-mono-code text-slate-300 whitespace-pre-wrap overflow-y-auto max-h-60">${esc(JSON.stringify(note, null, 2))}</pre>` : ''}
        <div class="flex items-center gap-1.5 flex-wrap">
          <button type="button" data-v9-note-act="bank" data-v9-note-id="${esc(id)}" class="px-2 py-1 rounded-lg bg-cyan-600/15 hover:bg-cyan-600/30 border border-cyan-500/35 text-cyan-200 text-[10px] font-medium transition"><i data-lucide="banknote" class="w-3 h-3 inline-block"></i> Save to Bank</button>
          <button type="button" data-v9-note-act="raw" data-v9-note-id="${esc(id)}" class="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-[10px] font-medium transition"><i data-lucide="eye" class="w-3 h-3 inline-block"></i> ${showRaw ? 'Hide' : 'View'} Raw JSON</button>
          <button type="button" data-v9-note-act="del" data-v9-note-id="${esc(id)}" class="px-2 py-1 rounded-lg bg-rose-600/15 hover:bg-rose-600/30 border border-rose-500/35 text-rose-200 text-[10px] font-medium transition"><i data-lucide="trash-2" class="w-3 h-3 inline-block"></i> Delete</button>
          <span class="text-[10px] text-slate-500 font-mono-code ml-auto">${esc(NOTES ? NOTES.notePath(id) : 'notes/' + id + '.json')}</span>
        </div>
      </div>` : '';

    return `
      <div class="v9-note-card" data-v9-note-id="${esc(id)}">
        <div class="flex items-start justify-between gap-2 cursor-pointer">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="px-1.5 py-0.5 rounded text-[10px] font-semibold border ${NOTE_PRIO_CLS[note.priority] || NOTE_PRIO_CLS.low}">${esc(note.priority)}</span>
              <span class="text-xs font-semibold text-slate-100">${esc(note.title)}</span>
            </div>
            <div class="flex items-center gap-1.5 flex-wrap mt-1">
              <span class="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-800 text-cyan-300 border border-slate-700"><i data-lucide="${NOTE_DOMAIN_ICON[note.domain] || 'braces'}" class="w-3 h-3 inline-block"></i> ${esc(note.domain)}</span>
              <span class="px-1.5 py-0.5 rounded text-[10px] font-medium bg-indigo-600/15 text-indigo-200 border border-indigo-500/30">${verTag}</span>
              ${(note.tags || []).slice(0, 4).map((t) => `<span class="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-900 text-slate-400 border border-slate-800">#${esc(t)}</span>`).join('')}
            </div>
          </div>
          <span class="text-[10px] font-mono-code text-slate-500 shrink-0">~${(entry && entry.tokenEstimate) || 0} tok</span>
        </div>
        <div class="mt-2">
          <div class="flex items-center justify-between text-[10px] text-slate-400 mb-1"><span>Task progress</span><span>${ts.done}/${ts.total} done</span></div>
          <div class="v9-note-progress"><span style="width:${pct}%"></span></div>
        </div>
        <div class="flex items-center gap-1.5 flex-wrap mt-2">
          ${(note.modules || []).length
            ? note.modules.slice(0, 5).map((m) => `<button type="button" data-v9-note-file="${esc(m)}" title="Open ${esc(m)} in the File Explorer" class="px-1.5 py-0.5 rounded text-[10px] font-mono-code bg-slate-800 text-violet-200 border border-slate-700 hover:border-violet-500/40 transition">${esc(U.basename(m))}</button>`).join('')
            : '<span class="text-[10px] text-slate-500">no linked code files</span>'}
        </div>
        ${detail}
      </div>`;
  }

  function renderNotesScreen() {
    const grid = $('v9NotesGrid');
    const raw = $('v9NotesRaw');
    const meta = $('v9NotesMeta');
    if (!grid) return;
    if (!NOTES) {
      grid.innerHTML = '<div class="text-slate-400 text-xs p-2">The v9.1 Notes Library engine (v9-notes.js) is not loaded in this session.</div>';
      if (meta) meta.innerHTML = '';
      return;
    }
    const vfs = activeVfs();
    const { index, notes } = notesScreenData();
    const hasLib = notes.length > 0 || Boolean(index);

    // header meta strip
    if (meta) {
      if (hasLib && notes.length) {
        const done = notes.filter((x) => x.note.priority === 'completed').length;
        const openTasks = notes.reduce((s, x) => s + ((x.entry.taskSummary && x.entry.taskSummary.open) || 0), 0);
        meta.innerHTML = `<span class="min-w-0 truncate">Version <strong class="text-slate-200">${esc(index ? index.currentVersion : 'V1')}</strong> · ${notes.length} topic note(s) · ${done} completed · ${openTasks} open task(s) · updated ${esc(index && index.updatedAt ? String(index.updatedAt).slice(0, 16).replace('T', ' ') : '—')}</span>`;
      } else {
        meta.innerHTML = `<span class="min-w-0">No topic notes yet — the pipeline creates them automatically (NOTES-PATCH), or generate an initial library from the code:</span>
          <button type="button" id="v9NotesScanBtn" class="shrink-0 px-2.5 py-1 rounded-lg bg-cyan-600/20 hover:bg-cyan-600/35 border border-cyan-500/40 text-cyan-200 text-[11px] font-semibold transition"><i data-lucide="scan-search" class="w-3.5 h-3.5 inline-block"></i> Generate from code (deterministic scan)</button>`;
        const scanBtn = $('v9NotesScanBtn');
        if (scanBtn) scanBtn.addEventListener('click', () => {
          const scan = NOTES.scanGenerate(vfs, { version: currentNotesVersion(), projectId: (V9UI.activeProjectMeta && V9UI.activeProjectMeta.name) || 'project' });
          if (scan.created) {
            showToast(`Import scan complete — ${scan.created} initial topic notes generated (zero AI, legacy notes.txt untouched).`, 'success');
            updateEditorsAndBadges();
            V9UI.renderExplorer();
            saveWorkspaceSnapshot();
          } else {
            showToast('Import scan: ' + (scan.reason || 'nothing to scan'), 'info');
          }
          renderNotesScreen();
        });
        refreshIcons();
      }
    }

    // view mode toggle
    const humanBtn = $('v9NotesViewHuman');
    const rawBtn = $('v9NotesViewRaw');
    const onCls = 'px-2.5 py-1 rounded-lg text-[11px] font-medium bg-cyan-600/20 text-cyan-200 border border-cyan-500/40 transition';
    const offCls = 'px-2.5 py-1 rounded-lg text-[11px] font-medium text-slate-400 hover:text-slate-200 border border-transparent transition';
    if (humanBtn) humanBtn.className = notesUi.view === 'human' ? onCls : offCls;
    if (rawBtn) rawBtn.className = notesUi.view === 'raw' ? onCls : offCls;

    if (notesUi.view === 'raw') {
      grid.classList.add('hidden');
      if (raw) {
        raw.classList.remove('hidden');
        raw.textContent = hasLib ? NOTES.exportLibrary(vfs) : '(no notes library yet — nothing to export)';
      }
      renderNotesBankDrawer();
      return;
    }
    if (raw) raw.classList.add('hidden');
    grid.classList.remove('hidden');

    // filters
    const q = notesUi.search.trim().toLowerCase();
    const filtered = notes.filter(({ note }) => {
      if (notesUi.priority !== 'all' && note.priority !== notesUi.priority) return false;
      if (notesUi.domain !== 'all' && note.domain !== notesUi.domain) return false;
      if (notesUi.tag) {
        const t = notesUi.tag.trim().toLowerCase();
        if (!(note.tags || []).some((x) => String(x).toLowerCase().includes(t))) return false;
      }
      if (q) {
        const hay = [note.title, note.id, (note.tags || []).join(' '), (note.modules || []).join(' '),
          Object.keys(note.facts || {}).join(' '), note.tasks.map((t) => t.text).join(' ')].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!filtered.length) {
      grid.innerHTML = `<div class="col-span-full rounded-xl border border-slate-800 bg-[#0d131f]/70 p-4 text-[11px] text-slate-400 text-center">${hasLib
        ? 'No notes match the current search / filters.'
        : 'No notes library yet. Run a Dynamic Build or Update (notes are created through the NOTES-PATCH protocol), import a project (auto-scanned), or click “Generate from code” above.'}</div>`;
    } else {
      grid.innerHTML = filtered.map(({ note, entry }) => noteCardHtml(note, entry)).join('');
      grid.querySelectorAll('[data-v9-note-act]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          handleNoteAction(btn.dataset.v9NoteAct, btn.dataset.v9NoteId);
        });
      });
      grid.querySelectorAll('[data-v9-note-file]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const p = btn.dataset.v9NoteFile;
          if (VFS.hasFile(activeVfs(), p)) {
            V9UI.setScreen('files');
            openVfsFile(p);
          } else {
            showToast(`${p} is not in the current project files.`, 'warn');
          }
        });
      });
      grid.querySelectorAll('.v9-note-card').forEach((card) => {
        card.addEventListener('click', () => {
          const id = card.dataset.v9NoteId;
          notesUi.expanded[id] = !notesUi.expanded[id];
          renderNotesScreen();
        });
      });
    }
    refreshIcons();
    renderNotesBankDrawer();
  }
  V9UI.renderNotesScreen = renderNotesScreen;

  async function handleNoteAction(act, id) {
    if (!NOTES) return;
    const vfs = activeVfs();
    const note = NOTES.readNote(vfs, id);
    if (!note && act !== 'raw') return;
    if (act === 'bank') {
      try {
        await NOTES.bank.save(note, (V9UI.activeProjectMeta && V9UI.activeProjectMeta.name) || 'project');
        showToast(`Saved "${note.title}" to the Global Reusable Notes Bank.`, 'success');
        renderNotesBankDrawer();
      } catch (err) {
        showToast('Bank save failed: ' + (err && err.message), 'error');
      }
    } else if (act === 'raw') {
      notesUi.rawId = notesUi.rawId === id ? null : id;
      if (!notesUi.expanded[id]) notesUi.expanded[id] = true;
      renderNotesScreen();
    } else if (act === 'del') {
      if (!confirm(`Delete notes/${id}.json from this project? This cannot be undone.`)) return;
      NOTES.removeNote(vfs, id);
      delete notesUi.expanded[id];
      if (notesUi.rawId === id) notesUi.rawId = null;
      showToast(`Deleted notes/${id}.json.`, 'info');
      updateEditorsAndBadges();
      V9UI.renderExplorer();
      saveWorkspaceSnapshot();
      renderNotesScreen();
    }
  }

  async function renderNotesBankDrawer() {
    const drawer = $('v9NotesBankDrawer');
    if (!drawer || !NOTES) return;
    if (!notesUi.bankOpen) { drawer.classList.add('hidden'); return; }
    drawer.classList.remove('hidden');
    drawer.innerHTML = '<div class="p-2 text-[11px] text-slate-400">Loading the Global Notes Bank…</div>';
    let list = [];
    try { list = await NOTES.bank.list(); } catch (_) { list = []; }
    if (!notesUi.bankOpen) return;
    drawer.innerHTML = `
      <div class="flex items-center justify-between gap-2 px-2.5 py-2 border-b border-slate-800/80">
        <span class="text-[11px] font-semibold text-slate-200"><i data-lucide="banknote" class="w-3.5 h-3.5 text-cyan-300 inline-block"></i> Global Reusable Notes Bank <span class="text-slate-500 font-mono-code">(${list.length})</span></span>
        <button type="button" id="v9NotesBankClose" class="p-1 text-slate-500 hover:text-slate-200 transition" title="Close drawer"><i data-lucide="x" class="w-3.5 h-3.5"></i></button>
      </div>
      ${list.length ? `<div class="p-2 space-y-1.5 max-h-64 overflow-y-auto">${list.map((n) => `
        <div class="rounded-lg border border-slate-800 bg-[#0d131f]/70 px-2.5 py-2 flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="text-[11px] font-semibold text-slate-100 truncate">${esc(n.title)}</div>
            <div class="text-[10px] text-slate-500 font-mono-code truncate">${esc(n.id)}${n.originProject ? ' · from ' + esc(n.originProject) : ''}</div>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <button type="button" data-v9-bank-pull="${esc(n.id)}" class="px-2 py-1 rounded-lg bg-cyan-600/15 hover:bg-cyan-600/30 border border-cyan-500/35 text-cyan-200 text-[10px] font-medium transition">Pull into project</button>
            <button type="button" data-v9-bank-del="${esc(n.id)}" class="px-1.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-400 text-[10px] font-medium transition" title="Remove from bank"><i data-lucide="trash-2" class="w-3 h-3"></i></button>
          </div>
        </div>`).join('')}</div>`
        : '<div class="p-2.5 text-[11px] text-slate-400">The bank is empty. Save reusable pattern notes (e.g. "pwa-offline-contract", "audio-synth-pattern") from any project card with “Save to Bank”, then pull them into future projects here.</div>'}`;
    refreshIcons();
    const closeBtn = $('v9NotesBankClose');
    if (closeBtn) closeBtn.addEventListener('click', () => { notesUi.bankOpen = false; renderNotesBankDrawer(); });
    drawer.querySelectorAll('[data-v9-bank-pull]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          const pulled = await NOTES.bank.pullInto(activeVfs(), btn.dataset.v9BankPull, { version: currentNotesVersion() });
          showToast(`Pulled "${pulled.title}" from the bank into this project (tasks reopened).`, 'success');
          updateEditorsAndBadges();
          V9UI.renderExplorer();
          saveWorkspaceSnapshot();
          renderNotesScreen();
        } catch (err) {
          showToast('Bank pull failed: ' + (err && err.message), 'error');
        }
      });
    });
    drawer.querySelectorAll('[data-v9-bank-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Remove this note from the Global Notes Bank?')) return;
        await NOTES.bank.remove(btn.dataset.v9BankDel);
        renderNotesBankDrawer();
      });
    });
  }

  // ---- user natural-language query → dynamic task + pipeline step injection
  async function submitNotesQuery() {
    if (!NOTES) { showToast('The Notes Library engine is unavailable.', 'error'); return; }
    const input = $('v9NotesQueryInput');
    const text = String(input && input.value || '').trim();
    if (!text) { showToast('Type a question or change request first — e.g. "Make sure keyboard shortcuts don\'t fire while typing in search".', 'warn'); return; }
    const vfs = activeVfs();
    const analysis = NOTES.analyzeQuery(vfs, text);
    const up = NOTES.upsertQueryTask(vfs, text, analysis, { version: currentNotesVersion() });
    if (input) input.value = '';
    saveWorkspaceSnapshot();

    const d = V9UI.dyn;
    if (d.queue && d.queue.length) {
      // optimal position: right after the current position, prefer the first
      // upcoming step that touches the matched note's linked code files
      const mods = new Set(up.note.modules || []);
      let insertAt = -1;
      for (let i = Math.max(d.pos || 0, 0); i < d.queue.length; i++) {
        const s = d.queue[i];
        if (!s || s.type === 'expand-middle' || s.type === 'notes-audit' || s.type === 'checkpoint') continue;
        if ((s.moduleFiles || []).some((f) => mods.has(f))) { insertAt = i; break; }
      }
      if (insertAt === -1) {
        const finIdx = d.queue.findIndex((s) => s.phase === 'finale');
        insertAt = finIdx === -1 ? d.queue.length : finIdx;
      }
      const qStep = {
        qid: 'q-notes-query-' + Date.now().toString(36),
        type: 'step',
        phase: analysis.isQuestion ? 'rd' : 'build',
        stage: analysis.isQuestion ? 2 : 3,
        stageName: analysis.isQuestion ? 'Research' : 'Build',
        section: 'User Query Injection',
        role: 'User Request: ' + text.slice(0, 60),
        mainTask: `The user asked via the Notes Library query bar: "${text}". ${up.created ? 'A task was added to notes/' + up.noteId + '.json for this.' : 'This relates to notes/' + up.noteId + '.json.'} The full note is injected into this step's context. ${analysis.isQuestion ? 'Verify the answer against the actual code and report precisely.' : 'Implement the requested change, then close the task with an exact implementedIn citation via the NOTES-PATCH.'}`,
        supportTask: 'Dynamically injected from the Notes Library query bar — handle it before continuing the regular plan.',
        output: analysis.isQuestion ? 'notes' : 'files',
        v9QueryNoteId: up.noteId,
        dynamicSignals: ['mode-lens'],
        adaptiveFocus: V9.catalog.ADAPTIVE_ALL
      };
      d.queue.splice(insertAt, 0, qStep);
      QUEUE.renumber(d.queue);
      saveDyn();
      renderV9PhaseMap();
      renderV9Checklist(0, false);
      showToast(`Query captured — targeted step "${qStep.role}" injected at position ${qStep.num} of the dynamic queue.`, 'success');
      V9UI.setScreen('pipeline');
    } else {
      showToast('Query saved to the Notes Library as a high-priority task — start (or resume) a Dynamic Build/Update run to execute it.', 'info');
    }
    renderNotesScreen();
  }

  function bindNotesScreenEvents() {
    const search = $('v9NotesSearch');
    if (search) search.addEventListener('input', U.debounce(() => { notesUi.search = search.value; renderNotesScreen(); }, 200));
    const prio = $('v9NotesPrioFilter');
    if (prio) prio.addEventListener('change', () => { notesUi.priority = prio.value; renderNotesScreen(); });
    const dom = $('v9NotesDomainFilter');
    if (dom) dom.addEventListener('change', () => { notesUi.domain = dom.value; renderNotesScreen(); });
    const tag = $('v9NotesTagFilter');
    if (tag) tag.addEventListener('input', U.debounce(() => { notesUi.tag = tag.value; renderNotesScreen(); }, 200));
    const humanBtn = $('v9NotesViewHuman');
    if (humanBtn) humanBtn.addEventListener('click', () => { notesUi.view = 'human'; renderNotesScreen(); });
    const rawBtn = $('v9NotesViewRaw');
    if (rawBtn) rawBtn.addEventListener('click', () => { notesUi.view = 'raw'; renderNotesScreen(); });
    const bankBtn = $('v9NotesBankBtn');
    if (bankBtn) bankBtn.addEventListener('click', () => { notesUi.bankOpen = !notesUi.bankOpen; renderNotesBankDrawer(); });
    const exportBtn = $('v9NotesExportBtn');
    if (exportBtn) exportBtn.addEventListener('click', () => {
      if (!NOTES) return;
      try {
        triggerDownload('notes-library.json', NOTES.exportLibrary(activeVfs()), 'application/json;charset=utf-8');
        showToast('Exported the Notes Library (JSON).', 'success');
      } catch (err) {
        showToast('Export failed: ' + (err && err.message), 'error');
      }
    });
    const importBtn = $('v9NotesImportBtn');
    const importFile = $('v9NotesImportFile');
    if (importBtn && importFile) {
      importBtn.addEventListener('click', () => { importFile.value = ''; importFile.click(); });
      importFile.addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file || !NOTES) return;
        try {
          const text = await file.text();
          const overwrite = confirm('Import the Notes Library JSON?\n\nOK = merge into the current library (recommended)\nCancel = abort');
          if (!overwrite) return;
          const res = NOTES.importLibrary(activeVfs(), text, { version: currentNotesVersion(), overwrite: false });
          showToast(`Imported the Notes Library — ${res.added} added, ${res.updated} merged.`, 'success');
          updateEditorsAndBadges();
          V9UI.renderExplorer();
          saveWorkspaceSnapshot();
          renderNotesScreen();
        } catch (err) {
          showToast('Import failed: ' + (err && err.message), 'error');
        }
      });
    }
    const queryBtn = $('v9NotesQueryBtn');
    if (queryBtn) queryBtn.addEventListener('click', submitNotesQuery);
    const queryInput = $('v9NotesQueryInput');
    if (queryInput) queryInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submitNotesQuery(); } });
  }

  // ------------------------------------------------------------ boot ------

  // -------------------------------------------------------------------------
  // A.I Dev Studio — Team & Benchmark UI, Snapshots & Off-Ramp Controls
  // -------------------------------------------------------------------------
  function renderSnapshotsBar() {
    const host = $('v9SnapshotsBar');
    if (!host) return;
    const snaps = (V9UI.dyn && Array.isArray(V9UI.dyn.snapshots)) ? V9UI.dyn.snapshots : [];
    if (snaps.length === 0) {
      host.innerHTML = '<span class="text-slate-500">No snapshots yet</span>';
      return;
    }
    host.innerHTML = snaps.slice(-5).map((s) =>
      `<button type="button" data-v9-snap="${esc(s.id)}" class="px-2 py-0.5 rounded bg-slate-800 hover:bg-indigo-600/30 border border-slate-700 text-slate-200 text-[10px] transition" title="Rollback to ${esc(s.label)} (Step ${s.pos})">↺ ${esc(s.label)}</button>`
    ).join('');
    host.querySelectorAll('[data-v9-snap]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const snap = QUEUE.rollbackSnapshot(V9UI.dyn, btn.dataset.v9Snap, activeVfs());
        if (snap) {
          saveDyn();
          syncVfsToCore();
          renderExplorer();
          renderV9Checklist(V9UI.dyn.pos || 0, false);
          renderV9PhaseMap();
          showToast(`Rolled back to ${snap.label} (Step ${snap.pos}).`, 'info');
        }
      });
    });
  }
  V9UI.renderSnapshotsBar = renderSnapshotsBar;

  function renderTeamScreen() {
    const T = global.V9Team;
    if (!T) return;
    const prof = T.getProfile();
    const summary = T.getTeamSummary(state.model);

    // 30-day stale banner
    const staleBanner = $('v9BenchStaleBanner');
    if (staleBanner) staleBanner.classList.toggle('hidden', !T.isProfileStale(30));

    // Role cards
    const rolesGrid = $('v9TeamRolesGrid');
    if (rolesGrid) {
      const roleItems = [
        ['Best-AI Code Editor (Single-Writer)', summary.roles.codeEditor, 'Exclusive write lock for all code files; waits on 429 cooldown rather than downgrading.'],
        ['Architect (Skeleton)', summary.roles.architect, 'Start 2 & Start 3 architecture and module skeleton design.'],
        ['R&D Researcher', summary.roles.researcher, 'Deep intent discovery and 10-step module R&D passes.'],
        ['Bug Reviewer (Read-Only)', summary.roles.bugReviewer, 'End 2 multi-model review & read-only bug/accuracy checks.'],
        ['Note Patcher', summary.roles.notePatcher, 'Strict JSON notes/*.json patch generation & summaries.'],
        ['Grand-Scheme Auditor', summary.roles.grandAuditor, 'Cross-module horizon audits & End 4 completeness checks.']
      ];
      rolesGrid.innerHTML = roleItems.map(([title, modelId, desc]) => `
        <div class="rounded-lg border border-slate-800 bg-slate-950/60 p-2.5 space-y-1">
          <div class="text-[10px] font-semibold text-slate-400">${esc(title)}</div>
          <div class="text-xs font-bold font-mono-code text-indigo-300">${esc(modelId || state.model)}</div>
          <div class="text-[10px] text-slate-500">${esc(desc)}</div>
        </div>
      `).join('');
    }

    // Model cards
    const modelsHost = $('v9BenchModelsList');
    if (modelsHost) {
      const models = Object.values(prof.models || {});
      if (models.length === 0) {
        modelsHost.innerHTML = '<div class="col-span-full rounded-xl border border-dashed border-slate-700 p-6 text-center text-xs text-slate-400">No benchmarked models yet. Add API keys and click <strong>Quick Benchmark</strong> or <strong>Deep Stress Benchmark</strong> above.</div>';
      } else {
        modelsHost.innerHTML = models.map((m) => {
          const skills = Object.entries(m.skills || {}).sort((a, b) => b[1] - a[1]);
          const customTags = Array.isArray(m.customTags) ? m.customTags : [];
          return `
            <div class="ai-team-card p-3.5 space-y-2.5">
              <div class="flex items-start justify-between gap-2">
                <div>
                  <div class="text-xs font-bold text-white font-mono-code">${esc(m.id)}</div>
                  <div class="text-[10px] text-slate-400 mt-0.5">
                    Certainty: <strong class="text-cyan-300">${m.certainty || 0}%</strong> ·
                    Speed: <strong>${m.latencyMs || 0}ms</strong> ·
                    In/Out: <strong>${(m.safeInputTokens || 0).toLocaleString()} / ${(m.safeOutputTokens || 0).toLocaleString()}</strong> ·
                    Think: <strong>${esc(m.safeThinking || 'none')}</strong>
                  </div>
                </div>
                <label class="inline-flex items-center gap-1.5 text-[10px] text-slate-300 cursor-pointer">
                  <input type="checkbox" data-v9-model-toggle="${esc(m.id)}" ${m.enabled !== false ? 'checked' : ''} class="accent-indigo-500" />
                  Enabled
                </label>
              </div>
              <div class="flex flex-wrap gap-1.5">
                ${skills.map(([sk, sc]) => `<span class="ai-skill-pill" data-score="${sc}" title="${esc((m.reasoning && m.reasoning[sk]) || '')}">${esc(sk)} <strong>${sc}/10</strong></span>`).join('')}
                ${customTags.map((tg) => `<span class="ai-skill-pill text-amber-200 border-amber-500/40">${esc(tg)} <button type="button" data-v9-rm-tag="${esc(m.id)}::${esc(tg)}" class="ml-1 text-amber-400 hover:text-white">&times;</button></span>`).join('')}
              </div>
              <div class="flex items-center gap-1.5">
                <input type="text" data-v9-tag-input="${esc(m.id)}" placeholder="Add custom tag..." class="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-[10px] text-slate-200 flex-1" />
                <button type="button" data-v9-add-tag="${esc(m.id)}" class="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-200">Tag</button>
              </div>
            </div>
          `;
        }).join('');

        modelsHost.querySelectorAll('[data-v9-model-toggle]').forEach((cb) => {
          cb.addEventListener('change', async () => {
            await T.setModelEnabled(cb.dataset.v9ModelToggle, cb.checked);
            renderTeamScreen();
          });
        });
        modelsHost.querySelectorAll('[data-v9-add-tag]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const mId = btn.dataset.v9AddTag;
            const inp = modelsHost.querySelector(`[data-v9-tag-input="${CSS.escape(mId)}"]`);
            if (inp && inp.value.trim()) {
              await T.addCustomTag(mId, inp.value.trim());
              renderTeamScreen();
            }
          });
        });
        modelsHost.querySelectorAll('[data-v9-rm-tag]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const [mId, tg] = btn.dataset.v9RmTag.split('::');
            await T.removeCustomTag(mId, tg);
            renderTeamScreen();
          });
        });
      }
    }

    // Per-Key Matrix
    const matWrap = $('v9BenchMatrixWrap');
    if (matWrap) {
      const keys = Object.keys(prof.matrix || {});
      const modelIds = Object.keys(prof.models || {});
      if (keys.length === 0 || modelIds.length === 0) {
        matWrap.innerHTML = '<div class="text-slate-500">Matrix will populate after your first Benchmark run.</div>';
      } else {
        matWrap.innerHTML = `
          <table class="ai-matrix-table w-full text-left">
            <thead><tr class="text-slate-400"><th>API Key</th>${modelIds.map((m) => `<th class="font-mono-code">${esc(m)}</th>`).join('')}</tr></thead>
            <tbody>
              ${keys.map((kId) => `
                <tr>
                  <td class="font-mono-code font-semibold text-slate-200">${esc(kId)}</td>
                  ${modelIds.map((mId) => {
                    const c = prof.matrix[kId] && prof.matrix[kId][mId];
                    if (!c) return '<td class="text-slate-600">—</td>';
                    const cls = c.status === 'ready' ? 'text-emerald-300' : c.status === 'cooldown' ? 'text-amber-300' : 'text-rose-300';
                    return `<td class="${cls}" title="${esc(c.cooldownReason || '')}">${esc(c.status)}${c.latencyMs ? ' (' + c.latencyMs + 'ms)' : ''}</td>`;
                  }).join('')}
                </tr>
              `).join('')}
            </tbody>
          </table>
        `;
      }
    }
  }
  V9UI.renderTeamScreen = renderTeamScreen;

  function bindTeamAndPipelineEvents() {
    const T = global.V9Team;
    const scopeSel = $('v9ScopePresetSelect');
    if (scopeSel) {
      scopeSel.addEventListener('change', () => {
        const preset = QUEUE.SCOPE_PRESETS && QUEUE.SCOPE_PRESETS[scopeSel.value];
        if (preset) {
          V9UI.settings.stepCap = preset.defaultCap;
          V9UI.settings.scopePreset = preset.id;
          saveSettings();
          showToast(`Scope preset set to ${preset.label} (cap ${preset.defaultCap} steps).`, 'info');
        }
      });
    }
    const jumpBtn = $('v9JumpEndBtn');
    if (jumpBtn) {
      jumpBtn.addEventListener('click', () => {
        if (!V9UI.dyn || !V9UI.dyn.queue || V9UI.dyn.queue.length === 0) {
          showToast('No active dynamic queue to jump.', 'warn');
          return;
        }
        const res = QUEUE.jumpToEndingCycles(V9UI.dyn.queue, V9UI.dyn.pos || 0);
        V9UI.dyn.queue = res.queue;
        V9UI.dyn.pos = res.nextPos;
        saveDyn();
        renderV9Checklist(V9UI.dyn.pos, false);
        renderV9PhaseMap();
        showToast('Jumped to the 5 Ending Cycles (End 1).', 'info');
      });
    }
    const snapBtn = $('v9CreateSnapBtn');
    if (snapBtn) {
      snapBtn.addEventListener('click', () => {
        const snap = QUEUE.createSnapshot(V9UI.dyn, activeVfs());
        if (snap) {
          saveDyn();
          renderSnapshotsBar();
          showToast(`Saved snapshot ${snap.label}.`, 'success');
        }
      });
    }

    if (!T) return;
    const runBench = async (mode) => {
      const keys = (global.__v8KeyPoolHooks && global.__v8KeyPoolHooks.getKeys()) || [];
      if (!keys.length) { showToast('Add at least one Gemini API key first.', 'warn'); return; }
      const progWrap = $('v9BenchProgressWrap');
      const progBar = $('v9BenchProgressBar');
      const progLbl = $('v9BenchProgressLabel');
      const progPct = $('v9BenchProgressPct');
      const logEl = $('v9BenchLog');
      const cancelBtn = $('v9BenchCancelBtn');
      if (progWrap) progWrap.classList.remove('hidden');
      if (cancelBtn) cancelBtn.classList.remove('hidden');
      if (logEl) logEl.textContent = '';
      try {
        await T.runBenchmark({
          keys,
          mode,
          onProgress: (ev) => {
            if (ev.type === 'log' && logEl) { logEl.textContent += ev.message + '\n'; logEl.scrollTop = logEl.scrollHeight; }
            if ((ev.type === 'cell_start' || ev.type === 'cell_done') && ev.total) {
              const pct = Math.round((ev.done / ev.total) * 100);
              if (progBar) progBar.style.width = pct + '%';
              if (progPct) progPct.textContent = pct + '%';
              if (progLbl) progLbl.textContent = `Testing ${ev.modelId} on ${ev.keyId} (${ev.done}/${ev.total})...`;
            }
          }
        });
        renderTeamScreen();
        showToast(`${mode === 'deep' ? 'Deep Stress' : 'Quick'} Benchmark complete!`, 'success');
      } catch (err) {
        if (err && err.name !== 'AbortError') showToast(err.message || 'Benchmark failed', 'error');
      } finally {
        if (cancelBtn) cancelBtn.classList.add('hidden');
      }
    };

    $('v9BenchQuickBtn') && $('v9BenchQuickBtn').addEventListener('click', () => runBench('quick'));
    $('v9BenchDeepBtn') && $('v9BenchDeepBtn').addEventListener('click', () => runBench('deep'));
    $('v9BenchCancelBtn') && $('v9BenchCancelBtn').addEventListener('click', () => T.cancelBenchmark());
    $('v9BenchStaleRunBtn') && $('v9BenchStaleRunBtn').addEventListener('click', () => runBench('quick'));
    $('v9BenchStaleDismissBtn') && $('v9BenchStaleDismissBtn').addEventListener('click', async () => { await T.dismiss30DayPrompt(); renderTeamScreen(); });
    $('v9AddCustomModelBtn') && $('v9AddCustomModelBtn').addEventListener('click', async () => {
      const inp = $('v9CustomModelInput');
      if (inp && inp.value.trim()) {
        await T.addCustomModel(inp.value.trim());
        inp.value = '';
        showToast('Custom model added to Benchmark catalog.', 'info');
      }
    });
    $('v9BenchExportBtn') && $('v9BenchExportBtn').addEventListener('click', () => {
      const blob = new Blob([T.exportBenchmarkJson()], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'ai-dev-studio-benchmark-profile.json';
      a.click();
    });
    $('v9BenchImportInput') && $('v9BenchImportInput').addEventListener('change', async (ev) => {
      const f = ev.target.files && ev.target.files[0];
      if (!f) return;
      try {
        await T.importBenchmarkJson(await f.text());
        renderTeamScreen();
        showToast('Imported Benchmark Profile JSON.', 'success');
      } catch (err) {
        showToast(err.message || 'Import failed', 'error');
      }
    });
  }

  async function v9Boot() {
    loadSettings();
    document.body.classList.toggle('v9-rail-collapsed', V9UI.settings.railCollapsed);
    bindV9Events();
    bindTeamAndPipelineEvents();
    if (global.V9Team && typeof global.V9Team.loadProfile === "function") {
      await global.V9Team.loadProfile();
      renderTeamScreen();
      if (typeof global.V9Team.isProfileStale === "function" && global.V9Team.isProfileStale(30)) {
        showV9Info('Monthly Benchmark Reminder', 'Your Gemini API key benchmark profile is over 30 days old (or not yet run). Visit AI Team & Benchmark to run a Quick or Deep Stress Benchmark.');
      }
    }
    renderSnapshotsBar();
    renderHub();

    // library + migration (v8.2.2 localStorage -> IndexedDB, never destructive)
    try {
      await V9.projects.ensureLibrary();
      const activeP = await V9.projects.get(V9.projects.activeId());
      V9UI.rememberActiveProject(activeP);
      await refreshProjects();
    } catch (_) {}

    // active VFS: prefer the active version's snapshot, else bridge legacy
    const cur = (state.versions || []).find((v) => v.id === state.activeVersionId);
    if (cur && cur.vfs && cur.vfs.files && Object.keys(cur.vfs.files).length) {
      state.v9Vfs = VFS.clone(cur.vfs);
    } else {
      state.v9Vfs = VFS.fromLegacy({ notes: state.notesText, html: state.htmlCode, css: state.cssCode, js: state.jsCode });
    }
    if (!VFS.count(state.v9Vfs)) VFS.ensureCore(state.v9Vfs, 'App');
    syncCoreToVfsSafe();

    // restore a dynamic run?
    const dynRestored = restoreDyn();
    if (dynRestored) {
      state.pipelineMode = 'dynamic';
      state.nextStepIndex = V9UI.dyn.pos || 0;
      if (lsGet('wbs9_dyn_active', '0') === '1') {
        el.pipelineStatusText.textContent = `Dynamic run paused at Step ${state.nextStepIndex}/${QUEUE.stats(V9UI.dyn.queue).total} — ready to Resume`;
        updateLiveNotificationBar({
          mode: 'paused',
          title: `Dynamic Run Paused at Step ${state.nextStepIndex}`,
          detail: 'Tap Resume to continue building.',
          stepNum: state.nextStepIndex
        });
      } else if (state.nextStepIndex > 0) {
        el.pipelineStatusText.textContent = `Saved dynamic run at Step ${state.nextStepIndex}/${QUEUE.stats(V9UI.dyn.queue).total} — ready to Resume`;
      }
      updateControlButtons();
    }

    applyPipelineModeLabels();
    renderV9PhaseMap();
    renderChecklist(0, false);   // idle: delegates to the classic 50-step view; dynamic queue replaces it when a run exists
    updateProgressUI(0, false);
    renderExplorer();
    if (V9UI.settings.fileTreeOpen) $('v9FileTree') && $('v9FileTree').classList.add('is-open');
    renderIdeaGallery();
    renderV9Settings();
    renderTokenTable();
    renderKeysQuick();
    renderIntegrity(V9.integrity.check(V9UI.activeVfs()));
    runZeroLossReview();
    renderVersionCompare();
    V9UI.renderCheckpointToggle();
    V9UI.setScreen(V9UI.settings.screen || 'studio');

    refreshIcons();

    console.info('%cA.I Dev Studio v9.1 — Notes Library Architecture', 'color:#22d3ee;font-weight:bold');
    console.info('v8.2.2 engine preserved in full · v9 layers: VFS projects, dynamic pipeline (20-step module model), Token Dynamics, deterministic 3-file compiler, 10+ checkpoints · v9.1: modular notes/*.json library, hybrid selective context, NOTES-PATCH single-call protocol, standalone Notes-Audits, Global Notes Bank. Debug API: window.__V9__');

    // Debug API (also used by the headless test suite)
    global.__V9__ = {
      version: V9.version,
      ui: V9UI,
      core: V9,
      selfTest: () => V9.selfTest.run(),
      buildQueuePreview: (type, complexity) => {
        const modules = QUEUE.defaultModules({ projectType: type, complexity });
        const q = QUEUE.expandQueue(QUEUE.buildInitial('build'), modules, V9UI.settings.stepCap);
        return { modules: modules.length, stats: QUEUE.stats(q), steps: q };
      },
      seedDemoProject: () => {
        const vfs = VFS.create();
        VFS.setFile(vfs, 'index.html', '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="UTF-8">\n<meta name="viewport" content="width=device-width, initial-scale=1.0">\n<title>Demo Task App</title>\n<link rel="stylesheet" href="./styles/tokens.css">\n<link rel="stylesheet" href="./styles/app.css">\n</head>\n<body>\n<header><h1>Demo Task App</h1><button id="addBtn">Add task</button></header>\n<main id="list"></main>\n<script defer src="./scripts/app.js"></script>\n<script defer src="./scripts/ui.js"></script>\n</body>\n</html>\n');
        VFS.setFile(vfs, 'styles/tokens.css', '/* === AI NOTICE BOARD === demo */\n:root{--bg:#0f172a;--card:#1e293b;--accent:#6366f1;--text:#e2e8f0}\n');
        VFS.setFile(vfs, 'styles/app.css', 'body{background:var(--bg);color:var(--text);font-family:system-ui;margin:0;padding:24px}\nheader{display:flex;justify-content:space-between;align-items:center}\n#list{display:grid;gap:8px;margin-top:16px}\n.task{background:var(--card);border-radius:8px;padding:12px 14px}\nbutton{background:var(--accent);color:white;border:none;border-radius:8px;padding:8px 14px;cursor:pointer}\n');
        VFS.setFile(vfs, 'scripts/app.js', '// === AI NOTICE BOARD === demo core\nvar TASKS = [];\nfunction save(){ try{ localStorage.setItem("demo_tasks", JSON.stringify(TASKS)); }catch(_){} }\nfunction load(){ try{ TASKS = JSON.parse(localStorage.getItem("demo_tasks")||"[]"); }catch(_){ TASKS = []; } }\n');
        VFS.setFile(vfs, 'scripts/ui.js', '// demo ui — references core globals from app.js\nload();\nfunction render(){\n  var list = document.getElementById("list");\n  list.innerHTML = "";\n  TASKS.forEach(function(t){\n    var d = document.createElement("div");\n    d.className = "task";\n    d.textContent = t;\n    list.appendChild(d);\n  });\n}\ndocument.getElementById("addBtn").addEventListener("click", function(){\n  TASKS.push("Task " + (TASKS.length+1)); save(); render();\n});\nrender();\n');
        VFS.setFile(vfs, 'data/seed.json', '{ "welcome": "Demo project seeded by the v9 debug API" }\n');
        state.v9Vfs = vfs;
        syncVfsToCore();
        renderExplorer();
        renderLivePreview();
        return 'demo project seeded: ' + VFS.listPaths(vfs).join(', ');
      },
      runCompiler: () => runCompiler(true),
      integrity: () => V9.integrity.check(V9UI.activeVfs())
    };

    // Browser-side self-test (stored zip entries only; deflate needs Node)
    V9.selfTest.run().then((r) => {
      if (r.failed) console.warn('[v9] self-tests:', r.results.filter((x) => !x.pass));
      else console.info(`[v9] all ${r.passed} engine self-tests passed`);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', v9Boot);
  else v9Boot();


})(typeof window !== 'undefined' ? window : globalThis);