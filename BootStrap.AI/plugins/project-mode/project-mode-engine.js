import { createFileBridge, supportsProjectFolders, validateOutputPath } from "./file-bridge.js";
import {
  loadFolderHandle,
  loadProject,
  loadProjectList,
  removeFolderHandle,
  saveFolderHandle,
  saveProject
} from "./project-store.js";
import { createGraphCatalog, syncTaskGraphs, validateGraphCatalog } from "./graph-engine.js";
import { ProviderRotationScheduler } from "./rotation-scheduler.js";

const MAX_TASKS = 24;
const MAX_OUTPUT_FILES = 15;
const MAX_CONTEXT_FILE_CHARS = 10000;
const MAX_CONTEXT_CHARS = 42000;
const MAX_JSON_REPAIR_CHARS = 12000;
const MAX_GOAL_CHARS = 24000;
const MAX_HISTORY_EVENTS = 100;
const PROJECT_MANIFEST_PATH = "_pm/manifest.json";
const PROJECT_STATE_PATH = "_pm/state.json";
const TASKS_PATH = "_pm/tasks/master.json";
const GRAPHS_PATH = "_pm/graphs/index.json";

const PHASES = new Set(["plan", "build", "verify", "docs", "release"]);

function nowIso() {
  return new Date().toISOString();
}

function stopIfAborted(signal) {
  if (signal && signal.aborted) {
    throw Object.assign(new Error("Project Mode was stopped by the user."), {
      code: "REQUEST_CANCELLED"
    });
  }
}

function createProject(conversationId) {
  return {
    version: 1,
    conversationId,
    name: "",
    folderName: "",
    status: "idle",
    phase: "ready",
    goal: "",
    currentRequest: "",
    methodology: "",
    currentTaskId: "",
    tasks: [],
    files: [],
    graphs: createGraphCatalog(),
    events: [],
    lastError: "",
    updatedAt: nowIso()
  };
}

function safeProjectSnapshot(project, runtime = {}) {
  const completed = project.tasks.filter((task) => task.status === "done").length;
  return {
    conversationId: project.conversationId,
    name: project.name,
    folderName: project.folderName,
    status: project.status,
    phase: project.phase,
    currentTaskId: project.currentTaskId,
    taskCount: project.tasks.length,
    completedCount: completed,
    progress: project.tasks.length ? Math.round(completed / project.tasks.length * 100) : 0,
    tasks: project.tasks.map((task) => ({
      id: task.id,
      title: task.title,
      status: task.status,
      phase: task.phase
    })),
    files: project.files.slice(-100),
    lastError: project.lastError,
    activeProvider: runtime.providerName || "",
    activeKey: runtime.keyLabel || "",
    activeModel: runtime.modelName || "",
    statusMessage: runtime.message || "",
    cooldownMs: runtime.waitMs || 0,
    updatedAt: project.updatedAt
  };
}

function parseJsonReply(text) {
  const source = String(text || "").trim().replace(/^\uFEFF/, "");
  const withoutFence = source.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(withoutFence);
  } catch (firstError) {
    const start = withoutFence.indexOf("{");
    const end = withoutFence.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(withoutFence.slice(start, end + 1));
      } catch {
        throw new Error(`The provider returned invalid structured JSON: ${firstError.message}`);
      }
    }
    throw new Error(`The provider returned invalid structured JSON: ${firstError.message}`);
  }
}

function cleanText(value, label, maxLength) {
  if (typeof value !== "string") throw new Error(`${label} must be text.`);
  const text = value.trim();
  if (!text || text.length > maxLength || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) {
    throw new Error(`${label} must be 1 to ${maxLength.toLocaleString()} safe characters.`);
  }
  return text;
}

function normalizeTask(task, knownIds, dependencyIds = knownIds) {
  if (!task || typeof task !== "object" || Array.isArray(task)) {
    throw new Error("The project plan contains a task with an invalid shape.");
  }
  const id = cleanText(task.id, "Task ID", 24);
  if (!/^[A-Z0-9][A-Z0-9-]{1,23}$/.test(id) || knownIds.has(id)) {
    throw new Error(`The task ID ${id} is invalid or already exists.`);
  }
  const title = cleanText(task.title, "Task title", 240);
  const phase = task.phase === undefined ? "build" : task.phase;
  if (!PHASES.has(phase)) throw new Error(`Task ${id} has an unsupported phase.`);
  const dependsOn = task.dependsOn === undefined ? [] : task.dependsOn;
  if (!Array.isArray(dependsOn) || dependsOn.length > MAX_TASKS ||
    dependsOn.some((dependency) => typeof dependency !== "string" ||
      !dependencyIds.has(dependency) && dependency !== id)) {
    throw new Error(`Task ${id} has an unknown or invalid dependency.`);
  }
  if (dependsOn.includes(id)) throw new Error(`Task ${id} cannot depend on itself.`);
  const acceptance = task.acceptance;
  if (!Array.isArray(acceptance) || !acceptance.length || acceptance.length > 8) {
    throw new Error(`Task ${id} needs 1 to 8 acceptance checks.`);
  }
  return {
    id,
    title,
    phase,
    status: "pending",
    dependsOn: [...new Set(dependsOn)],
    acceptance: acceptance.map((entry) => cleanText(entry, `Task ${id} acceptance check`, 500)),
    updatedAt: nowIso(),
    summary: ""
  };
}

function validateTaskGraph(tasks, existingIds = new Set()) {
  const ids = new Set([...existingIds, ...tasks.map((task) => task.id)]);
  const outgoing = new Map(tasks.map((task) => [task.id, []]));
  tasks.forEach((task) => task.dependsOn.forEach((dependency) => {
    if (!ids.has(dependency)) throw new Error(`Task ${task.id} depends on unknown task ${dependency}.`);
    if (outgoing.has(dependency)) outgoing.get(dependency).push(task.id);
  }));
  const visiting = new Set();
  const visited = new Set();
  function visit(id) {
    if (visiting.has(id)) throw new Error("The project plan contains a dependency cycle.");
    if (visited.has(id)) return;
    visiting.add(id);
    for (const next of outgoing.get(id) || []) visit(next);
    visiting.delete(id);
    visited.add(id);
  }
  tasks.forEach((task) => visit(task.id));
}

export function findNextReadyTask(tasks) {
  return tasks.find((task) =>
    task.status === "pending" &&
    task.dependsOn.every((id) =>
      tasks.some((dependency) => dependency.id === id && dependency.status === "done")
    )
  ) || null;
}

function compactState(project) {
  return {
    v: 1,
    cid: project.conversationId,
    n: project.name,
    folder: project.folderName,
    s: project.status,
    p: project.phase,
    goal: project.goal.slice(0, MAX_GOAL_CHARS),
    request: project.currentRequest.slice(0, 8000),
    method: project.methodology.slice(0, 300),
    current: project.currentTaskId,
    files: project.files.slice(-500),
    events: project.events.slice(-MAX_HISTORY_EVENTS),
    error: project.lastError.slice(0, 1000),
    updated: project.updatedAt
  };
}

function trimHistory(history, compact = false) {
  return (history || []).map((entry) => {
    const parts = Array.isArray(entry.parts) ? entry.parts : [];
    let remaining = compact ? 5000 : 16000;
    const output = [];
    parts.forEach((part) => {
      if (typeof part.text === "string" && remaining > 0) {
        const text = part.text.slice(0, remaining);
        remaining -= text.length;
        output.push({ text });
      } else if (!compact && part.inlineData && part.inlineData.mimeType &&
        typeof part.inlineData.data === "string") {
        output.push({ inlineData: part.inlineData });
      }
    });
    return { role: entry.role, parts: output };
  });
}

function formatTaskList(tasks) {
  return tasks.map((task) =>
    `${task.id} [${task.status}] (${task.phase}) ${task.title}\n  dependsOn: ${task.dependsOn.join(", ") || "none"}\n  acceptance: ${task.acceptance.join(" | ")}`
  ).join("\n");
}

export function createProjectModeEngine(context) {
  const projects = new Map();
  const bridges = new Map();
  const handles = new Map();
  const runs = new Map();
  const startingRuns = new Set();
  const permissions = new Map();
  const runtimeStatus = new Map();
  const router = new ProviderRotationScheduler({
    getTargets: context.getProviderRotationTargets,
    getLastRequestAt: context.getProviderLastRequestAt,
    send: context.sendProviderRotationRequest,
    cooldownMs: 30000
  });

  function emit(project, extra = {}) {
    const runtime = runtimeStatus.get(project.conversationId) || {};
    context.onProjectUpdate?.(safeProjectSnapshot(project, { ...runtime, ...extra }));
  }

  function record(project, type, message) {
    project.events.push({ at: nowIso(), type, text: String(message).slice(0, 300) });
    project.events = project.events.slice(-MAX_HISTORY_EVENTS);
  }

  async function persist(project) {
    project.updatedAt = nowIso();
    const graphCheck = validateGraphCatalog(project.graphs);
    if (!graphCheck.valid) throw new Error(`Project graph validation failed: ${graphCheck.errors[0]}`);
    await saveProject(project);
    const bridge = bridges.get(project.conversationId);
    if (bridge) {
      await bridge.writeInternal(PROJECT_MANIFEST_PATH, JSON.stringify({
        v: 1,
        cid: project.conversationId,
        n: project.name,
        folder: project.folderName,
        created: project.createdAt || project.updatedAt,
        updated: project.updatedAt
      }));
      await bridge.writeInternal(PROJECT_STATE_PATH, JSON.stringify(compactState(project)));
      await bridge.writeInternal(TASKS_PATH, JSON.stringify({
        v: 1,
        items: project.tasks.map((task) => ({
          id: task.id,
          title: task.title,
          status: task.status,
          phase: task.phase,
          dependsOn: task.dependsOn,
          acceptance: task.acceptance,
          summary: task.summary
        }))
      }));
      await bridge.writeInternal(GRAPHS_PATH, JSON.stringify({
        v: 1,
        items: project.graphs
      }));
    }
    emit(project);
  }

  async function getProject(conversationId) {
    if (!conversationId) throw new Error("Project Mode needs an active conversation.");
    if (projects.has(conversationId)) return projects.get(conversationId);
    let project = await loadProject(conversationId);
    if (!project) project = createProject(conversationId);
    if (!Array.isArray(project.graphs)) project.graphs = createGraphCatalog();
    if (!Array.isArray(project.tasks)) project.tasks = [];
    if (!Array.isArray(project.files)) project.files = [];
    if (!Array.isArray(project.events)) project.events = [];
    if (project.status === "running") {
      project.status = "interrupted";
      project.phase = "recovered";
      const current = project.tasks.find((task) => task.id === project.currentTaskId);
      if (current && current.status === "running") current.status = "pending";
      record(project, "recovery", "Recovered a run interrupted by an app or browser restart.");
      await saveProject(project);
    }
    const handle = await loadFolderHandle(conversationId);
    if (handle) {
      handles.set(conversationId, handle);
      bridges.set(conversationId, createFileBridge(handle));
      project.folderName = project.folderName || handle.name || "";
    }
    projects.set(conversationId, project);
    emit(project);
    return project;
  }

  async function getExistingFiles(project, bridge, compact = false) {
    const files = [];
    let total = 0;
    for (const entry of project.files.slice(-10).reverse()) {
      if (total >= MAX_CONTEXT_CHARS) break;
      const content = await bridge.readText(entry.path);
      if (typeof content !== "string") continue;
      const excerpt = content.slice(0, compact ? 3000 : MAX_CONTEXT_FILE_CHARS);
      total += excerpt.length;
      files.push({ path: entry.path, content: excerpt });
    }
    return files.reverse();
  }

  async function requestText(history, instructions, signal, onStatus) {
    try {
      return await router.request({ history, instructions }, {
        signal,
        onStatus: (status) => {
          if (status.conversationId) runtimeStatus.set(status.conversationId, status);
          onStatus?.(status);
        }
      });
    } catch (error) {
      if (!error || error.code !== "ROTATION_PAYLOAD") throw error;
      onStatus?.({ state: "recovery", message: "Reducing the request and retrying through another confirmed service." });
      return router.request({
        history: trimHistory(history, true),
        instructions: `${instructions}\n\nKeep the reply compact. Omit optional detail and send only the required fields.`
      }, { signal, onStatus });
    }
  }

  async function requestStructured(history, instructions, signal, onStatus) {
    const response = await requestText(history, instructions, signal, onStatus);
    try {
      return { data: parseJsonReply(response.text), response };
    } catch (parseError) {
      onStatus?.({
        state: "recovery",
        message: "The structured reply was invalid; requesting one JSON repair.",
        providerName: response.providerName
      });
      const repairHistory = [{
        role: "user",
        parts: [{
          text: `Return only corrected valid JSON matching the requested schema. Do not explain.\n\nSchema instructions:\n${instructions.slice(0, 5000)}\n\nInvalid reply:\n${String(response.text).slice(0, MAX_JSON_REPAIR_CHARS)}`
        }]
      }];
      const repaired = await requestText(repairHistory, "Repair this response into valid JSON only.", signal, onStatus);
      try {
        return { data: parseJsonReply(repaired.text), response: repaired };
      } catch {
        throw new Error(`The provider couldn't return valid structured JSON after one repair attempt. ${parseError.message}`);
      }
    }
  }

  async function connectFolder(conversationId) {
    if (!supportsProjectFolders()) {
      throw new Error("Folder access needs a recent Chromium-based browser with the File System Access API, plus HTTPS or localhost.");
    }
    const handle = await window.showDirectoryPicker({
      id: "patchwork-project-mode",
      mode: "readwrite"
    });
    const bridge = createFileBridge(handle);
    await bridge.checkPermission(true);
    const manifestText = await bridge.readText(PROJECT_MANIFEST_PATH, { internal: true });
    if (manifestText) {
      let manifest;
      try {
        manifest = JSON.parse(manifestText);
      } catch {
        throw new Error("This folder has an unreadable _pm/manifest.json. Choose a different folder or repair the metadata first.");
      }
      if (manifest.cid !== conversationId) {
        throw new Error("This folder is already linked to a different conversation. Choose a separate folder for this project.");
      }
    } else {
      const orphanedState = await bridge.readText(PROJECT_STATE_PATH, { internal: true });
      if (orphanedState) {
        throw new Error("This folder has Project Mode state without a manifest. Restore its _pm/manifest.json or choose another folder.");
      }
    }
    const project = await getProject(conversationId);
    project.folderName = handle.name || "Selected folder";
    if (manifestText) {
      const savedState = await bridge.readText(PROJECT_STATE_PATH, { internal: true });
      const savedTasks = await bridge.readText(TASKS_PATH, { internal: true });
      const savedGraphs = await bridge.readText(GRAPHS_PATH, { internal: true });
      if (!savedState || !savedTasks || !savedGraphs) {
        throw new Error("This folder has incomplete Project Mode recovery files. Choose another folder or restore its _pm metadata.");
      }
      try {
        const parsed = JSON.parse(savedState);
        const taskData = JSON.parse(savedTasks);
        const graphData = JSON.parse(savedGraphs);
        const folderUpdatedAt = Date.parse(parsed.updated);
        const localUpdatedAt = Date.parse(project.updatedAt);
        if (parsed.cid !== conversationId || !Array.isArray(taskData.items) ||
          !Array.isArray(graphData.items)) {
          throw new Error("The project recovery files are incomplete or belong to a different conversation.");
        }
        if (!project.tasks.length || folderUpdatedAt > localUpdatedAt) {
          if (taskData.items.length > MAX_TASKS) {
            throw new Error(`Recovered project has more than ${MAX_TASKS} tasks.`);
          }
          const recoveredTasks = [];
          const knownIds = new Set();
          taskData.items.forEach((task) => {
            const normalized = normalizeTask(task, knownIds);
            knownIds.add(normalized.id);
            if (!["pending", "running", "done", "blocked"].includes(task.status)) {
              throw new Error(`Recovered task ${normalized.id} has an invalid status.`);
            }
            normalized.status = task.status === "running" ? "pending" : task.status;
            normalized.summary = typeof task.summary === "string" ? task.summary.slice(0, 1200) : "";
            recoveredTasks.push(normalized);
          });
          validateTaskGraph(recoveredTasks);
          const graphCheck = validateGraphCatalog(graphData.items);
          if (!graphCheck.valid) throw new Error(graphCheck.errors[0]);
          const savedStatus = ["idle", "running", "interrupted", "failed", "needs-review", "complete"].includes(parsed.s)
            ? parsed.s
            : "interrupted";
          project.name = typeof parsed.n === "string" ? parsed.n.slice(0, 120) : "";
          project.status = savedStatus === "running" ? "interrupted" : savedStatus;
          project.phase = typeof parsed.p === "string" ? parsed.p : "recovered";
          project.goal = typeof parsed.goal === "string" ? parsed.goal.slice(-MAX_GOAL_CHARS) : "";
          project.currentRequest = typeof parsed.request === "string" ? parsed.request.slice(0, 8000) : "";
          project.methodology = typeof parsed.method === "string" ? parsed.method.slice(0, 300) : "";
          project.currentTaskId = typeof parsed.current === "string" ? parsed.current : "";
          project.files = Array.isArray(parsed.files) ? parsed.files.slice(-500).map((entry) => {
            if (!entry || typeof entry.path !== "string") {
              throw new Error("A recovered file entry is invalid.");
            }
            return { ...entry, path: validateOutputPath(entry.path).join("/") };
          }) : [];
          project.events = Array.isArray(parsed.events) ? parsed.events.slice(-MAX_HISTORY_EVENTS) : [];
          project.lastError = typeof parsed.error === "string" ? parsed.error.slice(0, 1000) : "";
          project.updatedAt = Number.isFinite(folderUpdatedAt) ? new Date(folderUpdatedAt).toISOString() : nowIso();
          project.tasks = recoveredTasks;
          if (project.currentTaskId && !recoveredTasks.some((task) => task.id === project.currentTaskId)) {
            project.currentTaskId = "";
          }
          project.graphs = graphData.items;
        }
      } catch (error) {
        throw new Error(`Couldn't recover the project state from this folder: ${error.message}`);
      }
    }
    handles.set(conversationId, handle);
    bridges.set(conversationId, bridge);
    permissions.set(conversationId, "granted");
    await saveFolderHandle(conversationId, handle);
    await persist(project);
    record(project, "folder", `Connected the selected project folder "${project.folderName}".`);
    await persist(project);
    return safeProjectSnapshot(project);
  }

  async function reconnectFolder(conversationId) {
    const handle = handles.get(conversationId) || await loadFolderHandle(conversationId);
    if (!handle) throw new Error("Choose a project folder first.");
    const bridge = createFileBridge(handle);
    await bridge.checkPermission(true);
    handles.set(conversationId, handle);
    bridges.set(conversationId, bridge);
    permissions.set(conversationId, "granted");
    const project = await getProject(conversationId);
    await persist(project);
    return safeProjectSnapshot(project);
  }

  async function disconnectFolder(conversationId) {
    bridges.delete(conversationId);
    handles.delete(conversationId);
    permissions.delete(conversationId);
    await removeFolderHandle(conversationId);
    const project = await getProject(conversationId);
    project.folderName = "";
    record(project, "folder", "Disconnected the project folder. Local recovery state remains in this browser.");
    await persist(project);
  }

  function publishRuntime(conversationId, status) {
    runtimeStatus.set(conversationId, status);
    const project = projects.get(conversationId);
    if (project) emit(project, status);
  }

  async function buildPlan(project, prompt, attachments, signal, onStatus) {
    const remainingTasks = MAX_TASKS - project.tasks.length;
    if (remainingTasks < 1) {
      throw new Error(`This project is capped at ${MAX_TASKS} total tasks in one conversation.`);
    }
    const existing = project.tasks.map((task) => ({
      id: task.id,
      title: task.title,
      status: task.status,
      phase: task.phase
    }));
    const instructions = [
      "You are Project Mode, an autonomous software project planner.",
      "Create only a small, dependency-safe task batch for the latest user request; tasks must produce real files in the selected project.",
      "Choose one suitable methodology and state its name briefly. Consider iterative, vertical-slice, risk-first, test-first, and documentation-first approaches.",
      "Return only JSON with this shape: {\"name\":\"short project name\",\"methodology\":\"short method\",\"tasks\":[{\"id\":\"T01\",\"title\":\"...\",\"phase\":\"build\",\"dependsOn\":[],\"acceptance\":[\"...\"]}]}",
      `Use no more than ${remainingTasks} new tasks. IDs must be unique uppercase letters, digits, or hyphens and must not reuse: ${existing.map((task) => task.id).join(", ") || "none"}.`,
      "Every task needs 1-8 observable acceptance checks. Use only task dependencies in the new batch or existing IDs. Do not claim tests were run."
    ].join("\n");
    const prior = existing.length
      ? `Existing project tasks (do not duplicate completed work):\n${JSON.stringify(existing)}\n`
      : "";
    const history = [{
      role: "user",
      parts: [
        { text: `${prior}Latest request:\n${prompt.slice(0, 12000)}\n\nExisting project objective:\n${project.goal.slice(0, 8000) || "Not set yet."}` },
        ...(Array.isArray(attachments) ? attachments : [])
      ]
    }];
    const { data, response } = await requestStructured(history, instructions, signal, onStatus);
    if (!data || typeof data !== "object" || !Array.isArray(data.tasks) ||
      data.tasks.length < 1 || data.tasks.length > remainingTasks) {
      throw new Error(`The project planner must return 1 to ${remainingTasks} new tasks.`);
    }
    const knownIds = new Set(project.tasks.map((task) => task.id));
    const dependencyIds = new Set([
      ...knownIds,
      ...data.tasks.map((task) => task && task.id).filter((id) => typeof id === "string")
    ]);
    const tasks = [];
    data.tasks.forEach((task) => {
      const normalized = normalizeTask(task, knownIds, dependencyIds);
      knownIds.add(normalized.id);
      tasks.push(normalized);
    });
    validateTaskGraph(tasks, knownIds);
    if (project.tasks.length + tasks.length > MAX_TASKS) {
      throw new Error(`This project is capped at ${MAX_TASKS} total tasks in one conversation.`);
    }
    project.tasks.push(...tasks);
    project.name = cleanText(data.name || project.name || "Project", "Project name", 120);
    project.methodology = cleanText(data.methodology || "Iterative", "Project methodology", 120);
    project.currentRequest = prompt.slice(0, 8000);
    project.goal = [project.goal, prompt].filter(Boolean).join("\n\n").slice(-MAX_GOAL_CHARS);
    project.phase = "planning";
    project.status = "running";
    project.files = project.files.slice(-500);
    project.graphs = syncTaskGraphs(project.graphs, project.tasks, project.name);
    record(project, "plan", `Added ${tasks.length} tasks using ${project.methodology}.`);
    await persist(project);
    return response;
  }

  async function taskContext(bridge, project, compact) {
    return getExistingFiles(project, bridge, compact);
  }

  function taskInstructions(task, project, existingFiles, repairIssues = "") {
    const size = MAX_CONTEXT_CHARS;
    return [
      "You are Project Mode, an autonomous software implementation agent.",
      "Implement exactly one task in the already selected project folder.",
      "Respect the existing files, existing architecture, and user request. Do not invent test results or claim commands were run.",
      "Use only relative file paths. Place nested files in src, tests, docs, assets, deliverables, public, or config. Do not write hidden files, credentials, _pm metadata, node_modules, or .git.",
      "Return only JSON: {\"summary\":\"...\",\"files\":[{\"path\":\"src/file.ext\",\"content\":\"complete file text\"}],\"followUpTasks\":[]}.",
      `Return 1-${MAX_OUTPUT_FILES} complete file replacements. Each file must be at most 300 KB. Don't use markdown fences.`,
      "Optional followUpTasks use the same task shape and may only depend on tasks already in this project.",
      `Project: ${project.name}\nObjective: ${project.goal.slice(-8000)}\nMethodology: ${project.methodology}`,
      `Task:\n${task.id} ${task.title}\nPhase: ${task.phase}\nAcceptance:\n- ${task.acceptance.join("\n- ")}`,
      existingFiles.length
        ? `Relevant current files (truncated to ${size} characters total):\n${JSON.stringify(existingFiles)}`
        : "No existing generated project files were recorded.",
      repairIssues ? `Reviewer feedback to resolve before returning files:\n${repairIssues.slice(0, 6000)}` : ""
    ].filter(Boolean).join("\n\n");
  }

  function validateFileEdits(data) {
    if (!data || typeof data !== "object" || !Array.isArray(data.files) ||
      data.files.length < 1 || data.files.length > MAX_OUTPUT_FILES) {
      throw new Error(`The implementation reply must include 1 to ${MAX_OUTPUT_FILES} project files.`);
    }
    const seen = new Set();
    let totalBytes = 0;
    const files = data.files.map((file) => {
      if (!file || typeof file !== "object" || typeof file.content !== "string") {
        throw new Error("The implementation reply contains a file without text content.");
      }
      const path = validateOutputPath(file.path);
      const normalizedPath = path.join("/");
      if (seen.has(normalizedPath)) throw new Error(`The implementation reply repeats ${normalizedPath}.`);
      seen.add(normalizedPath);
      const bytes = new Blob([file.content]).size;
      if (bytes > 300000) throw new Error(`${normalizedPath} exceeds the 300 KB file limit.`);
      totalBytes += bytes;
      return { path: normalizedPath, content: file.content };
    });
    if (totalBytes > 1000000) throw new Error("One task can't write more than 1 MB of project files.");
    return files;
  }

  async function writeEdits(project, bridge, files, signal) {
    for (const file of files) {
      stopIfAborted(signal);
      const result = await bridge.writeText(file.path, file.content);
      const existing = project.files.find((entry) => entry.path === result.path);
      const entry = {
        path: result.path,
        bytes: result.bytes,
        updatedAt: nowIso(),
        backupCreated: result.replaced
      };
      if (existing) Object.assign(existing, entry);
      else project.files.push(entry);
      project.files = project.files.slice(-500);
      await persist(project);
    }
    stopIfAborted(signal);
  }

  async function reviewEdits(project, task, files, signal, onStatus) {
    const instructions = [
      "You are the independent Project Mode code reviewer.",
      "Check the task acceptance criteria against the proposed complete files. Look for correctness, regressions, unsafe behavior, and obvious compatibility issues.",
      "Do not claim to have executed tests or commands.",
      "Return only JSON: {\"approved\":true,\"summary\":\"...\",\"issues\":[]}. If not approved, list concise actionable issues in issues."
    ].join("\n");
    const reviewFiles = files.map((file) => ({
      path: file.path,
      content: file.content.slice(0, 14000)
    }));
    const history = [{
      role: "user",
      parts: [{
        text: `Project: ${project.name}\nTask: ${task.id} ${task.title}\nAcceptance:\n- ${task.acceptance.join("\n- ")}\n\nReview these proposed files:\n${JSON.stringify(reviewFiles)}`
      }]
    }];
    const { data } = await requestStructured(history, instructions, signal, onStatus);
    if (!data || typeof data.approved !== "boolean" || !Array.isArray(data.issues)) {
      throw new Error("The independent reviewer returned an invalid review result.");
    }
    return {
      approved: data.approved,
      summary: typeof data.summary === "string" ? data.summary.slice(0, 1200) : "",
      issues: data.issues.filter((issue) => typeof issue === "string").slice(0, 12).map((issue) => issue.slice(0, 700))
    };
  }

  async function executeTask(project, task, bridge, signal, onStatus) {
    stopIfAborted(signal);
    task.status = "running";
    task.updatedAt = nowIso();
    project.currentTaskId = task.id;
    project.phase = task.phase;
    record(project, "task", `Started ${task.id}: ${task.title}.`);
    await persist(project);
    const existingFiles = await taskContext(bridge, project, false);
    let instructions = taskInstructions(task, project, existingFiles);
    const { data } = await requestStructured(
      [{ role: "user", parts: [{ text: `Implement task ${task.id}. Return complete file contents in the required JSON format.` }] }],
      instructions,
      signal,
      onStatus
    );
    let files = validateFileEdits(data);
    await writeEdits(project, bridge, files, signal);
    let review = await reviewEdits(project, task, files, signal, onStatus);
    stopIfAborted(signal);
    if (!review.approved) {
      const feedback = review.issues.join("\n- ") || review.summary || "The reviewer did not approve the implementation.";
      const repairInstructions = taskInstructions(task, project, files.map((file) => ({
        path: file.path,
        content: file.content.slice(0, MAX_CONTEXT_FILE_CHARS)
      })), feedback);
      const repaired = await requestStructured(
        [{ role: "user", parts: [{ text: `Repair the files for task ${task.id} using the reviewer feedback. Return complete files.` }] }],
        repairInstructions,
        signal,
        onStatus
      );
      files = validateFileEdits(repaired.data);
      await writeEdits(project, bridge, files, signal);
      review = await reviewEdits(project, task, files, signal, onStatus);
      stopIfAborted(signal);
    }
    if (!review.approved) {
      task.status = "blocked";
      task.summary = review.issues.join(" · ").slice(0, 1200) || review.summary || "Independent review did not approve this task.";
      task.updatedAt = nowIso();
      record(project, "blocked", `${task.id} needs human review after one repair attempt.`);
      await persist(project);
      throw new Error(`Task ${task.id} remains blocked after one repair attempt: ${task.summary}`);
    }
    task.status = "done";
    task.summary = review.summary || (typeof data.summary === "string" ? data.summary.slice(0, 1200) : "Implementation reviewed.");
    task.updatedAt = nowIso();
    project.currentTaskId = "";
    project.graphs = syncTaskGraphs(project.graphs, project.tasks, project.name);
    record(project, "complete", `${task.id} passed its independent review.`);
    await persist(project);
    return data.followUpTasks || [];
  }

  async function addFollowUps(project, items) {
    if (!Array.isArray(items) || !items.length) return;
    const available = Math.max(0, MAX_TASKS - project.tasks.length);
    if (items.length > available) {
      record(project, "limit", `Ignored ${items.length - available} follow-up tasks because the ${MAX_TASKS}-task project limit was reached.`);
    }
    const knownIds = new Set(project.tasks.map((task) => task.id));
    const tasks = [];
    items.slice(0, available).forEach((task) => {
      const normalized = normalizeTask(task, knownIds);
      knownIds.add(normalized.id);
      tasks.push(normalized);
    });
    validateTaskGraph(tasks, knownIds);
    project.tasks.push(...tasks);
    project.graphs = syncTaskGraphs(project.graphs, project.tasks, project.name);
    record(project, "plan", `Added ${tasks.length} follow-up tasks.`);
    await persist(project);
  }

  async function finalReview(project, signal, onStatus) {
    const instructions = [
      "You are the final Project Mode delivery reviewer.",
      "Check only the recorded task outcomes and file list for completeness and consistency with the project objective.",
      "Do not claim to have executed tests, builds, or shell commands.",
      "Return only JSON: {\"approved\":true,\"summary\":\"...\",\"issues\":[]}."
    ].join("\n");
    const { data } = await requestStructured([{
      role: "user",
      parts: [{
        text: `Project: ${project.name}\nObjective: ${project.goal.slice(-8000)}\nTasks:\n${formatTaskList(project.tasks)}\nFiles:\n${JSON.stringify(project.files.slice(-100))}`
      }]
    }], instructions, signal, onStatus);
    if (!data || typeof data.approved !== "boolean" || !Array.isArray(data.issues)) {
      throw new Error("The final reviewer returned an invalid review result.");
    }
    return {
      approved: data.approved,
      summary: typeof data.summary === "string" ? data.summary.slice(0, 1200) : "",
      issues: data.issues.filter((issue) => typeof issue === "string").slice(0, 12)
    };
  }

  async function run(options) {
    const { conversationId, prompt, attachments = [], onStatus } = options;
    if (runs.has(conversationId) || startingRuns.has(conversationId)) {
      throw new Error("Project Mode is already running for this conversation.");
    }
    const controller = new AbortController();
    runs.set(conversationId, controller);
    startingRuns.add(conversationId);
    let project;
    let bridge;
    let started = false;
    try {
      project = await getProject(conversationId);
      stopIfAborted(controller.signal);
      bridge = bridges.get(conversationId);
      if (!bridge) throw new Error("Connect a project folder before sending work in Project Mode.");
      await bridge.checkPermission();
      stopIfAborted(controller.signal);
      startingRuns.delete(conversationId);
      started = true;
      project.status = "running";
      project.phase = "preparing";
      project.lastError = "";
      project.currentRequest = String(prompt || "").slice(0, 8000);
      record(project, "run", "Started a Project Mode work cycle.");
      const updateStatus = (status) => {
        publishRuntime(conversationId, status);
        onStatus?.(status);
      };
      await persist(project);
      await buildPlan(project, project.currentRequest, attachments, controller.signal, updateStatus);
      while (project.tasks.some((task) => task.status === "pending" || task.status === "running")) {
        stopIfAborted(controller.signal);
        const task = findNextReadyTask(project.tasks);
        if (!task) {
          const waiting = project.tasks.find((candidate) => candidate.status === "pending");
          const unmet = waiting && waiting.dependsOn.find((id) => {
            const dependency = project.tasks.find((entry) => entry.id === id);
            return dependency && dependency.status !== "done";
          });
          if (waiting) {
            waiting.status = "blocked";
            waiting.summary = `Waiting for dependency ${unmet || "another project task"}.`;
            await persist(project);
          }
          throw new Error(waiting
            ? `Task ${waiting.id} can't run before ${unmet || "its dependencies"} are complete.`
            : "Project Mode found a task in an unexpected running state.");
        }
        const followUps = await executeTask(project, task, bridge, controller.signal, updateStatus);
        await addFollowUps(project, followUps);
      }
      project.phase = "final-review";
      await persist(project);
      const final = await finalReview(project, controller.signal, updateStatus);
      stopIfAborted(controller.signal);
      const blockedTasks = project.tasks.filter((task) => task.status === "blocked");
      if (!final.approved || blockedTasks.length) {
        project.status = "needs-review";
        const blockedSummary = blockedTasks.map((task) => `${task.id}: ${task.title}`).join(" · ");
        project.lastError = [
          final.issues.join(" · "),
          blockedSummary ? `Blocked tasks need attention: ${blockedSummary}` : "",
          final.summary
        ].filter(Boolean).join(" · ").slice(0, 1000);
        record(project, "review", "Final review requested human attention.");
      } else {
        project.status = "complete";
        project.lastError = "";
        record(project, "complete", "All tasks and final review completed.");
      }
      project.phase = "complete";
      project.currentTaskId = "";
      await persist(project);
      const taskCount = project.tasks.filter((task) => task.status === "done").length;
      const needsAttention = !final.approved && blockedTasks.length
        ? `the final review and ${blockedTasks.length} blocked task${blockedTasks.length === 1 ? "" : "s"} need your attention`
        : blockedTasks.length
          ? `${blockedTasks.length} blocked task${blockedTasks.length === 1 ? "" : "s"} ${blockedTasks.length === 1 ? "needs" : "need"} your attention`
          : "the final review needs your attention";
      return {
        project,
        text: final.approved && !blockedTasks.length
          ? `Project Mode finished **${project.name}**: ${taskCount} task${taskCount === 1 ? "" : "s"} completed and reviewed. ${project.files.length} project files were written to “${project.folderName}”. Shell commands and test suites were not executed by the browser.`
          : `Project Mode wrote files, but ${needsAttention}: ${project.lastError || "review not approved"}. Generated files are in “${project.folderName}”.`
      };
    } catch (error) {
      if (started && project) {
        const current = project.tasks.find((task) => task.id === project.currentTaskId);
        if (current && current.status === "running") current.status = "pending";
        project.status = error.code === "REQUEST_CANCELLED" ? "interrupted" : "failed";
        project.phase = error.code === "REQUEST_CANCELLED" ? "stopped" : "recovery";
        project.lastError = String(error.message || "Project Mode failed").slice(0, 1000);
        project.currentTaskId = current ? current.id : project.currentTaskId;
        record(project, project.status, project.lastError);
        await persist(project);
      }
      throw error;
    } finally {
      startingRuns.delete(conversationId);
      runs.delete(conversationId);
      runtimeStatus.delete(conversationId);
      if (started && project) emit(project);
    }
  }

  return {
    supportsFolders: supportsProjectFolders,
    async getState(conversationId) {
      const project = await getProject(conversationId);
      const bridge = bridges.get(conversationId);
      let permission = "missing";
      if (bridge) {
        try {
          await bridge.checkPermission();
          permission = "granted";
        } catch {
          permission = "prompt";
        }
      }
      permissions.set(conversationId, permission);
      let fileTree = [];
      if (bridge && permission === "granted") fileTree = await bridge.listTree();
      return {
        ...safeProjectSnapshot(project, runtimeStatus.get(conversationId)),
        permission,
        fileTree,
        methodology: project.methodology,
        events: project.events.slice(-12)
      };
    },
    async connectFolder(conversationId) {
      return connectFolder(conversationId);
    },
    async reconnectFolder(conversationId) {
      return reconnectFolder(conversationId);
    },
    async disconnectFolder(conversationId) {
      return disconnectFolder(conversationId);
    },
    isRunning(conversationId) {
      return runs.has(conversationId) || startingRuns.has(conversationId);
    },
    getStartReason(conversationId) {
      if (!conversationId) return "Open a conversation to start a project.";
      if (!context.getProviderRotationTargets().length) {
        return "Test at least one chat model on a provider key in Plugins.";
      }
      if (!bridges.has(conversationId)) return "Choose a project folder in the Project files panel.";
      if (permissions.get(conversationId) !== "granted") return "Reconnect the project folder to continue.";
      if (runs.has(conversationId) || startingRuns.has(conversationId)) {
        return "A project run is already in progress for this conversation.";
      }
      return "";
    },
    canStart(conversationId) {
      return !this.getStartReason(conversationId);
    },
    stop(conversationId) {
      const controller = runs.get(conversationId);
      if (!controller) return false;
      controller.abort();
      return true;
    },
    stopAll() {
      const count = runs.size;
      runs.forEach((controller) => controller.abort());
      return count;
    },
    async run(options) {
      return run(options);
    },
    async recoverInterruptedProjects() {
      const saved = await loadProjectList();
      const recovered = [];
      for (const project of saved) {
        if (project.status !== "running") continue;
        project.status = "interrupted";
        project.phase = "recovered";
        const current = project.tasks.find((task) => task.id === project.currentTaskId);
        if (current && current.status === "running") current.status = "pending";
        project.events = Array.isArray(project.events) ? project.events : [];
        record(project, "recovery", "Recovered an interrupted Project Mode run.");
        await saveProject(project);
        recovered.push(project.conversationId);
      }
      return recovered;
    }
  };
}
