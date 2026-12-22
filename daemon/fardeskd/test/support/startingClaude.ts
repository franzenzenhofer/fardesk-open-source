// A stand-in for a Claude Code that asks whether to trust its folder, before its chat exists: a process named `claude` in a
// terminal, without a state file (startingClaude.sh behind a link of that name, so `ps` shows it on macOS and Linux).
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fixturePath, makeTempDir } from "./env.js";

const SCRIPT = fileURLToPath(new URL("./startingClaude.sh", import.meta.url));

export type StartingClaude = {
  /** The shell command that runs it. */
  command: string;
  /** The folder it asks about: its working folder. */
  folder: string;
};

/** `sessionId`: the id its chat registers under once the folder is trusted. */
export function startingClaude(options: { claudeHome: string; sessionId: string }): StartingClaude {
  const folder = join(makeTempDir("fd-starting-"), "kettle");
  mkdirSync(folder);
  const question = readFileSync(fixturePath("screens", "dialog-trust-folder-2.1.355.txt"), "utf8").replace(/\n+$/u, "");
  const registry = JSON.parse(readFileSync(fixturePath("registry", "busy.json"), "utf8")) as Record<string, unknown>;
  symlinkSync("/bin/bash", join(folder, "claude"));
  writeFileSync(join(folder, "no.txt"), question);
  writeFileSync(join(folder, "yes.txt"), question.replace("❯ No, exit", "  No, exit").replace("  Yes, I trust", "❯ Yes, I trust"));
  writeFileSync(join(folder, "registry.json"), JSON.stringify({ ...registry, pid: "PID", cwd: folder, status: "idle", sessionId: options.sessionId, startedAt: Date.now(), updatedAt: Date.now() }).replace('"PID"', "PID"));
  return { command: `"${join(folder, "claude")}" "${SCRIPT}" "${folder}" "${join(options.claudeHome, "sessions")}"`, folder };
}
