const CHAT_COMMAND_PATTERN = /^\/(plugin|project)(?:\s+([\w-]+))?(?:\s+([\s\S]*))?$/i;

export function parseChatCommand(text) {
  if (typeof text !== "string") return null;
  const match = text.trim().match(CHAT_COMMAND_PATTERN);
  if (!match) return null;
  return {
    namespace: match[1].toLowerCase(),
    action: (match[2] || "help").toLowerCase(),
    argument: (match[3] || "").trim()
  };
}
