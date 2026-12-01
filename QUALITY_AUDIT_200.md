# Patchwork: 200-Question Quality Audit

**Scope:** the static web app, its 17 bundled plugins, shared provider and sandbox runtimes, Project Mode, local persistence, service worker, and current automated tests. Answers are grounded in the source and tests; a question marked *not exercised* is not a claim that the behavior works.

**Three phases:** **Core** is the essential behavior and current finding; **Supporting** is the reliability structure needed around it; **Luxury** is an optional high-quality extension, not a release prerequisite.

**Evidence limits:** no provider API keys, quota information, or browser/device lab was supplied. Provider availability, model access, installation prompts, physical-device behavior, and third-party outages cannot be guaranteed from local tests. “Verified” means verified by the named local code/test evidence, not by every external service.

**Applied during this audit:** removed the PWA manifest’s portrait-only orientation lock so installed users can rotate; added a regression test. The final local suite passes 54 tests, and all 31 JavaScript files pass syntax checks.

## 1. App structure and lifecycle

1. **Q: Is the app’s startup path understandable and bounded?**
   - **Core:** The app starts from `script.js`, then initializes its shared plugin host and view state.
   - **Supporting:** Startup failures are surfaced in the UI rather than treated as successful plugin loading.
   - **Luxury:** Add a startup trace with phase timings and a diagnostic export that excludes secrets.

2. **Q: Is there a single source for the bundled-plugin list?**
   - **Core:** `plugins/index.json` lists 17 IDs; tests compare it with native registrations.
   - **Supporting:** Tests also check each plugin’s manifest, four required files, and offline entries.
   - **Luxury:** Generate the registry and cache manifest from one validated plugin catalog.

3. **Q: Are responsibilities separated between app, host, and plugins?**
   - **Core:** `script.js` owns the chat shell; `plugins/runtime.js` owns plugin integration.
   - **Supporting:** Provider transport, sandboxing, and Project Mode helpers are separate modules.
   - **Luxury:** Publish versioned, generated API documentation from the host’s tested contract.

4. **Q: Does the UI still work if one plugin fails to start?**
   - **Core:** Plugin startup errors are isolated and reported; app initialization can continue.
   - **Supporting:** The host retains startup failure details for visible recovery guidance.
   - **Luxury:** Add per-plugin retry controls and a privacy-safe diagnostic bundle.

5. **Q: Can the app identify the active view from one state source?**
   - **Core:** View navigation uses `data-view` controls and synchronized view state.
   - **Supporting:** The Patchwork home link now uses that same chat-view navigation behavior.
   - **Luxury:** Add browser-history navigation with tested back/forward restoration.

6. **Q: Are startup resources loaded in a controlled way?**
   - **Core:** Built-in plugin assets are loaded in bounded batches, preserving error isolation.
   - **Supporting:** Batch size limits startup fan-out while retaining deterministic registration order.
   - **Luxury:** Measure cold-start resource timing across low-end mobile and offline-cache states.

7. **Q: Are runtime assumptions explicit?**
   - **Core:** The app targets modern browsers with ES modules and standard web APIs.
   - **Supporting:** Device-specific capabilities are feature-detected instead of inferred solely from user-agent strings.
   - **Luxury:** Publish a tested browser support matrix with exact minimum versions.

8. **Q: Can a plugin update strand the app on incompatible assets?**
   - **Core:** The service-worker shell has a versioned cache name and deletes older shell caches.
   - **Supporting:** Network failures and HTTP errors fall back to last-good cached responses.
   - **Luxury:** Add migration checks for incompatible persisted plugin data across versions.

9. **Q: Is application initialization observable to users?**
   - **Core:** Plugin failures and storage problems have visible status or toast feedback.
   - **Supporting:** Disabled controls and provider readiness states are shown in the UI.
   - **Luxury:** Add a compact, user-controlled diagnostics panel with actionable next steps.

10. **Q: Can the shell recover after a partial startup?**
    - **Core:** A failed bundled-plugin load is reported instead of silently appearing complete.
    - **Supporting:** The cached shell keeps prior working assets available during transient failures.
    - **Luxury:** Offer a guided repair flow that verifies registry, assets, and cache state.

## 2. Plugin contracts and compatibility

11. **Q: Does each built-in plugin have a consistent bundle shape?**
    - **Core:** The compatibility test requires JSON, HTML, CSS, and JavaScript for every bundled ID.
    - **Supporting:** Manifest ID, extension ID, and folder name are checked together.
    - **Luxury:** Generate a schema-checked plugin starter from the exact current contract.

12. **Q: Is the current manifest schema enforced?**
    - **Core:** Built-ins declare schema version 2; runtime validation rejects invalid bundles.
    - **Supporting:** Tests cover required chat help and provider/chat role separation.
    - **Luxury:** Add explicit schema migration tooling for future manifest versions.

13. **Q: Can an uploaded plugin replace a built-in ID?**
    - **Core:** The host tracks bundled IDs separately and validates uploaded plugin identifiers.
    - **Supporting:** Import and Creator tests protect existing plugin IDs from replacement.
    - **Luxury:** Add a signed update channel with user-visible diffs and rollback.

14. **Q: Are chat capability and settings capability kept distinct?**
    - **Core:** Manifest modes and sandbox mode govern which bridge methods are available.
    - **Supporting:** Tests verify chat subscriptions and settings-only message sending.
    - **Luxury:** Generate a capability matrix from each manifest for clearer consent.

15. **Q: Are plugin names and identifiers bounded?**
    - **Core:** Plugin validation applies format and bundle-size constraints before installation.
    - **Supporting:** UI labels use text nodes and long content is designed to wrap.
    - **Luxury:** Add an import preview that flags long labels and unsupported feature declarations.

16. **Q: Do all modules and relative imports resolve?**
    - **Core:** Compatibility tests scan bundled JavaScript imports and confirm each target exists.
    - **Supporting:** Tests also assert imported modules are available in the offline shell.
    - **Luxury:** Use a build-time graph checker so invalid imports fail before release.

17. **Q: Can plugin settings fail without corrupting the manager?**
    - **Core:** Plugin mount failures are handled at the host boundary and reported.
    - **Supporting:** The selected-plugin view is separate from the installed-plugin list.
    - **Luxury:** Add per-plugin reset-to-default and exportable settings backup.

18. **Q: Is the plugin catalog usable with many installed entries?**
    - **Core:** Search and category filters are available for the installed list.
    - **Supporting:** Desktop uses a list/settings workbench; mobile exposes a selectable list.
    - **Luxury:** Add pinned favorites, recently used ordering, and virtualized lists if scale warrants.

19. **Q: Are unsupported plugins rejected with a useful reason?**
    - **Core:** Bundle validation reports schema and required-file failures.
    - **Supporting:** Creator retains failed drafts so users can repair rather than lose output.
    - **Luxury:** Add a validation report grouped by blocking, warning, and optional capability.

20. **Q: Can plugin authors learn the integration rules?**
    - **Core:** Creator prompts and plugin help describe chat, settings, and bundle requirements.
    - **Supporting:** Tests enforce core chat-help and installable bundle expectations.
    - **Luxury:** Publish interactive examples that run against a mock host.

## 3. Sandbox and privilege boundaries

21. **Q: Does uploaded JavaScript run outside the main app context?**
    - **Core:** Uploaded bundles execute in sandboxed iframes rather than the app’s window.
    - **Supporting:** The iframe uses an opaque origin and a restrictive Content Security Policy.
    - **Luxury:** Commission independent browser security review before widening any bridge capability.

22. **Q: Can plugin code make arbitrary network requests?**
    - **Core:** Sandbox CSP sets `connect-src 'none'`; provider requests use trusted host modules.
    - **Supporting:** Tests check bridge boundaries, not every browser CSP implementation.
    - **Luxury:** Add browser-level policy tests against representative engines.

23. **Q: Can plugin HTML load arbitrary frames or forms?**
    - **Core:** Sanitization removes frames and active embedded elements; CSP blocks frame and form actions.
    - **Supporting:** URL-bearing attributes are removed except narrowly allowed local image forms.
    - **Luxury:** Add a reviewed HTML allowlist and property-based sanitizer tests.

24. **Q: Are plugin bridge messages authenticated?**
    - **Core:** Messages require the expected source, channel, and per-instance nonce.
    - **Supporting:** Invalid message shapes and origins are ignored at the host boundary.
    - **Luxury:** Fuzz message envelopes and lifecycle races across multiple simultaneous frames.

25. **Q: Are bridge calls bounded?**
    - **Core:** The bridge caps outstanding calls and applies timeouts to pending requests.
    - **Supporting:** Disposal rejects pending work and clears timers.
    - **Luxury:** Add cancellation handles to the public API for long-running plugin operations.

26. **Q: Are replies constrained?**
    - **Core:** The host rejects empty or overlong plugin replies.
    - **Supporting:** Plugin-generated errors are bounded and presented as errors, not success.
    - **Luxury:** Add structured reply types with explicit text, attachment, and status schemas.

27. **Q: Is plugin storage isolated by plugin ID?**
    - **Core:** The host prefixes storage keys with the plugin ID and validates key syntax.
    - **Supporting:** Stored values must be JSON serializable and fit within a size limit.
    - **Luxury:** Provide per-plugin storage inspection, export, and user-approved deletion.

28. **Q: Can plugins send messages from the wrong mode?**
    - **Core:** `sendMessage` is limited to settings mode; chat mode owns message subscriptions.
    - **Supporting:** Regression tests exercise both allowed and denied mode paths.
    - **Luxury:** Add declarative permission prompts for any future capability expansion.

29. **Q: Are plugin errors visible without leaking unnecessary data?**
    - **Core:** Errors are truncated and surfaced through host notification paths.
    - **Supporting:** Provider request code redacts the active secret from upstream error text.
    - **Luxury:** Add secret-pattern scrubbing to exported diagnostics and crash reports.

30. **Q: Has the sandbox been proven secure against all hostile bundles?**
    - **Core:** No; unit tests verify selected boundaries, not a complete security proof.
    - **Supporting:** Keep the bridge minimal and test every new capability before release.
    - **Luxury:** Schedule a dedicated penetration test and browser-engine security assessment.

## 4. Loading, caching, and offline recovery

31. **Q: Can first install cache the full built-in app shell?**
    - **Core:** The service worker precaches app and plugin assets; tests verify bundled assets are listed.
    - **Supporting:** A failed cache install does not silently mark the shell ready.
    - **Luxury:** Add a cache readiness screen that names missing assets and recovery steps.

32. **Q: Does the app recover when the network is offline?**
    - **Core:** Failed GET requests fall back to cached content or the cached app page.
    - **Supporting:** Tests cover offline fallback behavior.
    - **Luxury:** Add an explicit offline indicator with last successful refresh time.

33. **Q: Does the cache handle upstream HTTP errors?**
    - **Core:** Non-OK network responses now fall back to a last-good cached response.
    - **Supporting:** Regression tests cover upstream-error fallback for app-shell assets.
    - **Luxury:** Let users retry a failed refresh without discarding the working cache.

34. **Q: Can a cache quota failure break a live response?**
    - **Core:** Cache write errors are logged while a successful network response is returned.
    - **Supporting:** A regression test protects this success-preserving behavior.
    - **Luxury:** Add cache-size accounting and a safe user-visible cleanup action.

35. **Q: Are non-GET requests intercepted unnecessarily?**
    - **Core:** The service worker bypasses non-GET requests and cross-origin requests.
    - **Supporting:** This keeps provider API requests out of the app-shell cache path.
    - **Luxury:** Add explicit service-worker tests for POST and cross-origin pass-through.

36. **Q: Can a missing plugin asset be found before release?**
    - **Core:** Tests compare each plugin’s four files and JS imports with precached entries.
    - **Supporting:** Registry and cache consistency are checked without network access.
    - **Luxury:** Generate the precache list so manual omissions become impossible.

37. **Q: Are cache updates versioned?**
    - **Core:** Cache name `patchwork-shell-v75` provides explicit shell versioning.
    - **Supporting:** Activation removes older shell caches and claims clients.
    - **Luxury:** Add release metadata and cache migration tests for persisted app data.

38. **Q: Does an unavailable service worker block normal browser use?**
    - **Core:** Device Capabilities reports unavailable offline support instead of claiming it works.
    - **Supporting:** HTTPS/localhost requirements are described in the UI.
    - **Luxury:** Add a graceful offline setup checklist for browsers that reject installation.

39. **Q: Are slow or hanging shell requests bounded?**
    - **Core:** Offline failures fall back, but a stalled fetch timeout is not tested here.
    - **Supporting:** Consider a measured timeout only if it preserves normal network behavior.
    - **Luxury:** Add stale-while-revalidate for static assets with explicit version semantics.

40. **Q: Is offline capability understandable to users?**
    - **Core:** The device plugin distinguishes starting, active, unavailable, and failed states.
    - **Supporting:** It recommends reopening once online to refresh cached assets.
    - **Luxury:** Provide a one-screen offline diagnostics and troubleshooting view.

## 5. Chat persistence and local data

41. **Q: Are chats saved locally?**
    - **Core:** Chat records are written to `localStorage` under a versioned key.
    - **Supporting:** Storage failures produce visible feedback rather than a false save confirmation.
    - **Luxury:** Add optional encrypted export/import without sending chat data to a server.

42. **Q: Are restored records validated?**
    - **Core:** Stored chat records and messages are normalized and invalid shapes are rejected.
    - **Supporting:** Attachment metadata, IDs, context, and message fields receive bounds or type checks.
    - **Luxury:** Add a recoverable quarantine export for malformed saved histories.

43. **Q: Does corrupt storage silently destroy the original data?**
    - **Core:** Invalid history triggers a visible error and a fresh in-memory chat.
    - **Supporting:** The failed load path does not immediately overwrite the corrupt value.
    - **Luxury:** Offer explicit recovery choices: export raw data, reset, or retry.

44. **Q: Is conversation context bounded?**
    - **Core:** Only the last 12 supported context messages are retained for model requests.
    - **Supporting:** Stored context is filtered to recognized user/model text entries.
    - **Luxury:** Add configurable context summarization with a clear privacy and quality tradeoff.

45. **Q: Are attachment contents persisted in chat history?**
    - **Core:** Chat history records attachment metadata, not file contents.
    - **Supporting:** The UI explains that file contents are not saved in history.
    - **Luxury:** Add a per-chat privacy summary of exactly what was sent to a provider.

46. **Q: Does the app bound attachment sizes and counts?**
    - **Core:** The app limits file count, total bytes, per-file bytes, and supported types.
    - **Supporting:** Text and plugin-bundle attachments use separate size policies.
    - **Luxury:** Add upload progress and preflight estimates for slow devices.

47. **Q: Can local storage quota exhaustion be handled?**
    - **Core:** Save errors are surfaced, but recovery from repeated quota exhaustion is not automated.
    - **Supporting:** Preserve the in-memory session and keep storage marked unavailable after a failure.
    - **Luxury:** Add user-controlled retention and archive policies with export before deletion.

48. **Q: Are saved chat titles and labels bounded?**
    - **Core:** Titles are normalized and limited to a defined maximum length.
    - **Supporting:** Plugin display strings are rendered as text rather than interpreted as markup.
    - **Luxury:** Add user-editable titles with locale-aware sorting and search.

49. **Q: Are local settings resilient to malformed preferences?**
    - **Core:** Adaptive-layout preferences validate stored booleans and fall back to defaults.
    - **Supporting:** Storage failures are reported through the plugin host.
    - **Luxury:** Add a global preference backup/restore flow with schema migrations.

50. **Q: Are retention and deletion policies clear?**
    - **Core:** Chats and plugin settings remain local; no cloud sync is part of this app.
    - **Supporting:** Users can manage chat history in the shell, but a unified data inventory is absent.
    - **Luxury:** Add a privacy center listing, exporting, and clearing each local data category.

## 6. Provider adapters and catalogs

51. **Q: Are provider-specific network details kept out of the chat shell?**
    - **Core:** Trusted provider plugins own API adapters; the app consumes host capabilities.
    - **Supporting:** Shared provider helpers normalize requests, model listings, and errors.
    - **Luxury:** Generate provider adapters from a typed protocol description where practical.

52. **Q: Is provider model discovery distinct from model usability?**
    - **Core:** Catalog entries are not treated as confirmed until a reply check succeeds.
    - **Supporting:** Provider UI explains that listing models does not prove chat access.
    - **Luxury:** Show catalog, tested, and currently selected states as a compact comparison.

53. **Q: Are non-chat catalog entries filtered from chat selection?**
    - **Core:** Provider normalization classifies model capability and benchmark checks usable replies.
    - **Supporting:** Provider help warns that task-specific catalog entries may not support chat.
    - **Luxury:** Add explicit task badges and optional image/audio capability tests.

54. **Q: Are adapter response shapes normalized?**
    - **Core:** Shared helpers normalize model data and parse common OpenAI/Cohere-style replies.
    - **Supporting:** Tests cover truncated reply formats and task-based sorting.
    - **Luxury:** Maintain a replay fixture suite from sanitized provider response examples.

55. **Q: Are provider HTTP errors descriptive?**
    - **Core:** Shared request code maps HTTP status to bounded, user-readable errors.
    - **Supporting:** Auth, rate-limit, transient, and malformed-response cases are distinguished.
    - **Luxury:** Provide provider-specific recovery links and permission-scope guidance.

56. **Q: Are model dates interpreted conservatively?**
    - **Core:** Sorting distinguishes release dates from catalog creation dates.
    - **Supporting:** Tests protect date extraction and newest-first ordering within task/provider groups.
    - **Luxury:** Display source and confidence for release metadata rather than implying certainty.

57. **Q: Are provider API limits presented as facts only when documented?**
    - **Core:** Rate-limit parsing reports RPM only with recognized request-limit semantics.
    - **Supporting:** Unknown/shared limits are described as unknown instead of guessed.
    - **Luxury:** Add provider documentation links with the date they were last checked.

58. **Q: Can providers with different auth requirements fit the shared host?**
    - **Core:** Provider modules can supply service-specific request builders and parsers.
    - **Supporting:** Shared UI handles keys, model catalog, reply tests, and status.
    - **Luxury:** Add conformance tests for new adapters before registry inclusion.

59. **Q: Are credentials hidden in provider settings?**
    - **Core:** Key inputs are masked by default and exposed only on user action.
    - **Supporting:** Provider keys are held in tab memory rather than persistent browser storage.
    - **Luxury:** Add clipboard warnings and configurable inactivity clearing.

60. **Q: Have all providers been tested against live accounts?**
    - **Core:** No live API keys were supplied; local tests cannot verify account-specific access.
    - **Supporting:** Keep provider contract fixtures and require a user-owned smoke test before release.
    - **Luxury:** Add opt-in, secret-safe integration tests in a controlled CI environment.

## 7. Benchmark validity and model qualification

61. **Q: Does a benchmark test actual text generation?**
    - **Core:** The shared benchmark checks for a usable reply, not merely a model-list response.
    - **Supporting:** Truncated outputs receive bounded retries and latency is recorded.
    - **Luxury:** Offer a user-selectable short/standard benchmark profile with cost disclosure.

62. **Q: Is a passing check a guarantee of future access?**
    - **Core:** No; UI copy states it confirms a short reply at that moment only.
    - **Supporting:** Project and chat readiness rely on the current confirmed model state.
    - **Luxury:** Show a last-tested timestamp and mark results stale after key or model changes.

63. **Q: Are benchmark failures attributable to a model or provider?**
    - **Core:** Model-specific denials are isolated; provider-wide failures stop further probes.
    - **Supporting:** Tests cover rate limits, invalid keys, transient failures, and model-specific errors.
    - **Luxury:** Add a compact failure taxonomy with suggested fixes and retry timing.

64. **Q: Are false negatives reduced for truncated replies?**
    - **Core:** Output limits grow across bounded attempts up to the model’s declared limit.
    - **Supporting:** Google MAX_TOKENS and common truncation formats have regression coverage.
    - **Luxury:** Calibrate retry budgets per provider from documented behavior, not guesses.

65. **Q: Are benchmark results associated with the right key?**
    - **Core:** Request pacing and benchmark state use provider/key-specific identifiers.
    - **Supporting:** Tests confirm independent key pacing and provider-level failure handling.
    - **Luxury:** Add a redacted key label and result history per configured key.

66. **Q: Does a benchmark accidentally treat catalog metadata as proof?**
    - **Core:** Catalog availability is explicitly separate from a successful model reply.
    - **Supporting:** Provider help repeats the distinction at setup and result surfaces.
    - **Luxury:** Show separate “listed,” “tested,” and “ready for Project Mode” badges.

67. **Q: Are tests short and cost-conscious?**
    - **Core:** Benchmarks send short reply requests and disclose that quota or charges may apply.
    - **Supporting:** Tests stop after rate-limit or exhausted transient failures where appropriate.
    - **Luxury:** Add an estimated request count and a dry-run preview before scanning.

68. **Q: Are benchmark results persisted across reloads?**
    - **Core:** Provider key state is tab-scoped; long-term test-result persistence is not guaranteed.
    - **Supporting:** Re-run checks after refreshing rather than trusting stale access claims.
    - **Luxury:** Persist non-secret result history with explicit age and invalidation rules.

69. **Q: Can a scan be cancelled?**
    - **Core:** Provider requests use `AbortController` and accept cancellation signals.
    - **Supporting:** Model tests and shared requests clear timers and abort listeners.
    - **Luxury:** Add a scan dashboard showing completed, skipped, waiting, and cancelled counts.

70. **Q: Is “available model” a truthful label?**
    - **Core:** The app uses “confirmed” only after a usable reply has been received.
    - **Supporting:** Copy avoids promising quota, future uptime, or provider account entitlements.
    - **Luxury:** Explain exactly which request was tested and what remains unverified.

## 8. Retry, pacing, and concurrency

71. **Q: Are retries bounded?**
    - **Core:** Benchmark retries are bounded and stop when limits or failure classes require it.
    - **Supporting:** Regression tests cover transient retry exhaustion and truncation retry limits.
    - **Luxury:** Add configurable retry budgets with safe provider-specific defaults.

72. **Q: Does the system respect rate-limit responses?**
    - **Core:** HTTP 429 handling stops or delays probes using reported retry timing when available.
    - **Supporting:** Provider/key pacing tightens when reliable RPM information exists.
    - **Luxury:** Visualize cooldowns and expected next-attempt times.

73. **Q: Are unknown provider limits treated safely?**
    - **Core:** Unknown limits use a conservative scanner pace rather than invented RPM values.
    - **Supporting:** UI explains that limits may be shared across projects or accounts.
    - **Luxury:** Let users configure a lower personal pacing ceiling.

74. **Q: Can one failing provider block another?**
    - **Core:** A rate-limited provider stops its probes without blocking another provider.
    - **Supporting:** Tests assert cross-provider isolation.
    - **Luxury:** Run independent provider queues with a unified progress view.

75. **Q: Are duplicate requests serialized where required?**
    - **Core:** Shared scheduling applies provider cooldowns and serializes paced calls.
    - **Supporting:** Tests cover per-service gaps, cancellation, and failover.
    - **Luxury:** Add deduplication for identical in-flight catalog requests.

76. **Q: Do timeouts distinguish user cancellation?**
    - **Core:** Shared requests distinguish aborts from timeout failures.
    - **Supporting:** Provider error codes preserve recovery intent.
    - **Luxury:** Add a “slow connection” hint after repeated timeout evidence.

77. **Q: Can background waits be cancelled?**
    - **Core:** Rotation scheduler tests confirm cancellation while waiting for cooldown.
    - **Supporting:** Abort signals are threaded through provider requests.
    - **Luxury:** Persist no pending work; offer an explicit resume action after reload.

78. **Q: Are retries safe for potentially billable calls?**
    - **Core:** Retries are narrow and bounded; provider errors are classified before retry.
    - **Supporting:** Model-specific denials are not retried as if transient.
    - **Luxury:** Show when a retry may create another billable request.

79. **Q: Does a successful retry reset the failure state?**
    - **Core:** Successful probes are recorded after retries complete.
    - **Supporting:** Tests verify recovery after bounded transient failures.
    - **Luxury:** Track recent reliability without converting history into a guarantee.

80. **Q: Are retry numbers and delays observable?**
    - **Core:** Error text includes relevant status/rate-limit context where available.
    - **Supporting:** The UI avoids exposing secrets while reporting wait or retry states.
    - **Luxury:** Provide an expandable attempt timeline for advanced troubleshooting.

## 9. API keys and privacy

81. **Q: Are provider API keys persisted by default?**
    - **Core:** Provider keys are held in memory for the tab and are not saved as app settings.
    - **Supporting:** Users are told when keys clear and can switch between active session keys.
    - **Luxury:** Add a clear “forget all session keys” control and idle timeout setting.

82. **Q: Can keys leak through provider errors?**
    - **Core:** Shared request code redacts the request secret from returned error text.
    - **Supporting:** Tests should continue covering provider-specific error payload formats.
    - **Luxury:** Add a central redaction test corpus for token-like values and headers.

83. **Q: Does the app send keys to an app-owned backend?**
    - **Core:** Provider modules call provider endpoints directly; no app backend is present.
    - **Supporting:** Plugin sandbox code cannot make arbitrary network connections.
    - **Luxury:** Publish a network-flow diagram and an in-app connection summary.

84. **Q: Are secrets excluded from Project Mode outputs?**
    - **Core:** Output path validation blocks credential-like filenames and hidden files.
    - **Supporting:** Project Mode restricts generated files to approved roots and file sizes.
    - **Luxury:** Scan generated content for probable secrets before write, with user review.

85. **Q: Is the CSV key organizer privacy-preserving?**
    - **Core:** Its code has no network or persistent-storage access, covered by a test.
    - **Supporting:** Ambiguous key formats require review instead of unsafe guessing.
    - **Luxury:** Add local-only downloadable classification reports with credentials omitted.

86. **Q: Are privacy limitations disclosed before provider use?**
    - **Core:** Provider pages include service-specific usage, quota, and privacy caveats.
    - **Supporting:** Copy distinguishes model catalog metadata from account quota guarantees.
    - **Luxury:** Add per-provider terms links and a first-use acknowledgement.

87. **Q: Are chat attachments private by default?**
    - **Core:** Files are sent only for the current request and contents are not saved in history.
    - **Supporting:** Supported types and size caps are visible before use.
    - **Luxury:** Add per-request preview of provider and attachments before sending.

88. **Q: Does the app transmit telemetry?**
    - **Core:** No telemetry service is evident in the reviewed app modules.
    - **Supporting:** New dependencies or remote endpoints should require explicit privacy review.
    - **Luxury:** Add a network-permission inventory generated from source and service-worker policy.

89. **Q: Can local data be removed?**
    - **Core:** Users can manage chats and plugin settings, but no unified purge screen exists.
    - **Supporting:** Each storage owner should expose scoped delete behavior and explain consequences.
    - **Luxury:** Add one local privacy dashboard with selective and full-data deletion.

90. **Q: Is privacy protection equivalent to a formal security audit?**
    - **Core:** No; source checks and unit tests cover selected boundaries only.
    - **Supporting:** Keep security claims limited to verified mechanisms.
    - **Luxury:** Commission an independent review before promising hostile-code isolation guarantees.

## 10. Chat and model selection

91. **Q: Does the chat bar offer only confirmed models?**
    - **Core:** The model selector is populated from provider-confirmed model state.
    - **Supporting:** Catalog-only results remain unconfirmed until a usable reply is tested.
    - **Luxury:** Add “recently tested” time and filter by modality/task.

92. **Q: Does the app explain how to become ready to chat?**
    - **Core:** Empty provider setup presents guidance rather than silently accepting a send.
    - **Supporting:** Chat help explains testing and selecting a confirmed model.
    - **Luxury:** Add a guided provider-to-first-reply onboarding path.

93. **Q: Is normal text protected from command parsing?**
    - **Core:** `/plugin` and `/project` commands use a dedicated parser.
    - **Supporting:** Tests verify ordinary chat is not consumed and multiline arguments survive.
    - **Luxury:** Add command autocomplete with keyboard and screen-reader support.

94. **Q: Is the active chat plugin scoped to one conversation?**
    - **Core:** Chat records include a plugin ID and Project Mode state.
    - **Supporting:** Chat help and menu reflect the selected conversation’s plugin.
    - **Luxury:** Add a per-chat summary of plugin permissions and effects.

95. **Q: Can a plugin failure masquerade as an assistant success?**
    - **Core:** Plugin reply errors are returned through a distinct error path.
    - **Supporting:** UI messages preserve error state and recovery guidance.
    - **Luxury:** Add retry-without-plugin and retry-with-another-provider actions.

96. **Q: Are chat requests bounded in time and input size?**
    - **Core:** Shared provider requests have timeouts; attachments and text have caps.
    - **Supporting:** Cancellation signals pass through active provider requests.
    - **Luxury:** Add configurable request budgets and context-size estimates.

97. **Q: Are messages rendered as safe text?**
    - **Core:** Main chat messages are rendered using DOM text content paths.
    - **Supporting:** Uploaded plugin HTML is separately sanitized and sandboxed.
    - **Luxury:** Add rendering tests with markup-like, bidi, and control characters.

98. **Q: Are conversation errors and usage information clear?**
    - **Core:** Message records can represent error and usage states separately.
    - **Supporting:** Chat help clarifies that tests do not guarantee remaining quota.
    - **Luxury:** Add compact per-turn latency and token/cost details when providers return them.

99. **Q: Does home navigation restore the Chat view?**
    - **Core:** The Patchwork brand link now follows the same chat navigation handler.
    - **Supporting:** Browser verification confirmed the hash and visible view agree.
    - **Luxury:** Add browser back/forward route tests before making view state URL-driven.

100. **Q: Can users recover a send that failed before completion?**
     - **Core:** Errors remain visible, but provider-specific replay behavior is not live-tested here.
     - **Supporting:** Preserve typed input on failures and never auto-resend a billable request.
     - **Luxury:** Offer explicit retry/edit actions with duplicate-request warnings where needed.

## 11. Plugin Creator and import workflows

101. **Q: Can the onboard Creator produce an installable bundle?**
     - **Core:** Creator validates generated output and installs valid bundles automatically.
     - **Supporting:** Tests cover successful install and retention of drafts on failure.
     - **Luxury:** Add a preview sandbox that exercises the plugin before installation.

102. **Q: Does external-AI mode request the correct artifact?**
     - **Core:** The prompt requires a real ZIP containing one upload-ready plugin folder.
     - **Supporting:** Tests enforce ZIP and folder layout requirements.
     - **Luxury:** Add a downloadable verifier that checks a ZIP before users import it.

103. **Q: Can failed Creator output be repaired?**
     - **Core:** Failed output is retained as a draft rather than discarded.
     - **Supporting:** Manual install and discard commands are documented.
     - **Luxury:** Add inline validation messages mapped to the generated file and schema field.

104. **Q: Are duplicate plugin IDs protected?**
     - **Core:** Existing IDs are not replaced without user consent.
     - **Supporting:** A regression test confirms duplicate-ID drafts are retained safely.
     - **Luxury:** Offer side-by-side manifest diffs for intentional updates.

105. **Q: Is the Creator available without a tested model?**
     - **Core:** External prompt generation is local and does not require a model key.
     - **Supporting:** Onboard generation clearly depends on a selected tested chat model.
     - **Luxury:** Offer a guided choice between local prompt export and onboard generation.

106. **Q: Are generated prompts saved faithfully?**
     - **Core:** Tests verify downloaded prompt text and filename.
     - **Supporting:** Command output retains the exact prepared prompt as plain text.
     - **Luxury:** Add prompt versioning and a compact requirements checklist.

107. **Q: Is the prompt robust enough for complex plugins?**
     - **Core:** It covers manifest, settings, chat, sandbox bridge, and bundle constraints.
     - **Supporting:** It asks for compatibility and validation behavior, not only UI code.
     - **Luxury:** Add optional provider, accessibility, and performance profiles with acceptance tests.

108. **Q: Can the GitHub importer install arbitrary remote code directly?**
     - **Core:** It normalizes repository paths and validates candidate plugin folders before import.
     - **Supporting:** Tests cover traversal rejection and credential host restrictions.
     - **Luxury:** Add pinned-commit review and per-file diff confirmation before installation.

109. **Q: Does GitHub import avoid replacing existing plugins?**
     - **Core:** Repeated scans skip installed IDs rather than replacing them.
     - **Supporting:** Tests cover first import and subsequent duplicate skipping.
     - **Luxury:** Add an update channel that requires explicit user review and rollback support.

110. **Q: Are plugin uploads understandable for both ZIP and folder paths?**
     - **Core:** UI offers upload plugin and upload folder actions with clear instructions.
     - **Supporting:** Creator’s external prompt explains extraction and folder selection.
     - **Luxury:** Add a step-by-step import preview with validation results before commit.

## 12. Project Mode orchestration

111. **Q: Are Project Mode commands explicit and tested?**
     - **Core:** `/project on`, `/project off`, and `/project status` are parsed separately.
     - **Supporting:** Tests preserve multiline arguments and distinguish ordinary chat.
     - **Luxury:** Add command suggestions and a keyboard-first task setup wizard.

112. **Q: Are task dependencies validated?**
     - **Core:** Graph validation rejects cycles and dangling dependency edges.
     - **Supporting:** Tests validate all 50 definitions and task-link synchronization.
     - **Luxury:** Add an interactive dependency graph with accessible text alternatives.

113. **Q: Are tasks scheduled only when dependencies complete?**
     - **Core:** Scheduler gates tasks on dependency completion.
     - **Supporting:** Rotation and task-state tests cover ordering and provider failover.
     - **Luxury:** Add user-controlled concurrency limits with estimated completion time.

114. **Q: Can provider rotation survive a rate limit?**
     - **Core:** Rotation can fail over after rate limiting without exposing key material.
     - **Supporting:** Tests cover per-service cooldown, cancellation, and failure recovery.
     - **Luxury:** Add a provider-health timeline and transparent selection rationale.

115. **Q: Can one project task stop cleanly?**
     - **Core:** Project Mode exposes stop/cancellation and scheduler tests cover waiting cancellation.
     - **Supporting:** Request abort signals flow into provider calls.
     - **Luxury:** Add checkpoint/resume after reload with explicit user confirmation.

116. **Q: Is task progress truthful?**
     - **Core:** Project Mode tracks task state and reports progress through the UI.
     - **Supporting:** Failure and dependency states are represented separately.
     - **Luxury:** Add auditable per-task decisions and provider/model attribution.

117. **Q: Are project plans protected from invalid task definitions?**
     - **Core:** Graph definitions are checked before scheduling.
     - **Supporting:** Tests reject malformed dependency relationships.
     - **Luxury:** Add schema-versioned plan imports and a safe validation preview.

118. **Q: Can Project Mode use only confirmed models?**
     - **Core:** Readiness requires a tested provider model and selected connected folder.
     - **Supporting:** Chat help states these prerequisites before enabling project work.
     - **Luxury:** Show per-task capability checks before starting a project.

119. **Q: Does Project Mode preserve work after an error?**
     - **Core:** File replacements are backed up before writes; task errors are surfaced.
     - **Supporting:** Tests confirm backups and protected-directory behavior.
     - **Luxury:** Add per-task restore points and a one-click rollback summary.

120. **Q: Are project actions transparent before they run?**
     - **Core:** Users explicitly select the working folder and can stop project execution.
     - **Supporting:** File access and output constraints are described in the interface.
     - **Luxury:** Add a dry-run plan showing planned reads, writes, and provider calls.

## 13. Project filesystem and output safety

121. **Q: Are output paths relative and traversal-safe?**
     - **Core:** Path validation rejects absolute paths, `..`, separators, and invalid names.
     - **Supporting:** Tests cover traversal and platform-reserved filenames.
     - **Luxury:** Add cross-platform path fixtures for Windows, macOS, and Linux edge cases.

122. **Q: Are model writes restricted to approved directories?**
     - **Core:** Multi-segment outputs must live under an allowlist of project roots.
     - **Supporting:** Hidden files and protected metadata paths are denied.
     - **Luxury:** Let users configure additional roots per project after a safety review.

123. **Q: Are credentials protected from model-generated filenames?**
     - **Core:** Credential-like names and common private-key extensions are rejected.
     - **Supporting:** Tests cover protected path patterns.
     - **Luxury:** Scan file contents for likely secrets before approval and write.

124. **Q: Are large generated files bounded?**
     - **Core:** Each text or metadata file has a 300 KB ceiling.
     - **Supporting:** UI errors describe the file limit instead of silently truncating output.
     - **Luxury:** Add streaming generation for legitimate larger files with explicit opt-in.

125. **Q: Are replacements backed up?**
     - **Core:** Existing files are copied to protected `_pm/backups` before replacement.
     - **Supporting:** Tests cover backup creation and protected-directory listing.
     - **Luxury:** Add backup retention, restore, and disk-usage controls.

126. **Q: Are folder permissions rechecked?**
     - **Core:** File operations require read/write permission and explain when reconnection is needed.
     - **Supporting:** The app requests permission only through an explicit flow.
     - **Luxury:** Detect permission revocation mid-task and offer a resumable recovery path.

127. **Q: Does the file tree avoid unbounded recursion?**
     - **Core:** Directory traversal has depth and entry-count caps.
     - **Supporting:** Known internal and dependency folders are skipped.
     - **Luxury:** Add incremental tree loading for very large project folders.

128. **Q: Are reads of missing files distinguished from other errors?**
     - **Core:** Missing files return `null`; permission and I/O errors remain explicit.
     - **Supporting:** Error messages include the affected relative path.
     - **Luxury:** Offer retry and permission-reconnect actions inline.

129. **Q: Are hidden files and internal metadata inaccessible to generated writes?**
     - **Core:** `_pm` metadata and hidden paths are protected from model output.
     - **Supporting:** Internal writes use a separate validated path.
     - **Luxury:** Add an immutable operation log to explain why each path was allowed or denied.

130. **Q: Has filesystem behavior been tested on physical devices?**
     - **Core:** Local unit tests cover mock handles; physical file-system behavior was not exercised here.
     - **Supporting:** Use supported-browser checks before relying on File System Access APIs.
     - **Luxury:** Maintain device-specific integration tests with user-approved temporary folders.

## 14. Accessibility and input

131. **Q: Are primary app regions semantic?**
     - **Core:** The shell uses navigation, main, regions, headings, and labelled controls.
     - **Supporting:** Chat help and settings provide accessible names and status regions.
     - **Luxury:** Add automated axe/WCAG checks to every supported view state.

132. **Q: Are controls keyboard reachable?**
     - **Core:** Native buttons, links, inputs, and selects preserve standard keyboard behavior.
     - **Supporting:** Visible focus rules cover key interactive elements.
     - **Luxury:** Add scripted keyboard-only journeys for chat, plugin install, and Project Mode.

133. **Q: Is focus visible in the established palette?**
     - **Core:** Shared focus styles use the blue design token with an outline and offset.
     - **Supporting:** Strong-focus accessibility preference can be enabled by users.
     - **Luxury:** Verify every state against measured contrast and forced-colors mode.

134. **Q: Are form fields labelled?**
     - **Core:** Provider keys, model filters, and chat inputs use visible or accessible labels.
     - **Supporting:** Error/status text is placed near the relevant controls.
     - **Luxury:** Add consistent field-level error association through `aria-describedby`.

135. **Q: Are dynamic updates announced?**
     - **Core:** Status and toast regions announce many asynchronous outcomes.
     - **Supporting:** Provider and project status are kept distinct from ordinary copy.
     - **Luxury:** Audit announcement timing and verbosity with screen-reader users.

136. **Q: Does high-contrast preference change visual treatment?**
     - **Core:** Adaptive Layout detects system preference and offers an override.
     - **Supporting:** Contrast settings are persisted locally and validated on load.
     - **Luxury:** Test Windows forced-colors rendering and every error/disabled state.

137. **Q: Is reduced motion supported?**
     - **Core:** Adaptive Layout offers a reduced-motion preference.
     - **Supporting:** The preference is applied as a document class rather than a global app reset.
     - **Luxury:** Verify every animation preserves state change and focus feedback.

138. **Q: Are touch controls large enough?**
     - **Core:** Many primary controls target roughly 40–44 px or larger.
     - **Supporting:** Adaptive Layout can enable larger controls for touch devices.
     - **Luxury:** Measure all interactive bounds and spacing at phone and tablet sizes.

139. **Q: Are dialogs usable with keyboard and assistive technology?**
     - **Core:** Chat help uses a native dialog with a labelled heading and close button.
     - **Supporting:** Browser verification confirmed the content remains scrollable and readable.
     - **Luxury:** Add focus return, Escape, and screen-reader interaction regression tests.

140. **Q: Is accessibility fully certified?**
     - **Core:** No; semantic source and targeted checks are not a WCAG conformance audit.
     - **Supporting:** Test keyboard, screen reader, contrast, zoom, and forced-colors manually.
     - **Luxury:** Commission a formal accessibility evaluation with disabled users.

## 15. Responsive design, PWA, and device support

141. **Q: Does the interface support phone, tablet, and desktop profiles?**
     - **Core:** Adaptive Layout detects all three profiles and applies responsive shell classes.
     - **Supporting:** Tests cover device-profile classification.
     - **Luxury:** Add visual regression captures at representative breakpoints and orientations.

142. **Q: Does the installed app permit landscape rotation?**
     - **Core:** The portrait-only manifest lock was removed; devices may choose orientation.
     - **Supporting:** A compatibility test prevents reintroducing a forced portrait value.
     - **Luxury:** Add standalone-mode landscape snapshots on phone and tablet hardware.

143. **Q: Does the mobile navigation remain reachable?**
     - **Core:** The mobile shell uses bottom navigation rather than relying on a desktop rail.
     - **Supporting:** Browser verification confirmed plugin settings at a 390 px viewport without overflow.
     - **Luxury:** Test safe-area insets, one-handed reach, and landscape compact layouts.

144. **Q: Does the plugin manager adapt to narrow screens?**
     - **Core:** Mobile switches from the desktop split list/settings layout to a single-column flow.
     - **Supporting:** Current screenshots show provider settings wrapping without horizontal overflow.
     - **Luxury:** Add user-controlled list/detail navigation with restoration of scroll position.

145. **Q: Can users increase text and control sizes?**
     - **Core:** Adaptive Layout exposes large-text and large-control preferences.
     - **Supporting:** CSS uses a shared font-scale variable and layout-aware sizing.
     - **Luxury:** Test at 200% zoom and browser text-only scaling across all forms.

146. **Q: Are layout decisions based only on user-agent detection?**
     - **Core:** Responsive profiles primarily use viewport and pointer capabilities.
     - **Supporting:** Platform hints are limited to install guidance.
     - **Luxury:** Add capability-matrix testing on current Safari, Chromium, and Firefox.

147. **Q: Is the PWA manifest internally consistent?**
     - **Core:** Manifest uses standalone display, app scope, theme colors, and a vector icon.
     - **Supporting:** Removing orientation restriction aligns installation with landscape-responsive layouts.
     - **Luxury:** Validate installability and icon masks on each target platform.

148. **Q: Are unsupported device capabilities disclosed?**
     - **Core:** Device plugin reports unavailable install, offline, and wake-lock capabilities.
     - **Supporting:** Feature detection avoids pretending a missing API succeeded.
     - **Luxury:** Add a capability matrix with browser-specific remediation.

149. **Q: Is wake-lock behavior lifecycle-safe?**
     - **Core:** Wake locks release when hidden and resume only while explicitly requested.
     - **Supporting:** Disposal removes listeners and releases a held sentinel.
     - **Luxury:** Add lifecycle tests for tab hiding, denial, release, and rapid toggles.

150. **Q: Has mobile touch behavior been synthesized or physically tested?**
     - **Core:** Viewport layouts were checked; physical touch gestures were not exercised in this audit.
     - **Supporting:** Use real-device testing for install, folder picker, and wake-lock behavior.
     - **Luxury:** Maintain automated touch journeys on representative iOS and Android devices.

## 16. Errors, empty states, and user recovery

151. **Q: Are empty provider states actionable?**
     - **Core:** Provider settings tell users to add a key before showing available models.
     - **Supporting:** Disabled controls make missing prerequisites visible.
     - **Luxury:** Add a step-by-step setup checklist and “what happens next” preview.

152. **Q: Are network errors recoverable?**
     - **Core:** Shared provider errors identify timeout, HTTP, parsing, and abort cases.
     - **Supporting:** Catalog refresh and model-test actions can be retried by the user.
     - **Luxury:** Add offline-aware retry buttons with bounded backoff and cooldown display.

153. **Q: Are authentication failures distinguished from provider outages?**
     - **Core:** HTTP status codes and provider error text are carried into status reporting.
     - **Supporting:** Invalid keys skip remaining models without blocking other keys.
     - **Luxury:** Map provider-specific permission scopes to guided key repair.

154. **Q: Are rate limits explained rather than hidden?**
     - **Core:** Rate-limit status and conservative pacing are displayed in provider settings.
     - **Supporting:** Tests distinguish payload, auth, and transient responses.
     - **Luxury:** Show retry-after countdowns and affected key/model scope.

155. **Q: Are plugin startup and runtime errors visible?**
     - **Core:** Host catches startup failure and sandbox-reported script errors.
     - **Supporting:** Notifications avoid converting a failing plugin into a successful response.
     - **Luxury:** Add per-plugin error history with a safe copy-to-clipboard report.

156. **Q: Are validation errors specific enough to act on?**
     - **Core:** Import and Project Mode validators state the invalid field or path class.
     - **Supporting:** Creator keeps failed data available for correction.
     - **Luxury:** Link each error to the exact input or generated bundle file.

157. **Q: Are disabled actions explained?**
     - **Core:** Disabled controls reflect missing keys, provider state, or unsupported capabilities.
     - **Supporting:** Nearby help describes required setup before the action is enabled.
     - **Luxury:** Add focused prerequisite hints without forcing modal interruptions.

158. **Q: Are error states visually distinguishable without color alone?**
     - **Core:** Errors use text and state messaging in addition to color.
     - **Supporting:** Provider errors use semantic classes and status regions.
     - **Luxury:** Validate icons, labels, contrast, and screen-reader announcements in every error state.

159. **Q: Can users recover from stale cached assets?**
     - **Core:** Network errors use last-good cache fallback; successful network responses update cache.
     - **Supporting:** Cache storage failures do not replace successful live responses with errors.
     - **Luxury:** Add an opt-in cache reset that keeps chat data untouched.

160. **Q: Does every failed operation provide a next action?**
     - **Core:** Most provider, folder, and plugin failures surface specific recovery guidance.
     - **Supporting:** Continue auditing any new failure path for retry, reconnect, or safe cancellation.
     - **Luxury:** Standardize a recovery action component across the app.

## 17. Performance and resource management

161. **Q: Is startup network fan-out bounded?**
     - **Core:** Built-in plugin loading runs in bounded batches rather than one unbounded burst.
     - **Supporting:** Per-plugin isolation preserves successful loads when another asset fails.
     - **Luxury:** Tune concurrency from measurements on low-end devices.

162. **Q: Are provider calls timed out?**
     - **Core:** Shared requests use abortable timeouts with a default ceiling.
     - **Supporting:** Callers can pass signals and provider-specific timeout budgets.
     - **Luxury:** Adapt timeouts to observed latency only with transparent limits.

163. **Q: Are listeners and timers cleaned up?**
     - **Core:** Sandbox and device plugins remove listeners and clear pending timers on disposal.
     - **Supporting:** Wake locks and in-flight requests have explicit cleanup paths.
     - **Luxury:** Add lifecycle leak tests across repeated plugin mount/unmount cycles.

164. **Q: Are lists bounded or searchable?**
     - **Core:** Plugin list has search/filter; Project Mode tree has depth and entry caps.
     - **Supporting:** Provider model lists include a filter field.
     - **Luxury:** Add virtualization only after profiling large user-installed catalogs.

165. **Q: Are layout reads and resize work throttled?**
     - **Core:** Adaptive Layout batches resize updates through animation frames.
     - **Supporting:** Device profile updates avoid repeated synchronous layout loops.
     - **Luxury:** Profile render and long-task timings under realistic plugin counts.

166. **Q: Does the app avoid unnecessary large dependencies?**
     - **Core:** The project is static JavaScript with no package manifest or runtime dependency tree.
     - **Supporting:** Tests run with Node’s built-in runner.
     - **Luxury:** Add an asset-size budget and CI report if build tooling is introduced.

167. **Q: Are cache writes and storage work handled safely?**
     - **Core:** Cache write errors are logged without losing live responses; chat save errors are visible.
     - **Supporting:** Local storage access has explicit validation and error handling.
     - **Luxury:** Add storage pressure warnings before browser quotas are reached.

168. **Q: Can large project trees block the UI?**
     - **Core:** Traversal is capped by depth and maximum entries.
     - **Supporting:** It still walks entries asynchronously but has no measured large-folder benchmark here.
     - **Luxury:** Add incremental traversal and performance tests for 1,000+ entries.

169. **Q: Are animations and visual effects restrained?**
     - **Core:** Current design uses the existing flat surface system and reduced-motion preference.
     - **Supporting:** No new decorative animation was introduced in this audit.
     - **Luxury:** Profile worst-case settings transitions before adding motion enhancements.

170. **Q: Is performance measured in supported browsers?**
     - **Core:** No browser performance lab is configured in the project.
     - **Supporting:** Keep requests and lists bounded; capture manual timings for release candidates.
     - **Luxury:** Add Lighthouse/Web Vitals CI on representative mobile and desktop runs.

## 18. Internationalization and content robustness

171. **Q: Is UI text centralized for translation?**
     - **Core:** UI strings are currently authored inline in app and plugin modules.
     - **Supporting:** Avoid splitting user-visible phrases across concatenated fragments.
     - **Luxury:** Introduce a locale catalog and extraction checks when translation becomes a product goal.

172. **Q: Do long names and model IDs wrap safely?**
     - **Core:** Provider settings use `min-width: 0` and overflow wrapping on model content.
     - **Supporting:** Browser verification covered a narrow provider-settings layout, not every long identifier.
     - **Luxury:** Add extreme-length fixture snapshots across plugin, model, and filename labels.

173. **Q: Are Unicode and emoji preserved in chat and plugin text?**
     - **Core:** JavaScript strings and UTF-8 files preserve Unicode; no destructive normalization is evident.
     - **Supporting:** Test emoji, combining marks, CJK, and bidi controls in saved records.
     - **Luxury:** Add locale-aware search and accessible copy behavior for mixed-script identifiers.

174. **Q: Does the app support right-to-left layout?**
     - **Core:** No complete RTL mode or localized layout has been verified.
     - **Supporting:** Use logical CSS properties before declaring RTL support.
     - **Luxury:** Add `dir="rtl"` end-to-end testing with Arabic and Hebrew content.

175. **Q: Are dates and numbers formatted for the user’s locale?**
     - **Core:** Chat labels use browser locale date formatting; some metrics use default locale methods.
     - **Supporting:** Keep machine values separate from localized display strings.
     - **Luxury:** Centralize `Intl.DateTimeFormat` and `Intl.NumberFormat` helpers.

176. **Q: Can translated text expand without breaking controls?**
     - **Core:** Many controls wrap and the responsive layout avoids fixed text widths.
     - **Supporting:** Translation-length testing has not been run.
     - **Luxury:** Add pseudo-localization and 30–40% expansion snapshots.

177. **Q: Are filenames safe across operating systems?**
     - **Core:** Project path validation rejects reserved names and invalid filename characters.
     - **Supporting:** Tests cover path traversal and protected file patterns.
     - **Luxury:** Add filename normalization fixtures for common Windows/macOS/Linux differences.

178. **Q: Is time-zone handling explicit for user-visible dates?**
     - **Core:** Current chat dates use the browser’s local locale and time zone.
     - **Supporting:** Persist timestamps as numeric instants, not formatted strings.
     - **Luxury:** Add user-selectable display zones if cross-zone collaboration is introduced.

179. **Q: Is language metadata accurate?**
     - **Core:** The app document and sandbox declare English as their language.
     - **Supporting:** Update language attributes together with translated copy.
     - **Luxury:** Add per-chat language detection only as a user-visible, overridable aid.

180. **Q: Are provider-specific terms and notices translatable?**
     - **Core:** Notices are present as English copy in provider settings.
     - **Supporting:** Preserve factual caveats when extracting strings for localization.
     - **Luxury:** Maintain reviewed locale-specific privacy and quota links.

## 19. Tests, release quality, and observability

181. **Q: Does the project have an automated regression suite?**
     - **Core:** `node --test` covers benchmark, provider, plugin, sandbox, Project Mode, and service-worker logic.
     - **Supporting:** The current suite passes locally with 53 pre-audit tests.
     - **Luxury:** Add CI to run tests on every proposed change.

182. **Q: Are core modules syntax-checked?**
     - **Core:** All 31 JavaScript files passed `node --check` before this audit change.
     - **Supporting:** Repeat syntax checks after the new manifest regression test.
     - **Luxury:** Add a maintained lint/type layer if the codebase’s needs justify it.

183. **Q: Do tests cover plugin catalog completeness?**
     - **Core:** Tests check all registered plugin bundles, imports, and cached assets.
     - **Supporting:** Manifest and registry mismatches fail before release.
     - **Luxury:** Generate a single machine-readable compatibility report per build.

184. **Q: Are concurrency and retry edge cases tested?**
     - **Core:** Tests cover rate limits, retries, cancellation, failover, and request pacing.
     - **Supporting:** Provider status matrix tests distinguish payload, auth, and transient failures.
     - **Luxury:** Add deterministic chaos tests for overlapping provider scans.

185. **Q: Are browser interactions tested end to end?**
     - **Core:** No maintained automated browser E2E suite is present in the repository.
     - **Supporting:** Manual browser checks verified navigation, mobile settings, help dialog, and console state.
     - **Luxury:** Add Playwright journeys for install, chat, provider setup, and project writes.

186. **Q: Are accessibility behaviors automated?**
     - **Core:** Unit tests cover device profiles but do not establish WCAG conformance.
     - **Supporting:** Include keyboard, zoom, screen-reader, and contrast checks in release QA.
     - **Luxury:** Add axe scans and keyboard journey assertions to browser CI.

187. **Q: Are external provider results reproducible locally?**
     - **Core:** No API keys were provided; live service behavior remains unverified.
     - **Supporting:** Unit tests use deterministic fixtures for parsers and error conditions.
     - **Luxury:** Run opt-in integration checks using dedicated, scoped test credentials.

188. **Q: Are release artifacts easy to validate?**
     - **Core:** Static assets and plugin manifests are explicit and locally testable.
     - **Supporting:** Service-worker cache coverage is checked against bundled assets.
     - **Luxury:** Add a release checklist that captures version, test counts, and known limitations.

189. **Q: Are failures observable without telemetry?**
     - **Core:** Errors surface locally in statuses, toasts, or test output.
     - **Supporting:** The app can remain privacy-first without remote analytics.
     - **Luxury:** Offer a user-initiated diagnostics export with strict secret scrubbing.

190. **Q: Is the app ready for an unconditional “perfect” claim?**
     - **Core:** No; tests prove selected behavior, not every browser, account, or plugin combination.
     - **Supporting:** Release claims should match verified coverage and named limitations.
     - **Luxury:** Maintain a compatibility matrix and independent audit cadence.

## 20. Final compatibility and user-experience review

191. **Q: Are the app and plugins integrated as one coherent system?**
     - **Core:** Yes: registry, runtime, manifests, provider host, sandbox, and tests share explicit contracts.
     - **Supporting:** Keep contract tests mandatory whenever a plugin capability changes.
     - **Luxury:** Publish a developer-facing architecture map generated from those contracts.

192. **Q: Are essential plugin functions available offline?**
     - **Core:** Built-in assets are precached and registry completeness is tested.
     - **Supporting:** Provider API calls still require network access and should say so.
     - **Luxury:** Add offline previews and deferred non-network actions where safe.

193. **Q: Are provider and model states represented honestly?**
     - **Core:** Tested model access is distinct from catalog presence and quota.
     - **Supporting:** Expire or recheck state after key/model changes.
     - **Luxury:** Show freshness, provider scope, and test evidence in the model picker.

194. **Q: Can users understand what a plugin will do?**
     - **Core:** Plugin descriptions, tags, and settings are shown in the manager.
     - **Supporting:** Explain network, storage, and chat capabilities near installation.
     - **Luxury:** Add a permission summary and change history for each installed bundle.

195. **Q: Is the main user journey recoverable from a clean install?**
     - **Core:** Chat, plugin setup, model checks, and Creator guidance have explicit entry points.
     - **Supporting:** Validate the full journey in a clean browser profile with no saved keys.
     - **Luxury:** Add guided onboarding that can be skipped and resumed.

196. **Q: Are visual changes aligned with the established design system?**
     - **Core:** The recent polish preserves the leaf-green world and consolidates provider styles.
     - **Supporting:** Detector output still includes broad token-scale suggestions requiring case-by-case review.
     - **Luxury:** Reconcile recurring intentional CSS values with design tokens in a separate scoped pass.

197. **Q: What confirmed compatibility defect was fixed in this audit?**
     - **Core:** The PWA manifest no longer forces portrait orientation, matching landscape-aware layouts.
     - **Supporting:** A regression test guards the orientation-neutral manifest.
     - **Luxury:** Verify installed landscape behavior on physical iOS and Android devices.

198. **Q: What is the current automated quality evidence?**
     - **Core:** The final suite passes 54 tests; all 31 JavaScript files pass syntax checks.
     - **Supporting:** The new manifest test guards the landscape-rotation compatibility fix.
     - **Luxury:** Add continuous browser, accessibility, and supported-engine tests.

199. **Q: What remains unverified after this review?**
     - **Core:** Live provider accounts, physical devices, formal WCAG conformance, and hostile-plugin penetration remain unverified.
     - **Supporting:** Record these limits in release notes instead of inferring success.
     - **Luxury:** Build a funded validation matrix with real devices, accounts, and independent reviewers.

200. **Q: What does “highest compatibility” mean for the next release?**
     - **Core:** No known local test should fail; essential user paths must have clear recovery.
     - **Supporting:** Test plugin contracts, rotations, storage, offline behavior, and provider error classes.
     - **Luxury:** Use real-device E2E, accessibility research, and opt-in provider integration tests to keep reducing uncertainty.

## Final review

- **Applied fix:** Removed `orientation: "portrait"` from `manifest.json`; the installed app can use the device’s orientation instead of being locked against the app’s landscape-aware layouts.
- **Regression protection:** Added a test in `tests/plugin-compatibility.test.mjs` asserting that the manifest does not reintroduce a forced orientation.
- **Verified before this change:** 53 tests passed; all 31 JavaScript files passed syntax checks. Plugin registry/import/cache consistency, benchmark retries and pacing, sandbox mode boundaries, Creator behavior, Project Mode paths, and service-worker recovery have focused coverage.
- **Final validation:** `node --test` passed all 54 tests; `node --check` passed for all 31 JavaScript files; the document contains exactly 200 sequential questions with 200 answers in each phase.
- **Not guaranteed by this review:** live provider access, quotas, future model availability, all browser engines, physical-device behavior, formal WCAG conformance, and complete security against hostile plugin code.
- **Release judgment:** The app has a strong testable foundation and explicit boundaries. Compatibility can be improved systematically, but no finite questionnaire or test run proves “perfection”; use the three phases as a prioritized maintenance roadmap.
