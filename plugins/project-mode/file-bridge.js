const MAX_FILE_BYTES = 300000;
const MODEL_OUTPUT_ROOTS = new Set([
  "src", "tests", "docs", "assets", "deliverables", "public", "config"
]);
const SKIPPED_DIRECTORY_NAMES = new Set([".git", "node_modules", "_pm"]);

function validatePath(path, allowInternal = false) {
  if (typeof path !== "string" || !path.trim() || path.length > 500 ||
    path.includes("\\") || path.startsWith("/") || /^[a-z]:/i.test(path)) {
    throw new Error("The project returned an invalid relative file path.");
  }
  const parts = path.split("/");
  if (parts.some((part) => !part || part === "." || part === ".." ||
    /[<>:"|?*\u0000-\u001f]/.test(part) || /[ .]$/.test(part) ||
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) {
    throw new Error("The project returned a path that isn't safe to write.");
  }
  if (parts[0] === "_pm" && !allowInternal) {
    throw new Error("Project Mode metadata is protected from model edits.");
  }
  return parts;
}

export function validateOutputPath(path) {
  const parts = validatePath(path);
  const lower = parts.map((part) => part.toLowerCase());
  if (lower.some((part) => part === ".git" || part === "node_modules" ||
    part.startsWith(".env") || part.includes("credential") || part.includes("secret") ||
    part.includes("id_rsa") || /\.(pem|p12|pfx|key)$/.test(part))) {
    throw new Error("The model tried to write a protected or credential-like file.");
  }
  if (parts.some((part) => part.startsWith(".")) && path !== ".gitignore") {
    throw new Error("Hidden project files are protected from model edits.");
  }
  if (parts.length > 1 && !MODEL_OUTPUT_ROOTS.has(parts[0].toLowerCase())) {
    throw new Error("Project Mode can write only inside src, tests, docs, assets, deliverables, public, or config.");
  }
  return parts;
}

export function supportsProjectFolders() {
  return typeof window !== "undefined" && typeof window.showDirectoryPicker === "function";
}

export function createFileBridge(rootHandle) {
  if (!rootHandle || typeof rootHandle.getDirectoryHandle !== "function") {
    throw new Error("Choose a project folder before using its files.");
  }

  async function checkPermission(request = false) {
    if (typeof rootHandle.queryPermission !== "function") {
      throw new Error("This browser doesn't provide folder permission checks.");
    }
    let permission = await rootHandle.queryPermission({ mode: "readwrite" });
    if (permission !== "granted" && request && typeof rootHandle.requestPermission === "function") {
      permission = await rootHandle.requestPermission({ mode: "readwrite" });
    }
    if (permission !== "granted") {
      throw new Error("Project folder access is paused. Reconnect the folder to continue.");
    }
  }

  async function resolveParent(parts, create) {
    let directory = rootHandle;
    for (const part of parts.slice(0, -1)) {
      directory = await directory.getDirectoryHandle(part, { create });
    }
    return { directory, name: parts[parts.length - 1] };
  }

  async function readRaw(parts) {
    const { directory, name } = await resolveParent(parts, false);
    const file = await directory.getFileHandle(name);
    return file.getFile().then((entry) => entry.text());
  }

  async function writeRaw(parts, text) {
    const { directory, name } = await resolveParent(parts, true);
    const file = await directory.getFileHandle(name, { create: true });
    const writer = await file.createWritable();
    await writer.write(text);
    await writer.close();
  }

  async function writeInternal(path, text) {
    await checkPermission();
    const parts = validatePath(path, true);
    if (parts[0] !== "_pm") throw new Error("Internal Project Mode files must stay inside _pm.");
    if (new Blob([text]).size > MAX_FILE_BYTES) {
      throw new Error("Project Mode metadata exceeds the safe file-size limit.");
    }
    await writeRaw(parts, text);
  }

  return {
    name: rootHandle.name || "Selected folder",
    async checkPermission(request = false) {
      await checkPermission(request);
    },
    async readText(path, options = {}) {
      await checkPermission();
      const parts = validatePath(path, Boolean(options.internal));
      try {
        return await readRaw(parts);
      } catch (error) {
        if (error && error.name === "NotFoundError") return null;
        throw new Error(`Couldn't read ${path}: ${error.message}`);
      }
    },
    async writeText(path, text) {
      await checkPermission();
      if (typeof text !== "string" || new Blob([text]).size > MAX_FILE_BYTES) {
        throw new Error(`Each generated project file must be text and no larger than ${MAX_FILE_BYTES / 1000} KB.`);
      }
      const parts = validateOutputPath(path);
      let previous = null;
      try {
        previous = await readRaw(parts);
      } catch (error) {
        if (!error || error.name !== "NotFoundError") {
          throw new Error(`Couldn't check the existing ${path}: ${error.message}`);
        }
      }
      if (previous !== null) {
        const backupPath = `_pm/backups/${Date.now()}/${path}`;
        await writeInternal(backupPath, previous);
      }
      await writeRaw(parts, text);
      return { path, replaced: previous !== null, bytes: new Blob([text]).size };
    },
    async writeInternal(path, text) {
      await writeInternal(path, text);
    },
    async listTree(maxEntries = 500) {
      await checkPermission();
      const entries = [];
      async function walk(directory, prefix, depth) {
        if (depth > 6 || entries.length >= maxEntries) return;
        for await (const [name, handle] of directory.entries()) {
          if (SKIPPED_DIRECTORY_NAMES.has(name.toLowerCase())) continue;
          const path = prefix ? `${prefix}/${name}` : name;
          entries.push({
            name,
            path,
            type: handle.kind,
            depth
          });
          if (handle.kind === "directory") await walk(handle, path, depth + 1);
          if (entries.length >= maxEntries) return;
        }
      }
      await walk(rootHandle, "", 0);
      return entries.sort((left, right) => left.path.localeCompare(right.path));
    }
  };
}
