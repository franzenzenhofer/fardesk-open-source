// A generated long chat in a real Claude home, with a live process: `rows` feed rows, user and assistant in turns.
import { writeFileSync } from "node:fs";
import type { ClaudeHome } from "./claudeHome.js";
import { at, CWD } from "./transcriptLines.js";

function line(index: number): string {
  const base = { uuid: `long-${index}`, timestamp: at(index), isSidechain: false, cwd: CWD };
  if (index % 2 === 0) return JSON.stringify({ ...base, type: "user", message: { role: "user", content: `question ${index}` } });
  const message = { role: "assistant", id: `msg-${index}`, model: "claude-test", content: [{ type: "text", text: `answer ${index}` }] };
  return JSON.stringify({ ...base, type: "assistant", message });
}

export function addLongChat(home: ClaudeHome, rows: number): { sessionId: string } {
  const { sessionId, path } = home.addTranscript({ fixture: "01b-minimal-session" });
  writeFileSync(path, `${Array.from({ length: rows }, (_unused, index) => line(index)).join("\n")}\n`);
  home.addRegistry({ fixture: "idle", sessionId });
  return { sessionId };
}
