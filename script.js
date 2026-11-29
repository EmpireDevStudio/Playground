/* A.I Dev Studio v11.0.0 — Full Modular Engine, Deterministic Graphs, Code-Language JSON Notes, 5-Starter + Project-Setter, AI Team & 3-File+PWA Compiler */
(() => {
  'use strict';

  const APP_VERSION = '11.0.0';
  const DB_NAME = 'ai_dev_studio_v11';
  const DB_STORE = 'projects';
  const SETTINGS_KEY = 'ai_dev_studio_v11_settings';
  const ACTIVE_PROJECT_KEY = 'ai_dev_studio_v11_active_id';

  /* =========================================================================
     1. UTILITIES, TOKEN ESTIMATOR & SAFE STORAGE
     ========================================================================= */
  const Utils = {
    uid(prefix = 'id') {
      return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    },
    slug(str) {
      return String(str || 'untitled')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'untitled';
    },
    estimateTokens(text) {
      const s = typeof text === 'string' ? text : JSON.stringify(text || '');
      if (!s) return 0;
      return Math.ceil(s.length / 3.8);
    },
    safeJsonParse(str, fallback = null) {
      try { return JSON.parse(str); } catch { return fallback; }
    },
    escapeHtml(str) {
      return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    },
    lsGet(key, fallback = null) {
      try {
        const v = localStorage.getItem(key);
        return v === null ? fallback : JSON.parse(v);
      } catch { return fallback; }
    },
    lsSet(key, val) {
      try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
    },
    nowIso() {
      return new Date().toISOString();
    }
  };

  /* =========================================================================
     2. PURE-JS ZIP WRITER & READER (Zero External Dependencies)
     ========================================================================= */
  const StudioZip = (() => {
    const crcTable = (() => {
      const t = new Uint32Array(256);
      for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        t[i] = c >>> 0;
      }
      return t;
    })();

    function crc32(bytes) {
      let c = 0xffffffff;
      for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
      return (c ^ 0xffffffff) >>> 0;
    }

    function createZipBlob(fileMap) {
      const enc = new TextEncoder();
      const localParts = [];
      const centralParts = [];
      let offset = 0;

      for (const [rawPath, content] of Object.entries(fileMap)) {
        const path = rawPath.replace(/^\/+/, '');
        const nameBytes = enc.encode(path);
        const dataBytes = typeof content === 'string' ? enc.encode(content) : new Uint8Array(content || []);
        const crc = crc32(dataBytes);

        const local = new Uint8Array(30 + nameBytes.length);
        const lv = new DataView(local.buffer);
        lv.setUint32(0, 0x04034b50, true);
        lv.setUint16(4, 20, true);
        lv.setUint16(6, 0x0800, true);
        lv.setUint16(8, 0, true);
        lv.setUint16(10, 0, true);
        lv.setUint16(12, 0, true);
        lv.setUint32(14, crc, true);
        lv.setUint32(18, dataBytes.length, true);
        lv.setUint32(22, dataBytes.length, true);
        lv.setUint16(26, nameBytes.length, true);
        lv.setUint16(28, 0, true);
        local.set(nameBytes, 30);

        localParts.push(local, dataBytes);

        const central = new Uint8Array(46 + nameBytes.length);
        const cv = new DataView(central.buffer);
        cv.setUint32(0, 0x02014b50, true);
        cv.setUint16(4, 20, true);
        cv.setUint16(6, 20, true);
        cv.setUint16(8, 0x0800, true);
        cv.setUint16(10, 0, true);
        cv.setUint16(12, 0, true);
        cv.setUint16(14, 0, true);
        cv.setUint32(16, crc, true);
        cv.setUint32(20, dataBytes.length, true);
        cv.setUint32(24, dataBytes.length, true);
        cv.setUint16(28, nameBytes.length, true);
        cv.setUint16(30, 0, true);
        cv.setUint16(32, 0, true);
        cv.setUint16(34, 0, true);
        cv.setUint16(36, 0, true);
        cv.setUint32(38, 0, true);
        cv.setUint32(42, offset, true);
        central.set(nameBytes, 46);
        centralParts.push(central);

        offset += local.length + dataBytes.length;
      }

      const centralSize = centralParts.reduce((a, b) => a + b.length, 0);
      const eocd = new Uint8Array(22);
      const ev = new DataView(eocd.buffer);
      const count = Object.keys(fileMap).length;
      ev.setUint32(0, 0x06054b50, true);
      ev.setUint16(4, 0, true);
      ev.setUint16(6, 0, true);
      ev.setUint16(8, count, true);
      ev.setUint16(10, count, true);
      ev.setUint32(12, centralSize, true);
      ev.setUint32(16, offset, true);
      ev.setUint16(20, 0, true);

      return new Blob([...localParts, ...centralParts, eocd], { type: 'application/zip' });
    }

    async function readZipFile(arrayBuffer) {
      const bytes = new Uint8Array(arrayBuffer);
      const view = new DataView(arrayBuffer);
      const dec = new TextDecoder();
      const files = {};
      let pos = 0;
      while (pos + 30 <= bytes.length) {
        const sig = view.getUint32(pos, true);
        if (sig !== 0x04034b50) break;
        const compMethod = view.getUint16(pos + 8, true);
        const compSize = view.getUint32(pos + 18, true);
        const nameLen = view.getUint16(pos + 26, true);
        const extraLen = view.getUint16(pos + 28, true);
        const name = dec.decode(bytes.slice(pos + 30, pos + 30 + nameLen));
        const dataStart = pos + 30 + nameLen + extraLen;
        const raw = bytes.slice(dataStart, dataStart + compSize);
        if (compMethod === 0 && !name.endsWith('/')) {
          files[name] = dec.decode(raw);
        }
        pos = dataStart + compSize;
      }
      return files;
    }

    function triggerDownload(blob, filename) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        a.remove();
        URL.revokeObjectURL(url);
      }, 1000);
    }

    return { createZipBlob, readZipFile, triggerDownload };
  })();

  /* =========================================================================
     3. INDEXEDDB PERSISTENCE
     ========================================================================= */
  const StudioDB = (() => {
    let dbPromise = null;
    function open() {
      if (dbPromise) return dbPromise;
      dbPromise = new Promise((resolve) => {
        if (typeof indexedDB === 'undefined') { resolve(null); return; }
        try {
          const req = indexedDB.open(DB_NAME, 1);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(DB_STORE)) {
              db.createObjectStore(DB_STORE, { keyPath: 'id' });
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch { resolve(null); }
      });
      return dbPromise;
    }

    async function getAllProjects() {
      const db = await open();
      if (!db) return Utils.lsGet('ai_dev_studio_v11_projects_fallback', []);
      return new Promise((resolve) => {
        const tx = db.transaction(DB_STORE, 'readonly');
        const req = tx.objectStore(DB_STORE).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => resolve([]);
      });
    }

    async function saveProject(proj) {
      const db = await open();
      if (!db) {
        const list = Utils.lsGet('ai_dev_studio_v11_projects_fallback', []);
        const idx = list.findIndex((p) => p.id === proj.id);
        if (idx >= 0) list[idx] = proj; else list.unshift(proj);
        Utils.lsSet('ai_dev_studio_v11_projects_fallback', list);
        return;
      }
      return new Promise((resolve) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        tx.objectStore(DB_STORE).put(proj);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    }

    async function deleteProject(id) {
      const db = await open();
      if (!db) {
        const list = Utils.lsGet('ai_dev_studio_v11_projects_fallback', []).filter((p) => p.id !== id);
        Utils.lsSet('ai_dev_studio_v11_projects_fallback', list);
        return;
      }
      return new Promise((resolve) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        tx.objectStore(DB_STORE).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    }

    return { getAllProjects, saveProject, deleteProject };
  })();

  /* =========================================================================
     4. CODE-LANGUAGE JSON NOTES ENGINE (Zero notes.txt)
     ========================================================================= */
  const StudioNotes = {
    createCompactNote({ id, kind, title, folder, status = 'pending', deps = [], exports = [], dom = [], state = [], rules = [], summary = '', sub = [] }) {
      return {
        id,
        k: kind,
        t: title,
        dir: folder,
        st: status,
        dep: deps,
        exp: exports,
        dom,
        stKeys: state,
        rules,
        sub,
        sum: summary.slice(0, 220),
        rev: 1,
        ts: Utils.nowIso()
      };
    },
    buildAreaOverview(kind, microProjects, vfs) {
      const matching = microProjects.filter((m) => m.kind === kind);
      return {
        area: kind,
        cnt: matching.length,
        done: matching.filter((m) => m.status === 'done').length,
        items: matching.map((m) => {
          const notePath = `${m.folder}/${m.id}.notes.json`;
          const note = Utils.safeJsonParse(vfs[notePath], {});
          return {
            id: m.id,
            st: m.status,
            dep: note.dep || m.deps || [],
            exp: note.exp || [],
            dom: note.dom || []
          };
        }),
        ts: Utils.nowIso()
      };
    },
    buildMasterOverview(project) {
      const mps = project.microProjects || [];
      return {
        pid: project.id,
        name: project.title,
        phase: project.phase,
        cpInt: project.checkpointInterval || 10,
        tot: mps.length,
        done: mps.filter((m) => m.status === 'done').length,
        byKind: mps.reduce((acc, m) => {
          acc[m.kind] = (acc[m.kind] || 0) + 1;
          return acc;
        }, {}),
        ts: Utils.nowIso()
      };
    },
    auditAllNotes(vfs) {
      const notePaths = Object.keys(vfs).filter((p) => p.endsWith('.notes.json') || p.endsWith('_overview.json') || p === 'projects/_master.json');
      let totalTokens = 0;
      const entries = notePaths.map((p) => {
        const tok = Utils.estimateTokens(vfs[p]);
        totalTokens += tok;
        return { path: p, tokens: tok, bytes: (vfs[p] || '').length };
      });
      return { count: notePaths.length, totalTokens, entries };
    }
  };

  /* =========================================================================
     5. DETERMINISTIC GRAPH ENGINE (7 Graphs in graphs/, AI & User Read-Only)
     ========================================================================= */
  const StudioGraphs = {
    GRAPH_NAMES: [
      'script-dependency',
      'html-dom-structure',
      'css-selector-cascade',
      'cross-project-impact',
      'checkpoint-coverage',
      'asset-and-contract',
      'lifecycle-and-split'
    ],

    rebuildAll(project) {
      const vfs = project.vfs || {};
      const mps = project.microProjects || [];

      const graphs = {
        'script-dependency': this._buildScriptDepGraph(mps, vfs),
        'html-dom-structure': this._buildHtmlDomGraph(mps, vfs),
        'css-selector-cascade': this._buildCssCascadeGraph(mps, vfs),
        'cross-project-impact': this._buildCrossImpactGraph(mps, vfs),
        'checkpoint-coverage': this._buildCheckpointGraph(mps, project.checkpointInterval || 10),
        'asset-and-contract': this._buildContractGraph(mps, vfs),
        'lifecycle-and-split': this._buildLifecycleGraph(mps)
      };

      for (const [name, g] of Object.entries(graphs)) {
        vfs[`graphs/${name}.graph.json`] = JSON.stringify(g, null, 2);
      }
      return graphs;
    },

    _buildScriptDepGraph(mps, vfs) {
      const nodes = [];
      const edges = [];
      const jsProjects = mps.filter((m) => m.kind === 'js');
      for (const mp of jsProjects) {
        const note = Utils.safeJsonParse(vfs[`${mp.folder}/${mp.id}.notes.json`], {});
        const code = vfs[`${mp.folder}/${mp.id}.js`] || '';
        const fnMatches = [...code.matchAll(/(?:function|const|let)\s+([a-zA-Z0-9_]+)\s*(?:\(|=\s*(?:\(|async))/g)].map((x) => x[1]);
        nodes.push({
          id: mp.id,
          label: mp.title,
          kind: 'js',
          status: mp.status,
          exports: [...new Set([...(note.exp || []), ...fnMatches])].slice(0, 12)
        });
        for (const dep of (mp.deps || note.dep || [])) {
          edges.push({ from: dep, to: mp.id, type: 'depends_on' });
        }
      }
      return { graph: 'script-dependency', readOnly: true, nodes, edges, updatedAt: Utils.nowIso() };
    },

    _buildHtmlDomGraph(mps, vfs) {
      const nodes = [];
      const edges = [];
      for (const mp of mps.filter((m) => m.kind === 'html')) {
        const html = vfs[`${mp.folder}/${mp.id}.html`] || '';
        const ids = [...html.matchAll(/id=["']([^"']+)["']/g)].map((x) => `#${x[1]}`);
        const classes = [...html.matchAll(/class=["']([^"']+)["']/g)].flatMap((x) => x[1].split(/\s+/).filter(Boolean).map((c) => `.${c}`));
        nodes.push({
          id: mp.id,
          label: mp.title,
          kind: 'html',
          status: mp.status,
          domIds: [...new Set(ids)].slice(0, 20),
          classes: [...new Set(classes)].slice(0, 20)
        });
        for (const dep of (mp.deps || [])) edges.push({ from: dep, to: mp.id, type: 'layout_parent' });
      }
      return { graph: 'html-dom-structure', readOnly: true, nodes, edges, updatedAt: Utils.nowIso() };
    },

    _buildCssCascadeGraph(mps, vfs) {
      const htmlIds = new Set();
      const htmlClasses = new Set();
      for (const mp of mps.filter((m) => m.kind === 'html')) {
        const html = vfs[`${mp.folder}/${mp.id}.html`] || '';
        for (const m of html.matchAll(/id=["']([^"']+)["']/g)) htmlIds.add(`#${m[1]}`);
        for (const m of html.matchAll(/class=["']([^"']+)["']/g)) m[1].split(/\s+/).forEach((c) => c && htmlClasses.add(`.${c}`));
      }

      const nodes = [];
      const edges = [];
      for (const mp of mps.filter((m) => m.kind === 'css')) {
        const css = vfs[`${mp.folder}/${mp.id}.css`] || '';
        const selectors = [...css.matchAll(/([.#a-zA-Z0-9_-]+)\s*\{/g)].map((x) => x[1]).slice(0, 20);
        const matchedDom = selectors.filter((s) => htmlIds.has(s) || htmlClasses.has(s));
        nodes.push({ id: mp.id, label: mp.title, kind: 'css', status: mp.status, selectors, matchedDom });
        for (const h of mps.filter((x) => x.kind === 'html')) {
          edges.push({ from: mp.id, to: h.id, type: 'styles' });
        }
      }
      return { graph: 'css-selector-cascade', readOnly: true, nodes, edges, updatedAt: Utils.nowIso() };
    },

    _buildCrossImpactGraph(mps, vfs) {
      const nodes = mps.map((m) => ({ id: m.id, label: m.title, kind: m.kind, status: m.status }));
      const edges = [];
      for (const mp of mps) {
        const note = Utils.safeJsonParse(vfs[`${mp.folder}/${mp.id}.notes.json`], {});
        const deps = new Set([...(mp.deps || []), ...(note.dep || [])]);
        for (const d of deps) {
          edges.push({ from: d, to: mp.id, type: 'impacts' });
        }
      }
      return { graph: 'cross-project-impact', readOnly: true, nodes, edges, updatedAt: Utils.nowIso() };
    },

    _buildCheckpointGraph(mps, interval) {
      const nodes = [];
      const edges = [];
      const checkpoints = mps.filter((m) => m.kind === 'checkpoint' || m.kind === 'review');
      const nonCp = mps.filter((m) => m.kind !== 'checkpoint' && m.kind !== 'review');
      for (const cp of checkpoints) {
        nodes.push({ id: cp.id, label: cp.title, kind: cp.kind, status: cp.status });
      }
      nonCp.forEach((m, idx) => {
        nodes.push({ id: m.id, label: m.title, kind: m.kind, status: m.status, bucket: Math.floor(idx / interval) + 1 });
        const targetCp = checkpoints[Math.floor(idx / interval)];
        if (targetCp) edges.push({ from: m.id, to: targetCp.id, type: 'audited_by' });
      });
      return { graph: 'checkpoint-coverage', readOnly: true, interval, nodes, edges, updatedAt: Utils.nowIso() };
    },

    _buildContractGraph(mps, vfs) {
      const nodes = [];
      const edges = [];
      for (const mp of mps) {
        const note = Utils.safeJsonParse(vfs[`${mp.folder}/${mp.id}.notes.json`], {});
        nodes.push({
          id: mp.id,
          label: mp.title,
          kind: mp.kind,
          dom: note.dom || [],
          stateKeys: note.stKeys || [],
          rules: note.rules || []
        });
        for (const d of (note.dep || [])) edges.push({ from: d, to: mp.id, type: 'contract' });
      }
      return { graph: 'asset-and-contract', readOnly: true, nodes, edges, updatedAt: Utils.nowIso() };
    },

    _buildLifecycleGraph(mps) {
      const nodes = mps.map((m) => ({
        id: m.id,
        label: m.title,
        kind: m.kind,
        phase: m.phase || 'build',
        parentId: m.parentId || null,
        status: m.status
      }));
      const edges = [];
      for (const m of mps) {
        if (m.parentId) edges.push({ from: m.parentId, to: m.id, type: 'sub_split' });
        for (const d of (m.deps || [])) edges.push({ from: d, to: m.id, type: 'sequence' });
      }
      return { graph: 'lifecycle-and-split', readOnly: true, nodes, edges, updatedAt: Utils.nowIso() };
    },

    getSliceForProject(project, mp) {
      const graphs = this.rebuildAll(project);
      const relevantNames = mp.kind === 'js'
        ? ['script-dependency', 'cross-project-impact', 'asset-and-contract']
        : mp.kind === 'css'
          ? ['css-selector-cascade', 'html-dom-structure', 'cross-project-impact']
          : mp.kind === 'html'
            ? ['html-dom-structure', 'asset-and-contract', 'cross-project-impact']
            : ['cross-project-impact', 'checkpoint-coverage', 'lifecycle-and-split'];

      const slice = {};
      for (const gName of relevantNames) {
        const g = graphs[gName];
        if (!g) continue;
        const relatedEdges = g.edges.filter((e) => e.from === mp.id || e.to === mp.id || (mp.deps || []).includes(e.from));
        const relatedIds = new Set([mp.id, ...(mp.deps || []), ...relatedEdges.flatMap((e) => [e.from, e.to])]);
        slice[gName] = {
          nodes: g.nodes.filter((n) => relatedIds.has(n.id)).slice(0, 14),
          edges: relatedEdges.slice(0, 20)
        };
      }
      return slice;
    }
  };

  /* =========================================================================
     6. DETERMINISTIC 3-FILE + PWA COMPILER
     ========================================================================= */
  const StudioCompiler = {
    compile(project) {
      const vfs = project.vfs || {};
      const mps = project.microProjects || [];

      const htmlParts = [];
      for (const mp of mps.filter((m) => m.kind === 'html')) {
        const frag = vfs[`${mp.folder}/${mp.id}.html`];
        if (frag) htmlParts.push(`<!-- [${mp.id}] ${mp.title} -->\n${frag.trim()}`);
      }

      const cssOrder = ['tokens', 'layout', 'components', 'utilities', 'responsive'];
      const cssParts = [];
      const cssMps = mps.filter((m) => m.kind === 'css').sort((a, b) => {
        const ia = cssOrder.indexOf(a.slot || 'components');
        const ib = cssOrder.indexOf(b.slot || 'components');
        return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
      });
      for (const mp of cssMps) {
        const frag = vfs[`${mp.folder}/${mp.id}.css`];
        if (frag) cssParts.push(`/* [${mp.id}] ${mp.title} */\n${frag.trim()}`);
      }

      // Topological sort of JS micro-projects
      const jsMps = mps.filter((m) => m.kind === 'js');
      const sortedJs = this._topoSort(jsMps);
      const jsParts = [];
      for (const mp of sortedJs) {
        const frag = vfs[`${mp.folder}/${mp.id}.js`];
        if (frag) jsParts.push(`/* [${mp.id}] ${mp.title} */\n${frag.trim()}`);
      }

      const appTitle = project.title || 'Compiled App';
      const compiledHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="theme-color" content="#0f172a" />
  <title>${Utils.escapeHtml(appTitle)}</title>
  <link rel="manifest" href="./manifest.json" />
  <link rel="stylesheet" href="./style.css" />
</head>
<body>
${htmlParts.length ? htmlParts.join('\n\n') : `<main id="appRoot"><h1>${Utils.escapeHtml(appTitle)}</h1><p>Compiled output ready.</p></main>`}
  <script src="./script.js"><\/script>
</body>
</html>`;

      const compiledCss = cssParts.length
        ? cssParts.join('\n\n')
        : `/* Default compiled stylesheet for ${appTitle} */\nbody { font-family: system-ui, sans-serif; margin: 0; padding: 24px; background: #0f172a; color: #f8fafc; }`;

      const compiledJs = `/* Deterministically Compiled by A.I Dev Studio v${APP_VERSION} */\n(() => {\n'use strict';\n${jsParts.join('\n\n')}\n})();`;

      const compiledManifest = JSON.stringify({
        name: appTitle,
        short_name: appTitle.slice(0, 16),
        start_url: './index.html',
        display: 'standalone',
        background_color: '#0f172a',
        theme_color: '#0f172a'
      }, null, 2);

      const compiledSw = `const CACHE='compiled-${Utils.slug(appTitle)}-v1';self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(['./','./index.html','./style.css','./script.js','./manifest.json'])).catch(()=>{}));self.skipWaiting();});self.addEventListener('fetch',e=>{if(e.request.method==='GET')e.respondWith(fetch(e.request).catch(()=>caches.match(e.request)));});`;

      vfs['dist/index.html'] = compiledHtml;
      vfs['dist/style.css'] = compiledCss;
      vfs['dist/script.js'] = compiledJs;
      vfs['dist/manifest.json'] = compiledManifest;
      vfs['dist/sw.js'] = compiledSw;

      return {
        files: {
          'index.html': compiledHtml,
          'style.css': compiledCss,
          'script.js': compiledJs,
          'manifest.json': compiledManifest,
          'sw.js': compiledSw
        },
        report: {
          appTitle,
          htmlFragments: htmlParts.length,
          cssFragments: cssParts.length,
          jsModulesOrder: sortedJs.map((m) => m.id),
          compiledAt: Utils.nowIso()
        }
      };
    },

    _topoSort(items) {
      const map = new Map(items.map((i) => [i.id, i]));
      const visited = new Set();
      const result = [];
      const visit = (item) => {
        if (!item || visited.has(item.id)) return;
        visited.add(item.id);
        for (const d of (item.deps || [])) {
          if (map.has(d)) visit(map.get(d));
        }
        result.push(item);
      };
      items.forEach(visit);
      return result;
    }
  };

  /* =========================================================================
     7. GEMINI MULTI-KEY ROUTER, EDITABLE 100K TPM GOVERNOR & MODEL DISCOVERY
     ========================================================================= */
  const StudioAI = (() => {
    const keyCooldowns = new Map();
    let tokenWindow = []; // { ts, tokens }
    let keyIndex = 0;

    function getSettings() {
      return Object.assign({
        apiKeys: [],
        tpmLimit: 100000,
        splitComplexityThreshold: 6,
        discoveredModels: []
      }, Utils.lsGet(SETTINGS_KEY, {}));
    }

    function saveSettings(patch) {
      const next = Object.assign(getSettings(), patch);
      Utils.lsSet(SETTINGS_KEY, next);
      return next;
    }

    function getRecentTokensUsed() {
      const cutoff = Date.now() - 60000;
      tokenWindow = tokenWindow.filter((e) => e.ts > cutoff);
      return tokenWindow.reduce((sum, e) => sum + e.tokens, 0);
    }

    async function enforceTpmBudget(estimatedInputTokens) {
      const limit = Math.max(10000, Number(getSettings().tpmLimit) || 100000);
      const used = getRecentTokensUsed();
      if (used + estimatedInputTokens > limit) {
        const waitMs = 2500;
        await new Promise((r) => setTimeout(r, waitMs));
      }
      tokenWindow.push({ ts: Date.now(), tokens: estimatedInputTokens });
    }

    function pickKey() {
      const keys = (getSettings().apiKeys || []).map((k) => k.trim()).filter(Boolean);
      if (!keys.length) return null;
      const now = Date.now();
      for (let i = 0; i < keys.length; i++) {
        const k = keys[(keyIndex + i) % keys.length];
        if ((keyCooldowns.get(k) || 0) <= now) {
          keyIndex = (keyIndex + i + 1) % keys.length;
          return k;
        }
      }
      return keys[0];
    }

    function classifyModel(name) {
      const n = String(name || '').toLowerCase();
      if (n.includes('image') || n.includes('imagen')) return 'image';
      if (n.includes('pro') || n.includes('thinking')) return 'pro';
      if (n.includes('lite')) return 'lite';
      return 'flash';
    }

    async function discoverModels() {
      const key = pickKey();
      if (!key) {
        throw new Error('No Gemini API key configured in Settings.');
      }
      const all = [];
      let pageToken = '';
      for (let page = 0; page < 5; page++) {
        const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}&pageSize=100${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
        const res = await fetch(url);
        if (!res.ok) throw new Error(`Model discovery failed (${res.status})`);
        const data = await res.json();
        for (const m of (data.models || [])) {
          const methods = m.supportedGenerationMethods || [];
          if (methods.includes('generateContent')) {
            const shortName = (m.name || '').replace(/^models\//, '');
            all.push({
              name: shortName,
              displayName: m.displayName || shortName,
              tier: classifyModel(shortName),
              inputTokenLimit: m.inputTokenLimit || 0,
              outputTokenLimit: m.outputTokenLimit || 0,
              latencyMs: null
            });
          }
        }
        if (!data.nextPageToken) break;
        pageToken = data.nextPageToken;
      }
      saveSettings({ discoveredModels: all });
      return all;
    }

    function routeModel(role = 'coder') {
      const models = getSettings().discoveredModels || [];
      if (!models.length) return 'gemini-2.5-flash';
      if (role === 'lead' || role === 'reviewer') {
        const pro = models.find((m) => m.tier === 'pro');
        if (pro) return pro.name;
      }
      if (role === 'researcher' || role === 'styler') {
        const flash = models.find((m) => m.tier === 'flash');
        if (flash) return flash.name;
      }
      return models[0].name;
    }

    async function callGemini({ role = 'coder', systemPrompt, userPrompt }) {
      const key = pickKey();
      if (!key) return null; // Caller falls back gracefully to deterministic local engine
      const estTokens = Utils.estimateTokens(systemPrompt) + Utils.estimateTokens(userPrompt);
      await enforceTpmBudget(estTokens);
      const model = routeModel(role);
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { temperature: 0.35 }
        })
      });
      if (res.status === 429) {
        keyCooldowns.set(key, Date.now() + 30000);
        throw new Error('Rate limited (429); rotated key into 30s cooldown.');
      }
      if (!res.ok) throw new Error(`Gemini error ${res.status}`);
      const data = await res.json();
      return data.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    }

    return { getSettings, saveSettings, getRecentTokensUsed, discoverModels, routeModel, callGemini };
  })();

  /* =========================================================================
     8. AI TEAM ORCHESTRATOR & 5-STARTER -> PROJECT-SETTER -> MICRO-PROJECT ENGINE
     ========================================================================= */
  const StudioEngine = {
    singleWriterLocked: false,

    createBeginningStarters(title, idea) {
      const slug = Utils.slug(title);
      return [
        {
          id: 'b1-vision-domain',
          kind: 'starter',
          phase: 'beginning',
          title: 'B1: Vision, Scope & Core Domain Architecture',
          folder: 'projects/starter/b1-vision-domain',
          deps: [],
          goal: `Research & lock down domain entities, user flows, edge cases, and core value for "${title}": ${idea}`
        },
        {
          id: 'b2-ux-skeleton',
          kind: 'starter',
          phase: 'beginning',
          title: 'B2: UX/UI Skeleton, Layout & Interaction System',
          folder: 'projects/starter/b2-ux-skeleton',
          deps: ['b1-vision-domain'],
          goal: `Define screens, high-contrast menus, dropdowns, 1-panel layout, and responsive component skeleton for "${title}".`
        },
        {
          id: 'b3-tech-topology',
          kind: 'starter',
          phase: 'beginning',
          title: 'B3: Technical Architecture, State & Module Topology',
          folder: 'projects/starter/b3-tech-topology',
          deps: ['b1-vision-domain', 'b2-ux-skeleton'],
          goal: `Lock down IndexedDB/state keys, event contracts, JS/CSS/HTML boundaries, and graph contracts for "${slug}".`
        },
        {
          id: 'b4-feature-blueprint',
          kind: 'starter',
          phase: 'beginning',
          title: 'B4: Feature Decomposition & Dependency Blueprint',
          folder: 'projects/starter/b4-feature-blueprint',
          deps: ['b2-ux-skeleton', 'b3-tech-topology'],
          goal: `Decompose "${title}" into discrete JS, CSS, HTML, JSON, Planning, Refinement, Improvement, and Review micro-projects.`
        },
        {
          id: 'b5-project-setter',
          kind: 'starter',
          phase: 'beginning',
          title: 'B5: Project-Setter & Master Blueprint Lock',
          folder: 'projects/starter/b5-project-setter',
          deps: ['b1-vision-domain', 'b2-ux-skeleton', 'b3-tech-topology', 'b4-feature-blueprint'],
          goal: `Lock down all individual micro-projects, create folder-per-project .notes.json files, area overviews, and seed deterministic graphs.`
        }
      ];
    },

    generateSetterMicroProjects(project) {
      const slug = Utils.slug(project.title);
      const list = [
        // HTML Projects
        { id: 'html-shell-layout', kind: 'html', slot: 'layout', title: 'HTML: App Shell & Header Navigation', folder: 'projects/html/html-shell-layout', deps: ['b5-project-setter'] },
        { id: 'html-main-workspace', kind: 'html', slot: 'main', title: `HTML: ${project.title} Core Workspace`, folder: 'projects/html/html-main-workspace', deps: ['html-shell-layout'] },
        // CSS Projects
        { id: 'css-design-tokens', kind: 'css', slot: 'tokens', title: 'CSS: Solid Theme Tokens & Contrast Rules', folder: 'projects/css/css-design-tokens', deps: ['b5-project-setter'] },
        { id: 'css-layout-components', kind: 'css', slot: 'components', title: 'CSS: Cards, Controls & Responsive Grid', folder: 'projects/css/css-layout-components', deps: ['css-design-tokens', 'html-main-workspace'] },
        // JS Projects
        { id: 'js-state-store', kind: 'js', title: 'JS: State Store & Persistence Engine', folder: 'projects/js/js-state-store', deps: ['b5-project-setter'] },
        { id: 'js-domain-logic', kind: 'js', title: `JS: ${project.title} Domain Logic & Actions`, folder: 'projects/js/js-domain-logic', deps: ['js-state-store'] },
        { id: 'js-ui-renderer', kind: 'js', title: 'JS: DOM Renderer & Event Wiring', folder: 'projects/js/js-ui-renderer', deps: ['js-domain-logic', 'html-main-workspace'] },
        // JSON / Plan / Refine / Improve / Review Projects
        { id: 'json-app-config', kind: 'json', title: `JSON: ${slug} Schema & Default Config`, folder: 'projects/json/json-app-config', deps: ['js-state-store'] },
        { id: 'refine-ux-polish', kind: 'refine', title: 'Refine: Accessibility, Contrast & Micro-Interactions', folder: 'projects/refine/refine-ux-polish', deps: ['css-layout-components', 'js-ui-renderer'] },
        { id: 'improve-perf-audit', kind: 'improve', title: 'Improve: Token, Memory & Edge-Case Optimization', folder: 'projects/improve/improve-perf-audit', deps: ['refine-ux-polish'] },
        { id: 'review-final-qa', kind: 'review', title: 'Review: End-to-End Contract & Build Verification', folder: 'projects/review/review-final-qa', deps: ['improve-perf-audit'] }
      ];
      return list.map((item) => ({
        ...item,
        phase: 'build',
        status: 'pending',
        cycleStage: 'idle',
        complexity: item.kind === 'js' ? 6 : 4,
        goal: `Full R&D&I cycle for ${item.title} in ${project.title}`
      }));
    },

    async withSingleWriterLock(fn) {
      while (this.singleWriterLocked) {
        await new Promise((r) => setTimeout(r, 40));
      }
      this.singleWriterLocked = true;
      UI.updateLockBadge(true);
      try {
        return await fn();
      } finally {
        this.singleWriterLocked = false;
        UI.updateLockBadge(false);
      }
    },

    async executeMicroProjectCycle(project, mp, onStage) {
      const stages = ['research', 'plan', 'build', 'improve', 'review'];
      const graphSlice = StudioGraphs.getSliceForProject(project, mp);

      // Stage 1: Research & Graph Slice
      onStage('research', `Reading deterministic graph slice (${Object.keys(graphSlice).join(', ')})...`);
      const researchPrompt = `Project: ${project.title}\nIdea: ${project.idea}\nMicro-Project: ${mp.id} (${mp.kind})\nGraphSlice: ${JSON.stringify(graphSlice).slice(0, 2400)}`;

      // Stage 2: Plan (Lead AI)
      onStage('plan', 'Lead AI locking contracts & parallel team tasks...');
      let aiPlan = null;
      try {
        aiPlan = await StudioAI.callGemini({
          role: 'lead',
          systemPrompt: 'You are Lead Architect. Output concise JSON contract: {"exp":[],"dom":[],"stKeys":[],"rules":[],"complexity":1-10,"summary":""}.',
          userPrompt: researchPrompt
        });
      } catch {}

      // Stage 3: Build (Parallel Team on SAME Micro-Project + Single-Writer Lock)
      onStage('build', 'AI Team executing in parallel on this micro-project...');
      const [codeResult, qaResult] = await Promise.all([
        StudioAI.callGemini({
          role: mp.kind === 'css' ? 'styler' : 'coder',
          systemPrompt: `Output clean, complete ${mp.kind.toUpperCase()} code for ${mp.id}. No placeholders.`,
          userPrompt: `${researchPrompt}\nPlan: ${aiPlan || mp.goal}`
        }).catch(() => null),
        StudioAI.callGemini({
          role: 'reviewer',
          systemPrompt: 'List up to 3 concise edge-case checks as JSON array of strings.',
          userPrompt: researchPrompt
        }).catch(() => null)
      ]);

      // Stage 4: Improve & Dynamic Sub-Split Check
      onStage('improve', 'Refining output & checking dynamic sub-split threshold...');
      const parsedPlan = Utils.safeJsonParse(aiPlan, {}) || {};
      const threshold = Number(StudioAI.getSettings().splitComplexityThreshold) || 6;
      const complexity = Number(parsedPlan.complexity) || mp.complexity || 4;

      // Stage 5: Review & Commit under Single-Writer Lock
      onStage('review', 'Committing code, compact .notes.json & rebuilding graphs...');
      await this.withSingleWriterLock(async () => {
        const vfs = project.vfs;
        const ext = mp.kind === 'js' ? 'js' : mp.kind === 'css' ? 'css' : mp.kind === 'html' ? 'html' : mp.kind === 'json' ? 'json' : 'md';
        const filePath = `${mp.folder}/${mp.id}.${ext}`;
        const generatedContent = codeResult || this._buildDeterministicFallbackArtifact(project, mp, ext);
        vfs[filePath] = generatedContent;

        const noteObj = StudioNotes.createCompactNote({
          id: mp.id,
          kind: mp.kind,
          title: mp.title,
          folder: mp.folder,
          status: 'done',
          deps: mp.deps || [],
          exports: parsedPlan.exp || [Utils.slug(mp.id)],
          dom: parsedPlan.dom || [],
          state: parsedPlan.stKeys || [],
          rules: Utils.safeJsonParse(qaResult, null) || parsedPlan.rules || ['validated-contract'],
          summary: parsedPlan.summary || mp.goal
        });
        vfs[`${mp.folder}/${mp.id}.notes.json`] = JSON.stringify(noteObj, null, 2);

        mp.status = 'done';
        mp.cycleStage = 'done';

        // If B5 Project-Setter just finished, expand all locked micro-projects!
        if (mp.id === 'b5-project-setter') {
          const alreadyHasBuild = project.microProjects.some((m) => m.phase === 'build');
          if (!alreadyHasBuild) {
            const generated = this.generateSetterMicroProjects(project);
            project.microProjects.push(...generated);
            project.phase = 'build';
            for (const gmp of generated) {
              vfs[`${gmp.folder}/${gmp.id}.notes.json`] = JSON.stringify(
                StudioNotes.createCompactNote({
                  id: gmp.id,
                  kind: gmp.kind,
                  title: gmp.title,
                  folder: gmp.folder,
                  status: 'pending',
                  deps: gmp.deps,
                  summary: gmp.goal
                }),
                null,
                2
              );
            }
          }
        }

        // Dynamic sub-split if complexity >= threshold and not already split
        if (mp.phase === 'build' && complexity >= threshold && !mp.didSplit && !mp.parentId && ['js', 'css', 'html'].includes(mp.kind)) {
          mp.didSplit = true;
          const subId = `${mp.id}-sub-core`;
          const subMp = {
            id: subId,
            kind: mp.kind,
            phase: 'build',
            parentId: mp.id,
            title: `${mp.title} (Sub-Module Split)`,
            folder: `${mp.folder}/sub`,
            deps: [mp.id],
            status: 'pending',
            complexity: Math.max(2, complexity - 3),
            goal: `Sub-split module extracted from ${mp.id} to reduce per-file complexity.`
          };
          const idx = project.microProjects.findIndex((x) => x.id === mp.id);
          project.microProjects.splice(idx + 1, 0, subMp);
        }

        // Auto-queue 10-project Dynamic Checkpoint
        const interval = Math.max(2, Number(project.checkpointInterval) || 10);
        const doneCount = project.microProjects.filter((m) => m.status === 'done' && m.kind !== 'checkpoint').length;
        const cpId = `checkpoint-at-${doneCount}`;
        if (doneCount > 0 && doneCount % interval === 0 && !project.microProjects.some((m) => m.id === cpId)) {
          project.microProjects.push({
            id: cpId,
            kind: 'checkpoint',
            phase: 'checkpoint',
            title: `Dynamic Checkpoint #${doneCount / interval} (${doneCount} projects)`,
            folder: `projects/checkpoint/${cpId}`,
            deps: [mp.id],
            status: 'pending',
            complexity: 4,
            goal: `Audit last ${interval} completed projects via checkpoint-coverage & cross-project-impact graphs.`
          });
        }

        // Update area overviews + master + all 7 deterministic graphs
        for (const k of ['js', 'css', 'html', 'json', 'starter', 'refine', 'improve', 'review', 'checkpoint']) {
          const ov = StudioNotes.buildAreaOverview(k, project.microProjects, vfs);
          if (ov.cnt > 0) vfs[`projects/${k}/_overview.json`] = JSON.stringify(ov, null, 2);
        }
        vfs['projects/_master.json'] = JSON.stringify(StudioNotes.buildMasterOverview(project), null, 2);
        StudioGraphs.rebuildAll(project);
        await StudioDB.saveProject(project);
      });
    },

    _buildDeterministicFallbackArtifact(project, mp, ext) {
      if (ext === 'html') {
        return `<section id="${Utils.slug(mp.id)}" class="studio-section">\n  <h2>${Utils.escapeHtml(project.title)} — ${Utils.escapeHtml(mp.title)}</h2>\n  <div id="${Utils.slug(mp.id)}Body" class="section-body"></div>\n</section>`;
      }
      if (ext === 'css') {
        return `/* ${mp.title} */\n#${Utils.slug(mp.id)}, .studio-section { padding: 16px; border-radius: 10px; background: #162035; color: #f1f5f9; margin-bottom: 12px; }`;
      }
      if (ext === 'js') {
        const fnName = `init_${Utils.slug(mp.id).replace(/-/g, '_')}`;
        return `function ${fnName}() {\n  const el = document.getElementById('${Utils.slug(mp.id)}Body');\n  if (el) el.textContent = '${mp.title.replace(/'/g, '')} active.';\n}\nif (typeof window !== 'undefined') window.addEventListener('DOMContentLoaded', ${fnName});`;
      }
      if (ext === 'json') {
        return JSON.stringify({ module: mp.id, app: project.title, version: APP_VERSION, status: 'ready' }, null, 2);
      }
      return `# ${mp.title}\n\n- Project: ${project.title}\n- Status: Completed full R&D&I cycle.\n- Goal: ${mp.goal || ''}\n`;
    }
  };

  /* =========================================================================
     9. PWA PERSISTENCE, LOCKSCREEN MEDIASESSION, NOTIFICATIONS & SELF-UPDATER
     ========================================================================= */
  const StudioPWA = {
    wakeLock: null,
    audioCtx: null,
    keepAliveActive: false,

    async registerSW() {
      if (!('serviceWorker' in navigator)) return null;
      try {
        const reg = await navigator.serviceWorker.register('./sw.js');
        navigator.serviceWorker.addEventListener('message', (ev) => {
          if (ev.data?.type === 'FOCUS_SCREEN' && ev.data.screen) {
            UI.switchScreen(ev.data.screen);
          }
        });
        return reg;
      } catch {
        return null;
      }
    },

    async enableKeepAliveAndPermissions() {
      if ('Notification' in window && Notification.permission === 'default') {
        await Notification.requestPermission().catch(() => {});
      }
      if ('wakeLock' in navigator && !this.wakeLock) {
        try { this.wakeLock = await navigator.wakeLock.request('screen'); } catch {}
      }
      try {
        if (!this.audioCtx) {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (AC) {
            this.audioCtx = new AC();
            const osc = this.audioCtx.createOscillator();
            const gain = this.audioCtx.createGain();
            gain.gain.value = 0.0001;
            osc.connect(gain);
            gain.connect(this.audioCtx.destination);
            osc.start();
          }
        }
      } catch {}
      this.updateLockscreenMetadata('A.I Dev Studio', 'Keep-Alive Active');
      this.keepAliveActive = true;
      const badge = document.getElementById('pwaStatusBadge');
      if (badge) badge.textContent = 'Keep-Alive: Active';
      UI.toast('Permissions & background keep-alive activated.', 'success');
    },

    updateLockscreenMetadata(title, artist) {
      if ('mediaSession' in navigator && typeof MediaMetadata !== 'undefined') {
        try {
          navigator.mediaSession.metadata = new MediaMetadata({
            title: title || 'A.I Dev Studio',
            artist: artist || 'Building Micro-Projects',
            album: `v${APP_VERSION}`
          });
        } catch {}
      }
    },

    async sendProgressNotification(title, body) {
      this.updateLockscreenMetadata(title, body);
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration().catch(() => null);
        if (reg && reg.active) {
          reg.active.postMessage({ type: 'PROGRESS_NOTIFICATION', title, body, silent: true });
          return;
        }
      }
      if ('Notification' in window && Notification.permission === 'granted') {
        try { new Notification(title, { body }); } catch {}
      }
    },

    async checkForUpdate() {
      if (!('serviceWorker' in navigator)) {
        UI.toast('Service Worker unavailable in this preview context.', 'warn');
        return;
      }
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg) {
        UI.toast('No Service Worker registered yet.', 'warn');
        return;
      }
      await reg.update();
      if (reg.waiting) {
        reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        UI.toast('New version activated — reloading...', 'success');
        setTimeout(() => location.reload(), 600);
      } else {
        UI.toast(`A.I Dev Studio v${APP_VERSION} is up to date.`, 'success');
      }
    }
  };

  /* =========================================================================
     10. UI CONTROLLER (Single-Panel Stage, Solid Menus, Dropdowns, Graph SVG)
     ========================================================================= */
  const UI = {
    projects: [],
    activeProjectId: null,
    activeScreen: 'projects',
    pipelineFilter: 'all',
    isRunning: false,
    stopRequested: false,

    getActiveProject() {
      return this.projects.find((p) => p.id === this.activeProjectId) || null;
    },

    toast(msg, kind = 'info') {
      const box = document.getElementById('toastContainer');
      if (!box) return;
      const el = document.createElement('div');
      el.className = `toast ${kind}`;
      el.textContent = msg;
      box.appendChild(el);
      setTimeout(() => el.remove(), 4200);
    },

    updateLockBadge(locked) {
      const el = document.getElementById('singleWriterLockBadge');
      if (el) el.textContent = locked ? 'Single-Writer Lock: Locked (Writing)' : 'Single-Writer Lock: Free';
    },

    switchScreen(screen) {
      this.activeScreen = screen;
      document.querySelectorAll('.studio-panel').forEach((panel) => {
        const match = panel.dataset.screen === screen;
        panel.hidden = !match;
        panel.classList.toggle('active', match);
      });
      document.querySelectorAll('#v9NavHubGrid .nav-hub-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.screen === screen);
      });
      this.closeNavHub();
      this.closeAllDropdowns();
      this.renderActiveScreen();
    },

    openNavHub() {
      const hub = document.getElementById('v9NavHub');
      const btn = document.getElementById('v9HamburgerBtn');
      if (hub) hub.hidden = false;
      if (btn) btn.setAttribute('aria-expanded', 'true');
    },

    closeNavHub() {
      const hub = document.getElementById('v9NavHub');
      const btn = document.getElementById('v9HamburgerBtn');
      if (hub) hub.hidden = true;
      if (btn) btn.setAttribute('aria-expanded', 'false');
    },

    closeAllDropdowns() {
      document.querySelectorAll('.dropdown-panel').forEach((p) => { p.hidden = true; });
      document.querySelectorAll('.dropdown-trigger').forEach((b) => b.setAttribute('aria-expanded', 'false'));
    },

    toggleDropdown(btnId, panelId) {
      const panel = document.getElementById(panelId);
      const btn = document.getElementById(btnId);
      if (!panel || !btn) return;
      const willOpen = panel.hidden;
      this.closeAllDropdowns();
      panel.hidden = !willOpen;
      btn.setAttribute('aria-expanded', String(willOpen));
    },

    renderAll() {
      this.renderHeader();
      this.renderActiveScreen();
    },

    renderHeader() {
      const proj = this.getActiveProject();
      const nameEl = document.getElementById('headerProjectName');
      const dotEl = document.getElementById('headerRunDot');
      const modelEl = document.getElementById('modelBadge');
      if (nameEl) nameEl.textContent = proj ? proj.title : 'No Project Selected';
      if (dotEl) dotEl.classList.toggle('running', this.isRunning);
      const s = StudioAI.getSettings();
      if (modelEl) modelEl.textContent = `${StudioAI.routeModel('lead')} • ${(Number(s.tpmLimit) / 1000).toFixed(0)}k TPM`;
    },

    renderActiveScreen() {
      if (this.activeScreen === 'projects') this.renderProjectHub();
      else if (this.activeScreen === 'pipeline') this.renderPipeline();
      else if (this.activeScreen === 'graphs') this.renderGraphViewer();
      else if (this.activeScreen === 'notes') this.renderNotesViewer();
      else if (this.activeScreen === 'files') this.renderVfsExplorer();
      else if (this.activeScreen === 'team') this.renderTeamPanel();
      else if (this.activeScreen === 'settings') this.renderSettingsPanel();
    },

    renderProjectHub() {
      const proj = this.getActiveProject();
      const mps = proj ? (proj.microProjects || []) : [];
      const done = mps.filter((m) => m.status === 'done').length;
      const audit = proj ? StudioNotes.auditAllNotes(proj.vfs || {}) : { count: 0, totalTokens: 0 };

      document.getElementById('hubPhaseBadge').textContent = `Phase: ${proj ? proj.phase : 'Idle'}`;
      document.getElementById('hubProgressBadge').textContent = `${done} / ${mps.length} Projects`;
      document.getElementById('kpiTotalProjects').textContent = String(mps.length);
      document.getElementById('kpiCompletedProjects').textContent = `${done} completed`;

      let graphNodes = 0;
      let graphEdges = 0;
      if (proj) {
        const g = Utils.safeJsonParse(proj.vfs?.['graphs/cross-project-impact.graph.json'], { nodes: [], edges: [] });
        graphNodes = (g.nodes || []).length;
        graphEdges = (g.edges || []).length;
      }
      document.getElementById('kpiGraphNodes').textContent = `${graphNodes} nodes • ${graphEdges} edges`;
      document.getElementById('kpiNotesCount').textContent = String(audit.count);
      document.getElementById('kpiNotesTokens').textContent = `${audit.totalTokens} est. tokens`;
      const interval = proj ? (proj.checkpointInterval || 10) : 10;
      const rem = interval - (done % interval);
      document.getElementById('kpiNextCheckpoint').textContent = String(rem);
      document.getElementById('kpiCheckpointStatus').textContent = `Auto every ${interval} projects`;

      document.getElementById('savedProjectsCount').textContent = `${this.projects.length} projects in IndexedDB`;
      const list = document.getElementById('savedProjectsList');
      list.innerHTML = '';
      if (!this.projects.length) {
        list.innerHTML = '<div class="muted-text">No saved projects yet. Enter your App Idea above and click "Initialize 5-Starter Project".</div>';
        return;
      }
      for (const p of this.projects) {
        const pDone = (p.microProjects || []).filter((m) => m.status === 'done').length;
        const card = document.createElement('div');
        card.className = `list-item-card${p.id === this.activeProjectId ? ' active-item' : ''}`;
        card.innerHTML = `
          <div class="list-item-main">
            <div class="list-item-title">${Utils.escapeHtml(p.title)}</div>
            <div class="list-item-meta">${pDone}/${(p.microProjects || []).length} micro-projects • Phase: ${Utils.escapeHtml(p.phase)}</div>
          </div>
          <div class="action-row">
            <button type="button" class="btn btn-secondary" data-select-proj="${p.id}">Open</button>
            <button type="button" class="btn btn-danger" data-delete-proj="${p.id}">Delete</button>
          </div>
        `;
        list.appendChild(card);
      }
    },

    renderPipeline() {
      const proj = this.getActiveProject();
      const list = document.getElementById('microProjectList');
      list.innerHTML = '';
      if (!proj) {
        list.innerHTML = '<div class="muted-text">Select or initialize a project in the Project Hub first.</div>';
        return;
      }
      const filtered = (proj.microProjects || []).filter((m) => {
        if (this.pipelineFilter === 'all') return true;
        if (this.pipelineFilter === 'pending') return m.status !== 'done';
        if (this.pipelineFilter === 'checkpoint') return m.kind === 'checkpoint' || m.kind === 'review';
        return m.kind === this.pipelineFilter;
      });
      for (const mp of filtered) {
        const card = document.createElement('div');
        card.className = `list-item-card${mp.status === 'done' ? ' active-item' : ''}`;
        card.innerHTML = `
          <div class="list-item-main">
            <div class="list-item-title">${Utils.escapeHtml(mp.title)}</div>
            <div class="list-item-meta">${mp.id} • ${mp.kind.toUpperCase()} • ${mp.folder} • Status: <strong>${mp.status}</strong></div>
          </div>
          <button type="button" class="btn btn-secondary" data-run-mp="${mp.id}">${mp.status === 'done' ? '↻ Re-Run Cycle' : '▶ Run Cycle'}</button>
        `;
        list.appendChild(card);
      }
    },

    renderGraphViewer() {
      const proj = this.getActiveProject();
      const sel = document.getElementById('graphSelector');
      const gKey = sel ? sel.value : 'script-dependency';
      const svg = document.getElementById('graphSvgCanvas');
      const inspector = document.getElementById('graphNodeInspector');
      const titleEl = document.getElementById('graphViewerTitle');
      const statsEl = document.getElementById('graphStatsPill');
      if (!proj) {
        svg.innerHTML = '';
        inspector.textContent = '// Select a project first';
        return;
      }
      const g = Utils.safeJsonParse(proj.vfs?.[`graphs/${gKey}.graph.json`], { nodes: [], edges: [] });
      const q = (document.getElementById('graphSearchInput')?.value || '').trim().toLowerCase();
      const nodes = (g.nodes || []).filter((n) => !q || n.id.toLowerCase().includes(q) || (n.label || '').toLowerCase().includes(q));
      const nodeSet = new Set(nodes.map((n) => n.id));
      const edges = (g.edges || []).filter((e) => nodeSet.has(e.from) && nodeSet.has(e.to));

      titleEl.textContent = `graphs/${gKey}.graph.json (Read-Only)`;
      statsEl.textContent = `${nodes.length} nodes • ${edges.length} edges`;

      const W = 960, H = 460, cx = W / 2, cy = H / 2, rx = 340, ry = 165;
      const pos = new Map();
      nodes.forEach((n, i) => {
        const ang = (i / Math.max(1, nodes.length)) * Math.PI * 2 - Math.PI / 2;
        pos.set(n.id, { x: cx + Math.cos(ang) * rx, y: cy + Math.sin(ang) * ry });
      });

      const edgeSvg = edges.map((e) => {
        const a = pos.get(e.from), b = pos.get(e.to);
        if (!a || !b) return '';
        return `<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" stroke="#3b82f6" stroke-opacity="0.45" stroke-width="1.6" />`;
      }).join('');

      const nodeSvg = nodes.map((n) => {
        const p = pos.get(n.id);
        const color = n.status === 'done' ? '#10b981' : '#f59e0b';
        return `<g data-graph-node="${Utils.escapeHtml(n.id)}">
          <circle class="graph-node-circle" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="13" fill="${color}" stroke="#0f172a" stroke-width="2" />
          <text class="graph-node-label" x="${p.x.toFixed(1)}" y="${(p.y + 26).toFixed(1)}" text-anchor="middle">${Utils.escapeHtml(n.id.slice(0, 18))}</text>
        </g>`;
      }).join('');

      svg.innerHTML = edgeSvg + nodeSvg;
      inspector.textContent = JSON.stringify({ graph: gKey, readOnly: true, nodesCount: nodes.length, edgesCount: edges.length }, null, 2);
    },

    renderNotesViewer() {
      const proj = this.getActiveProject();
      const sel = document.getElementById('notesFileSelector');
      const viewer = document.getElementById('notesJsonViewer');
      const titleEl = document.getElementById('selectedNotePath');
      const tokEl = document.getElementById('selectedNoteTokenBadge');
      if (!proj) {
        sel.innerHTML = '';
        viewer.textContent = '// Select a project first';
        return;
      }
      const notePaths = Object.keys(proj.vfs || {}).filter((p) => p.endsWith('.notes.json') || p.endsWith('_overview.json') || p === 'projects/_master.json').sort();
      const prev = sel.value;
      sel.innerHTML = notePaths.map((p) => `<option value="${Utils.escapeHtml(p)}">${Utils.escapeHtml(p)}</option>`).join('');
      if (prev && notePaths.includes(prev)) sel.value = prev;
      const activePath = sel.value || notePaths[0] || '';
      const content = activePath ? (proj.vfs[activePath] || '{}') : '{}';
      titleEl.textContent = activePath || 'No JSON notes yet';
      tokEl.textContent = `${Utils.estimateTokens(content)} tokens`;
      viewer.textContent = content;
    },

    renderVfsExplorer() {
      const proj = this.getActiveProject();
      const list = document.getElementById('vfsFileList');
      const countBadge = document.getElementById('vfsFileCountBadge');
      list.innerHTML = '';
      if (!proj) {
        countBadge.textContent = '0 files';
        return;
      }
      const q = (document.getElementById('vfsSearchInput')?.value || '').trim().toLowerCase();
      const paths = Object.keys(proj.vfs || {}).filter((p) => !q || p.toLowerCase().includes(q)).sort();
      countBadge.textContent = `${paths.length} files`;
      for (const p of paths) {
        const row = document.createElement('div');
        row.className = 'list-item-card';
        row.innerHTML = `
          <div class="list-item-main">
            <div class="list-item-title">${Utils.escapeHtml(p)}</div>
            <div class="list-item-meta">${(proj.vfs[p] || '').length} chars • ~${Utils.estimateTokens(proj.vfs[p])} tokens</div>
          </div>
          <button type="button" class="btn btn-secondary" data-open-vfs="${Utils.escapeHtml(p)}">Inspect</button>
        `;
        list.appendChild(row);
      }
    },

    renderTeamPanel() {
      const roles = [
        { name: 'Lead Architect', role: 'lead', desc: 'Plans contracts, dynamic sub-splits & checkpoint scope for the active micro-project.' },
        { name: 'Parallel Coder', role: 'coder', desc: 'Implements modular JS/HTML/JSON fragments within the active micro-project.' },
        { name: 'Style & Layout AI', role: 'styler', desc: 'Crafts CSS tokens, responsive grids & high-contrast solid surfaces.' },
        { name: 'QA & Graph Reviewer', role: 'reviewer', desc: 'Verifies edge cases & reads deterministic graph slices (Read-Only).' }
      ];
      const grid = document.getElementById('teamRolesGrid');
      grid.innerHTML = roles.map((r) => `
        <div class="role-card">
          <strong>${r.name}</strong>
          <span class="pill">Model: ${Utils.escapeHtml(StudioAI.routeModel(r.role))}</span>
          <span class="muted-text">${r.desc}</span>
        </div>
      `).join('');

      const models = StudioAI.getSettings().discoveredModels || [];
      document.getElementById('discoveredModelsCount').textContent = `${models.length} models`;
      const mList = document.getElementById('discoveredModelsList');
      if (!models.length) {
        mList.innerHTML = '<div class="muted-text">Click "Discover Available Models" with your API key saved to populate all Gemini models.</div>';
        return;
      }
      mList.innerHTML = models.map((m) => `
        <div class="list-item-card">
          <div class="list-item-main">
            <div class="list-item-title">${Utils.escapeHtml(m.name)}</div>
            <div class="list-item-meta">Tier: ${m.tier} • In: ${m.inputTokenLimit} • Out: ${m.outputTokenLimit}${m.latencyMs ? ` • ${m.latencyMs}ms` : ''}</div>
          </div>
        </div>
      `).join('');
    },

    renderSettingsPanel() {
      const s = StudioAI.getSettings();
      document.getElementById('apiKeysTextarea').value = (s.apiKeys || []).join('\n');
      document.getElementById('tpmLimitInput').value = String(s.tpmLimit || 100000);
      document.getElementById('splitComplexityThresholdInput').value = String(s.splitComplexityThreshold || 6);
      document.getElementById('tpmUsageMeter').textContent = `TPM Used: ${StudioAI.getRecentTokensUsed()} / ${s.tpmLimit || 100000}`;
    }
  };

  /* =========================================================================
     11. ACTIONS & EVENT WIRING
     ========================================================================= */
  async function initProjectFromHub() {
    const title = (document.getElementById('projectTitleInput').value || '').trim() || 'Untitled Studio App';
    const idea = (document.getElementById('projectIdeaInput').value || '').trim() || 'A modular, offline-capable web application.';
    const cpInt = Math.max(2, Number(document.getElementById('projectCheckpointIntervalInput').value) || 10);

    const starters = StudioEngine.createBeginningStarters(title, idea).map((s) => ({
      ...s,
      status: 'pending',
      cycleStage: 'idle',
      complexity: 4
    }));

    const proj = {
      id: Utils.uid('proj'),
      title,
      idea,
      phase: 'beginning',
      checkpointInterval: cpInt,
      createdAt: Utils.nowIso(),
      microProjects: starters,
      vfs: {}
    };

    for (const st of starters) {
      proj.vfs[`${st.folder}/${st.id}.notes.json`] = JSON.stringify(
        StudioNotes.createCompactNote({ id: st.id, kind: 'starter', title: st.title, folder: st.folder, deps: st.deps, summary: st.goal }),
        null,
        2
      );
    }
    proj.vfs['projects/_master.json'] = JSON.stringify(StudioNotes.buildMasterOverview(proj), null, 2);
    StudioGraphs.rebuildAll(proj);

    await StudioDB.saveProject(proj);
    UI.projects.unshift(proj);
    UI.activeProjectId = proj.id;
    Utils.lsSet(ACTIVE_PROJECT_KEY, proj.id);
    UI.renderAll();
    UI.toast(`Initialized "${title}" with 5 Beginning Starter Projects!`, 'success');
    UI.switchScreen('pipeline');
  }

  async function runSingleMicroProject(mpId = null) {
    const proj = UI.getActiveProject();
    if (!proj) { UI.toast('Select or create a project first.', 'warn'); return false; }
    const mp = mpId
      ? proj.microProjects.find((m) => m.id === mpId)
      : proj.microProjects.find((m) => m.status !== 'done');
    if (!mp) { UI.toast('All micro-projects are completed!', 'success'); return false; }

    UI.isRunning = true;
    UI.renderHeader();
    document.getElementById('activeCycleTitle').textContent = mp.title;
    const logEl = document.getElementById('pipelineLiveLog');

    await StudioEngine.executeMicroProjectCycle(proj, mp, (stage, msg) => {
      document.getElementById('activeCycleStageBadge').textContent = stage.toUpperCase();
      document.querySelectorAll('#activeCycleStages .cycle-chip').forEach((chip) => {
        chip.classList.toggle('active', chip.dataset.stage === stage);
      });
      if (logEl) logEl.textContent = `[${mp.id} :: ${stage}] ${msg}`;
      StudioPWA.updateLockscreenMetadata(proj.title, `${mp.title} (${stage})`);
    });

    document.querySelectorAll('#activeCycleStages .cycle-chip').forEach((chip) => {
      chip.classList.remove('active');
      chip.classList.add('done');
    });
    UI.isRunning = false;
    UI.renderAll();
    StudioPWA.sendProgressNotification(proj.title, `Completed ${mp.title}`);
    return true;
  }

  async function autoRunPipeline() {
    if (UI.isRunning) return;
    UI.stopRequested = false;
    while (!UI.stopRequested) {
      const ok = await runSingleMicroProject();
      if (!ok) break;
    }
    UI.stopRequested = false;
  }

  async function handleAction(action) {
    const proj = UI.getActiveProject();
    if (action === 'run-next') return runSingleMicroProject();
    if (action === 'auto-run') return autoRunPipeline();
    if (action === 'pause-run') { UI.stopRequested = true; UI.toast('Stopping after current micro-project...', 'warn'); return; }
    if (action === 'queue-checkpoint') {
      if (!proj) return UI.toast('No active project.', 'warn');
      const cpId = `checkpoint-manual-${Date.now().toString(36)}`;
      proj.microProjects.push({
        id: cpId, kind: 'checkpoint', phase: 'checkpoint',
        title: 'Manual Dynamic Checkpoint', folder: `projects/checkpoint/${cpId}`,
        deps: [], status: 'pending', complexity: 4,
        goal: 'Full cross-project graph & quality audit.'
      });
      StudioGraphs.rebuildAll(proj);
      await StudioDB.saveProject(proj);
      UI.renderAll();
      UI.toast('Checkpoint queued.', 'success');
      return;
    }
    if (action === 'rebuild-graphs') {
      if (!proj) return UI.toast('No active project.', 'warn');
      StudioGraphs.rebuildAll(proj);
      await StudioDB.saveProject(proj);
      UI.renderAll();
      UI.toast('All 7 deterministic graphs rebuilt.', 'success');
      return;
    }
    if (action === 'compile-3file') {
      if (!proj) return UI.toast('No active project.', 'warn');
      const compiled = StudioCompiler.compile(proj);
      await StudioDB.saveProject(proj);
      document.getElementById('compilerStatusBadge').textContent = 'Compiled Successfully';
      document.getElementById('compilerReportViewer').textContent = JSON.stringify(compiled.report, null, 2);
      UI.toast('Compiled index.html + style.css + script.js + manifest.json + sw.js', 'success');
      return;
    }
    if (action === 'download-folder-zip') {
      if (!proj) return UI.toast('No active project.', 'warn');
      const blob = StudioZip.createZipBlob(proj.vfs || {});
      StudioZip.triggerDownload(blob, `${Utils.slug(proj.title)}-full-folder.zip`);
      return;
    }
    if (action === 'download-compiled-zip') {
      if (!proj) return UI.toast('No active project.', 'warn');
      const compiled = StudioCompiler.compile(proj);
      const blob = StudioZip.createZipBlob(compiled.files);
      StudioZip.triggerDownload(blob, `${Utils.slug(proj.title)}-3file-pwa.zip`);
      return;
    }
    if (action === 'enable-pwa-perms') return StudioPWA.enableKeepAliveAndPermissions();
    if (action === 'discover-models') return UI.switchScreen('team');
    if (action === 'check-update') return StudioPWA.checkForUpdate();
    if (action === 'open-settings') return UI.switchScreen('settings');
  }

  function bindEvents() {
    document.getElementById('v9HamburgerBtn').addEventListener('click', () => UI.openNavHub());
    document.getElementById('v9NavHubCloseBtn').addEventListener('click', () => UI.closeNavHub());
    document.getElementById('v9NavHubGrid').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-screen]');
      if (btn) UI.switchScreen(btn.dataset.screen);
    });

    document.getElementById('headerQuickMenuBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      UI.toggleDropdown('headerQuickMenuBtn', 'headerQuickMenuPanel');
    });
    document.getElementById('headerSystemMenuBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      UI.toggleDropdown('headerSystemMenuBtn', 'headerSystemMenuPanel');
    });
    document.getElementById('pipelineFilterBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      UI.toggleDropdown('pipelineFilterBtn', 'pipelineFilterPanel');
    });

    document.addEventListener('click', (e) => {
      if (!e.target.closest('.dropdown-wrap')) UI.closeAllDropdowns();
      const actionBtn = e.target.closest('[data-action]');
      if (actionBtn) {
        UI.closeAllDropdowns();
        handleAction(actionBtn.dataset.action);
      }
      const filterBtn = e.target.closest('[data-filter]');
      if (filterBtn) {
        UI.pipelineFilter = filterBtn.dataset.filter;
        document.getElementById('pipelineFilterBtn').textContent = `Filter: ${filterBtn.textContent} ▾`;
        UI.closeAllDropdowns();
        UI.renderPipeline();
      }
      const selProj = e.target.closest('[data-select-proj]');
      if (selProj) {
        UI.activeProjectId = selProj.dataset.selectProj;
        Utils.lsSet(ACTIVE_PROJECT_KEY, UI.activeProjectId);
        UI.renderAll();
      }
      const delProj = e.target.closest('[data-delete-proj]');
      if (delProj) {
        const id = delProj.dataset.deleteProj;
        StudioDB.deleteProject(id).then(() => {
          UI.projects = UI.projects.filter((p) => p.id !== id);
          if (UI.activeProjectId === id) UI.activeProjectId = UI.projects[0]?.id || null;
          UI.renderAll();
        });
      }
      const runMp = e.target.closest('[data-run-mp]');
      if (runMp) runSingleMicroProject(runMp.dataset.runMp);
      const openVfs = e.target.closest('[data-open-vfs]');
      if (openVfs) {
        const proj = UI.getActiveProject();
        const p = openVfs.dataset.openVfs;
        const content = proj?.vfs?.[p] || '';
        document.getElementById('vfsPreviewTitle').textContent = p;
        document.getElementById('vfsPreviewSize').textContent = `${content.length} chars`;
        document.getElementById('vfsFileViewer').textContent = content;
      }
      const gNode = e.target.closest('[data-graph-node]');
      if (gNode) {
        const proj = UI.getActiveProject();
        const gKey = document.getElementById('graphSelector').value;
        const g = Utils.safeJsonParse(proj?.vfs?.[`graphs/${gKey}.graph.json`], { nodes: [], edges: [] });
        const nodeId = gNode.dataset.graphNode;
        const node = g.nodes.find((n) => n.id === nodeId);
        const related = g.edges.filter((e2) => e2.from === nodeId || e2.to === nodeId);
        document.getElementById('selectedGraphNodeLabel').textContent = `Node: ${nodeId}`;
        document.getElementById('graphNodeInspector').textContent = JSON.stringify({ node, edges: related }, null, 2);
      }
    });

    document.getElementById('createAndInitProjectBtn').addEventListener('click', initProjectFromHub);
    document.getElementById('newProjectModalBtn').addEventListener('click', () => {
      document.getElementById('projectTitleInput').value = '';
      document.getElementById('projectIdeaInput').value = '';
      document.getElementById('projectTitleInput').focus();
    });
    document.getElementById('jumpToPipelineBtn').addEventListener('click', () => UI.switchScreen('pipeline'));
    document.getElementById('runNextStepBtn').addEventListener('click', () => runSingleMicroProject());
    document.getElementById('autoRunPipelineBtn').addEventListener('click', autoRunPipeline);
    document.getElementById('stopPipelineBtn').addEventListener('click', () => handleAction('pause-run'));
    document.getElementById('queueCheckpointManualBtn').addEventListener('click', () => handleAction('queue-checkpoint'));
    document.getElementById('addCustomMicroProjectBtn').addEventListener('click', async () => {
      const proj = UI.getActiveProject();
      if (!proj) return UI.toast('Select a project first.', 'warn');
      const id = `js-custom-${Date.now().toString(36)}`;
      proj.microProjects.push({
        id, kind: 'js', phase: 'build', title: `JS: Custom Module (${id})`,
        folder: `projects/js/${id}`, deps: [], status: 'pending', complexity: 4,
        goal: 'Custom modular JavaScript feature.'
      });
      StudioGraphs.rebuildAll(proj);
      await StudioDB.saveProject(proj);
      UI.renderAll();
    });

    document.getElementById('improveIdeaBtn').addEventListener('click', async () => {
      const box = document.getElementById('projectIdeaInput');
      const text = box.value.trim();
      if (!text) return UI.toast('Enter an idea first.', 'warn');
      try {
        const res = await StudioAI.callGemini({
          role: 'lead',
          systemPrompt: 'Sharpen this app idea into clear core features, data model, and UI modules in 4 concise sentences.',
          userPrompt: text
        });
        if (res) box.value = res;
        else UI.toast('Add an API key in Settings to use AI idea refinement.', 'warn');
      } catch (err) { UI.toast(err.message, 'error'); }
    });

    document.getElementById('graphSelector').addEventListener('change', () => UI.renderGraphViewer());
    document.getElementById('graphSearchInput').addEventListener('input', () => UI.renderGraphViewer());
    document.getElementById('rebuildGraphsBtn').addEventListener('click', () => handleAction('rebuild-graphs'));

    document.getElementById('notesFileSelector').addEventListener('change', () => UI.renderNotesViewer());
    document.getElementById('auditNotesBtn').addEventListener('click', () => {
      const proj = UI.getActiveProject();
      if (!proj) return;
      const audit = StudioNotes.auditAllNotes(proj.vfs || {});
      UI.toast(`Notes Audit: ${audit.count} JSON files, ~${audit.totalTokens} total tokens.`, 'info');
    });

    document.getElementById('vfsSearchInput').addEventListener('input', () => UI.renderVfsExplorer());
    document.getElementById('downloadFullZipBtn').addEventListener('click', () => handleAction('download-folder-zip'));
    document.getElementById('runCompilerBtn').addEventListener('click', () => handleAction('compile-3file'));
    document.getElementById('downloadCompiledZipBtn').addEventListener('click', () => handleAction('download-compiled-zip'));

    document.getElementById('refreshPreviewBtn').addEventListener('click', () => {
      const proj = UI.getActiveProject();
      if (!proj) return UI.toast('Select a project first.', 'warn');
      const compiled = StudioCompiler.compile(proj);
      const doc = compiled.files['index.html']
        .replace('<link rel="stylesheet" href="./style.css" />', `<style>${compiled.files['style.css']}</style>`)
        .replace('<script src="./script.js"><\/script>', `<script>${compiled.files['script.js']}<\/script>`);
      document.getElementById('livePreviewFrame').srcdoc = doc;
    });

    document.getElementById('discoverModelsBtn').addEventListener('click', async () => {
      try {
        const models = await StudioAI.discoverModels();
        UI.renderTeamPanel();
        UI.toast(`Discovered ${models.length} Gemini models.`, 'success');
      } catch (err) { UI.toast(err.message, 'error'); }
    });

    document.getElementById('benchmarkModelsBtn').addEventListener('click', async () => {
      const models = StudioAI.getSettings().discoveredModels || [];
      if (!models.length) return UI.toast('Discover models first.', 'warn');
      const t0 = performance.now();
      try {
        await StudioAI.callGemini({ role: 'coder', systemPrompt: 'Reply OK.', userPrompt: 'OK' });
        models[0].latencyMs = Math.round(performance.now() - t0);
        StudioAI.saveSettings({ discoveredModels: models });
        UI.renderTeamPanel();
        UI.toast(`Benchmark complete: ${models[0].latencyMs}ms`, 'success');
      } catch (err) { UI.toast(err.message, 'error'); }
    });

    document.getElementById('saveSettingsBtn').addEventListener('click', () => {
      const apiKeys = document.getElementById('apiKeysTextarea').value.split('\n').map((s) => s.trim()).filter(Boolean);
      const tpmLimit = Math.max(10000, Number(document.getElementById('tpmLimitInput').value) || 100000);
      const splitComplexityThreshold = Math.max(2, Number(document.getElementById('splitComplexityThresholdInput').value) || 6);
      StudioAI.saveSettings({ apiKeys, tpmLimit, splitComplexityThreshold });
      UI.renderHeader();
      UI.renderSettingsPanel();
      UI.toast('Settings & TPM Governor saved.', 'success');
    });

    document.getElementById('grantPwaPermsBtn').addEventListener('click', () => StudioPWA.enableKeepAliveAndPermissions());
    document.getElementById('testNotificationBtn').addEventListener('click', () => StudioPWA.sendProgressNotification('A.I Dev Studio', 'Persistent lockscreen & notification test active.'));
    document.getElementById('selfUpdateCheckBtn').addEventListener('click', () => StudioPWA.checkForUpdate());
    document.getElementById('runDiagnosticsBtn').addEventListener('click', () => {
      const proj = UI.getActiveProject();
      const notesTxtCount = proj ? Object.keys(proj.vfs || {}).filter((p) => p.endsWith('notes.txt')).length : 0;
      document.getElementById('diagnosticsOutput').textContent = JSON.stringify({
        appVersion: APP_VERSION,
        activeProject: proj ? proj.title : null,
        notesTxtCount,
        graphsPresent: proj ? StudioGraphs.GRAPH_NAMES.filter((g) => Boolean(proj.vfs?.[`graphs/${g}.graph.json`])).length : 0,
        tpmLimit: StudioAI.getSettings().tpmLimit
      }, null, 2);
    });

    document.getElementById('importProjectZipBtn').addEventListener('click', () => document.getElementById('importProjectZipInput').click());
    document.getElementById('importProjectZipInput').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const buf = await file.arrayBuffer();
      const files = await StudioZip.readZipFile(buf);
      const master = Utils.safeJsonParse(files['projects/_master.json'], {});
      const proj = {
        id: Utils.uid('proj'),
        title: master.name || file.name.replace(/\.zip$/i, ''),
        idea: 'Imported folder project',
        phase: master.phase || 'build',
        checkpointInterval: master.cpInt || 10,
        createdAt: Utils.nowIso(),
        microProjects: [],
        vfs: files
      };
      StudioGraphs.rebuildAll(proj);
      await StudioDB.saveProject(proj);
      UI.projects.unshift(proj);
      UI.activeProjectId = proj.id;
      UI.renderAll();
      UI.toast(`Imported ${Object.keys(files).length} files.`, 'success');
    });
  }

  /* =========================================================================
     12. BOOTSTRAP
     ========================================================================= */
  window.addEventListener('DOMContentLoaded', async () => {
    bindEvents();
    StudioPWA.registerSW();
    UI.projects = await StudioDB.getAllProjects();
    const savedId = Utils.lsGet(ACTIVE_PROJECT_KEY, null);
    UI.activeProjectId = UI.projects.find((p) => p.id === savedId)?.id || UI.projects[0]?.id || null;
    UI.switchScreen('projects');
    UI.renderAll();
  });
})();
