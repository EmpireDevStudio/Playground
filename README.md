# A.I Dev Studio 10.1.1 — Dynamic Pipeline & Notes Library

Complete, fully updated app. **v9.1 layers the modular Notes Library on top of the
v9.0 Dynamic Multi-File Architecture — every v8.2.2 and v9.0 capability is
preserved in full (Zero-Loss Review: 40/40 verified; engine self-tests: 21/21 passed).**

## Files

| File | Role |
|---|---|
| `index.html` | App shell — 8 dedicated screens incl. the new Notes Library screen (rail + mobile Hamburger Hub), checkpoint popup, info popup |
| `script.js` | Studio core (50-step pipeline, Guider, Improver, Update Studio, Bug Doctor, Design Polish, version tabs, key pool, keep-alive) — release metadata 10.1.1 |
| `v9-core.js` | v9.0 core: VFS, queue engine, Token Dynamics, ZIP, compiler, disk save, self-tests + v9.1 notes-audit step scheduling & compiler notes exclusion |
| `v9-notes.js` | **NEW v9.1** — Notes Library engine (DOM-free): notes/*.json CRUD, hybrid selective context, NOTES-PATCH apply, citations, audits, 3-strike split, notice-board pruning, edit sync, import scanner, export/import, Global Bank, query analysis, self-tests |
| `v9-ui.js` | v9 UI + dynamic pipeline + **v9.1 wiring**: selective context injection per step, single-call patch application, notes 3-strike split, standalone Notes-Audit execution, query-to-step injection, Notes Library screen, Context Used badges, manual edit sync |
| `style.css` | v9 styles + v9.1 Notes Library screen/card/badge styles |
| `tailwind.css` | Pre-built Tailwind bundle (unchanged) |
| `manifest.json` | PWA manifest and installed-app version source — version 10.1.1 |
| `sw.js` | Service worker — precaches the full local app shell, cache `ai-dev-studio-v10.1.1` |
| `vendor/lucide.min.js` | Local Lucide icon bundle |

## What v9.1 adds

1. **Modular `notes/*.json` Library** — `notes/index.json` master catalog + topic
   notes (`facts`, `decisions`, citable `tasks`, `priority`, `modules`, `dependsOn`);
   included in the project folder ZIP and device auto-save, **excluded from the
   3-file compiler**; legacy `notes.txt` is never auto-converted.
2. **Hybrid deterministic + AI selective context** — zero always-include; a
   deterministic pre-filter narrows candidates, the AI requests exact IDs via
   `requestNotes`; relaxable 2–3 note target steered by Token Dynamics.
3. **Single-call NOTES-PATCH protocol** — every step returns its primary output
   plus a compact JSON patch (new notes, merges, tasks, notice-board prunes) in
   the same API call; strict `implementedIn` citation rule (uncited "done" tasks
   reopen automatically).
4. **Standalone Notes-Audit checkpoints** — local, deterministic (zero AI):
   citation verification, dynamic priority sweeps, unused-note recovery with
   dynamically inserted pipeline steps, compaction & deduplication; read-only
   reports are non-blocking, queue edits honor the 5-minute popup toggle.
5. **User query → dynamic task injection** — natural-language Query bar on the
   Notes Library screen; no manual task ticking or priority pinning.
6. **Notes Library screen** — searchable cards grid, priority/domain/tag filters,
   Human vs Raw JSON view, Global Reusable Notes Bank drawer, one-click
   Export/Import, and a "Context Used" badge on every pipeline step card.

## Run

Open `index.html` via any static server (or GitHub Pages). Add a Google AI Studio
API key in Tokens & Keys to run pipelines. Debug API: `window.__V9__`
(`__V9__.selfTest()` runs the full 21-test engine suite).
