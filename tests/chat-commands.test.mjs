import assert from "node:assert/strict";
import test from "node:test";
import { parseChatCommand } from "../chat-commands.js";

test("parses Plugin Creator commands without consuming ordinary chat", () => {
  assert.deepEqual(parseChatCommand("/plugin"), {
    namespace: "plugin",
    action: "help",
    argument: ""
  });
  assert.deepEqual(parseChatCommand("  /PLUGIN create A writing coach  "), {
    namespace: "plugin",
    action: "create",
    argument: "A writing coach"
  });
  assert.equal(parseChatCommand("Please create a plugin"), null);
  assert.equal(parseChatCommand("/plugin-studio is my idea"), null);
});

test("parses Project Mode commands and preserves multi-line arguments", () => {
  assert.deepEqual(parseChatCommand("/project status"), {
    namespace: "project",
    action: "status",
    argument: ""
  });
  assert.deepEqual(parseChatCommand("/project create\nA project"), {
    namespace: "project",
    action: "create",
    argument: "A project"
  });
  assert.equal(parseChatCommand("/provider help"), null);
});
