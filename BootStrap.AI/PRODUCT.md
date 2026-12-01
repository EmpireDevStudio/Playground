# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

static HTML, CSS, and JavaScript, as requested

## Users

People who want a customizable mobile-friendly chatbot and want to extend it without rebuilding the app.

## Product Purpose

Provide a mobile-first chat shell whose behavior comes from enabled plugins. The core owns the conversation interface, per-chat plugin selection, on-device chat history, file attachments, plugin bundle management, and a shared selector for models confirmed by bundled providers. Bundled provider plugins own service-specific setup, model discovery, testing, and chat requests.

## Positioning

User-uploaded plugins are portable four-file bundles with a JSON manifest, settings page, styles, and JavaScript. Plugin JavaScript runs in an opaque sandbox with a limited host bridge, not direct access to app data or API keys. Trusted provider modules are separate from uploaded plugin code. The built-in Patchwork Plugin Creator is available through main-chat commands and its settings panel; it uses the selected, tested chat model or prepares a detailed prompt for an outside AI.

## Operating Context

Users open the app in a mobile browser and upload a complete plugin bundle or folder. Conversations and per-chat plugin selections are saved in that browser. Users can attach supported text files, PDFs, or images to a message; file contents remain in memory for the request and are not saved in chat history. Bundled providers cover Google AI Studio (Gemini), GroqCloud, OpenRouter, Cloudflare Workers AI, Mistral AI, NVIDIA NIM, Vercel AI Gateway, Z.ai (GLM), Cohere, and Cerebras. Keys are entered on the matching provider settings page, kept in memory only, and not saved with chats.

## Capabilities and Constraints

- The core shell provides chat UI, per-chat plugin selection, file attachment handling, and plugin bundle upload/management. Model-powered chat stays inactive until an enabled provider is ready; JavaScript-handler plugins can process chat through the sandbox bridge.
- The built-in Device-adaptive layout plugin detects phone, tablet, and desktop contexts from viewport and input capabilities, then applies a matching navigation and workspace layout. Its optional accessibility settings increase text size, touch targets, contrast, and focus visibility; operating-system reduced-motion preferences remain respected.
- The built-in Device Capabilities plugin guides users through browser-supported PWA installation, reports the offline app-shell state, and offers an explicit Screen Wake Lock while Patchwork is visible. Browser permissions are requested individually only when a feature needs them; the plugin does not request unrelated sensors or notifications. A service worker supports offline loading but does not keep a web app running continuously in the background, and an operating system may suspend an installed app.
- The core stores chat titles, messages, and bounded model context in browser storage so users can create chats and return to them. Chat history stays on the device. Keys added through provider settings aren't added to history; a key manually pasted into a message would be saved like other chat text, so the app warns users not to do this.
- New plugins contain matching `<id>.json`, `<id>.html`, `<id>.css`, and `<id>.js` files in a folder. The app accepts folder uploads or an exported `.patchwork.json` bundle and stores user bundle files in IndexedDB.
- The chat-bar Plugin Creator and its settings page accept an idea and offer two routes: create a draft with the selected, tested chat model, or prepare a structured JSON master prompt for an outside AI without an API key. Both routes use the exact same prompt builder and include the current compatibility reference, installed-ID guidance, a requirements-to-acceptance-criteria workflow, privacy and reliability guidance, forward-compatibility rules, output contract, and preflight checks. Users can copy the prompt or download its exact text as a `.txt` file, then review and validate the completed bundle before installing it.
- Users can export, replace, disable, and remove custom plugins.
- Uploaded plugin JavaScript runs in an opaque sandboxed iframe with CSP restrictions and a narrow `window.Patchwork` bridge for chat handling, model requests, notifications, and plugin-namespaced settings. It cannot directly access the main app DOM, API keys, chat storage, or network.
- Plugins may customize supported themes, assistant instructions, suggestions, actions, FAQ panels, their own settings page, and chat behavior. Arbitrary access to app internals or files outside the plugin folder is not supported. Users can reorder plugins to control which settings take priority.
- Supported chat attachments include text, Markdown, CSV, JSON, HTML, CSS, JavaScript, TypeScript, logs, PDF, PNG, JPEG, and WebP files, with limits enforced before sending. Only names, media types, and sizes may be saved with the chat; attachment contents are not persisted.
- Bundled providers are Google AI Studio (Gemini), GroqCloud, OpenRouter, Cloudflare Workers AI, Mistral AI, NVIDIA NIM, Vercel AI Gateway, Z.ai (GLM), Cohere, and Cerebras. Their trusted modules own authentication, model catalogs, request formats, and chat responses.
- Each provider can hold up to 20 manually entered key slots in memory for the current tab. Keys entered in provider settings are not persisted or copied into chat. The settings-only API Key CSV Organizer parses a CSV locally, masks keys in its review, and suggests a provider only for recognizable key prefixes or an explicit provider column. It does not validate keys, contact providers, persist credentials, or transfer keys into provider slots; users must enter them manually in the matching provider settings page. API keys must never be pasted into chat because chat history is saved locally.
- The built-in GitHub Plugin Importer can read a repository's plugin directory and install only plugin IDs that are not already present. Public repositories need no credentials; private repositories can use a repo-scoped fine-grained token with Contents: read, held only for the current scan and sent only to api.github.com. Imported bundles pass the same compatibility validation as local uploads. Existing IDs are skipped rather than replaced, and users should import only code from repositories they trust.
- Model catalog results are not proof of generation access. A model appears as confirmed only after a short test returns HTTP 200 and a usable text reply. Provider pages show confirmed models first; unverified and non-chat catalog entries are kept in a separate, collapsed list.
- The shared model selector groups confirmed models by task and provider, then sorts by explicit release date where available. When providers report only a catalog creation date, it is used as a clearly labeled fallback; undated models sort last. Task categories include text generation, image generation, coding, and reasoning; image, audio, and embedding models remain catalog-only until the app has a matching test and chat workflow.
- Model detail rows show an explicitly reported input-token limit when available, otherwise the provider's context window and a note if a separate input cap is not reported. A missing value is never guessed.
- Provider response headers are shown as observed rate-limit details, but are labeled as RPM only when documented semantics identify a requests-per-minute limit. These limits may be shared at project, account, organization, or model scope; the local scanner's pacing is isolated per saved key. A missing value does not mean unlimited access.
- Cloudflare Workers AI setup requires an account ID in addition to its API token. Other providers use their documented public API endpoints.
- Browser requests can be blocked by a provider's CORS policy or browser environment. The app reports that failure; it does not send keys to a proxy or alternate endpoint.
- Gemini quotas are project-scoped rather than API-key-scoped, and model discovery does not expose a complete usage/quota report or all project entitlements. The interface must distinguish verifiable API responses from unavailable quota information.
- A benchmark can check generation access and observed latency for models tested; it cannot establish a key's full capabilities or predict account quota.
- Loading a model catalog never sends a generation prompt. The first Scan & verify action loads the catalog if needed, shows the number of untested chat models and a time estimate, then asks once before sending one short prompt per model. The user can stop a scan at any time; non-chat model types are not sent through text chat.
- Serialize provider requests within an open tab. Benchmark pacing is isolated per saved key: it defaults to four requests per minute when no exact RPM is available, and uses a conservative fraction of an explicitly reported limit (capped at ten requests per minute) when possible. This local pacing cannot guarantee a shared provider quota when other keys or workloads are active. A 429, authentication rejection, or transient provider/network failure stops the scan instead of continuing to send requests. Ordinary catalog and chat requests are serialized but do not use the benchmark cap.
- Explain that free-tier limits vary by project and model, and that Google may use free-tier prompts to improve its products.
- The Gemini plugin supplies the plugin schema and supported capability reference when generating a plugin; it does not send arbitrary application source code.

## Evidence on Hand

No product assets, API key, or verified model/account quota data were supplied. Do not invent usage limits or benchmark results.

## Product Principles

- Make plugin effects understandable and reversible.
- Treat user-provided API keys as sensitive and avoid persistence by default.
- Tell users when conversation history is saved locally, and keep it separate from API keys.
- Separate observed results from unavailable account-level information.
- Keep the chat experience usable on small touch screens.
