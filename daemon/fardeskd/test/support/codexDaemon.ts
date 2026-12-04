// A test daemon with one Codex chat in a real Codex home, listed once the daemon has read it.
import { codexLine, createCodexHome } from "./codexHome.js";
import { startTestDaemon } from "./daemon.js";
import type { TestDaemon } from "./daemon.js";
import { waitUntil } from "./env.js";

export async function startCodexDaemon(chatId: string, title: string): Promise<TestDaemon> {
  const stamp = (second: number): string => `2026-11-24T09:59:${String(second).padStart(2, "0")}.000Z`;
  const home = createCodexHome();
  const rollout = [codexLine.meta(chatId, "/work/project", stamp(1)), codexLine.item({ type: "UserMessage", content: [{ text: `hello ${title}` }] }, stamp(2))];
  home.addThread({ id: chatId, title, updatedAtMs: Date.now() - 3_600_000, rollout });
  const daemon = await startTestDaemon({ codexHomes: [home.dir] });
  await waitUntil(() => daemon.services.sessions().some((session) => session.id === chatId));
  return daemon;
}
