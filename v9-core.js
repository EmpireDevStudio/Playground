// =========================================================================
// v9-core.js — 50-POINT WEB APP STUDIO v9.0 — DYNAMIC MULTI-FILE ARCHITECTURE
// Part 1 of the v9 engine: utilities, Virtual File System, ZIP writer with a
// pure-JS ZIP reader/inflater, IndexedDB multi-project library with v8.2.2
// migration, the full dynamic step catalog (5 Beginning + 20-step R&D/Build
// module model + 5 Finale) and the Dynamic Step Queue Engine.
//
// This file is DOM-free (runs in Node for self-tests) except where a HAS_DOM
// guard is present. v8.2.2 capabilities are never replaced here — script.js
// remains fully intact and v9 layers on top of it.
// =========================================================================

(function (global) {
  'use strict';

  const V9 = typeof global.V9 === 'object' && global.V9 ? global.V9 : {};
  V9.version = '10.1.1';
  V9.versionName = 'A.I Dev Studio — Multi-Model Dynamic Engine';
  global.V9 = V9;
  const HAS_DOM = typeof document !== 'undefined';

  // ------------------------------------------------------------------ utils
  const U = V9.u = {
    normPath(p) {
      const parts = String(p == null ? '' : p).replace(/\\/g, '/').split('/');
      const out = [];
      for (const seg of parts) {
        if (!seg || seg === '.') continue;
        if (seg === '..') { out.pop(); continue; }
        out.push(seg);
      }
      return out.join('/');
    },
    basename(p) { const n = U.normPath(p); return n.slice(n.lastIndexOf('/') + 1); },
    dirname(p) { const n = U.normPath(p); const i = n.lastIndexOf('/'); return i === -1 ? '' : n.slice(0, i); },
    ext(p) { const b = U.basename(p); const i = b.lastIndexOf('.'); return i === -1 ? '' : b.slice(i + 1).toLowerCase(); },
    stem(p) { const b = U.basename(p); const i = b.lastIndexOf('.'); return i === -1 ? b : b.slice(0, i); },
    uid(prefix) { return (prefix || 'id') + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); },
    clamp(n, a, b) { return Math.min(b, Math.max(a, n)); },
    fmtBytes(n) {
      n = Number(n) || 0;
      if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
      if (n >= 1024) return (n / 1024).toFixed(1) + ' KB';
      return n + ' B';
    },
    fmtInt(n) { return Number(n || 0).toLocaleString('en-US'); },
    nowIso() { return new Date().toISOString(); },
    debounce(fn, ms) {
      let t = null;
      return function (...args) {
        if (t) clearTimeout(t);
        t = setTimeout(() => { t = null; fn.apply(this, args); }, ms);
      };
    },
    escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); },
    words(str) { return String(str || '').match(/[A-Za-z_$][\w$]*/g) || []; },
    sanitizeFolder(label) {
      return String(label || 'project').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'project';
    }
  };

  // ------------------------------------------------------------------- VFS
  const TEXT_EXTS = new Set(['html', 'htm', 'css', 'js', 'mjs', 'jsx', 'json', 'txt', 'md', 'webmanifest', 'svg', 'csv', 'map', 'xml']);
  const MIME_BY_EXT = {
    html: 'text/html', htm: 'text/html', css: 'text/css', js: 'application/javascript',
    mjs: 'application/javascript', jsx: 'application/javascript', json: 'application/json',
    txt: 'text/plain', md: 'text/markdown', webmanifest: 'application/manifest+json',
    svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
    webp: 'image/webp', gif: 'image/gif', ico: 'image/x-icon', woff2: 'font/woff2',
    woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf', mp3: 'audio/mpeg', wav: 'audio/wav',
    ogg: 'audio/ogg', mp4: 'video/mp4', webm: 'video/webm', csv: 'text/csv', map: 'application/json'
  };

  const VFS = V9.vfs = {
    isTextPath(path) {
      const e = U.ext(path);
      if (e === 'svg') return true; // svg kept as editable text
      return TEXT_EXTS.has(e);
    },
    mimeFor(path) {
      const e = U.ext(path);
      if (e === 'svg') return 'image/svg+xml';
      return MIME_BY_EXT[e] || (VFS.isTextPath(path) ? 'text/plain' : 'application/octet-stream');
    },
    create() { return { files: Object.create(null) }; },
    clone(vfs) {
      const out = VFS.create();
      for (const p of Object.keys(vfs.files)) {
        const f = vfs.files[p];
        out.files[p] = Object.assign({}, f);
      }
      return out;
    },
    setFile(vfs, path, content, meta) {
      const p = U.normPath(path);
      if (!p) return null;
      const existing = vfs.files[p];
      vfs.files[p] = Object.assign({}, existing || {}, meta || {}, {
        path: p,
        kind: 'text',
        content: String(content == null ? '' : content),
        updatedAt: U.nowIso()
      });
      return vfs.files[p];
    },
    setBinary(vfs, path, dataUrl, meta) {
      const p = U.normPath(path);
      if (!p) return null;
      vfs.files[p] = Object.assign({}, vfs.files[p] || {}, meta || {}, {
        path: p,
        kind: 'binary',
        dataUrl: String(dataUrl || ''),
        mime: (meta && meta.mime) || VFS.mimeFor(p),
        updatedAt: U.nowIso()
      });
      return vfs.files[p];
    },
    getFile(vfs, path) { return vfs.files[U.normPath(path)] || null; },
    readFile(vfs, path) {
      const f = VFS.getFile(vfs, path);
      if (!f) return null;
      return f.kind === 'binary' ? f.dataUrl : f.content;
    },
    hasFile(vfs, path) { return Boolean(vfs.files[U.normPath(path)]); },
    removeFile(vfs, path) { const p = U.normPath(path); const had = Boolean(vfs.files[p]); delete vfs.files[p]; return had; },
    renameFile(vfs, from, to) {
      const f = VFS.getFile(vfs, from);
      if (!f) return false;
      delete vfs.files[U.normPath(from)];
      if (f.kind === 'binary') VFS.setBinary(vfs, to, f.dataUrl, { mime: f.mime });
      else VFS.setFile(vfs, to, f.content);
      return true;
    },
    listPaths(vfs) { return Object.keys(vfs.files).sort(); },
    count(vfs) { return Object.keys(vfs.files).length; },
    size(vfs) {
      let n = 0;
      for (const p of Object.keys(vfs.files)) {
        const f = vfs.files[p];
        if (f.kind === 'binary') {
          const b64 = String(f.dataUrl || '').split(',')[1] || '';
          n += Math.floor(b64.length * 0.75);
        } else {
          n += new TextEncoder().encode(String(f.content || '')).length;
        }
      }
      return n;
    },
    tree(vfs) {
      const root = { name: '', dirs: Object.create(null), files: [] };
      for (const p of VFS.listPaths(vfs)) {
        const segs = p.split('/');
        let node = root;
        for (let i = 0; i < segs.length - 1; i++) {
          const s = segs[i];
          if (!node.dirs[s]) node.dirs[s] = { name: s, dirs: Object.create(null), files: [] };
          node = node.dirs[s];
        }
        node.files.push(vfs.files[p]);
      }
      return root;
    },
    // Keep the four classic core files present (v8 contract) with AI Notice Boards.
    ensureCore(vfs, projectName) {
      const name = projectName || 'Generated App';
      if (!VFS.hasFile(vfs, 'notes.txt')) {
        VFS.setFile(vfs, 'notes.txt',
`# notes.txt — ${name}
Shared engineering ledger. Every dynamic pipeline step appends its output here.
`);
      }
      if (!VFS.hasFile(vfs, 'index.html')) {
        VFS.setFile(vfs, 'index.html',
`<!-- === AI NOTICE BOARD ===
Project: ${name}
File:    index.html (entry document)
Status:  STUB — will be authored by the Build cycles
Loads:   ./style.css then ./scripts/*.js via classic <script defer> order
==================================== -->
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${name}</title>
  <link rel="stylesheet" href="./style.css" />
</head>
<body>
  <div id="app"></div>
  <script defer src="./script.js"></script>
</body>
</html>
`);
      }
      if (!VFS.hasFile(vfs, 'style.css')) {
        VFS.setFile(vfs, 'style.css',
`/* === AI NOTICE BOARD ===
Project: ${name}
File:    style.css (core stylesheet)
Status:  STUB — tokens & components arrive from the Build cycles
==================================== */
`);
      }
      if (!VFS.hasFile(vfs, 'script.js')) {
        VFS.setFile(vfs, 'script.js',
`// === AI NOTICE BOARD ===
// Project: ${name}
// File:    script.js (core script — classic script, file:// friendly)
// Status:  STUB — modules attach via window.APP namespace
// ====================================
`);
      }
      return vfs;
    },
    fromLegacy(legacy) {
      const vfs = VFS.create();
      legacy = legacy || {};
      if (legacy.notes) VFS.setFile(vfs, 'notes.txt', legacy.notes);
      if (legacy.html) VFS.setFile(vfs, 'index.html', legacy.html);
      if (legacy.css) VFS.setFile(vfs, 'style.css', legacy.css);
      if (legacy.js) VFS.setFile(vfs, 'script.js', legacy.js);
      if (legacy.vfs && legacy.vfs.files) {
        for (const p of Object.keys(legacy.vfs.files)) {
          const f = legacy.vfs.files[p];
          if (!vfs.files[p]) vfs.files[p] = Object.assign({}, f);
        }
      }
      return vfs;
    },
    legacyOf(vfs) {
      const g = (p) => {
        const f = VFS.getFile(vfs, p);
        return f && f.kind === 'text' ? f.content : '';
      };
      return {
        notes: g('notes.txt'),
        html: g('index.html'),
        css: g('style.css'),
        js: g('script.js')
      };
    },
    // Mirror the classic core files back onto the legacy fields (two-way bridge).
    syncLegacy(vfs, target) {
      const l = VFS.legacyOf(vfs);
      target.notesText = l.notes;
      target.htmlCode = l.html;
      target.cssCode = l.css;
      target.jsCode = l.js;
      return target;
    }
  };

  // ------------------------------------------------- ZIP writer (binary OK)
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let j = 0; j < 8; j++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  const ZIP = V9.zip = {
    crc32,
    blobFromEntries(entries) {
      const enc = new TextEncoder();
      const now = new Date();
      const dosTime = ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | ((now.getSeconds() >> 1) & 0x1f);
      const dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) | (((now.getMonth() + 1) & 0x0f) << 5) | (now.getDate() & 0x1f);
      const localParts = [];
      const centralParts = [];
      let offset = 0;

      entries.forEach((entry) => {
        const nameBytes = enc.encode(entry.name);
        const dataBytes = typeof entry.content === 'string'
          ? enc.encode(entry.content)
          : (entry.content instanceof Uint8Array ? entry.content : new Uint8Array(0));
        const crc = crc32(dataBytes);

        const lh = new Uint8Array(30 + nameBytes.length);
        const lv = new DataView(lh.buffer);
        lv.setUint32(0, 0x04034b50, true);
        lv.setUint16(4, 20, true);
        lv.setUint16(6, 0x0800, true);   // UTF-8 names
        lv.setUint16(8, 0, true);        // STORE
        lv.setUint16(10, dosTime, true);
        lv.setUint16(12, dosDate, true);
        lv.setUint32(14, crc, true);
        lv.setUint32(18, dataBytes.length, true);
        lv.setUint32(22, dataBytes.length, true);
        lv.setUint16(26, nameBytes.length, true);
        lv.setUint16(28, 0, true);
        lh.set(nameBytes, 30);
        localParts.push(lh, dataBytes);

        const ch = new Uint8Array(46 + nameBytes.length);
        const cv = new DataView(ch.buffer);
        cv.setUint32(0, 0x02014b50, true);
        cv.setUint16(4, 20, true);
        cv.setUint16(6, 20, true);
        cv.setUint16(8, 0x0800, true);
        cv.setUint16(10, 0, true);
        cv.setUint16(12, dosTime, true);
        cv.setUint16(14, dosDate, true);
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
        ch.set(nameBytes, 46);
        centralParts.push(ch);
        offset += lh.length + dataBytes.length;
      });

      const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
      const end = new Uint8Array(22);
      const ev = new DataView(end.buffer);
      ev.setUint32(0, 0x06054b50, true);
      ev.setUint16(8, entries.length, true);
      ev.setUint16(10, entries.length, true);
      ev.setUint32(12, centralSize, true);
      ev.setUint32(16, offset, true);

      return new Blob([...localParts, ...centralParts, end], { type: 'application/zip' });
    },
    entriesFromVfs(vfs, prefix) {
      const enc = new TextEncoder();
      const entries = [];
      for (const p of VFS.listPaths(vfs)) {
        const f = vfs.files[p];
        if (f.kind === 'binary') {
          const b64 = String(f.dataUrl || '').split(',')[1] || '';
          const bin = atob(b64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          entries.push({ name: (prefix || '') + p, content: bytes });
        } else {
          entries.push({ name: (prefix || '') + p, content: f.content });
        }
      }
      return entries;
    }
  };

  // ------------------------------------------------- ZIP reader + inflate
  // Minimal, correct raw-DEFLATE decoder (RFC 1951) — fixed + dynamic blocks.
  class BitReader {
    constructor(bytes) { this.b = bytes; this.p = 0; this.bit = 0; }
    bitBuf() { return (this.p < this.b.length) ? this.b[this.p] : 0; }
    readBit() {
      const v = (this.b[this.p] >> this.bit) & 1;
      this.bit++;
      if (this.bit === 8) { this.bit = 0; this.p++; }
      return v;
    }
    readBits(n) {
      let v = 0;
      for (let i = 0; i < n; i++) v |= this.readBit() << i;
      return v;
    }
    align() { if (this.bit !== 0) { this.bit = 0; this.p++; } }
  }

  function buildHuffman(lengths) {
    const max = 16;
    const blCount = new Array(max).fill(0);
    for (const l of lengths) if (l > 0) blCount[l]++;
    let code = 0;
    const nextCode = new Array(max).fill(0);
    for (let bits = 1; bits < max; bits++) {
      code = (code + blCount[bits - 1]) << 1;
      nextCode[bits] = code;
    }
    const codes = new Array(lengths.length).fill(0);
    for (let n = 0; n < lengths.length; n++) {
      const len = lengths[n];
      if (len > 0) { codes[n] = nextCode[len]++; }
    }
    return { codes, lengths };
  }

  // Fast table-driven decode (kept simple: canonical walk, adequate for config/asset zips)
  function makeDecoder(huff) {
    const lengths = huff.lengths;
    return function decode(br) {
      let code = 0;
      for (let len = 1; len <= 15; len++) {
        code = (code << 1) | br.readBit();
        for (let n = 0; n < lengths.length; n++) {
          if (lengths[n] === len) {
            // compare against canonical code rebuilt incrementally
            if (huff.codes[n] === code) return n;
          }
        }
      }
      return -1;
    };
  }

  const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  const CLEN_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

  function inflateRaw(bytes) {
    const out = [];
    let outPos = 0;
    const br = new BitReader(bytes);
    let fixedLit = null, fixedDist = null;

    function getFixed() {
      if (fixedLit) return;
      const litLens = new Array(288).fill(8);
      for (let i = 144; i < 256; i++) litLens[i] = 9;
      for (let i = 256; i < 280; i++) litLens[i] = 7;
      fixedLit = buildHuffman(litLens);
      fixedDist = buildHuffman(new Array(30).fill(5));
    }

    function inflateBlock(litHuff, distHuff) {
      const litDec = makeDecoder(litHuff);
      const distDec = makeDecoder(distHuff);
      for (;;) {
        const sym = litDec(br);
        if (sym < 0) throw new Error('inflate: bad literal code');
        if (sym < 256) {
          out.push(sym);
        } else if (sym === 256) {
          return;
        } else {
          const li = sym - 257;
          if (li >= LENGTH_BASE.length) throw new Error('inflate: bad length symbol');
          const length = LENGTH_BASE[li] + (LENGTH_EXTRA[li] ? br.readBits(LENGTH_EXTRA[li]) : 0);
          const dsym = distDec(br);
          if (dsym < 0 || dsym >= DIST_BASE.length) throw new Error('inflate: bad distance symbol');
          const dist = DIST_BASE[dsym] + (DIST_EXTRA[dsym] ? br.readBits(DIST_EXTRA[dsym]) : 0);
          let start = out.length - dist;
          if (start < 0) throw new Error('inflate: distance too far back');
          for (let i = 0; i < length; i++) out.push(out[start + i]);
        }
      }
    }

    for (;;) {
      const finalBlock = br.readBit();
      const type = br.readBits(2);
      if (type === 0) {
        br.align();
        const len = br.b[br.p] | (br.b[br.p + 1] << 8);
        const nlen = br.b[br.p + 2] | (br.b[br.p + 3] << 8);
        if ((len ^ 0xffff) !== nlen) throw new Error('inflate: stored block length mismatch');
        br.p += 4;
        for (let i = 0; i < len; i++) out.push(br.b[br.p + i]);
        br.p += len;
      } else if (type === 1) {
        getFixed();
        inflateBlock(fixedLit, fixedDist);
      } else if (type === 2) {
        const hlit = br.readBits(5) + 257;
        const hdist = br.readBits(5) + 1;
        const hclen = br.readBits(4) + 4;
        const clenLens = new Array(19).fill(0);
        for (let i = 0; i < hclen; i++) clenLens[CLEN_ORDER[i]] = br.readBits(3);
        const clenHuff = buildHuffman(clenLens);
        const clenDec = makeDecoder(clenHuff);
        const lens = [];
        let prev = 0;
        let total = hlit + hdist;
        while (lens.length < total) {
          const sym = clenDec(br);
          if (sym < 0) throw new Error('inflate: bad code-length symbol');
          if (sym < 16) { prev = sym; lens.push(sym); }
          else if (sym === 16) { const rep = 3 + br.readBits(2); for (let i = 0; i < rep && lens.length < total; i++) lens.push(prev); }
          else if (sym === 17) { const rep = 3 + br.readBits(3); for (let i = 0; i < rep && lens.length < total; i++) lens.push(0); prev = 0; }
          else { const rep = 11 + br.readBits(7); for (let i = 0; i < rep && lens.length < total; i++) lens.push(0); prev = 0; }
        }
        const litHuff = buildHuffman(lens.slice(0, hlit));
        const distHuff = buildHuffman(lens.slice(hlit));
        inflateBlock(litHuff, distHuff);
      } else {
        throw new Error('inflate: invalid block type');
      }
      if (finalBlock) break;
    }
    return new Uint8Array(out);
  }

  const ZIP_READ = V9.zipRead = {
    inflateRaw,
    text(bytes) { return new TextDecoder('utf-8').decode(bytes); },
    async fromBlob(blob) {
      const ab = typeof blob.arrayBuffer === 'function' ? await blob.arrayBuffer() : (blob.p ? (() => { const parts = (blob.p || []).map(x => x instanceof Uint8Array ? x : new TextEncoder().encode(String(x))); const total = parts.reduce((a, b) => a + b.byteLength, 0); const out = new Uint8Array(total); let off = 0; parts.forEach(p => { out.set(p, off); off += p.byteLength; }); return out.buffer; })() : await new Response(blob).arrayBuffer());
      const buf = new Uint8Array(ab);
      return ZIP_READ.fromBytes(buf);
    },
    fromBytes(buf) {
      // locate EOCD
      let eocd = -1;
      for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65536); i--) {
        if (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 0x05 && buf[i + 3] === 0x06) { eocd = i; break; }
      }
      if (eocd === -1) throw new Error('zip: end of central directory not found');
      const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      const entryCount = dv.getUint16(eocd + 10, true);
      let ptr = dv.getUint32(eocd + 16, true);
      const entries = [];
      const utf8 = new TextDecoder('utf-8');
      for (let e = 0; e < entryCount; e++) {
        if (dv.getUint32(ptr, true) !== 0x02014b50) throw new Error('zip: bad central directory entry');
        const flags = dv.getUint16(ptr + 8, true);
        const method = dv.getUint16(ptr + 10, true);
        const compSize = dv.getUint32(ptr + 20, true);
        const nameLen = dv.getUint16(ptr + 28, true);
        const extraLen = dv.getUint16(ptr + 30, true);
        const commentLen = dv.getUint16(ptr + 32, true);
        const localOff = dv.getUint32(ptr + 42, true);
        const nameBytes = buf.subarray(ptr + 46, ptr + 46 + nameLen);
        const name = utf8.decode(nameBytes);
        ptr += 46 + nameLen + extraLen + commentLen;
        if (name.endsWith('/')) continue; // directory entry
        // local header
        if (dv.getUint32(localOff, true) !== 0x04034b50) throw new Error('zip: bad local header for ' + name);
        const lNameLen = dv.getUint16(localOff + 26, true);
        const lExtraLen = dv.getUint16(localOff + 28, true);
        const dataStart = localOff + 30 + lNameLen + lExtraLen;
        const comp = buf.subarray(dataStart, dataStart + compSize);
        let bytes;
        if (method === 0) bytes = comp;
        else if (method === 8) bytes = inflateRaw(comp);
        else throw new Error('zip: unsupported compression method ' + method + ' for ' + name);
        entries.push({ name: U.normPath(name), bytes, flags });
      }
      return entries;
    }
  };

  // ------------------------------------------------------------- IndexedDB
  const DB = V9.db = {
    _db: null,
    open() {
      if (DB._db) return Promise.resolve(DB._db);
      return new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB unavailable')); return; }
        const req = indexedDB.open('wbs9_studio', 2);
        req.onupgradeneeded = () => {
          const db = req.result;
          const stores = ['projects', 'kv', 'versions', 'notesLibrary', 'benchmarkProfiles', 'tokenDynamics', 'globalNotesBank', 'settings'];
          stores.forEach((name) => {
            if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
          });
        };
        req.onsuccess = () => { DB._db = req.result; resolve(DB._db); };
        req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
      });
    },
    _tx(store, mode, fn) {
      return DB.open().then((db) => new Promise((resolve, reject) => {
        const tx = db.transaction(store, mode);
        const os = tx.objectStore(store);
        let result;
        try { result = fn(os); } catch (err) { reject(err); return; }
        tx.oncomplete = () => resolve(result && result.__req ? result.__req.result : result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('transaction aborted'));
      }));
    },
    getAll(store) {
      return DB._tx(store, 'readonly', (os) => {
        const r = os.getAll();
        r.__req = r;
        return r;
      }).catch(() => []);
    },
    get(store, id) {
      return DB._tx(store, 'readonly', (os) => {
        const r = os.get(id);
        r.__req = r;
        return r;
      }).catch(() => null);
    },
    put(store, value) {
      return DB._tx(store, 'readwrite', (os) => { os.put(value); return value; });
    },
    del(store, id) {
      return DB._tx(store, 'readwrite', (os) => { os.delete(id); return true; });
    },
    kvGet(key) { return DB.get('kv', key).then((row) => (row ? row.value : null)); },
    kvSet(key, value) { return DB.put('kv', { id: key, value }); },
    async migrateV8LocalStorageToIDB() {
      if (typeof localStorage === 'undefined') return false;
      try {
        const done = await DB.get('settings', 'v8_ls_migrated');
        if (done && done.value) return false;
        const keysToMigrate = ['wbs_studio_config', 'wbs_settings', 'wbs9_settings', 'gemini_api_keys_pool', 'wbs_github_repo', 'wbs_auto_check_updates'];
        for (const k of keysToMigrate) {
          const raw = localStorage.getItem(k);
          if (raw !== null) {
            await DB.put('settings', { id: k, value: U.safeJsonParse(raw, raw), migratedAt: new Date().toISOString() });
          }
        }
        const versRaw = localStorage.getItem('wbs_versions');
        if (versRaw) {
          const vers = U.safeJsonParse(versRaw, []);
          if (Array.isArray(vers)) {
            for (const v of vers) {
              if (v && v.id) await DB.put('versions', Object.assign({ id: v.id }, v));
            }
          }
        }
        await DB.put('settings', { id: 'v8_ls_migrated', value: true, migratedAt: new Date().toISOString() });
        return true;
      } catch (_) { return false; }
    }
  };

  // ------------------------------------------------------- Project library
  // Strategy: the v8.2.2 localStorage keys ARE the active project's storage
// (zero behavioural change for the v8 engine). The v9 library snapshots the
  // entire key vault per project into IndexedDB and swaps it in on switch.
  const V8_VAULT_KEYS = [
    'wbs_studio_config', 'wbs_prompt', 'wbs_notes', 'wbs_app_ir', 'wbs_evo_ir',
    'wbs_html', 'wbs_css', 'wbs_js', 'wbs_next_idx', 'wbs_was_running',
    'wbs_run_started_at', 'wbs_session_calls', 'wbs_session_retries',
    'wbs_completed_meta', 'wbs_completed', 'wbs_versions', 'wbs_active_version',
    'wbs_evo_run', 'wbs_evo_active', 'wbs9_dynamic_run', 'wbs9_dyn_active'
  ];
  V9.V8_VAULT_KEYS = V8_VAULT_KEYS;

  const PROJECTS = V9.projects = {
    lsGet(key) { try { return (typeof localStorage !== 'undefined') ? localStorage.getItem(key) : null; } catch (_) { return null; } },
    lsSet(key, val) { try { if (typeof localStorage !== 'undefined') localStorage.setItem(key, val); } catch (_) {} },
    lsDel(key) { try { if (typeof localStorage !== 'undefined') localStorage.removeItem(key); } catch (_) {} },

    readVault() {
      const vault = {};
      for (const k of V8_VAULT_KEYS) {
        const v = PROJECTS.lsGet(k);
        if (v !== null) vault[k] = v;
      }
      return vault;
    },
    writeVault(vault) {
      for (const k of V8_VAULT_KEYS) PROJECTS.lsDel(k);
      for (const k of Object.keys(vault || {})) PROJECTS.lsSet(k, vault[k]);
    },
    activeId() { return PROJECTS.lsGet('wbs9_active_project') || null; },
    setActiveId(id) { PROJECTS.lsSet('wbs9_active_project', id || ''); },

    snapshotFromState(extra) {
      const st = HAS_DOM && global.state ? global.state : {};
      const vault = PROJECTS.readVault();
      const versions = Array.isArray(st.versions) ? st.versions : [];
      const activeVersion = versions.find((v) => v.id === st.activeVersionId) || versions[0] || null;
      const vfs = (extra && extra.vfs) || (global.V9UI && global.V9UI.activeVfs ? global.V9UI.activeVfs() : null) || VFS.fromLegacy({ notes: st.notesText, html: st.htmlCode, css: st.cssCode, js: st.jsCode });
      const done = st.completedSteps && typeof st.completedSteps === 'object' ? Object.keys(st.completedSteps).length : 0;
      return {
        id: (extra && extra.id) || PROJECTS.activeId() || U.uid('proj'),
        name: (extra && extra.name) || 'Untitled Project',
        tags: (extra && extra.tags) || [],
        type: (st.studioConfig && st.studioConfig.projectType) || 'app',
        createdAt: (extra && extra.createdAt) || U.nowIso(),
        updatedAt: U.nowIso(),
        projectTypeLabel: (st.studioConfig && st.studioConfig.projectType) || 'app',
        prompt: st.userPrompt || '',
        stepsDone: done,
        stepsTotal: (extra && extra.stepsTotal) || (global.V9UI && global.V9UI.queueLength ? global.V9UI.queueLength() : (done < 50 ? 50 : done)),
        versionCount: versions.length,
        vfsSize: VFS.size(vfs),
        activeVersionId: st.activeVersionId || null,
        versionLabel: activeVersion ? activeVersion.label : '',
        vault,
        vfs: JSON.parse(JSON.stringify(vfs)),
        versions: JSON.parse(JSON.stringify(versions))
      };
    },

    async list() { return (await DB.getAll('projects')).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '')); },
    async get(id) { return DB.get('projects', id); },
    async save(project) { project.updatedAt = U.nowIso(); await DB.put('projects', project); return project; },
    async remove(id) { return DB.del('projects', id); },

    async ensureLibrary() {
      const existing = await DB.getAll('projects');
      if (existing.length > 0) {
        if (!PROJECTS.activeId() || !existing.find((p) => p.id === PROJECTS.activeId())) {
          PROJECTS.setActiveId(existing[0].id);
        }
        return { migrated: false, projects: existing };
      }
      // First v9 boot with v8.2.2 data present -> migrate everything, never delete.
      const hasV8Data = ['wbs_prompt', 'wbs_notes', 'wbs_html', 'wbs_versions', 'wbs_studio_config'].some((k) => {
        const v = PROJECTS.lsGet(k);
        return v && v.length > 4;
      });
      if (hasV8Data && HAS_DOM) {
        const snap = PROJECTS.snapshotFromState({ name: 'My App (migrated from v8.2.2)', tags: ['migrated'] });
        snap.createdAt = U.nowIso();
        await PROJECTS.save(snap);
        PROJECTS.setActiveId(snap.id);
        return { migrated: true, projects: [snap] };
      }
      if (HAS_DOM) {
        const fresh = PROJECTS.snapshotFromState({ name: 'My First Project', tags: [] });
        await PROJECTS.save(fresh);
        PROJECTS.setActiveId(fresh.id);
        return { migrated: false, projects: [fresh] };
      }
      return { migrated: false, projects: [] };
    },

    async switchTo(id) {
      const target = await PROJECTS.get(id);
      if (!target) throw new Error('Project not found: ' + id);
      const currentId = PROJECTS.activeId();
      if (currentId && currentId !== target.id) {
        // Preserve the outgoing project's identity (name/tags) while saving its latest state.
        const existing = await PROJECTS.get(currentId);
        const current = PROJECTS.snapshotFromState({
          id: currentId,
          name: existing ? existing.name : undefined,
          tags: existing ? existing.tags : undefined,
          createdAt: existing ? existing.createdAt : undefined
        });
        await PROJECTS.save(current);
      }
      PROJECTS.writeVault(target.vault || {});
      PROJECTS.setActiveId(target.id);
      return target;
    },

    async fork(id, newName) {
      const src = await PROJECTS.get(id);
      if (!src) throw new Error('Project not found: ' + id);
      const copy = JSON.parse(JSON.stringify(src));
      copy.id = U.uid('proj');
      copy.name = newName || (src.name + ' (fork)');
      copy.tags = Array.from(new Set([...(src.tags || []), 'fork']));
      copy.createdAt = U.nowIso();
      copy.updatedAt = U.nowIso();
      await PROJECTS.save(copy);
      return copy;
    },

    async exportZip(project) {
      const entries = [];
      const meta = {
        name: project.name,
        tags: project.tags,
        type: project.type,
        exportedAt: U.nowIso(),
        studioVersion: V9.version,
        activeVersionId: project.activeVersionId || null
      };
      entries.push({ name: 'project.json', content: JSON.stringify(meta, null, 2) });
      const vault = project.vault || {};
      if (Object.keys(vault).length) entries.push({ name: 'vault/v8-keys.json', content: JSON.stringify(vault, null, 2) });
      const activeVfs = project.vfs && project.vfs.files && Object.keys(project.vfs.files).length ? project.vfs : null;
      if (activeVfs) {
        for (const e of ZIP.entriesFromVfs(activeVfs, 'app/')) entries.push(e);
      }
      for (const v of project.versions || []) {
        const folder = 'versions/' + U.sanitizeFolder(v.label || v.id) + '/';
        if (v.html) entries.push({ name: folder + 'index.html', content: v.html });
        if (v.css) entries.push({ name: folder + 'style.css', content: v.css });
        if (v.js) entries.push({ name: folder + 'script.js', content: v.js });
        if (v.notes) entries.push({ name: folder + 'notes.txt', content: v.notes });
        if (v.vfs && v.vfs.files) {
          for (const e of ZIP.entriesFromVfs(v.vfs, folder)) entries.push(e);
        }
      }
      return ZIP.blobFromEntries(entries);
    }
  };

  // =========================================================================
  // DYNAMIC STEP CATALOG — the v9 pipeline vocabulary.
  // 5 Beginning Cycles + a 20-step R&D/Blueprint&Build model executed by every
  // middle module + 5 Finale Cycles. Field shape mirrors v8 steps exactly so
  // every v8 UI affordance (filters, badges, adaptive focus) keeps working.
  // =========================================================================

  const ADAPTIVE_ALL = {
    app: 'For apps: anchor every decision in the daily job-to-be-done and the relief of it being done.',
    tool: 'For tools: anchor every decision in the exact input-to-result transformation and its precision.',
    game: 'For games: anchor every decision in the core thrill players chase in the first 10 seconds.',
    experimental: 'For sandboxes: anchor every decision in the wonder users want to touch first.',
    free: 'For hybrids: anchor every decision in the seam where utility meets play.'
  };

  function step(def) { return def; }

  const BEGINNING_STEPS = [
    step({
      key: 'B1', phase: 'beginning', output: 'notes',
      role: 'Prompt & Blueprint Deconstructionist',
      section: 'Beginning 1: Deconstruction', stage: 1,
      mainTask: 'Deconstruct every angle of the user prompt, the Pre-Prompt Studio configuration, constraints, anti-goals and target audience into a single shared understanding with zero ambiguity',
      supportTask: 'Surface hidden requirements the user implied but did not state, and list every open question with your best-guess default so the build never stalls',
      upstreamInputs: 'User Prompt + Full Studio Config + Guider choices',
      downstreamTarget: 'B2 Core Skeleton, B5 Queue Scheduling',
      creativeStretch: 'Reframe the prompt as a one-sentence product thesis plus a measurable "done" definition a skeptic could verify.',
      insightHarvest: 'This is the first step of the run: harvest nothing yet — establish the ground truth everything else builds on.',
      criticalDeliverables: '1) Restated thesis; 2) Explicit requirement list (functional / visual / technical / data); 3) Implied-requirements list; 4) Assumptions & defaults table; 5) Anti-goal guardrails.',
      dynamicSignals: ['mode-lens', 'constraints-anti'],
      directive: 'Refuse to begin designing anything until the requirement list is complete, testable, and free of vague adjectives.',
      qualityGate: 'A second engineer reading only your output could start the skeleton without asking a single question.',
      adaptiveFocus: ADAPTIVE_ALL
    }),
    step({
      key: 'B2', phase: 'beginning', output: 'notes',
      role: 'Core Skeleton Architect',
      section: 'Beginning 2: Core Skeleton', stage: 1,
      mainTask: 'Build the core skeleton of the application: screens, navigation model, data schema, core loops, state machines and the visual direction — at structural fidelity, not pixel fidelity',
      supportTask: 'Name every screen, every persistent store key, every primary user action, and the single signature moment the app is organised around',
      upstreamInputs: 'B1 deconstruction',
      downstreamTarget: 'B3 skeleton expansion, B4 folder mapping',
      creativeStretch: 'Express the skeleton as a boot sequence: what exists at 0ms, what mounts at DOMContentLoaded, what hydrates from storage.',
      insightHarvest: 'Weave B1\'s implied requirements into the skeleton so nothing designed later requires re-architecture.',
      criticalDeliverables: '1) Screen map with transitions; 2) Data schema + storage keys; 3) Core loop diagram; 4) State machine sketch; 5) Signature moment placement.',
      dynamicSignals: ['mode-lens', 'platform-ergonomics', 'persistence-io'],
      directive: 'Structure beats decoration: every skeleton joint must survive contact with the 20-step module cycles that follow.',
      qualityGate: 'Each screen has a name, a purpose, a primary action, and a back-path.',
      adaptiveFocus: ADAPTIVE_ALL
    }),
    step({
      key: 'B3', phase: 'beginning', output: 'notes',
      role: 'Extra-Detailed Skeleton Expansion Engineer',
      section: 'Beginning 3: Detail Expansion', stage: 1,
      mainTask: 'Expand and refine the skeleton down to the minutest details: every interaction, edge case, state transition, responsive breakpoint behaviour, empty state, loading state and error path',
      supportTask: 'For each skeleton screen, write the micro-interaction contract (what the user does, what changes, how fast, what it sounds like) and the failure contract (what happens when storage is full, input is absurd, the tab is backgrounded)',
      upstreamInputs: 'B2 skeleton',
      downstreamTarget: 'B4 folder & file mapping, every middle module',
      creativeStretch: 'Stress-test the skeleton at 0 items, 10,000 items, 320px width, and one-handed thumb reach — fix it on paper now, not in code later.',
      insightHarvest: 'Fold B1\'s anti-goals in as explicit "never" rules attached to the screens where they would most tempt a lazy implementation.',
      criticalDeliverables: '1) Per-screen interaction contracts; 2) Edge-case matrix (0 / 10k / 320px / offline / spam-click); 3) State transition table incl. error paths; 4) Responsive behaviour table.',
      dynamicSignals: ['mode-lens', 'platform-ergonomics', 'sensory-motion', 'constraints-anti'],
      directive: 'The goal is that no middle module ever has to invent structure — it only has to build what this document specifies.',
      qualityGate: 'Every screen\'s empty, loading, error and success state is written down.',
      adaptiveFocus: ADAPTIVE_ALL
    }),
    step({
      key: 'B4', phase: 'beginning', output: 'files',
      role: 'Dynamic Folder & File Mapping Director',
      section: 'Beginning 4: VFS Mapping', stage: 1,
      mainTask: 'Invent the optimal folder structure for THIS specific app and create every file it needs as a stub with an AI Notice Board header: index.html, modular stylesheets, classic ordered scripts, JSON data files, manifest.json and sw.js when offline support is chosen',
      supportTask: 'Define the exact classic <script defer> load order, the CSS layer/token file every other stylesheet imports, and the shared window.APP namespace contract every script attaches to',
      upstreamInputs: 'B2 + B3 expanded skeleton + Tech blueprint (HTML5/CSS3/JS architecture choices)',
      downstreamTarget: 'Every middle module writes into these files; the Finale integrates them',
      creativeStretch: 'Design the folder tree so a new contributor could guess where any feature lives within 10 seconds.',
      insightHarvest: 'Honour the chosen HTML5/CSS3/JS architecture options — the file map is where those choices become physical.',
      criticalDeliverables: 'File blocks for every stubbed file, each opened by an === AI NOTICE BOARD === comment stating purpose, owner module, status STUB, exported hooks and invariants. index.html references every stylesheet and script in final order.',
      dynamicSignals: ['mode-lens', 'tech-stack', 'persistence-io'],
      directive: 'Classic ordered <script defer> tags only — never ES modules — so the app runs from file:// and any static host. JSON is a first-class file type throughout.',
      qualityGate: 'Every link and script referenced by index.html exists in the emitted file set; load order is explicit and dependency-safe.',
      adaptiveFocus: ADAPTIVE_ALL
    }),
    step({
      key: 'B5', phase: 'beginning', output: 'plan',
      role: 'Dynamic Queue & Checkpoint Scheduler',
      section: 'Beginning 5: Queue Scheduling', stage: 1,
      mainTask: 'Break the expanded skeleton into an ordered list of buildable modules and return it as strict JSON so the pipeline engine can schedule each one through the full 20-step R&D + Blueprint/Build model',
      supportTask: 'For each module name its target files, its dependency modules, and one crisp sentence of scope; flag anywhere a checkpoint should look closely',
      upstreamInputs: 'B4 file map + B3 detail expansion',
      downstreamTarget: 'The engine expands the middle of the queue from your JSON',
      creativeStretch: 'Order modules so the app is demoable after roughly the first third of the middle — never leave all the magic for the end.',
      insightHarvest: 'Reuse B4\'s file ownership per module so two modules never fight over the same file without declaring it.',
      criticalDeliverables: 'STRICT JSON ONLY: {"modules":[{"name":"...","scope":"...","files":["..."],"dependsOn":["..."]}],"notes":"..."} — 4 to 12 modules for typical projects.',
      dynamicSignals: ['mode-lens'],
      directive: 'Modules must be vertically sliced (each delivers user-visible value), not horizontally sliced (no "all CSS" module).',
      qualityGate: 'Valid JSON, every module has name + scope + files, dependencies are acyclic.',
      adaptiveFocus: ADAPTIVE_ALL
    })
  ];

  const FINALE_STEPS = [
    step({
      key: 'F1', phase: 'finale', output: 'files',
      role: 'Skeleton + Flesh Integration Master',
      section: 'Finale 1: Integration', stage: 5,
      mainTask: 'Assemble every module\'s files into the cohesive folder structure: verify each link, each script order, each DOM id against each script hook, and each CSS class against both',
      supportTask: 'Repair any seam tears directly in the files and update the affected AI Notice Boards',
      upstreamInputs: 'All middle module outputs',
      downstreamTarget: 'F2 multi-system bug review',
      creativeStretch: 'Prove the integration by narrating the full boot sequence file-by-file, statement-by-statement, with zero hand-waving.',
      insightHarvest: 'Compare the integrated reality against B3\'s contracts and B4\'s file map — every divergence gets either fixed or documented.',
      criticalDeliverables: 'Updated file blocks for any file whose integration required changes; a boot-sequence narrative in the notes ledger.',
      dynamicSignals: ['tech-stack'],
      directive: 'No new features in Finale 1 — only perfect seams.',
      qualityGate: 'Every referenced path resolves; every DOM hook has an owner; the app boots.',
      adaptiveFocus: ADAPTIVE_ALL
    }),
    step({
      key: 'F2', phase: 'finale', output: 'notes',
      role: 'Multi-System Bug Review Chairman',
      section: 'Finale 2: Bug Review', stage: 5,
      mainTask: 'Run a cross-file logic review over the whole project: static HTML/CSS/JS/JSON analysis plus a semantic pass for state mismatches, listener leaks, race conditions, storage schema drift and dead code',
      supportTask: 'Rank every finding by severity with file + line evidence and a one-line fix prescription',
      upstreamInputs: 'F1 integrated files',
      downstreamTarget: 'F3 bug resolution',
      creativeStretch: 'Hunt the bug classes static scanners miss: the toggle that only fails on the second click, the storage key written as camelCase here and kebab-case there.',
      insightHarvest: 'Cross-reference B3\'s edge-case matrix — every matrix cell that is not visibly handled becomes a finding.',
      criticalDeliverables: 'A numbered, severity-ranked findings list with evidence and prescriptions (no fixes applied yet).',
      dynamicSignals: ['tech-stack', 'constraints-anti'],
      directive: 'Be adversarial: assume the build is guilty until every subsystem is proven innocent.',
      qualityGate: 'Zero unexplained console errors, zero broken references, every finding actionable.',
      adaptiveFocus: ADAPTIVE_ALL
    }),
    step({
      key: 'F3', phase: 'finale', output: 'files',
      role: 'Bug Resolution & Harmony Pass Surgeon',
      section: 'Finale 3: Resolution', stage: 5,
      mainTask: 'Fix every issue identified in F2 and verify all modules work harmoniously together without regressions',
      supportTask: 'Re-emit only the files that changed, whole and complete, with their notice boards updated',
      upstreamInputs: 'F2 findings list + current files',
      downstreamTarget: 'F4 closing polish & cleanup',
      creativeStretch: 'After fixing, re-read the two riskiest files end-to-end as if reviewing a stranger\'s PR.',
      insightHarvest: 'Each fix must name the F2 finding number it resolves — nothing is fixed silently.',
      criticalDeliverables: 'Updated file blocks for every repaired file + a fix ledger mapping finding -> fix.',
      dynamicSignals: ['tech-stack'],
      directive: 'Surgical edits only; never rewrite a healthy file to fix a sick neighbour.',
      qualityGate: 'Every F2 finding is resolved or explicitly deferred with a reason.',
      adaptiveFocus: ADAPTIVE_ALL
    }),
    step({
      key: 'F4', phase: 'finale', output: 'files',
      role: 'Closing Polish, Script Cleanup & Completeness Auditor',
      section: 'Finale 4: Cleanup', stage: 5,
      mainTask: 'Clean the files down for release: remove temporary WIP progress trackers and scratch notice-board notes while keeping clean production-grade architectural comments, then run a detail-level visual/UX polish pass',
      supportTask: 'Audit completeness: walk the original prompt, the Studio Config and B1\'s requirement list line by line and flag anything missed (fixing small omissions directly)',
      upstreamInputs: 'F3 harmonised files + B1 requirements + prompt',
      downstreamTarget: 'F5 release verification',
      creativeStretch: 'The cleanup pass should make the code read like it was written by one calm expert in a single sitting.',
      insightHarvest: 'Every AI Notice Board still marked WIP/STUB must either be completed or removed — none survive to release.',
      criticalDeliverables: 'Final cleaned file blocks for every file that changed; a completeness checklist with all boxes ticked.',
      dynamicSignals: ['visual-system', 'sensory-motion'],
      directive: 'Clean comments explain WHY; WIP comments explained WHEN — the latter must go.',
      qualityGate: 'Zero TODO/WIP/STUB markers; every prompt requirement traceable to shipped code.',
      adaptiveFocus: ADAPTIVE_ALL
    }),
    step({
      key: 'F5', phase: 'finale', output: 'notes',
      role: 'Release-Ready Verification Commandant',
      section: 'Finale 5: Verification', stage: 5,
      mainTask: 'Lock the Release Candidate: verify the app boots with zero console errors, all flows work end-to-end, persistence round-trips, and the deliverable bundle (multi-file folder + optional compiled 3-file) is complete',
      supportTask: 'Write the release note for the user: what was built, the folder map, how to run it, and any honest known limitations',
      upstreamInputs: 'F4 cleaned release candidate',
      downstreamTarget: 'User hand-off (Live Preview, downloads, version tab)',
      creativeStretch: 'Describe the exact 10-second first-run experience the user is about to have — then make sure the code delivers it.',
      insightHarvest: 'Close the loop with B1\'s "done" definition: would the skeptic from Step B1 sign this off?',
      criticalDeliverables: 'Release verification report + user-facing release note in the notes ledger.',
      dynamicSignals: ['mode-lens'],
      directive: 'Ship nothing you would not sign your name to.',
      qualityGate: 'Preview boots clean; downloads complete; release note written.',
      adaptiveFocus: ADAPTIVE_ALL
    })
  ];

  const RD_STEP_DEFS = [
    {
      idx: 1, key: 'R1', title: 'Define the Problem & Success Criteria', gate: 'Gate 1: Scope & Alignment',
      mainTask: 'State the specific gap this module closes, the target user or functional need, the hard constraints, and measurable pass/fail thresholds before any work begins',
      supportTask: 'Write the thresholds so a test script (or a skeptical reviewer) could verdict them without asking questions'
    },
    {
      idx: 2, key: 'R2', title: 'Literature & Prior Art Review',
      mainTask: 'Survey existing solutions, UI/UX patterns and known failure modes for this kind of module; document the benchmarks our approach must beat',
      supportTask: 'Name the sacred conventions users expect (and we will honour) versus the broken legacy habits we will reinvent'
    },
    {
      idx: 3, key: 'R3', title: 'Formulate Hypotheses & Test Feasibility',
      mainTask: 'Write falsifiable hypotheses for how this module should work, and run quick architectural feasibility checks (DOM, Canvas, Web Audio, storage, browser API support) before committing resources',
      supportTask: 'Kill any hypothesis that depends on an API unavailable in target browsers — now, cheaply, on paper'
    },
    {
      idx: 4, key: 'R4', title: 'Design the Experimental Protocol (Freeze Variables)',
      mainTask: 'Lock the variables: edge-case inputs, viewport targets, data volumes, and the exact verification format for this module so results stay reproducible',
      supportTask: 'Declare what is OUT of scope for this module so scope creep has a documented boundary to bounce off'
    },
    {
      idx: 5, key: 'R5', title: 'Build Rapid Prototypes & Run Bench Tests',
      mainTask: 'Create minimal structural/logic prototypes or micro-specs for this module to collect concrete validation data and expose bottlenecks early',
      supportTask: 'Prefer one throwaway prototype that answers the scariest question over three polished ones that answer nothing'
    },
    {
      idx: 6, key: 'R6', title: 'Iterate & Analyze Failures (FMEA)',
      mainTask: 'Compare prototype outputs against the baseline and isolate root causes using structured failure analysis: Failure Mode -> Effect -> Severity -> Safeguard',
      supportTask: 'Every safeguard must make the failure impossible, not merely unlikely'
    },
    {
      idx: 7, key: 'R7', title: 'Verification & Stress Testing', gate: 'Gate 2: Technical Readiness',
      mainTask: 'Test the module design against every requirement under worst-case conditions: 0 items, 10,000 items, 320px viewport, private browsing, rapid input spam',
      supportTask: 'Record the exact stress scenarios and their expected observations — the Build phase will reproduce them'
    },
    {
      idx: 8, key: 'R8', title: 'Evaluate Scale-Up & Maintainability',
      mainTask: 'Verify that module boundaries, design tokens and data schemas hold up across the full multi-file folder structure at larger scale',
      supportTask: 'Check the module\'s files against the folder map: no god-files, no orphan files, no circular imports'
    },
    {
      idx: 9, key: 'R9', title: 'Independent Validation & Compliance',
      mainTask: 'Validate accessibility (WCAG AA+, keyboard-only, ARIA semantics), security (XSS-safe textContent, sanitized imports) and real-world cross-device behaviour for this module',
      supportTask: 'List the exact keyboard path through the module\'s primary flow'
    },
    {
      idx: 10, key: 'R10', title: 'Documentation & Knowledge Transfer', gate: 'Gate 3: Handoff',
      mainTask: 'Lock down the module spec, update its files\' AI Notice Boards, and hand off clean contracts (DOM ids, data-actions, functions, events) to the Blueprint & Build half',
      supportTask: 'The handoff must be complete enough that the Build half never needs to re-derive a decision'
    }
  ];

  const BUILD_STEP_DEFS = [
    {
      idx: 1, key: 'U1', title: 'Create the Technical Blueprint & Architecture', gate: 'Gate 1: Design Foundation',
      mainTask: 'Translate the R&D findings into the exact technical blueprint for this module: file-level responsibilities, data flow, and integration points with zero ambiguity',
      supportTask: 'Draw the module\'s place in the whole-app boot sequence and state machine'
    },
    {
      idx: 2, key: 'U2', title: 'Lock Interface Contracts & Freeze Core Specs',
      mainTask: 'Freeze the DOM ids, data-action hooks, CSS custom properties, data schemas and function signatures this module exposes before building starts',
      supportTask: 'Publish the frozen contract in the notice board so later modules compile against it, not against hope'
    },
    {
      idx: 3, key: 'U3', title: 'Set Up Build Tooling & Environments',
      mainTask: 'Prepare this module\'s VFS file stubs (if not yet present), shared CSS token usage, classic script load position, and shared utility contracts',
      supportTask: 'Every file this module will touch gets an AI Notice Board claiming it, with status IN-PROGRESS'
    },
    {
      idx: 4, key: 'U4', title: 'Build & Unit-Test Core Modules',
      mainTask: 'Construct the module\'s core pieces one at a time against the blueprint and verify each unit in isolation',
      supportTask: 'Emit complete file contents for every file you touch — never fragments, never "rest unchanged" placeholders'
    },
    {
      idx: 5, key: 'U5', title: 'Integrate Subsystems in Stages',
      mainTask: 'Connect the module\'s pieces step by step rather than all at once to isolate signal conflicts and data mismatches early',
      supportTask: 'After each stage, narrate the exact data round-trip you just connected'
    },
    {
      idx: 6, key: 'U6', title: 'Assemble the Alpha Build',
      mainTask: 'Combine the integrated subsystems into an end-to-end working version of this module that delivers its user-visible value',
      supportTask: 'The alpha must survive the module\'s primary flow from cold boot with empty storage'
    },
    {
      idx: 7, key: 'U7', title: 'Tune Performance & Harden Reliability',
      mainTask: 'Profile speed, clamp requestAnimationFrame deltas, clean up memory and listeners, and add safeguards for unexpected inputs',
      supportTask: 'Declare the module\'s performance budget and how the code honours it'
    },
    {
      idx: 8, key: 'U8', title: 'Deploy the Beta Build for Field Testing', gate: 'Gate 2: Real-World Validation',
      mainTask: 'Run structured cross-device walkthroughs and edge-case checks on the module to catch issues lab tests missed',
      supportTask: 'Walk the R7 stress scenarios for real this time, on the actual code'
    },
    {
      idx: 9, key: 'U9', title: 'Lock the Release Candidate & Run QA (Code Freeze)',
      mainTask: 'Incorporate critical Beta fixes into a locked release candidate for this module; stop adding features and run full regression over the module\'s flows',
      supportTask: 'Regression list: every flow touched since U4, re-verified'
    },
    {
      idx: 10, key: 'U10', title: 'Ship the Final Build & Monitor Telemetry', gate: 'Gate 3: Production Launch',
      mainTask: 'Finalize the module\'s files with clean, complete content; verify zero console errors in Live Preview for its flows; record launch telemetry in the notes ledger',
      supportTask: 'Update the module\'s AI Notice Boards to their release state (purpose, exports, invariants — no WIP notes)'
    }
  ];

  V9.catalog = {
    BEGINNING_STEPS, FINALE_STEPS, RD_STEP_DEFS, BUILD_STEP_DEFS, ADAPTIVE_ALL
  };

  // ------------------------------------------------------ Queue engine
  const STAGE_BY_PHASE = { beginning: 1, rd: 2, build: 3, checkpoint: 4, finale: 5 };
  const STAGE_NAME_BY_PHASE = { beginning: 'Beginning', rd: 'Research', build: 'Build', checkpoint: 'Checkpoint', finale: 'Finale' };

  function moduleStep(module, def, half) {
    return {
      qid: 'q-' + module.key + '-' + def.key,
      key: def.key,
      idx: def.idx,
      type: 'module',
      phase: half === 'rd' ? 'rd' : 'build',
      stage: STAGE_BY_PHASE[half === 'rd' ? 'rd' : 'build'],
      stageName: STAGE_NAME_BY_PHASE[half === 'rd' ? 'rd' : 'build'],
      section: half === 'rd'
        ? `${module.name} — R&D ${def.idx}/10${def.gate ? ' (' + def.gate + ')' : ''}`
        : `${module.name} — Build ${def.idx}/10${def.gate ? ' (' + def.gate + ')' : ''}`,
      role: `${def.title} — ${module.name}`,
      mainTask: def.mainTask.replace(/this module/g, `the ${module.name} module`).replace(/module\'s/g, `${module.name} module's`),
      supportTask: def.supportTask ? def.supportTask.replace(/this module/g, `the ${module.name} module`) : 'Deliver with full fidelity and zero ambiguity.',
      upstreamInputs: half === 'rd'
        ? 'Beginning cycles (B1–B5) + earlier module outputs'
        : `R&D handoff (R10) for ${module.name} + frozen contracts (U2)`,
      downstreamTarget: half === 'rd'
        ? `R${def.idx + 1} and eventually the ${module.name} Build half`
        : def.idx < 10 ? `U${def.idx + 1} for ${module.name}` : 'Finale cycles (F1–F5)',
      creativeStretch: def.gate ? 'This step is a hard gate — the next step must not start until this one passes.' : 'Prefer the boring, verifiable answer over the clever, fragile one.',
      insightHarvest: 'Harvest the notes ledger tail and your module\'s previous outputs before answering.',
      criticalDeliverables: def.gate
        ? 'Gate verdict written first (PASS / FAIL + why), then the deliverables.'
        : 'Complete, concrete, immediately buildable output.',
      dynamicSignals: ['mode-lens', 'tech-stack'],
      directive: def.gate ? 'Gate steps demand explicit verdicts, not vibes.' : 'No placeholders, no omissions, no "rest stays the same".',
      qualityGate: def.gate ? 'The gate verdict is explicit and justified.' : 'Output is complete and internally consistent with the frozen contracts.',
      adaptiveFocus: ADAPTIVE_ALL,
      moduleKey: module.key,
      moduleName: module.name,
      moduleFiles: module.files || [],
      output: half === 'build' && def.idx >= 4 ? 'files' : 'notes',
      half
    };
  }

  function checkpointStep(module, scopeNote, idx) {
    return {
      qid: 'q-ck-' + (module ? module.key : 'global') + '-' + idx,
      type: 'checkpoint',
      phase: 'checkpoint',
      stage: 4,
      stageName: 'Checkpoint',
      section: module ? `Checkpoint — after ${module.name}` : 'Checkpoint — structural review',
      role: module ? `Pipeline Checkpoint: ${module.name}` : 'Pipeline Checkpoint: Cross-file Review',
      mainTask: module
        ? `Review the ${module.name} module as a whole: does it honour its R&D gates, its frozen contracts and the skeleton? Then propose any queue adjustments (extra steps, file splits, scope corrections).`
        : 'Overview the entire project: VFS tree health, cross-file symbol parity, and whether remaining modules still match the plan. Propose queue adjustments if needed.',
      supportTask: 'Return a compact checkpoint verdict; if queue edits are needed, return them as strict JSON.',
      upstreamInputs: 'All module outputs so far',
      downstreamTarget: 'Remaining queue',
      creativeStretch: 'A checkpoint that proposes nothing is fine — a checkpoint that rubber-stamps everything is not.',
      insightHarvest: 'Diff the real files against the module\'s frozen contracts (U2).',
      criticalDeliverables: 'Checkpoint verdict + optional {"queueEdit":{"insertAfter":"<qid>","steps":[...],"reason":"..."}} JSON.',
      dynamicSignals: ['mode-lens'],
      directive: 'Checkpoints protect the user\'s intent — spend their attention wisely.',
      qualityGate: 'Verdict is specific, evidence-based, and actionable.',
      adaptiveFocus: ADAPTIVE_ALL,
      output: 'checkpoint',
      scopeNote: scopeNote || '',
      proposesQueueEdit: true,
      moduleKey: module ? module.key : null,
      moduleName: module ? module.name : 'Global'
    };
  }

  // v9.1 — Standalone Notes-Audit Checkpoint steps. Separate from the general
  // project checkpoints above: these run 100% locally through the deterministic
  // audit engine in v9-notes.js (task citation verification, unused-note
  // recovery, dynamic priority sweeps, compaction & deduplication — zero AI
  // calls) and honor the user's live popup toggle (read-only reports are
  // non-blocking; queue-editing recoveries use the 5-minute countdown popup
  // in interactive mode, auto-apply in automatic mode).
  function notesAuditStep(idx, opts) {
    opts = opts || {};
    return {
      qid: 'q-notes-audit-' + (opts.id || idx) + '-' + idx,
      type: 'notes-audit',
      phase: 'checkpoint',
      stage: 4,
      stageName: 'Checkpoint',
      section: `Notes-Audit — ${opts.label || 'library sweep'}`,
      role: `Notes-Audit Checkpoint: ${opts.label || 'library sweep'}`,
      mainTask: opts.mainTask || 'Standalone audit of the notes/*.json library (local, deterministic, zero AI calls).',
      supportTask: 'Verifies implementedIn citations against the live code, recovers unused notes, sweeps a priority level, and compacts duplicates.',
      upstreamInputs: 'notes/index.json + notes/*.json + the live VFS code',
      downstreamTarget: 'Remaining queue (may dynamically insert recovery steps)',
      creativeStretch: 'An audit that proposes nothing is fine — an audit that rubber-stamps everything is not.',
      insightHarvest: 'Diff notes/*.json tasks and contracts against the actual code.',
      criticalDeliverables: 'Read-only audit report + optional dynamically inserted recovery steps.',
      dynamicSignals: [],
      directive: 'Deterministic local execution — no API call is made for this step.',
      qualityGate: 'Every claim in the report is verified against the real files.',
      adaptiveFocus: ADAPTIVE_ALL,
      output: 'none',
      auditPriority: opts.priority || 'auto',
      finaleSweep: Boolean(opts.finaleSweep),
      compact: opts.compact !== false,
      moduleKey: null,
      moduleName: 'Notes Library'
    };
  }

  const QUEUE = V9.queue = {
    defaults: {
      minTotal: 50,
      defaultCap: 1000,
      minCheckpoints: 10
    },

    defaultModules(cfg) {
      const type = (cfg && cfg.projectType) || 'app';
      const complexity = (cfg && cfg.complexity) || 'balanced-complete';
      const pool = {
        app: ['App Shell & Navigation', 'Data Model & Persistence', 'Core Feature Loop', 'Views, Filters & Search', 'Visual System & Theming', 'Feedback, Audio & Micro-interactions', 'Accessibility & Resilience', 'Export, Sharing & PWA'],
        tool: ['Input Workbench & Controls', 'Transform Engine', 'Live Output & Preview', 'Presets & History', 'Precision & Validation', 'Visual System & Theming', 'Batch & File I/O', 'Accessibility & PWA'],
        game: ['Game Loop & Core Mechanics', 'Controls (Keyboard + Touch + Gamepad)', 'Enemies, Waves & Difficulty', 'Score, Combos & Progression', 'Juice: Particles, Shake & Sound', 'Screens & Flow (Title/Play/Over)', 'Assists & Accessibility', 'Persistence & High Scores'],
        experimental: ['Canvas Engine & Render Loop', 'Interaction Brushes & Physics', 'Parameter HUD & Controls', 'Palette & Generative System', 'Audio-Reactive Layer', 'Presets & Showcase Scenes', 'Export & Snapshots', 'Performance & Zen Modes'],
        free: ['World Structure & Navigation', 'Core Interactive System', 'Content & Data Layer', 'Visual System & Atmosphere', 'Sound & Motion Feedback', 'Save, Share & Reset', 'Delight & Hidden Surprises', 'Accessibility & Performance']
      };
      let mods = (pool[type] || pool.app).slice();
      if (complexity === 'focused-minimal' && mods.length > 5) mods = mods.slice(0, 5);
      if (complexity === 'powerhouse-deep') mods = mods.concat(['Analytics & Insights', 'Keyboard Power & Command Bar']);
      return mods.map((name, i) => ({
        key: 'm' + (i + 1),
        name,
        scope: `Deliver the ${name.toLowerCase()} as a complete, integrated, tested part of the whole app.`,
        files: [],
        dependsOn: i > 0 ? ['m' + i] : []
      }));
    },

    parseModulePlan(rawText, cfg, scopePreset) {
      const preset = String(scopePreset || '').toLowerCase();
      const presetMax = (preset === 'lightweight' || preset === 'focused' || preset === 'minimal') ? 4 : (preset === 'standard' || preset === 'balanced') ? 8 : 24;
      const text = String(rawText || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
      const s = text.indexOf('{');
      const e = text.lastIndexOf('}');
      if (s !== -1 && e > s) {
        try {
          const parsed = JSON.parse(text.slice(s, e + 1));
          const mods = parsed && Array.isArray(parsed.modules) ? parsed.modules : null;
          if (mods && mods.length) {
            return mods.slice(0, presetMax).map((m, i) => ({
              key: 'm' + (i + 1),
              name: String(m.name || ('Module ' + (i + 1))).slice(0, 60),
              scope: String(m.scope || '').slice(0, 400),
              files: Array.isArray(m.files) ? m.files.map(U.normPath).filter(Boolean).slice(0, 12) : [],
              dependsOn: Array.isArray(m.dependsOn) ? m.dependsOn.map(String).slice(0, 6) : []
            }));
          }
        } catch (_) {}
      }
      return QUEUE.defaultModules(cfg).slice(0, presetMax);
    },

    solveModuleCount(cap) {
      // total(mc) = 5 beginning + mc*20 module steps + checkpoints(max(10, mc+2)) + 5 finale
      const capNum = U.clamp(Number(cap) || QUEUE.defaults.defaultCap, QUEUE.defaults.minTotal, 1000);
      for (let mc = 1; mc <= 24; mc++) {
        const checkpoints = Math.max(QUEUE.defaults.minCheckpoints, mc + 2);
        const total = 10 + mc * 20 + checkpoints;
        if (total > capNum) return Math.max(1, mc - 1);
      }
      return 24;
    },

    expandMiddle(modules, opts) {
      const steps = [];
      const checkpointEvery = opts && opts.checkpointEvery ? opts.checkpointEvery : null;
      let checkpointIdx = 0;
      const checkpointsWanted = Math.max(QUEUE.defaults.minCheckpoints, modules.length + 2);
      const modulesPerCheckpoint = Math.max(1, Math.floor(modules.length / Math.max(1, checkpointsWanted - 2)));

      // structural checkpoint right after the middle opens
      steps.push(checkpointStep(null, 'Middle opening review — verify the module plan against B1–B5 before the first module starts.', ++checkpointIdx));

      modules.forEach((module, mi) => {
        RD_STEP_DEFS.forEach((def) => steps.push(moduleStep(module, def, 'rd')));
        steps.push(checkpointStep(module, `R&D complete for ${module.name} — gate check before its Build half begins.`, ++checkpointIdx));
        BUILD_STEP_DEFS.forEach((def) => steps.push(moduleStep(module, def, 'build')));
        if ((mi + 1) % modulesPerCheckpoint === 0 || mi === modules.length - 1) {
          steps.push(checkpointStep(module, `Module complete: ${module.name} — cross-file parity and queue health check.`, ++checkpointIdx));
        }
      });

      // v9.1: standalone Notes-Audit right after the middle opens (recovery sweep)
      steps.push(notesAuditStep(90, {
        id: 'mid',
        label: 'mid-pipeline sweep',
        mainTask: 'Standalone mid-pipeline Notes-Audit: verify every done-task citation against the live code, raise the priority of unused notes and propose recovery steps for them.'
      }));

      // top up to >= 10 checkpoints if a tiny module list left us short
      let guard = 0;
      while (steps.filter((s) => s.type === 'checkpoint').length < QUEUE.defaults.minCheckpoints && guard < 12) {
        const mod = modules[guard % Math.max(1, modules.length)] || modules[0];
        if (mod) steps.push(checkpointStep(mod, 'Deep-dive checkpoint — extra review requested by the queue engine (10+ checkpoint guarantee).', ++checkpointIdx));
        guard++;
      }

      // v9.1: standalone pre-release Notes-Audit — strict citation verification,
      // finale sweep of open tasks, recovery steps and compaction/deduplication.
      steps.push(notesAuditStep(99, {
        id: 'prefinale',
        label: 'pre-release sweep',
        finaleSweep: true,
        compact: true,
        mainTask: 'Standalone pre-release Notes-Audit: strict implementedIn citation verification against the code, finale sweep of open tasks on high/medium notes, recovery steps for missed work, and compaction & deduplication of the library.'
      }));
      return steps;
    },

    buildInitial(kind) {
      // kind: 'build' | 'update'
      const steps = [];
      BEGINNING_STEPS.forEach((def) => steps.push(Object.assign({}, def, {
        stageName: def.stageName || 'Beginning',
        qid: 'q-' + def.key,
        type: def.output === 'plan' ? 'plan' : 'step',
        moduleKey: null,
        kind
      })));
      // v9.1: for UPDATE runs the Beginning Cycles must automatically scan an
      // uploaded multi-file project that has no notes/ folder and bootstrap an
      // initial notes/*.json Library for it — this standalone audit checkpoint
      // right after B5 performs/verifies that deterministic bootstrap and then
      // audits the result (zero AI calls; legacy notes.txt is never converted).
      if (kind === 'update') steps.push(notesAuditStep(1, {
        id: 'beginning',
        label: 'beginning sweep',
        mainTask: 'Standalone audit after the Beginning cycles: bootstrap the notes library for uploaded projects without notes/ (deterministic import scan), then verify every done-task citation against the code and propose recovery steps for unused or mis-cited notes.'
      }));
      steps.push({ qid: 'q-expand-middle', type: 'expand-middle', phase: 'middle', stage: 2, stageName: 'Research', section: 'Dynamic Middle Expansion', role: 'Expanding the module plan into the queue', mainTask: 'Expand the middle of the pipeline', supportTask: '—', output: 'none', kind });
      FINALE_STEPS.forEach((def) => steps.push(Object.assign({}, def, {
        stageName: def.stageName || 'Finale',
        qid: 'q-' + def.key,
        type: 'step',
        moduleKey: null,
        kind
      })));
      return QUEUE.renumber(steps);
    },

    expandQueue(queue, modules, cap) {
      const idx = queue.findIndex((s) => s.type === 'expand-middle');
      if (idx === -1) return queue;
      const middle = QUEUE.expandMiddle(modules, {});
      const next = queue.slice(0, idx).concat(middle, queue.slice(idx + 1));
      return QUEUE.enforceCap(QUEUE.renumber(next), cap);
    },

    renumber(steps) {
      let n = 0;
      steps.forEach((s) => {
        if (s.type === 'expand-middle') { s.num = 0; s.total = steps.length; return; }
        n += 1;
        s.num = n;
      });
      const total = n;
      steps.forEach((s) => { s.total = total; });
      return steps;
    },

    enforceCap(steps, cap) {
      const capNum = U.clamp(Number(cap) || QUEUE.defaults.defaultCap, QUEUE.defaults.minTotal, 1000);
      let out = steps;
      let guard = 0;
      while (out.length > capNum && guard < 32) {
        guard++;
        // consolidate: merge the two smallest adjacent modules (keep the 20-step model per merged module)
        const modKeys = [];
        out.forEach((s) => { if (s.type === 'module' && s.moduleKey && !modKeys.includes(s.moduleKey)) modKeys.push(s.moduleKey); });
        if (modKeys.length <= 1) break;
        // drop the LAST module (merge its scope note into the previous module's first step context)
        const dropKey = modKeys[modKeys.length - 1];
        const dropped = out.filter((s) => s.moduleKey === dropKey);
        const prevKey = modKeys[modKeys.length - 2];
        const prevSteps = out.filter((s) => s.moduleKey === prevKey);
        if (prevSteps.length && dropped.length) {
          const scopeAdd = `\n[CONSOLIDATED from "${dropped[0].moduleName}": its scope is now also yours.]`;
          prevSteps[0].mainTask += scopeAdd;
        }
        out = out.filter((s) => s.moduleKey !== dropKey);
        // also thin surplus deep-dive checkpoints if we are still over
        if (out.length > capNum) {
          const cps = out.filter((s) => s.type === 'checkpoint' && /Deep-dive/.test(s.section || ''));
          if (cps.length) {
            out = out.filter((s) => s !== cps[cps.length - 1]);
          }
        }
      }
      return QUEUE.renumber(out);
    },


    SCOPE_PRESETS: {
      focused: { id: 'focused', label: 'Focused (50–80)', minSteps: 50, maxSteps: 80, defaultCap: 80, offRampAfterWorking: 25 },
      deep: { id: 'deep', label: 'Deep (100–250)', minSteps: 100, maxSteps: 250, defaultCap: 250, offRampAfterWorking: 60 },
      marathon: { id: 'marathon', label: 'Marathon Continuous', minSteps: 500, maxSteps: 1000, defaultCap: 1000, offRampAfterWorking: 120 }
    },

    skillTagForStep(step) {
      if (!step) return 'r-and-d-research';
      if (step.skillTag) return step.skillTag;
      if (step.output === 'files') {
        if (/css|style|visual|design|theme/i.test((step.role || '') + ' ' + (step.mainTask || ''))) return 'code-editing';
        return 'code-editing';
      }
      if (step.phase === 'beginning') {
        if (step.key === 'B2' || step.key === 'B3') return 'architecture-skeleton';
        return 'r-and-d-research';
      }
      if (step.phase === 'finale') {
        if (step.key === 'F2') return 'bug-review';
        if (step.key === 'F4') return 'grand-scheme-audit';
        return 'code-editing';
      }
      if (step.type === 'checkpoint') return 'grand-scheme-audit';
      if (step.phase === 'rd') return 'r-and-d-research';
      if (step.phase === 'build') return 'code-editing';
      return 'r-and-d-research';
    },

    isCodeWriteStep(step) {
      if (!step) return false;
      if (typeof step.isCodeWrite === 'boolean') return step.isCodeWrite;
      return step.output === 'files' && step.phase !== 'rd' && step.type !== 'checkpoint';
    },

    // Dependency ordering: find next runnable step whose module dependencies have passed build
    pickNextReadyIndex(steps, currentPos, completedModules) {
      if (!Array.isArray(steps) || currentPos >= steps.length) return currentPos;
      const doneSet = completedModules instanceof Set ? completedModules : new Set(completedModules || []);
      const cur = steps[currentPos];
      if (!cur || !cur.dependsOn || cur.dependsOn.length === 0) return currentPos;
      const depsReady = cur.dependsOn.every((d) => doneSet.has(d));
      if (depsReady) return currentPos;
      for (let i = currentPos + 1; i < steps.length; i++) {
        const cand = steps[i];
        if (cand.phase === 'finale') break;
        const ok = !cand.dependsOn || cand.dependsOn.length === 0 || cand.dependsOn.every((d) => doneSet.has(d));
        if (ok) return i;
      }
      return currentPos;
    },

    // Manual "Jump to 5 Ending Cycles Now" — truncates unexecuted middle steps and jumps cleanly to F1
    jumpToEndingCycles(queue, currentPos) {
      if (!Array.isArray(queue)) return { queue: [], nextPos: 0 };
      const f1Idx = queue.findIndex((s) => s.key === 'F1' || s.phase === 'finale');
      if (f1Idx === -1) return { queue, nextPos: currentPos };
      if (currentPos >= f1Idx) return { queue, nextPos: currentPos };
      const executedPrefix = queue.slice(0, currentPos);
      const finaleTail = queue.slice(f1Idx);
      const merged = QUEUE.renumber(executedPrefix.concat(finaleTail));
      return { queue: merged, nextPos: executedPrefix.length };
    },

    shouldAutoOffRamp(currentPos, firstWorkingPos, offRampCap) {
      const cap = Number(offRampCap) || 0;
      if (!firstWorkingPos || firstWorkingPos <= 0 || cap <= 0) return false;
      return (currentPos - firstWorkingPos) >= cap;
    },

    // End 3 Fix-Only Re-Looping: inject targeted fix tasks and restart from End 1
    injectFixOnlyLoop(queue, currentEndPos, fixDescriptions) {
      const fixes = Array.isArray(fixDescriptions) ? fixDescriptions.filter(Boolean) : [];
      if (fixes.length === 0) return { queue, nextPos: currentEndPos };
      const f1Idx = queue.findIndex((s) => s.key === 'F1' || s.phase === 'finale');
      const prefix = queue.slice(0, currentEndPos + 1);
      const fixSteps = fixes.map((desc, i) => ({
        qid: U.uid('fix'),
        key: 'FIX' + (i + 1),
        type: 'step',
        phase: 'finale',
        stage: 5,
        stageName: 'Finale Fix-Loop',
        section: 'Surgical Fix-Only Pass',
        role: 'Best-AI Editor Surgical Fix #' + (i + 1),
        mainTask: String(desc),
        supportTask: 'Apply minimal surgical fix without adding new features; update AI Notice Board.',
        output: 'files',
        skillTag: 'code-editing',
        isCodeWrite: true
      }));
      const freshFinale = FINALE_STEPS.map((def) => Object.assign({}, def, {
        qid: U.uid('f_reloop_' + def.key),
        type: 'step',
        moduleKey: null,
        kind: (queue[0] && queue[0].kind) || 'build'
      }));
      const merged = QUEUE.renumber(prefix.concat(fixSteps, freshFinale));
      return { queue: merged, nextPos: prefix.length, restartedFromEnd1: f1Idx !== -1 };
    },

    // Alpha / Beta Version Snapshots with 1-Click Rollback
    createSnapshot(dynState, vfs, label) {
      if (!dynState) return null;
      if (!Array.isArray(dynState.snapshots)) dynState.snapshots = [];
      const count = dynState.snapshots.length + 1;
      const snap = {
        id: U.uid('snap'),
        label: label || (dynState.firstWorkingPos ? 'Beta-' + count : 'Alpha-' + count),
        createdAt: new Date().toISOString(),
        pos: dynState.pos || 0,
        totalSteps: (dynState.queue || []).length,
        vfsSnapshot: vfs ? JSON.parse(JSON.stringify(vfs)) : null
      };
      dynState.snapshots.push(snap);
      if (dynState.snapshots.length > 15) dynState.snapshots.shift();
      if (DB && typeof DB.put === 'function') {
        try { Promise.resolve(DB.put('versions', { id: snap.id, label: snap.label, createdAt: snap.createdAt, pos: snap.pos, vfsSnapshot: snap.vfsSnapshot })).catch(() => {}); } catch (_) {}
      }
      return snap;
    },

    rollbackSnapshot(dynState, snapshotId, targetVfs) {
      if (!dynState || !Array.isArray(dynState.snapshots)) return null;
      const snap = dynState.snapshots.find((s) => s.id === snapshotId);
      if (!snap) return null;
      dynState.pos = snap.pos || 0;
      if (snap.vfsSnapshot && targetVfs) {
        targetVfs.files = JSON.parse(JSON.stringify(snap.vfsSnapshot.files || {}));
        targetVfs.activePath = snap.vfsSnapshot.activePath || 'index.html';
      }
      return snap;
    },

    // Legacy Classic 50 -> Dynamic Project Engine Auto-Migration (on Update)
    migrateClassic50ToDynamic(legacy) {
      const vfs = VFS.createEmpty ? VFS.createEmpty() : { files: {}, activePath: 'index.html' };
      if (legacy && legacy.htmlCode) VFS.setFile(vfs, 'index.html', legacy.htmlCode);
      if (legacy && legacy.cssCode) VFS.setFile(vfs, 'styles/main.css', legacy.cssCode);
      if (legacy && legacy.jsCode) VFS.setFile(vfs, 'scripts/app.js', legacy.jsCode);
      const queue = QUEUE.buildInitial('update');
      return {
        migratedFromClassic50: true,
        migratedAt: new Date().toISOString(),
        vfs,
        queue,
        pos: 0,
        kind: 'update'
      };
    },

    stepById(steps, qid) { return steps.find((s) => s.qid === qid) || null; },

    stats(steps) {
      const s = { total: 0, beginning: 0, rd: 0, build: 0, checkpoint: 0, finale: 0, modules: 0, expand: 0 };
      const modSet = Object.create(null);
      steps.forEach((st) => {
        if (st.type === 'expand-middle') { s.expand = 1; return; }
        s.total++;
        if (st.phase && s[st.phase] !== undefined) s[st.phase]++;
        if (st.moduleKey) modSet[st.moduleKey] = true;
      });
      s.modules = Object.keys(modSet).length;
      s.checkpoints += 0;
      return s;
    }
  };

})(typeof window !== 'undefined' ? window : globalThis);

// =========================================================================
// v9-core.js — Part 2: step output parser, Token Dynamics engine (adaptive
// learning + MAX_TOKENS retry & 3-strike auto-split policy), the deterministic
// non-AI 3-file minifying compiler with collision-safe script merging, the
// multi-file Link Integrity Checker, device folder auto-save and the
// Node-runnable self-test suite.
// =========================================================================

(function (global) {
  'use strict';

  const V9 = global.V9 || (global.V9 = {});
  const U = V9.u;
  const VFS = V9.vfs;
  const ZIP = V9.zip;
  const ZIP_READ = V9.zipRead;
  const QUEUE = V9.queue;
  const DB = V9.db;

  if (!U || !VFS || !ZIP || !ZIP_READ || !QUEUE || !DB) throw new Error('v9-core part 2 requires part 1');

  // ------------------------------------------------ Step output protocol ---
  // Generated steps emit file blocks:
  //   ===FILE: styles/tokens.css===
  //   <full file content>
  //   ===END FILE===
  // plus optional ===NOTES=== ... ===END NOTES=== for the shared ledger.
  // A markdown-fence fallback (```path) is also accepted.

  const PARSE = V9.parse = {
    FILE_RE: /^[ \t]*=[ \t]*=[ \t]*=[ \t]*FILE:[ \t]*([^\n=]+?)?[ \t]*=[ \t]*=[ \t]*=[ \t]*$/i,
    END_RE: /^[ \t]*=[ \t]*=[ \t]*=[ \t]*END(?:[ \t]+FILE)?[ \t]*=[ \t]*=[ \t]*=[ \t]*$/i,
    NOTES_RE: /^[ \t]*=[ \t]*=[ \t]*=[ \t]*NOTES[ \t]*=[ \t]*=[ \t]*=[ \t]*$/i,

    stripFence(text) {
      let t = String(text || '');
      t = t.replace(/^\uFEFF/, '');
      const m = t.match(/^```[a-zA-Z0-9_.\/-]*[ \t]*\r?\n([\s\S]*?)\r?\n?```\s*$/);
      if (m && m[1].length > t.length * 0.4) return m[1];
      return t;
    },

    fileBlocks(raw) {
      const src = String(raw || '');
      const files = {};
      const proseChunks = [];
      const lines = src.split('\n');
      let mode = 'prose'; // 'prose' | 'file' | 'notes'
      let target = null;
      let buf = [];

      const flushFile = () => {
        if (target) {
          let content = PARSE.stripFence(buf.join('\n')).replace(/\s+$/, '').replace(/^\n+/, '');
          if (content && !content.endsWith('\n')) content += '\n';
          const path = U.normPath(target);
          if (path) files[path] = content;
        }
        target = null;
        buf = [];
      };
      const flushProse = () => {
        if (buf.length) {
          const t = buf.join('\n').trim();
          if (t) proseChunks.push(t);
        }
        buf = [];
      };
      const flushNotes = () => {
        if (buf.length) {
          const t = buf.join('\n').trim();
          if (t) proseChunks.push(t);
        }
        buf = [];
      };

      for (const line of lines) {
        if (mode === 'file') {
          if (PARSE.END_RE.test(line)) { flushFile(); mode = 'prose'; continue; }
          buf.push(line);
          continue;
        }
        if (mode === 'notes') {
          if (PARSE.END_RE.test(line)) { flushNotes(); mode = 'prose'; continue; }
          buf.push(line);
          continue;
        }
        const fm = line.match(PARSE.FILE_RE);
        if (fm) {
          flushProse();
          target = (fm[1] || '').trim();
          buf = [];
          mode = target ? 'file' : 'prose';
          continue;
        }
        if (PARSE.NOTES_RE.test(line)) {
          flushProse();
          buf = [];
          mode = 'notes';
          continue;
        }
        buf.push(line);
      }
      if (mode === 'file') flushFile();
      else { flushProse(); }

      // Fallback: fenced blocks whose info string looks like a path (```js/app.js)
      if (Object.keys(files).length === 0) {
        const fenceRe = /```([a-zA-Z0-9_\/.\/-]+\.[a-zA-Z0-9]+)[ \t]*\r?\n([\s\S]*?)\r?\n```/g;
        let m;
        while ((m = fenceRe.exec(src)) !== null) {
          const path = U.normPath(m[1]);
          if (path && /\.(html|css|js|mjs|json|webmanifest|svg|txt|md)$/i.test(path)) {
            files[path] = m[2].replace(/\s+$/, '\n');
          }
        }
      }
      return { files, prose: proseChunks.join('\n\n') };
    }
  };

  // ------------------------------------------------------ Token Dynamics ---
  const TOK = V9.tok = {
    STORAGE_KEY: 'wbs9_token_profiles',
    MODES: ['saver', 'balanced', 'maxdepth'],
    CATEGORIES: ['planning', 'research', 'blueprint', 'code', 'checkpoint', 'cleanup'],

    // fraction of the user's maxOutputTokens granted per category (balanced)
    CEILINGS: { planning: 0.5, research: 0.5, blueprint: 0.6, code: 1.0, checkpoint: 0.35, cleanup: 0.6 },

    MODE_FACTORS: {
      saver: { code: 0.75, _default: 0.5 },
      balanced: { code: 1.0, _default: 1.0 },
      maxdepth: { code: 1.0, planning: 0.7, _default: 0.9 }
    },

    _cache: null,

    load() {
      if (TOK._cache) return TOK._cache;
      let raw = null;
      try { raw = typeof localStorage !== 'undefined' ? localStorage.getItem(TOK.STORAGE_KEY) : null; } catch (_) {}
      let data = null;
      try { data = raw ? JSON.parse(raw) : null; } catch (_) {}
      TOK._cache = data && typeof data === 'object' ? data : { observations: 0, profiles: {} };
      return TOK._cache;
    },

    save() {
      try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(TOK.STORAGE_KEY, JSON.stringify(TOK._cache));
      } catch (_) {}
      return TOK._cache;
    },

    key(model, projectType, category) {
      return `${model || 'model'}|${projectType || 'app'}|${category || 'planning'}`;
    },

    categoryForStep(stepObj) {
      if (!stepObj) return 'planning';
      if (stepObj.type === 'checkpoint') return 'checkpoint';
      if (stepObj.phase === 'beginning') return stepObj.key === 'B4' ? 'blueprint' : 'planning';
      if (stepObj.phase === 'finale') return stepObj.key === 'F3' || stepObj.key === 'F4' ? 'code' : 'cleanup';
      if (stepObj.phase === 'rd') return 'research';
      if (stepObj.phase === 'build') return stepObj.output === 'files' ? 'code' : 'blueprint';
      return 'planning';
    },

    observe(model, projectType, category, usage, durationMs) {
      const db = TOK.load();
      usage = usage || {};
      const k = TOK.key(model, projectType, category);
      if (!db.profiles[k]) {
        db.profiles[k] = {
          n: 0, promptTokensSum: 0, thoughtsSum: 0, candidatesSum: 0, durationSum: 0,
          maxTokensHits: 0, finishReasons: {}, lastCandidates: 0, lastGranted: 0
        };
      }
      const p = db.profiles[k];
      p.n += 1;
      db.observations += 1;
      p.promptTokensSum += Number(usage.promptTokenCount) || 0;
      p.thoughtsSum += Number(usage.thoughtsTokenCount) || 0;
      p.candidatesSum += Number(usage.candidatesTokenCount) || 0;
      p.durationSum += Number(durationMs) || 0;
      p.lastCandidates = Number(usage.candidatesTokenCount) || 0;
      p.lastGranted = Number(usage.grantedMax) || 0;
      const fr = String(usage.finishReason || 'UNKNOWN');
      p.finishReasons[fr] = (p.finishReasons[fr] || 0) + 1;
      if (fr === 'MAX_TOKENS') p.maxTokensHits += 1;
      TOK.save();
      return p;
    },

    profileFor(model, projectType, category) {
      const db = TOK.load();
      return db.profiles[TOK.key(model, projectType, category)] || null;
    },

    suggestMaxOutput(model, projectType, category, mode, userMax) {
      const userMaxNum = U.clamp(Number(userMax) || 65536, 2048, 65536);
      const cat = TOK.CATEGORIES.includes(category) ? category : 'planning';
      const modeKey = TOK.MODES.includes(mode) ? mode : 'balanced';
      const factor = (TOK.MODE_FACTORS[modeKey][cat] !== undefined ? TOK.MODE_FACTORS[modeKey][cat] : TOK.MODE_FACTORS[modeKey]._default);
      const ceiling = Math.floor(userMaxNum * TOK.CEILINGS[cat] * factor);

      const p = TOK.profileFor(model, projectType, cat);
      let adjust = 1;
      if (p) {
        if (p.maxTokensHits > 0) adjust = 1.4;                 // this bucket starved before -> grant more
        else if (p.n >= 3 && (p.candidatesSum / p.n) < ceiling * 0.25) adjust = 0.7; // consistently tiny -> save headroom
      }
      return Math.floor(U.clamp(ceiling * adjust, 2048, 65536));
    },

    // MAX_TOKENS escalation: strike 1 & 2 raise the ceiling, strike 3 splits.
    retryPlan(strike, currentMax, userMax) {
      const userMaxNum = U.clamp(Number(userMax) || 65536, 2048, 65536);
      const s = Number(strike) || 1;
      if (s <= 1) return { action: 'retry', maxOutputTokens: Math.min(65536, Math.max(Math.floor(currentMax * 1.5), 8192)) };
      if (s === 2) return { action: 'retry', maxOutputTokens: 65536 };
      return { action: 'split', maxOutputTokens: Math.min(65536, Math.max(Math.floor(userMaxNum * 0.5), 4096)) };
    },

    exportJson() {
      return JSON.stringify(TOK.load(), null, 2);
    },

    importJson(text) {
      const data = JSON.parse(String(text || '{}'));
      if (!data || typeof data !== 'object' || !data.profiles) throw new Error('Not a Token Dynamics export');
      TOK._cache = data;
      TOK.save();
      return data;
    },

    tableRows() {
      const db = TOK.load();
      return Object.keys(db.profiles).map((k) => {
        const [model, type, cat] = k.split('|');
        const p = db.profiles[k];
        return {
          key: k, model, type, category: cat,
          n: p.n,
          avgPrompt: Math.round(p.promptTokensSum / p.n),
          avgThoughts: Math.round(p.thoughtsSum / p.n),
          avgCandidates: Math.round(p.candidatesSum / p.n),
          avgDurationMs: Math.round(p.durationSum / p.n),
          maxTokensHits: p.maxTokensHits,
          topFinish: Object.keys(p.finishReasons).sort((a, b) => p.finishReasons[b] - p.finishReasons[a])[0] || '—'
        };
      });
    }
  };

  // =========================================================================
  // DETERMINISTIC NON-AI 3-FILE COMPILER — compileToThreeFiles(vfs)
  // Pure JavaScript: DOM-free parsing, collision-safe classic script merging
  // with IIFE wrapping + window bridging, comment stripping and safe
  // whitespace minification that never breaks strings, regexes or ASI.
  // =========================================================================

  // --- shared JS scanner: tri-state mask — 0 = comment (strippable),
  //     1 = plain code, 2 = string/template/regex (kept verbatim) ---
  function jsCodeMask(code) {
    const src = String(code || '');
    const mask = new Uint8Array(src.length);
    let i = 0;
    let prevSig = ''; // last significant char
    const KEYWORDS_BEFORE_REGEX = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);
    let wordBuf = '';

    function regexCanStart() {
      if (!prevSig) return true;
      if (/[(,=:[!&|?{};+\-*%~^<>]/.test(prevSig)) return true;
      if (wordBuf && KEYWORDS_BEFORE_REGEX.has(wordBuf)) return true;
      return false;
    }

    while (i < src.length) {
      const c = src[i];
      const next = src[i + 1];
      if (c === '/' && next === '/') {
        while (i < src.length && src[i] !== '\n') { mask[i] = 0; i++; }
        continue;
      }
      if (c === '/' && next === '*') {
        mask[i] = 0; mask[i + 1] = 0; i += 2;
        while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) { mask[i] = 0; i++; }
        if (i < src.length) { mask[i] = 0; mask[i + 1] = 0; i += 2; }
        continue;
      }
      if (c === '"' || c === "'") {
        const quote = c;
        mask[i] = 2; i++;
        while (i < src.length) {
          mask[i] = 2;
          if (src[i] === '\\') { mask[i + 1] = 2; i += 2; continue; }
          if (src[i] === quote || src[i] === '\n') { i++; break; }
          i++;
        }
        prevSig = quote; wordBuf = '';
        continue;
      }
      if (c === '`') {
        mask[i] = 2; i++;
        let braceDepth = 0;
        while (i < src.length) {
          mask[i] = 2;
          if (src[i] === '\\') { mask[i + 1] = 2; i += 2; continue; }
          if (src[i] === '`' && braceDepth === 0) { i++; break; }
          if (src[i] === '$' && src[i + 1] === '{') { mask[i] = 2; mask[i + 1] = 2; i += 2; braceDepth++; continue; }
          if (src[i] === '}' && braceDepth > 0) { braceDepth--; i++; continue; }
          i++;
        }
        prevSig = '`'; wordBuf = '';
        continue;
      }
      if (c === '/' && regexCanStart()) {
        // try regex literal
        let j = i + 1;
        let inClass = false;
        let ok = true;
        while (j < src.length) {
          const cj = src[j];
          if (cj === '\\') { j += 2; continue; }
          if (cj === '\n') { ok = false; break; }
          if (cj === '[') inClass = true;
          else if (cj === ']') inClass = false;
          else if (cj === '/' && !inClass) break;
          j++;
        }
        if (ok && j < src.length) {
          let k = j + 1;
          while (k < src.length && /[a-z]/i.test(src[k])) k++;
          for (let m = i; m < k; m++) mask[m] = 2;
          i = k;
          prevSig = ')'; wordBuf = '';
          continue;
        }
      }
      if (/\s/.test(c)) {
        mask[i] = 1; // whitespace is code-ish but not significant
        i++;
        continue;
      }
      mask[i] = 1;
      if (/[\w$]/.test(c)) {
        wordBuf = (wordBuf + c).slice(-12);
      } else {
        wordBuf = '';
      }
      prevSig = c;
      i++;
    }
    return mask;
  }

  function maskedText(code, mask) {
    let out = '';
    for (let i = 0; i < code.length; i++) if (mask[i]) out += code[i];
    return out;
  }

  function stripJsComments(code) {
    const src = String(code || '');
    const mask = jsCodeMask(src);
    let out = '';
    let i = 0;
    while (i < src.length) {
      if (mask[i] !== 0) { out += src[i]; i++; continue; }
      // comment run: replace with a space, or a newline if it spanned lines (ASI-safe)
      let j = i;
      let spannedLines = false;
      while (j < src.length && mask[j] === 0) {
        if (src[j] === '\n') spannedLines = true;
        j++;
      }
      out += spannedLines ? '\n' : ' ';
      i = j;
    }
    return out;
  }

  function minifyJs(code) {
    const stripped = stripJsComments(code);
    const mask = jsCodeMask(stripped);
    const lines = [];
    let line = '';
    for (let i = 0; i < stripped.length; i++) {
      const ch = stripped[i];
      if (ch === '\n') { lines.push(line); line = ''; continue; }
      if ((ch === ' ' || ch === '\t') && mask[i] === 1) {
        if (line.length > 0 && line[line.length - 1] !== ' ') line += ' ';
        continue;
      }
      line += ch;
    }
    lines.push(line);
    return lines.map((l) => l.replace(/[ \t]+$/, '')).filter((l) => l.trim().length > 0).join('\n');
  }

  // --- top-level declaration scanner ---
  function topLevelNames(code) {
    const src = String(code || '');
    const mask = jsCodeMask(src);
    const names = [];
    let depth = 0;
    let i = 0;
    const isCode = (idx) => mask[idx] === 1;

    while (i < src.length) {
      const c = src[i];
      if (!isCode(i)) { i++; continue; }
      if (c === '{' || c === '(' || c === '[') { depth++; i++; continue; }
      if (c === '}' || c === ')' || c === ']') { depth = Math.max(0, depth - 1); i++; continue; }
      if (depth === 0 && /[A-Za-z_$]/.test(c)) {
        // read the whole word
        let j = i;
        while (j < src.length && /[\w$]/.test(src[j]) && isCode(j)) j++;
        const word = src.slice(i, j);
        const before = (() => {
          let k = i - 1;
          while (k >= 0 && /[ \t]/.test(src[k])) k--;
          return k >= 0 ? src[k] : '';
        })();
        const after = (() => {
          let k = j;
          while (k < src.length && /[ \t]/.test(src[k])) k++;
          return src.slice(k, k + 24);
        })();

        if (word === 'function' && /^\s*[A-Za-z_$][\w$]*\s*\(/.test(after)) {
          const m = after.match(/^\s*([A-Za-z_$][\w$]*)\s*\(/);
          if (m) names.push({ name: m[1], kind: 'function' });
        } else if ((word === 'var' || word === 'let' || word === 'const') && before !== '.') {
          if (/^\s*[A-Za-z_$][\w$]*/.test(after)) {
            const m = after.match(/^\s*([A-Za-z_$][\w$]*)/);
            if (m && m[1] !== 'function') names.push({ name: m[1], kind: word });
          } else if (/^\s*[{[]/.test(after)) {
            // destructuring head: capture identifiers up to '=' (bounded)
            const head = after.slice(0, 240).split('=')[0];
            const ids = head.match(/[A-Za-z_$][\w$]*/g) || [];
            ids.forEach((id) => {
              if (!['const', 'let', 'var', 'of', 'in', 'as'].includes(id)) names.push({ name: id, kind: word });
            });
          }
        } else if (word === 'class' && /^\s*[A-Za-z_$][\w$]*\s*(extends[\s\S]{0,60})?\{/.test(after)) {
          const m = after.match(/^\s*([A-Za-z_$][\w$]*)/);
          if (m) names.push({ name: m[1], kind: 'class' });
        }
        i = j;
        continue;
      }
      i++;
    }
    // dedupe
    const seen = Object.create(null);
    return names.filter((n) => (seen[n.name] ? false : (seen[n.name] = true)));
  }

  // --- CSS scanner + minifier ---
  function stripCssComments(css) {
    const src = String(css || '');
    let out = '';
    let i = 0;
    while (i < src.length) {
      const c = src[i];
      if (c === '/' && src[i + 1] === '*') {
        let j = i + 2;
        while (j < src.length && !(src[j] === '*' && src[j + 1] === '/')) j++;
        out += ' ';
        i = j + 2;
        continue;
      }
      if (c === '"' || c === "'") {
        const q = c;
        out += c; i++;
        while (i < src.length) {
          out += src[i];
          if (src[i] === '\\') { out += src[i + 1] || ''; i += 2; continue; }
          if (src[i] === q) { i++; break; }
          i++;
        }
        continue;
      }
      out += c;
      i++;
    }
    return out;
  }

  function minifyCss(css) {
    const noComments = stripCssComments(css);
    let out = '';
    let i = 0;
    while (i < noComments.length) {
      const c = noComments[i];
      if (c === '"' || c === "'") {
        const q = c;
        out += c; i++;
        while (i < noComments.length) {
          out += noComments[i];
          if (noComments[i] === '\\') { out += noComments[i + 1] || ''; i += 2; continue; }
          if (noComments[i] === q) { i++; break; }
          i++;
        }
        continue;
      }
      if (/\s/.test(c)) {
        // collapse whitespace; drop it entirely around structural punctuation
        let j = i;
        while (j < noComments.length && /\s/.test(noComments[j])) j++;
        const prev = out.slice(-1);
        const nextCh = noComments[j] || '';
        if (/[{};:,>]/.test(prev) || /[{:,>]/.test(nextCh) || nextCh === ';' || nextCh === '}') {
          // drop the whitespace (keep a single space after ',' inside selectors/values)
          if (prev === ',' || nextCh === ',') out += ' ';
        } else {
          out += ' ';
        }
        i = j;
        continue;
      }
      out += c;
      i++;
    }
    return out.replace(/;\s*}/g, '}').trim();
  }

  function extractRootBlocks(css) {
    // returns { root: 'merged declarations', rest: css without top-level :root{} blocks }
    const src = String(css || '');
    let rest = '';
    const decls = [];
    let i = 0;
    while (i < src.length) {
      const c = src[i];
      if (c === '"' || c === "'") {
        const q = c;
        let j = i + 1;
        while (j < src.length) {
          if (src[j] === '\\') { j += 2; continue; }
          if (src[j] === q) break;
          j++;
        }
        rest += src.slice(i, j + 1);
        i = j + 1;
        continue;
      }
      if (c === '/' && src[i + 1] === '*') {
        let j = i + 2;
        while (j < src.length && !(src[j] === '*' && src[j + 1] === '/')) j++;
        rest += ' ';
        i = j + 2;
        continue;
      }
      if (c === ':') {
        const m = src.slice(i).match(/^:\s*root\s*\{/);
        if (m) {
          // only top-level :root — verify by scanning back for unbalanced brace
          const before = src.slice(0, i).replace(/\/\*[\s\S]*?\*\//g, '');
          const opens = (before.match(/\{/g) || []).length;
          const closes = (before.match(/\}/g) || []).length;
          if (opens === closes) {
            const bodyStart = i + m[0].length;
            let depth = 1;
            let j = bodyStart;
            while (j < src.length && depth > 0) {
              if (src[j] === '{') depth++;
              else if (src[j] === '}') depth--;
              j++;
            }
            const body = src.slice(bodyStart, j - 1);
            body.split(';').map((d) => d.trim()).filter(Boolean).forEach((d) => decls.push(d));
            i = j;
            continue;
          }
        }
      }
      rest += c;
      i++;
    }
    const mergedMap = new Map();
    decls.forEach((d) => {
      const ci = d.indexOf(':');
      if (ci > 0) mergedMap.set(d.slice(0, ci).trim(), d.slice(ci + 1).trim());
    });
    const merged = Array.from(mergedMap.entries()).map(([k, v]) => `${k}:${v}`).join(';');
    return { root: merged, rest };
  }

  function collectImports(css, fromDir, vfs, seen, log, depth) {
    // inline local @import statements (recursive, cycle-guarded)
    let out = String(css || '');
    const re = /@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?\s*([^;]*);/g;
    let m;
    const replacements = [];
    while ((m = re.exec(out)) !== null) {
      const rawRef = m[1];
      if (/^(https?:)?\/\//i.test(rawRef) || /^data:/i.test(rawRef)) continue; // external — keep
      const target = U.normPath(fromDir ? fromDir + '/' + rawRef : rawRef);
      const f = VFS.getFile(vfs, target);
      if (!f || f.kind !== 'text') {
        replacements.push({ from: m[0], to: '' });
        log.push({ severity: 'warn', detail: `@import "${rawRef}" not found in VFS (from ${fromDir || './'}) — dropped.` });
        continue;
      }
      if (seen.has(target)) {
        replacements.push({ from: m[0], to: '' });
        log.push({ severity: 'warn', detail: `@import cycle detected for ${target} — second import dropped.` });
        continue;
      }
      seen.add(target);
      const inner = depth < 8 ? collectImports(f.content, U.dirname(target), vfs, seen, log, depth + 1) : f.content;
      replacements.push({ from: m[0], to: inner });
    }
    replacements.forEach((r) => { out = out.replace(r.from, r.to); });
    return out;
  }

  const COMPILE = V9.compile = {
    jsCodeMask, stripJsComments, minifyJs, topLevelNames, stripCssComments, minifyCss,

    htmlRefs(html) {
      const out = { styles: [], scripts: [], scriptIsModule: [], assets: [] };
      const src = String(html || '');
      let m;
      const linkRe = /<link\b[^>]*>/gi;
      while ((m = linkRe.exec(src)) !== null) {
        const tag = m[0];
        if (!/rel\s*=\s*["']?stylesheet/i.test(tag)) continue;
        const href = (tag.match(/href\s*=\s*["']([^"']+)["']/i) || [])[1];
        if (href) out.styles.push(href);
      }
      const scriptRe = /<script\b[^>]*>\s*<\/script>/gi;
      while ((m = scriptRe.exec(src)) !== null) {
        const tag = m[0];
        const srcAttr = (tag.match(/src\s*=\s*["']([^"']+)["']/i) || [])[1];
        if (srcAttr) {
          out.scripts.push(srcAttr);
          out.scriptIsModule.push(/type\s*=\s*["']module["']/i.test(tag));
        }
      }
      const attrRe = /\b(?:src|poster|data|href)\s*=\s*["']([^"']+)["']/gi;
      while ((m = attrRe.exec(src)) !== null) {
        const ref = m[1];
        if (/^(https?:)?\/\//i.test(ref) || /^data:/i.test(ref) || /^#/.test(ref) || /^mailto:/i.test(ref)) continue;
        if (out.styles.includes(ref) || out.scripts.includes(ref)) continue;
        if (/\.(png|jpe?g|webp|gif|svg|ico|woff2?|ttf|otf|mp3|wav|ogg|mp4|webm)$/i.test(ref)) out.assets.push(ref);
      }
      return out;
    },

    resolveRef(ref, fromDir) {
      if (/^(https?:)?\/\//i.test(ref) || /^data:/i.test(ref) || /^(mailto|tel):/i.test(ref) || ref.startsWith('#')) return null;
      let r = ref.replace(/^\.\//, '');
      if (r.startsWith('/')) r = r.slice(1);
      return U.normPath(fromDir ? fromDir + '/' + r : r);
    },

    mergeCss(paths, vfs, log) {
      const roots = [];
      const bodies = [];
      const layerNames = [];
      const seen = new Set();
      paths.forEach((p) => {
        const f = VFS.getFile(vfs, p);
        if (!f || f.kind !== 'text') { log.push({ severity: 'warn', detail: `CSS file missing in VFS: ${p}` }); return; }
        let css = collectImports(f.content, U.dirname(p), vfs, seen, log, 0);
        // hoist @layer order statements
        css = css.replace(/@layer\s+([A-Za-z0-9_-][\w\s,.-]*?)\s*;/g, (whole, names) => {
          names.split(',').map((s) => s.trim()).filter(Boolean).forEach((n) => { if (!layerNames.includes(n)) layerNames.push(n); });
          return '';
        });
        const { root, rest } = extractRootBlocks(css);
        if (root) roots.push(root);
        bodies.push(minifyCss(rest));
      });
      const parts = [];
      if (layerNames.length) parts.push(`@layer ${layerNames.join(',')};`);
      if (roots.length) parts.push(`:root{${roots.join(';')}}`);
      bodies.forEach((b) => { if (b.trim()) parts.push(b); });
      return parts.join('\n');
    },

    mergeJs(paths, vfs, html, log) {
      const files = [];
      paths.forEach((p) => {
        const f = VFS.getFile(vfs, p);
        if (!f || f.kind !== 'text') { log.push({ severity: 'warn', detail: `JS file missing in VFS: ${p}` }); return; }
        files.push({ path: p, code: f.content });
      });
      if (!files.length) return '';

      const declsPerFile = files.map((f) => topLevelNames(f.code));
      const declCounts = Object.create(null);
      declsPerFile.forEach((decls) => {
        decls.forEach((d) => { declCounts[d.name] = (declCounts[d.name] || 0) + 1; });
      });
      const collisions = Object.keys(declCounts).filter((n) => declCounts[n] > 1);
      if (collisions.length) {
        log.push({ severity: 'info', detail: `Top-level name collisions: ${collisions.join(', ')} — colliding files are IIFE-wrapped with explicit window bridging.` });
      }

      const htmlWords = new Set(U.words(String(html || '')));
      const chunks = [];
      files.forEach((f, idx) => {
        const decls = declsPerFile[idx];
        const hasCollision = decls.some((d) => collisions.includes(d.name));
        const minified = minifyJs(f.code);
        if (!hasCollision) {
          chunks.push({ path: f.path, code: minified, wrapped: false });
          return;
        }
        // names to bridge: declared here AND referenced by any other file or in the HTML
        const others = files.filter((x) => x !== f).map((x) => x.code).join('\n') + '\n' + String(html || '');
        const otherWords = new Set(U.words(others));
        const bridges = decls
          .map((d) => d.name)
          .filter((n) => otherWords.has(n) || htmlWords.has(n));
        const seenBridge = new Set();
        const uniqBridges = bridges.filter((b) => (seenBridge.has(b) ? false : (seenBridge.add(b), true)));
        const bridgeCode = uniqBridges.length
          ? '\n;' + uniqBridges.map((n) => `window[${JSON.stringify(n)}]=typeof ${n}!=="undefined"?${n}:window[${JSON.stringify(n)}];`).join('\n')
          : '';
        chunks.push({
          path: f.path,
          code: `/* ${f.path} (namespace-wrapped: collision-safe merge) */\n(function(){\n${minified}\n${bridgeCode}\n})();`,
          wrapped: true
        });
      });
      return chunks.map((c) => c.code).join('\n;\n');
    },

    toThreeFiles(vfs, opts) {
      opts = opts || {};
      const log = [];
      const entry = VFS.hasFile(vfs, 'index.html') ? 'index.html'
        : VFS.listPaths(vfs).find((p) => /\.html?$/i.test(p));
      if (!entry) {
        return { ok: false, html: '', css: '', js: '', log: [{ severity: 'error', detail: 'No HTML entry file in VFS.' }] };
      }
      const htmlFile = VFS.getFile(vfs, entry);
      const baseDir = U.dirname(entry);
      let html = htmlFile.content;

      const refs = COMPILE.htmlRefs(html);
      const cssPaths = [];
      refs.styles.forEach((ref) => {
        const resolved = COMPILE.resolveRef(ref, baseDir);
        if (!resolved) return; // external CDN
        cssPaths.push(resolved);
      });
      const jsPaths = [];
      refs.scripts.forEach((ref, i) => {
        const resolved = COMPILE.resolveRef(ref, baseDir);
        if (!resolved) return;
        jsPaths.push(resolved);
        if (refs.scriptIsModule[i]) {
          log.push({ severity: 'warn', detail: `${ref} is an ES module — the compiled bundle uses classic scripts. Verify no import/export statements survive, or keep the multi-file build.` });
        }
      });

      // v9.1: the deterministic 3-File Compiler strips/excludes ALL notes/*.json
      // library files from the compiled playable app bundle — the notes library
      // is a development-time asset (it ships in the project folder ZIP and the
      // device folder auto-save, never in the compiled 3-file app).
      const notesExcluded = [];
      const keepNonNotes = (p) => {
        if (/^notes\//i.test(p)) { notesExcluded.push(p); return false; }
        return true;
      };
      const cssPathsKept = cssPaths.filter(keepNonNotes);
      const jsPathsKept = jsPaths.filter(keepNonNotes);
      if (notesExcluded.length) {
        log.push({ severity: 'info', detail: `Excluded notes library file(s) from the 3-file bundle (dev-time assets only): ${notesExcluded.join(', ')}.` });
      }

      const css = COMPILE.mergeCss(cssPathsKept, vfs, log);
      const js = COMPILE.mergeJs(jsPathsKept, vfs, html, log);

      // ---- rewrite html ----
      refs.styles.forEach((ref) => {
        const resolved = COMPILE.resolveRef(ref, baseDir);
        if (!resolved) return;
        const re = new RegExp('<link\\b[^>]*href\\s*=\\s*["\']' + U.escapeRe(ref) + '["\'][^>]*>', 'gi');
        html = html.replace(re, '');
      });
      refs.scripts.forEach((ref) => {
        const re = new RegExp('<script\\b[^>]*src\\s*=\\s*["\']' + U.escapeRe(ref) + '["\'][^>]*>\\s*<\\/script>', 'gi');
        html = html.replace(re, '');
      });
      // inline local binary assets as data URLs so the 3-file bundle is self-contained
      refs.assets.forEach((ref) => {
        const resolved = COMPILE.resolveRef(ref, baseDir);
        if (!resolved) return;
        const f = VFS.getFile(vfs, resolved);
        if (!f) {
          log.push({ severity: 'warn', detail: `Asset ${ref} missing in VFS — path left as-is in the compiled HTML.` });
          return;
        }
        let dataUrl = null;
        if (f.kind === 'binary') dataUrl = f.dataUrl;
        else if (VFS.mimeFor(resolved) === 'image/svg+xml') dataUrl = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(f.content);
        if (dataUrl) {
          const re = new RegExp('([="\'\\(])\\s*' + U.escapeRe(ref) + '\\s*([)"\'])', 'g');
          html = html.replace(re, (whole, a, b) => a + dataUrl + b);
        }
      });

      const headLink = '<link rel="stylesheet" href="./style.css" />';
      if (/<\/head>/i.test(html)) html = html.replace(/<\/head>/i, () => `  ${headLink}\n</head>`);
      else if (/<head[^>]*>/i.test(html)) html = html.replace(/<head([^>]*)>/i, (m) => `${m}\n  ${headLink}`);
      else html = headLink + '\n' + html;

      const bodyScript = '<script defer src="./script.js"><\/script>';
      if (/<\/body>/i.test(html)) html = html.replace(/<\/body>/i, () => `  ${bodyScript}\n</body>`);
      else html = html + '\n' + bodyScript;

      const ok = !log.some((l) => l.severity === 'error');
      return {
        ok, html: html.trim() + '\n', css: css ? css + '\n' : '', js: js ? js + '\n' : '',
        log, cssPaths: cssPathsKept, jsPaths: jsPathsKept, entry, notesExcluded
      };
    }
  };

  // ------------------------------------------------ Link Integrity Checker
  const INTEGRITY = V9.integrity = {
    check(vfs) {
      const findings = [];
      const htmlPaths = VFS.listPaths(vfs).filter((p) => /\.html?$/i.test(p));
      if (!htmlPaths.length) {
        findings.push({ severity: 'error', file: 'vfs', kind: 'entry', ref: '', detail: 'No .html entry file in the project.' });
        return findings;
      }
      htmlPaths.forEach((hp) => {
        const f = VFS.getFile(vfs, hp);
        const dir = U.dirname(hp);
        const refs = COMPILE.htmlRefs(f.content);
        refs.styles.concat(refs.scripts).forEach((ref, i) => {
          const isScript = i >= refs.styles.length;
          const resolved = COMPILE.resolveRef(ref, dir);
          if (!resolved) return;
          if (!VFS.hasFile(vfs, resolved)) {
            findings.push({ severity: 'error', file: hp, kind: isScript ? 'script' : 'stylesheet', ref, detail: `${isScript ? '<script src>' : '<link href>'} "${ref}" does not resolve to a VFS file.` });
          }
        });
        refs.assets.forEach((ref) => {
          const resolved = COMPILE.resolveRef(ref, dir);
          if (!resolved) return;
          if (!VFS.hasFile(vfs, resolved)) {
            findings.push({ severity: 'warn', file: hp, kind: 'asset', ref, detail: `Asset "${ref}" not found in VFS.` });
          }
        });
      });
      VFS.listPaths(vfs).filter((p) => /\.css$/i.test(p)).forEach((cp) => {
        const f = VFS.getFile(vfs, cp);
        const dir = U.dirname(cp);
        const importRe = /@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?/g;
        let m;
        while ((m = importRe.exec(f.content)) !== null) {
          const ref = m[1];
          if (/^(https?:)?\/\//i.test(ref) || /^data:/i.test(ref)) continue;
          const resolved = COMPILE.resolveRef(ref, dir);
          if (resolved && !VFS.hasFile(vfs, resolved)) {
            findings.push({ severity: 'error', file: cp, kind: 'import', ref, detail: `@import "${ref}" does not resolve.` });
          }
        }
        const urlRe = /url\(\s*["']?([^"')]+)["']?\s*\)/g;
        while ((m = urlRe.exec(f.content)) !== null) {
          const ref = m[1];
          if (/^(https?:)?\/\/|^data:|^#/.test(ref)) continue;
          const resolved = COMPILE.resolveRef(ref, dir);
          if (resolved && !VFS.hasFile(vfs, resolved)) {
            findings.push({ severity: 'warn', file: cp, kind: 'asset', ref, detail: `url(${ref}) not found in VFS.` });
          }
        }
      });
      VFS.listPaths(vfs).filter((p) => /\.m?js$/i.test(p)).forEach((jp) => {
        const f = VFS.getFile(vfs, jp);
        const fetchRe = /(?:fetch|import)\(\s*["']([^"']+)["']/g;
        let m;
        while ((m = fetchRe.exec(f.content)) !== null) {
          const ref = m[1];
          if (/^(https?:)?\/\/|^data:|^blob:/.test(ref)) continue;
          const resolved = COMPILE.resolveRef(ref, '');
          if (resolved && !VFS.hasFile(vfs, resolved)) {
            findings.push({ severity: 'error', file: jp, kind: 'fetch', ref, detail: `fetch("${ref}") does not resolve to a VFS file.` });
          }
        }
      });
      if (!VFS.hasFile(vfs, 'index.html')) {
        findings.push({ severity: 'warn', file: 'vfs', kind: 'entry', ref: 'index.html', detail: 'No index.html at the VFS root — fine for libraries, but preview and hosting expect one.' });
      }
      return findings;
    }
  };

  // -------------------------------------------------- Device folder saving
  const DISK = V9.disk = {
    supported() { return typeof global.showDirectoryPicker === 'function'; },
    async pickRoot() {
      if (!DISK.supported()) throw new Error('File System Access API unavailable — use the ZIP fallback.');
      const handle = await global.showDirectoryPicker({ mode: 'readwrite' });
      await DB.kvSet('diskRoot', handle);
      return handle;
    },
    async getRoot() {
      const handle = await DB.kvGet('diskRoot');
      if (!handle) return null;
      try {
        const perm = await handle.queryPermission({ mode: 'readwrite' });
        if (perm === 'granted') return handle;
        const req = await handle.requestPermission({ mode: 'readwrite' });
        return req === 'granted' ? handle : null;
      } catch (_) { return null; }
    },
    async clearRoot() { await DB.kvSet('diskRoot', null); },
    async saveVersion(projectName, versionLabel, vfs) {
      const root = await DISK.getRoot();
      if (!root) throw new Error('No linked device folder.');
      const folderName = `${U.sanitizeFolder(projectName)}/${U.sanitizeFolder(versionLabel || 'version')}`;
      let dir = root;
      for (const seg of folderName.split('/')) {
        dir = await dir.getDirectoryHandle(seg, { create: true });
      }
      const results = { written: 0, failed: [] };
      for (const p of VFS.listPaths(vfs)) {
        try {
          const segs = p.split('/');
          const name = segs.pop();
          let fd = dir;
          for (const s of segs) fd = await fd.getDirectoryHandle(s, { create: true });
          const fh = await fd.getFileHandle(name, { create: true });
          const w = await fh.createWritable();
          const f = vfs.files[p];
          if (f.kind === 'binary') {
            const b64 = String(f.dataUrl || '').split(',')[1] || '';
            const bin = atob(b64);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            await w.write(bytes);
          } else {
            await w.write(f.content);
          }
          await w.close();
          results.written++;
        } catch (err) {
          results.failed.push({ path: p, error: String(err && err.message || err) });
        }
      }
      return results;
    }
  };

  // ---------------------------------------------------------- Self tests ---
  const SELFTEST = V9.selfTest = {
    results: [],
    async check(name, fn) {
      try {
        const r = await fn();
        if (r === false) throw new Error('returned false');
        SELFTEST.results.push({ name, pass: true, detail: r || '' });
        return true;
      } catch (err) {
        SELFTEST.results.push({ name, pass: false, detail: String(err && err.message || err) });
        return false;
      }
    },
    async run(extra) {
      SELFTEST.results = [];
      const enc = new TextEncoder();

      await SELFTEST.check('VFS basics', () => {
        const v = VFS.create();
        VFS.setFile(v, 'styles/./tokens.css', 'a{}');
        VFS.setFile(v, 'scripts/../scripts/app.js', 'b{}');
        if (!VFS.hasFile(v, 'styles/tokens.css') || !VFS.hasFile(v, 'scripts/app.js')) throw new Error('path normalization failed');
        if (VFS.count(v) !== 2) throw new Error('count wrong');
        VFS.ensureCore(v, 'Test');
        if (!VFS.hasFile(v, 'index.html') || !VFS.hasFile(v, 'notes.txt')) throw new Error('ensureCore failed');
        const l = VFS.legacyOf(v);
        if (!l.html.includes('Test')) throw new Error('legacy bridge failed');
        return 'ok';
      });

      await SELFTEST.check('ZIP writer/reader round-trip (stored)', async () => {
        const entries = [
          { name: 'a.txt', content: 'hello world' },
          { name: 'dir/b.json', content: '{"x":1}' }
        ];
        const blob = ZIP.blobFromEntries(entries);
        const ab = typeof blob.arrayBuffer === 'function' ? await blob.arrayBuffer() : (blob.p ? (() => { const parts = (blob.p || []).map(x => x instanceof Uint8Array ? x : new TextEncoder().encode(String(x))); const total = parts.reduce((a, b) => a + b.byteLength, 0); const out = new Uint8Array(total); let off = 0; parts.forEach(p => { out.set(p, off); off += p.byteLength; }); return out.buffer; })() : await new Response(blob).arrayBuffer());
        const buf = new Uint8Array(ab);
        const read = ZIP_READ.fromBytes(buf);
        if (read.length !== 2) throw new Error('entry count ' + read.length);
        if (ZIP_READ.text(read[0].bytes) !== 'hello world') throw new Error('text mismatch');
        if (ZIP_READ.text(read[1].bytes) !== '{"x":1}') throw new Error('nested text mismatch');
        return 'ok';
      });

      if (extra && typeof extra.deflateRawSync === 'function') {
        await SELFTEST.check('ZIP reader inflate (deflated)', () => {
          const content = 'deflate me '.repeat(200);
          const bytes = enc.encode(content);
          const comp = new Uint8Array(extra.deflateRawSync(Buffer.from(bytes)));
          const out = ZIP_READ.inflateRaw(comp);
          if (ZIP_READ.text(out) !== content) throw new Error('inflate mismatch');
          return 'ok';
        });
      }

      await SELFTEST.check('Dynamic queue invariants', () => {
        const q0 = QUEUE.buildInitial('build');
        if (q0.length !== 11) throw new Error('initial queue length ' + q0.length);
        if (q0.filter((s) => s.type === 'expand-middle').length !== 1) throw new Error('missing expand marker');
        if (q0.some((s) => s.type === 'step' && !s.stageName)) throw new Error('initial steps missing a stage name');
        const modules = QUEUE.defaultModules({ projectType: 'app', complexity: 'balanced-complete' });
        const q1 = QUEUE.expandQueue(q0, modules, 1000);
        const st = QUEUE.stats(q1);
        if (st.total < 50) throw new Error('total below floor: ' + st.total);
        if (st.checkpoint < 10) throw new Error('checkpoints below 10: ' + st.checkpoint);
        if (st.modules !== modules.length) throw new Error('module count mismatch');
        if (st.total !== q1.length) throw new Error('renumber mismatch');
        const nums = q1.filter((s) => s.type !== 'expand-middle').map((s) => s.num);
        for (let i = 0; i < nums.length; i++) if (nums[i] !== i + 1) throw new Error('numbering gap at ' + i);
        const capped = QUEUE.enforceCap(JSON.parse(JSON.stringify(q1)), 60);
        if (capped.length > 66) throw new Error('cap enforcement too loose: ' + capped.length);
        return `total=${st.total} checkpoints=${st.checkpoint} modules=${st.modules} capped=${capped.length}`;
      });

      await SELFTEST.check('Step output parser', () => {
        const raw = [
          'Some prose about the step.',
          '===FILE: styles/tokens.css===',
          ':root{--a:1}',
          '===END FILE===',
          '===FILE: scripts/app.js===',
          '```js',
          'console.log(1)',
          '```',
          '===END FILE===',
          '===NOTES===',
          'ledger line',
          '===END NOTES==='
        ].join('\n');
        const r = PARSE.fileBlocks(raw);
        if (r.files['styles/tokens.css'] !== ':root{--a:1}\n') throw new Error('css block: ' + JSON.stringify(r.files));
        if (!r.files['scripts/app.js'].includes('console.log(1)')) throw new Error('fenced js block');
        if (!r.prose.includes('ledger line')) throw new Error('notes prose');
        return Object.keys(r.files).length + ' files';
      });

      await SELFTEST.check('Token dynamics suggest + retry', () => {
        const s1 = TOK.suggestMaxOutput('m', 'app', 'code', 'balanced', 65536);
        const s2 = TOK.suggestMaxOutput('m', 'app', 'planning', 'balanced', 65536);
        if (s1 <= s2) throw new Error('code should out-grant planning');
        if (s1 > 65536 || s2 < 2048) throw new Error('bounds');
        const r1 = TOK.retryPlan(1, 8000, 65536);
        if (r1.action !== 'retry' || r1.maxOutputTokens <= 8000) throw new Error('retry 1');
        const r3 = TOK.retryPlan(3, 65536, 65536);
        if (r3.action !== 'split') throw new Error('strike 3 must split');
        return 'ok';
      });

      await SELFTEST.check('Compiler: CSS merge', () => {
        const vfs = VFS.create();
        VFS.setFile(vfs, 'styles/base.css', '@import "./tokens.css";\nbody{margin:0}');
        VFS.setFile(vfs, 'styles/tokens.css', ':root{--a:1;--b:2}\n/* comment */ .x{color:var(--a)}');
        const log = [];
        const css = COMPILE.mergeCss(['styles/base.css'], vfs, log);
        if (!css.includes(':root{--a:1;--b:2}')) throw new Error('root merge: ' + css);
        if (!css.includes('.x{color:var(--a)}')) throw new Error('minified body: ' + css);
        if (css.includes('@import')) throw new Error('import not inlined');
        return 'ok';
      });

      await SELFTEST.check('Compiler: JS merge with collisions + string safety', () => {
        const vfs = VFS.create();
        VFS.setFile(vfs, 'scripts/a.js', 'function helper(){return "a /* not a comment */"}\nvar shared = 1;\nconst keep = "http://x"; // trailing\n');
        VFS.setFile(vfs, 'scripts/b.js', 'function helper(){return 2}\nvar shared = 2;\nif (shared) { console.log(helper(), keep); }\n');
        const log = [];
        const js = COMPILE.mergeJs(['scripts/a.js', 'scripts/b.js'], vfs, '<button onclick="helper()">go</button>', log);
        if (!/namespace-wrapped/.test(js)) throw new Error('expected IIFE wrapping');
        if (!/window\["helper"\]/.test(js)) throw new Error('expected window bridging for helper');
        if (!js.includes('"http://x"')) throw new Error('string literal lost');
        if (js.includes('// trailing')) throw new Error('line comment survived');
        if (!js.includes('(function(){')) throw new Error('no IIFE');
        return 'ok';
      });

      await SELFTEST.check('Compiler: full 3-file build', () => {
        const vfs = VFS.create();
        VFS.setFile(vfs, 'index.html', '<!DOCTYPE html><html><head><title>T</title><link rel="stylesheet" href="./styles/a.css"></head><body><img src="./assets/logo.svg"><script defer src="./scripts/a.js"></script><script defer src="./scripts/b.js"></script></body></html>');
        VFS.setFile(vfs, 'styles/a.css', ':root{--x:1}\nbody{background:#000}');
        VFS.setFile(vfs, 'scripts/a.js', 'var boot = 1;');
        VFS.setFile(vfs, 'scripts/b.js', 'console.log(boot);');
        VFS.setFile(vfs, 'assets/logo.svg', '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
        const out = COMPILE.toThreeFiles(vfs);
        if (!out.ok) throw new Error('build failed: ' + JSON.stringify(out.log));
        if (!out.html.includes('./style.css') || !out.html.includes('./script.js')) throw new Error('rewrite failed');
        if (out.html.includes('styles/a.css')) throw new Error('old link survived');
        if (!out.css.includes('--x:1')) throw new Error('css missing');
        if (!out.js.includes('boot')) throw new Error('js missing');
        if (!out.html.includes('data:image/svg+xml')) throw new Error('svg not inlined');
        return 'ok';
      });

      await SELFTEST.check('Link integrity checker', () => {
        const vfs = VFS.create();
        VFS.setFile(vfs, 'index.html', '<link rel="stylesheet" href="./styles/missing.css"><script defer src="./script.js"></script>');
        VFS.setFile(vfs, 'script.js', 'fetch("./data.json")');
        const f = INTEGRITY.check(vfs);
        if (!f.some((x) => x.severity === 'error' && x.ref === './styles/missing.css')) throw new Error('missing css not caught');
        if (!f.some((x) => x.severity === 'error' && x.ref === './data.json')) throw new Error('missing json not caught');
        VFS.setFile(vfs, 'styles/missing.css', 'a{}');
        VFS.setFile(vfs, 'data.json', '{}');
        const f2 = INTEGRITY.check(vfs);
        if (f2.some((x) => x.severity === 'error')) throw new Error('false positive after fix');
        return 'ok';
      });

      const failed = SELFTEST.results.filter((r) => !r.pass);
      return { passed: SELFTEST.results.length - failed.length, failed: failed.length, results: SELFTEST.results };
    }
  };

})(typeof window !== 'undefined' ? window : globalThis);