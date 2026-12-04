// One finished item of a Codex rollout (`event_msg` / `item_completed`) as a feed row. Every field is optional:
// Codex adds item types and fields between versions, and what is not understood is skipped, never guessed.
import type { Activity, ToolActivity } from "../../contract/schema.js";
import { baseName, cleanForTitle, firstLine, plural, relativeToCwd, truncate } from "../../feed/text.js";
import { asRec, asStr, isoOrNull, parseJsonLine, textOfContent as contentText } from "../../feed/record.js";
import type { Rec } from "../../feed/record.js";

export { asRec, asStr, isoOrNull, parseJsonLine };
export type { Rec };

export type Stamp = { id: string; ts: string };

const COMMAND_TITLE_MAX = 48;
const SHELL_FLAGS: readonly string[] = ["-c", "-lc"];
const SHELL_COMMAND_INDEX = 2;
const MS_PER_SECOND = 1000;
const NANOS_PER_MS = 1_000_000;
const FAILED_STATUSES: readonly string[] = ["failed", "declined"];

/** The text parts of a message `content` array, one paragraph per part. */
export const textOfContent = (content: unknown): string => contentText(content, "any");

function commandText(command: unknown): string {
  const parts = Array.isArray(command) ? command.filter((part): part is string => typeof part === "string") : [];
  const flag = parts[1];
  const wrapped = parts.length > SHELL_COMMAND_INDEX && flag !== undefined && SHELL_FLAGS.includes(flag);
  return (wrapped ? parts.slice(SHELL_COMMAND_INDEX) : parts).join(" ");
}

function durationMs(duration: unknown): number | null {
  const parts = asRec(duration);
  const secs = parts?.["secs"];
  const nanos = parts?.["nanos"];
  if (typeof secs !== "number" || typeof nanos !== "number") return null;
  return Math.round(secs * MS_PER_SECOND + nanos / NANOS_PER_MS);
}

function toolStatus(item: Rec, exitCode: number | null): ToolActivity["status"] {
  const status = asStr(item["status"]);
  if (status === "inProgress") return "running";
  if (status !== null && FAILED_STATUSES.includes(status)) return "error";
  return exitCode !== null && exitCode !== 0 ? "error" : "ok";
}

function commandActivity(item: Rec, stamp: Stamp): ToolActivity {
  const exitCode = typeof item["exit_code"] === "number" ? item["exit_code"] : null;
  const status = toolStatus(item, exitCode);
  const command = truncate(cleanForTitle(firstLine(commandText(item["command"]))), COMMAND_TITLE_MAX) || "command";
  const title = { running: `Running ${command}...`, error: `Failed ${command}`, ok: `Ran ${command}` }[status];
  return { ...stamp, kind: "tool", tool: "Bash", title, status, hasDetail: false, durationMs: durationMs(item["duration"]) };
}

function mcpActivity(item: Rec, stamp: Stamp): ToolActivity {
  const server = asStr(item["server"]) ?? "mcp";
  const tool = asStr(item["tool"]) ?? "tool";
  return { ...stamp, kind: "tool", tool: `mcp__${server}__${tool}`, title: `${tool} (${server})`, status: toolStatus(item, null), hasDetail: false, durationMs: durationMs(item["duration"]) };
}

function fileActivity(item: Rec, stamp: Stamp, cwd: string | null): Activity | null {
  const changes = asRec(item["changes"]);
  const paths = changes === null ? [] : Object.keys(changes).filter((path) => path !== "");
  if (paths.length === 0) return null;
  const changed = paths.map((path) => (cwd === null ? path : relativeToCwd(path, cwd)));
  const [only] = paths;
  const title = paths.length === 1 && only !== undefined ? `Edited ${baseName(only)}` : `Edited ${paths.length} ${plural(paths.length, "file", "files")}`;
  return { ...stamp, kind: "files", title, changed };
}

function messageActivity(kind: "user" | "assistant", item: Rec, stamp: Stamp): Activity | null {
  const text = textOfContent(item["content"]);
  return text === "" ? null : { ...stamp, kind, text };
}

/** The feed row of a finished item, or null for items the feed does not show (reasoning, plans, web search, images ...). */
export function itemActivity(item: Rec, stamp: Stamp, cwd: string | null): Activity | null {
  switch (asStr(item["type"])) {
    case "UserMessage":
      return messageActivity("user", item, stamp);
    case "AgentMessage":
      return messageActivity("assistant", item, stamp);
    case "CommandExecution":
      return commandActivity(item, stamp);
    case "McpToolCall":
      return mcpActivity(item, stamp);
    case "FileChange":
      return fileActivity(item, stamp, cwd);
    default:
      return null;
  }
}
