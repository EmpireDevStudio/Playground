import assert from "node:assert/strict";
import test from "node:test";
import { createGraphCatalog, syncTaskGraphs, validateGraphCatalog } from "../plugins/project-mode/graph-engine.js";
import { createFileBridge, validateOutputPath } from "../plugins/project-mode/file-bridge.js";
import { findNextReadyTask } from "../plugins/project-mode/project-mode-engine.js";
import { ProviderRotationScheduler } from "../plugins/project-mode/rotation-scheduler.js";
import { classifyProviderError, retryAtForError } from "../plugins/project-mode/status-matrix.js";

function provider(id, keyId = `${id}-key`) {
  return {
    providerId: id,
    providerName: id.toUpperCase(),
    slots: [{
      keyId,
      keyLabel: `${id} key`,
      models: [{ name: `${id}-model` }]
    }]
  };
}

function memoryDirectory(name) {
  const children = new Map();
  return {
    name,
    kind: "directory",
    async queryPermission() { return "granted"; },
    async getDirectoryHandle(childName, options = {}) {
      let child = children.get(childName);
      if (!child && options.create) {
        child = memoryDirectory(childName);
        children.set(childName, child);
      }
      if (!child || child.kind !== "directory") {
        throw Object.assign(new Error("Directory not found."), { name: "NotFoundError" });
      }
      return child;
    },
    async getFileHandle(childName, options = {}) {
      let child = children.get(childName);
      if (!child && options.create) {
        let content = "";
        child = {
          name: childName,
          kind: "file",
          async getFile() {
            return { text: async () => content };
          },
          async createWritable() {
            let nextContent = "";
            return {
              async write(value) { nextContent = String(value); },
              async close() { content = nextContent; }
            };
          }
        };
        children.set(childName, child);
      }
      if (!child || child.kind !== "file") {
        throw Object.assign(new Error("File not found."), { name: "NotFoundError" });
      }
      return child;
    },
    async *entries() {
      yield* children.entries();
    }
  };
}

test("all 50 graph definitions remain valid and task links synchronize", () => {
  const graphs = createGraphCatalog();
  const tasks = [
    { id: "T01", title: "Create a module", status: "done", phase: "build", dependsOn: [], acceptance: ["File exists"] },
    { id: "T02", title: "Add a test", status: "pending", phase: "verify", dependsOn: ["T01"], acceptance: ["Test exists"] }
  ];
  syncTaskGraphs(graphs, tasks, "Example");
  assert.equal(graphs.length, 50);
  assert.ok(graphs.every((graph) => graph.name && graph.n.length));
  assert.deepEqual(validateGraphCatalog(graphs), { valid: true, errors: [] });
  assert.deepEqual(graphs.find((graph) => graph.id === "G04").e, [["T01", "T02", "depends-on"]]);
});

test("dependency graph validation rejects cycles and dangling edges", () => {
  const graphs = createGraphCatalog();
  const dependency = graphs.find((graph) => graph.id === "G04");
  dependency.n = [{ id: "A" }, { id: "B" }];
  dependency.e = [["A", "B"], ["B", "A"]];
  assert.equal(validateGraphCatalog(graphs).valid, false);
  dependency.e = [["A", "missing"]];
  assert.ok(validateGraphCatalog(graphs).errors.some((error) => error.includes("existing nodes")));
});

test("Project Mode schedules tasks only after dependencies finish", () => {
  const tasks = [
    { id: "T02", status: "pending", dependsOn: ["T01"] },
    { id: "T01", status: "pending", dependsOn: [] },
    { id: "T03", status: "pending", dependsOn: [] }
  ];
  assert.equal(findNextReadyTask(tasks).id, "T01");
  tasks[1].status = "done";
  assert.equal(findNextReadyTask(tasks).id, "T02");
});

test("project output paths reject traversal, metadata, and credential-like files", () => {
  assert.deepEqual(validateOutputPath("src/app.js"), ["src", "app.js"]);
  assert.deepEqual(validateOutputPath("README.md"), ["README.md"]);
  for (const path of ["../outside.js", "_pm/state.json", ".env", "node_modules/a.js", "src/private.pem"]) {
    assert.throws(() => validateOutputPath(path), undefined, path);
  }
});

test("folder writes back up replaced files and hide protected directories", async () => {
  const root = memoryDirectory("project");
  const bridge = createFileBridge(root);
  await bridge.writeText("src/app.js", "before");
  const result = await bridge.writeText("src/app.js", "after");
  assert.equal(result.replaced, true);
  assert.equal(await (await (await root.getDirectoryHandle("src")).getFileHandle("app.js")).getFile().then((file) => file.text()), "after");

  const metadata = await root.getDirectoryHandle("_pm");
  const backups = await metadata.getDirectoryHandle("backups");
  let backupText = "";
  for await (const [, timestamp] of backups.entries()) {
    const source = await timestamp.getDirectoryHandle("src");
    backupText = await (await source.getFileHandle("app.js")).getFile().then((file) => file.text());
  }
  assert.equal(backupText, "before");

  await root.getDirectoryHandle(".GIT", { create: true });
  await root.getDirectoryHandle("NODE_MODULES", { create: true });
  const tree = await bridge.listTree();
  assert.equal(tree.some((entry) => [".GIT", "NODE_MODULES", "_pm"].includes(entry.name)), false);
});

test("rotation round-robins services and enforces a 30-second per-service gap", async () => {
  let now = 100000;
  const starts = new Map();
  const calls = [];
  const scheduler = new ProviderRotationScheduler({
    getTargets: () => [provider("a"), provider("b")],
    getLastRequestAt: (id) => starts.get(id) || 0,
    now: () => now,
    sleep: async (ms) => { now += ms; },
    send: async ({ providerId }) => {
      calls.push({ providerId, at: now });
      starts.set(providerId, now);
      return { text: "ok" };
    }
  });
  await scheduler.request({ history: [], instructions: "" });
  await scheduler.request({ history: [], instructions: "" });
  assert.deepEqual(calls.map((entry) => entry.providerId), ["a", "b"]);
  await scheduler.request({ history: [], instructions: "" });
  const secondA = calls.filter((entry) => entry.providerId === "a")[1];
  assert.ok(secondA.at - calls[0].at >= 30000);
});

test("rotation fails over after a rate limit without exposing key material", async () => {
  let now = 200000;
  const calls = [];
  const scheduler = new ProviderRotationScheduler({
    getTargets: () => [provider("a"), provider("b")],
    getLastRequestAt: () => 0,
    now: () => now,
    send: async ({ providerId, keyId }) => {
      calls.push(providerId);
      assert.equal(keyId.includes("secret"), false);
      if (providerId === "a") {
        const error = new Error("quota exceeded");
        error.status = 429;
        error.retryAt = now + 60000;
        throw error;
      }
      return { text: "ok" };
    }
  });
  const result = await scheduler.request({ history: [], instructions: "" });
  assert.deepEqual(calls, ["a", "b"]);
  assert.equal(result.providerId, "b");
});

test("rotation cancels while waiting for a provider cooldown", async () => {
  const controller = new AbortController();
  let sends = 0;
  const scheduler = new ProviderRotationScheduler({
    getTargets: () => [provider("a")],
    getLastRequestAt: () => 1000,
    now: () => 2000,
    sleep: async (_ms, signal) => {
      controller.abort();
      if (signal.aborted) {
        throw Object.assign(new Error("Project Mode was stopped."), { code: "REQUEST_CANCELLED" });
      }
    },
    send: async () => { sends += 1; return { text: "unexpected" }; }
  });
  await assert.rejects(
    scheduler.request({ history: [], instructions: "" }, { signal: controller.signal }),
    (error) => error.code === "REQUEST_CANCELLED"
  );
  assert.equal(sends, 0);
});

test("provider status matrix distinguishes payload, auth, and transient failures", () => {
  assert.equal(classifyProviderError({ status: 413, message: "Payload too large" }).kind, "payload");
  assert.equal(classifyProviderError({ status: 403 }).kind, "auth");
  assert.equal(classifyProviderError({ code: "NETWORK_ERROR" }).kind, "transient");
  assert.equal(retryAtForError({ retryAt: 90000 }, 1000), 90000);
  assert.equal(retryAtForError({}, 1000, 30000), 31000);
});
