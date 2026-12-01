const API_BASE = "https://api.github.com";
const RAW_BASE = "https://raw.githubusercontent.com";
const MAX_MANIFEST_BYTES = 20_000;
const MAX_PLUGIN_FILE_BYTES = 120_000;
const MAX_BUNDLE_BYTES = 400_000;
const MAX_IMPORTS_PER_SCAN = 20;
const SCAN_TIMEOUT_MS = 120_000;
const TOKEN_IDLE_CLEAR_MS = 120_000;
const PLUGIN_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PLUGIN_FILE_EXTENSIONS = ["json", "html", "css", "js"];

function utf8Size(value) {
  return new TextEncoder().encode(value).byteLength;
}

export function parseGitHubRepository(value) {
  const input = String(value || "").trim();
  if (!input) throw new Error("Enter a GitHub repository.");

  let parts;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(input)) {
    let url;
    try {
      url = new URL(input);
    } catch {
      throw new Error("Enter a valid GitHub repository URL.");
    }
    if (
      url.protocol !== "https:" ||
      url.hostname.toLowerCase() !== "github.com" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    ) {
      throw new Error("Use an HTTPS repository URL hosted on github.com.");
    }
    parts = url.pathname.split("/").filter(Boolean);
    if (parts.length !== 2) throw new Error("Use the repository root URL, not a file or branch URL.");
  } else {
    parts = input.replace(/\.git$/i, "").split("/");
    if (parts.length !== 2) throw new Error("Enter owner/repository or a GitHub repository URL.");
  }

  const [owner, rawRepository] = parts;
  const repository = rawRepository.replace(/\.git$/i, "");
  const safeSegment = /^[A-Za-z0-9_.-]+$/;
  if (
    !safeSegment.test(owner) ||
    !safeSegment.test(repository) ||
    owner === "." ||
    owner === ".." ||
    repository === "." ||
    repository === ".."
  ) {
    throw new Error("The repository owner or name contains unsupported characters.");
  }
  return { owner, repository };
}

export function normalizePluginFolder(value) {
  const input = String(value || "").trim().replace(/^\/+|\/+$/g, "");
  if (!input) return "";
  const segments = input.split("/");
  if (
    input.includes("\\") ||
    segments.some((segment) => !segment || segment === "." || segment === ".." || /[\u0000-\u001f]/.test(segment))
  ) {
    throw new Error("Use a repository-relative folder path without dot segments or backslashes.");
  }
  return segments.join("/");
}

function normalizeBranch(value) {
  const branch = String(value || "").trim();
  if (!branch) return "";
  if (
    branch.length > 255 ||
    /[\u0000-\u0020~^:?*[\]\\]/.test(branch) ||
    branch.includes("..") ||
    branch.includes("@{") ||
    branch.includes("//") ||
    branch.startsWith("/") ||
    branch.endsWith("/") ||
    branch.endsWith(".")
  ) {
    throw new Error("Enter a valid Git branch name.");
  }
  return branch;
}

function validPluginId(value) {
  return typeof value === "string" && value.length <= 64 && PLUGIN_ID_PATTERN.test(value);
}

function expectedFiles(id) {
  return new Map(PLUGIN_FILE_EXTENSIONS.map((extension) => [`${id}.${extension}`, extension]));
}

export function findPluginCandidates(treeEntries, pluginFolder = "") {
  const rootPath = normalizePluginFolder(pluginFolder);
  const prefix = rootPath ? `${rootPath}/` : "";
  const groups = new Map();
  const bundles = [];

  for (const entry of treeEntries || []) {
    if (!entry || entry.type !== "blob" || (entry.mode && !["100644", "100755"].includes(entry.mode))) continue;
    const filePath = String(entry.path || "");
    if (!filePath.startsWith(prefix)) continue;
    const relativePath = filePath.slice(prefix.length);
    if (!relativePath) continue;

    const segments = relativePath.split("/");
    if (segments.length === 1 && relativePath.toLowerCase().endsWith(".patchwork.json")) {
      bundles.push({ kind: "bundle", path: filePath, entry });
      continue;
    }

    let id = "";
    let basePath = rootPath;
    let fileName = "";
    if (segments.length === 1) {
      const match = segments[0].match(/^([a-z0-9]+(?:-[a-z0-9]+)*)\.(json|html|css|js)$/);
      if (!match) continue;
      id = match[1];
      fileName = segments[0];
    } else if (segments.length === 2) {
      [id, fileName] = segments;
      if (!validPluginId(id) || fileName.includes("/")) continue;
      basePath = rootPath ? `${rootPath}/${id}` : id;
    } else {
      continue;
    }

    const expected = expectedFiles(id);
    if (!expected.has(fileName)) continue;
    const groupKey = `${basePath}\u0000${id}`;
    if (!groups.has(groupKey)) groups.set(groupKey, { kind: "folder", id, basePath, files: new Map() });
    groups.get(groupKey).files.set(fileName, entry);
  }

  const folders = [...groups.values()]
    .filter((candidate) => candidate.files.has(`${candidate.id}.json`))
    .map((candidate) => ({
      ...candidate,
      missing: PLUGIN_FILE_EXTENSIONS
        .map((extension) => `${candidate.id}.${extension}`)
        .filter((fileName) => !candidate.files.has(fileName))
    }));

  return [...folders, ...bundles].sort((left, right) => {
    const leftKey = left.id || left.path;
    const rightKey = right.id || right.path;
    return leftKey.localeCompare(rightKey);
  });
}

export function createPluginBundle(id, manifestText, contents) {
  if (!validPluginId(id)) throw new Error("Plugin folder name is not a valid plugin ID.");
  let manifest;
  try {
    manifest = JSON.parse(String(manifestText).trim().replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("Plugin manifest is not valid JSON.");
  }
  if (!manifest || manifest.id !== id) {
    throw new Error("Plugin folder name and manifest ID do not match.");
  }

  const files = {
    [`${id}.html`]: contents.html,
    [`${id}.css`]: contents.css,
    [`${id}.js`]: contents.js
  };
  if (utf8Size(manifestText) > MAX_MANIFEST_BYTES) throw new Error("Plugin manifest exceeds Patchwork's 20 KB limit.");
  for (const [fileName, source] of Object.entries(files)) {
    if (typeof source !== "string") throw new Error(`Plugin folder is missing ${fileName}.`);
    if (utf8Size(source) > MAX_PLUGIN_FILE_BYTES) {
      throw new Error(`${fileName} exceeds Patchwork's 120 KB limit.`);
    }
  }

  const bundle = { format: "patchwork-plugin-bundle", version: 1, manifest, files };
  if (utf8Size(JSON.stringify(bundle)) > MAX_BUNDLE_BYTES) {
    throw new Error("Plugin bundle exceeds Patchwork's 400 KB limit.");
  }
  return bundle;
}

function encodePathSegments(value) {
  return String(value).split("/").map((segment) => encodeURIComponent(segment)).join("/");
}

function apiRepositoryPath(owner, repository, suffix) {
  const repositoryPath = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}`;
  return suffix ? `${repositoryPath}/${suffix}` : repositoryPath;
}

function githubRequestError(status, rateLimitRemaining) {
  if (status === 401) return new Error("GitHub rejected the token. Check it and use a repo-scoped token with Contents: read.");
  if (status === 404) {
    return new Error("GitHub could not find this repository, branch, or file. Private repositories need a token with Contents: read.");
  }
  if (status === 403 && rateLimitRemaining === "0") {
    return new Error("GitHub's API rate limit is reached. Wait for it to reset, or use a fine-grained read-only token.");
  }
  if (status === 403) return new Error("GitHub denied access. Check repository permissions and the token's Contents: read access.");
  return new Error(`GitHub returned HTTP ${status}. Check the repository and try again.`);
}

async function fetchGitHubJson(path, token, signal) {
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28"
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${API_BASE}${path}`, {
    method: "GET",
    headers,
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
    referrerPolicy: "no-referrer",
    signal
  });
  if (!response.ok) {
    throw githubRequestError(response.status, response.headers.get("x-ratelimit-remaining"));
  }
  try {
    return await response.json();
  } catch {
    throw new Error("GitHub returned an unreadable API response.");
  }
}

async function fetchRepositoryTree(owner, repository, requestedBranch, token, signal, onProgress) {
  onProgress("Checking repository access…");
  const repositoryInfo = await fetchGitHubJson(
    apiRepositoryPath(owner, repository, ""),
    token,
    signal
  );
  const branch = requestedBranch || repositoryInfo.default_branch;
  if (!branch) throw new Error("GitHub did not report a default branch. Enter a branch name and try again.");

  onProgress(`Reading the ${branch} branch…`);
  const commit = await fetchGitHubJson(
    apiRepositoryPath(owner, repository, `commits/${encodeURIComponent(branch)}`),
    token,
    signal
  );
  const treeSha = commit?.commit?.tree?.sha;
  if (!treeSha) throw new Error("GitHub did not return a tree for this branch.");

  onProgress("Finding plugin folders…");
  const tree = await fetchGitHubJson(
    apiRepositoryPath(owner, repository, `git/trees/${encodeURIComponent(treeSha)}?recursive=1`),
    token,
    signal
  );
  if (tree.truncated) {
    throw new Error("GitHub truncated this repository tree. Use a smaller repository or a dedicated plugin repository.");
  }
  if (!Array.isArray(tree.tree)) throw new Error("GitHub returned an invalid repository tree.");
  return { branch, entries: tree.tree };
}

async function fetchRawFile(owner, repository, branch, filePath, signal) {
  const url = `${RAW_BASE}/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/${encodePathSegments(branch)}/${encodePathSegments(filePath)}`;
  const response = await fetch(url, {
    method: "GET",
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
    referrerPolicy: "no-referrer",
    signal
  });
  if (!response.ok) throw new Error(`A file in the repository could not be downloaded (HTTP ${response.status}).`);
  return response.text();
}

async function fetchBlobFile(owner, repository, entry, token, signal) {
  if (!entry.sha) throw new Error("GitHub did not provide a file identifier.");
  const blob = await fetchGitHubJson(
    apiRepositoryPath(owner, repository, `git/blobs/${encodeURIComponent(entry.sha)}`),
    token,
    signal
  );
  if (blob.encoding !== "base64" || typeof blob.content !== "string") {
    throw new Error("GitHub returned an unsupported file encoding.");
  }
  try {
    const binary = atob(blob.content.replace(/\s/g, ""));
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("A plugin file is not valid UTF-8 text.");
  }
}

async function readTreeFile(owner, repository, branch, entry, token, signal, maxBytes) {
  if (Number.isFinite(entry.size) && entry.size > maxBytes) {
    throw new Error("A plugin file exceeds Patchwork's compatibility size limit.");
  }
  const text = token
    ? await fetchBlobFile(owner, repository, entry, token, signal)
    : await fetchRawFile(owner, repository, branch, entry.path, signal);
  if (utf8Size(text) > maxBytes) throw new Error("A plugin file exceeds Patchwork's compatibility size limit.");
  return text;
}

async function readBundleFile(owner, repository, branch, candidate, token, signal) {
  if (Number.isFinite(candidate.entry.size) && candidate.entry.size > MAX_BUNDLE_BYTES) {
    throw new Error("Plugin bundle exceeds Patchwork's 400 KB limit.");
  }
  const text = token
    ? await fetchBlobFile(owner, repository, candidate.entry, token, signal)
    : await fetchRawFile(owner, repository, branch, candidate.path, signal);
  if (utf8Size(text) > MAX_BUNDLE_BYTES) throw new Error("Plugin bundle exceeds Patchwork's 400 KB limit.");
  try {
    return JSON.parse(text.trim().replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("The repository bundle is not valid JSON.");
  }
}

async function loadFolderBundle(owner, repository, branch, candidate, token, signal, onProgress) {
  if (candidate.missing.length) {
    throw new Error(`Plugin folder is incomplete; missing ${candidate.missing.join(", ")}.`);
  }
  const contents = {};
  for (const extension of PLUGIN_FILE_EXTENSIONS) {
    const fileName = `${candidate.id}.${extension}`;
    const entry = candidate.files.get(fileName);
    const limit = extension === "json" ? MAX_MANIFEST_BYTES : MAX_PLUGIN_FILE_BYTES;
    onProgress(`Downloading ${fileName}…`);
    contents[extension] = await readTreeFile(owner, repository, branch, entry, token, signal, limit);
  }
  return createPluginBundle(candidate.id, contents.json, {
    html: contents.html,
    css: contents.css,
    js: contents.js
  });
}

function formatImportError(error) {
  if (error instanceof Error && error.message) return error.message.slice(0, 240);
  return "The plugin could not be imported.";
}

function addResult(results, text, state) {
  const item = document.createElement("li");
  item.className = "github-plugin-importer-result";
  item.dataset.state = state;
  item.textContent = text;
  results.append(item);
}

export async function mount(context) {
  if (!context?.root || typeof context.settingsMarkup !== "string") {
    throw new Error("GitHub Plugin Importer requires its settings view.");
  }
  const root = context.root;
  root.innerHTML = context.settingsMarkup;
  const repositoryInput = root.querySelector("#github-plugin-repository");
  const branchInput = root.querySelector("#github-plugin-branch");
  const folderInput = root.querySelector("#github-plugin-folder");
  const tokenInput = root.querySelector("#github-plugin-token");
  const trustInput = root.querySelector("#github-plugin-trust");
  const startButton = root.querySelector("#github-plugin-importer-start");
  const cancelButton = root.querySelector("#github-plugin-importer-cancel");
  const status = root.querySelector("#github-plugin-importer-status");
  const results = root.querySelector("#github-plugin-importer-results");
  if (
    !repositoryInput || !branchInput || !folderInput || !tokenInput || !trustInput ||
    !startButton || !cancelButton || !status || !results
  ) {
    throw new Error("GitHub Plugin Importer settings markup is incomplete.");
  }

  let activeController = null;
  let timeoutId = 0;
  let tokenTimer = 0;
  let timedOut = false;
  let canceledByUser = false;
  let disposed = false;
  let busy = false;

  function setStatus(message, isError = false) {
    status.textContent = message;
    status.dataset.state = isError ? "error" : "";
  }

  function updateButtons() {
    startButton.disabled = busy || !trustInput.checked || !repositoryInput.value.trim();
    cancelButton.disabled = !busy;
    repositoryInput.disabled = busy;
    branchInput.disabled = busy;
    folderInput.disabled = busy;
    tokenInput.disabled = busy;
    trustInput.disabled = busy;
  }

  function clearTokenTimer() {
    if (tokenTimer) window.clearTimeout(tokenTimer);
    tokenTimer = 0;
  }

  function clearToken() {
    clearTokenTimer();
    tokenInput.value = "";
  }

  function scheduleTokenClear() {
    clearTokenTimer();
    if (!tokenInput.value || busy || disposed) return;
    tokenTimer = window.setTimeout(() => {
      clearToken();
      setStatus("The GitHub token was cleared after two minutes without activity.");
    }, TOKEN_IDLE_CLEAR_MS);
  }

  function handleInput() {
    updateButtons();
    scheduleTokenClear();
  }

  function handleCancel() {
    if (!activeController) return;
    canceledByUser = true;
    cancelButton.disabled = true;
    setStatus("Canceling. Plugins already imported will remain installed.");
    activeController.abort();
  }

  function handlePageHide() {
    clearToken();
    if (activeController) activeController.abort();
  }

  async function importFromGitHub() {
    if (busy || disposed) return;
    let repository;
    let folder;
    let requestedBranch;
    try {
      repository = parseGitHubRepository(repositoryInput.value);
      folder = normalizePluginFolder(folderInput.value);
      requestedBranch = normalizeBranch(branchInput.value);
    } catch (error) {
      setStatus(formatImportError(error), true);
      return;
    }

    let token = tokenInput.value.trim();
    clearToken();
    busy = true;
    canceledByUser = false;
    timedOut = false;
    const controller = new AbortController();
    activeController = controller;
    results.replaceChildren();
    setStatus("Starting a read-only scan of GitHub…");
    updateButtons();
    timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, SCAN_TIMEOUT_MS);

    let imported = 0;
    let alreadyInstalled = 0;
    let failed = 0;
    let ignored = 0;
    const installedIds = new Set(
      context.getInstalledPluginIds().map((id) => String(id).toLowerCase())
    );

    try {
      const remote = await fetchRepositoryTree(
        repository.owner,
        repository.repository,
        requestedBranch,
        token,
        controller.signal,
        setStatus
      );
      const allCandidates = findPluginCandidates(remote.entries, folder);
      if (!allCandidates.length) {
        throw new Error("No Patchwork plugin folders or .patchwork.json bundles were found at that path.");
      }
      for (let index = 0; index < allCandidates.length; index += 1) {
        if (controller.signal.aborted) break;
        const candidate = allCandidates[index];
        const displayId = candidate.id || candidate.path.split("/").pop();
        if (candidate.id && installedIds.has(candidate.id.toLowerCase())) {
          alreadyInstalled += 1;
          addResult(results, `${candidate.id}: already installed; left unchanged.`, "neutral");
          continue;
        }
        if (imported >= MAX_IMPORTS_PER_SCAN) {
          ignored = allCandidates.length - index;
          break;
        }

        try {
          setStatus(`Checking candidate ${index + 1} of ${allCandidates.length}: ${displayId}`);
          const bundle = candidate.kind === "folder"
            ? await loadFolderBundle(
                repository.owner,
                repository.repository,
                remote.branch,
                candidate,
                token,
                controller.signal,
                setStatus
              )
            : await readBundleFile(
                repository.owner,
                repository.repository,
                remote.branch,
                candidate,
                token,
                controller.signal
              );
          const pluginId = bundle?.manifest?.id;
          if (!validPluginId(pluginId)) throw new Error("Bundle manifest does not contain a valid plugin ID.");
          if (installedIds.has(pluginId.toLowerCase())) {
            alreadyInstalled += 1;
            addResult(results, `${pluginId}: already installed; left unchanged.`, "neutral");
            continue;
          }

          setStatus(`Validating and importing ${pluginId}…`);
          context.validatePluginBundle(bundle);
          const installed = await context.installPluginBundle(bundle);
          if (!installed) throw new Error("Patchwork did not install this plugin.");
          installedIds.add(pluginId.toLowerCase());
          imported += 1;
          addResult(results, `${bundle.manifest.name || pluginId}: imported (${pluginId}).`, "success");
        } catch (error) {
          if (controller.signal.aborted) break;
          failed += 1;
          addResult(results, `${displayId}: ${formatImportError(error)}`, "error");
        }
      }

      const canceled = canceledByUser || (controller.signal.aborted && !timedOut);
      const summary = `Imported ${imported}; skipped ${alreadyInstalled} already installed; ${failed} failed${ignored ? `; ${ignored} candidates deferred for another scan` : ""}.`;
      if (canceled) {
        setStatus(`Scan canceled. ${summary}`);
      } else if (timedOut) {
        setStatus(`Scan timed out. ${summary}`, true);
      } else {
        setStatus(summary, failed > 0);
      }
      if (!disposed && context.report && (imported || failed || canceled || timedOut)) {
        context.report(canceled ? `GitHub import canceled. ${summary}` : summary, failed > 0 || timedOut);
      }
    } catch (error) {
      const message = controller.signal.aborted
        ? timedOut
          ? "GitHub scan timed out. Try a smaller plugin folder or scan again later."
          : "GitHub scan canceled. No additional plugins were imported."
        : formatImportError(error);
      setStatus(message, !canceledByUser);
      if (!disposed && context.report) context.report(message, !canceledByUser);
    } finally {
      token = "";
      clearToken();
      if (timeoutId) window.clearTimeout(timeoutId);
      timeoutId = 0;
      activeController = null;
      busy = false;
      updateButtons();
    }
  }

  repositoryInput.addEventListener("input", handleInput);
  branchInput.addEventListener("input", handleInput);
  folderInput.addEventListener("input", handleInput);
  tokenInput.addEventListener("input", handleInput);
  trustInput.addEventListener("change", handleInput);
  startButton.addEventListener("click", importFromGitHub);
  cancelButton.addEventListener("click", handleCancel);
  window.addEventListener("pagehide", handlePageHide);
  updateButtons();

  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      clearToken();
      if (activeController) activeController.abort();
      if (timeoutId) window.clearTimeout(timeoutId);
      repositoryInput.removeEventListener("input", handleInput);
      branchInput.removeEventListener("input", handleInput);
      folderInput.removeEventListener("input", handleInput);
      tokenInput.removeEventListener("input", handleInput);
      trustInput.removeEventListener("change", handleInput);
      startButton.removeEventListener("click", importFromGitHub);
      cancelButton.removeEventListener("click", handleCancel);
      window.removeEventListener("pagehide", handlePageHide);
      results.replaceChildren();
    }
  };
}
