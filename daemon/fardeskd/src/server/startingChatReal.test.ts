// The folder trust question of the real, installed Claude Code, answered through the daemon as the phone does it: listed
// before the chat exists, "Yes" chosen, and the real chat of the same process stands in the list. No model call: the chat
// starts without a prompt. When this fails after an update of Claude Code, its question looks different now: capture it
// (test/fixtures/screens) and look at permissions/screenDialog.ts.
import { afterEach, beforeEach, expect, it } from "vitest";
import { waitUntil } from "../../test/support/env.js";
import { CLAUDE_INSTALL_WAIT_MS } from "../../test/support/owned.js";
import { openRealTerminalChat } from "../../test/support/realTerminalChat.js";
import type { RealTerminalChat } from "../../test/support/realTerminalChat.js";
import type { ScreenDialogResult, SessionSummary } from "../contract/schema.js";
import { startingChatId } from "../agents/claude/sessions/startingChat.js";
import { readProcessFacts } from "../agents/claude/sessions/processFit.js";

const TEST_TIMEOUT_MS = 180_000;
const FIND_MS = 40_000;

let chat: RealTerminalChat;

beforeEach(async () => {
  chat = await openRealTerminalChat("fd-trust-real-");
}, CLAUDE_INSTALL_WAIT_MS + 10_000);

afterEach(async () => {
  await chat.close();
});

const mine = (): SessionSummary[] => chat.daemon.services.sessions().filter((session) => session.cwd.endsWith(chat.cwd));

/** Chooses Yes for the waiting chat over the daemon's routes, as the phone does. */
async function trustOverTheDaemon(): Promise<SessionSummary> {
  await waitUntil(() => mine().some((session) => session.waitingFor === "terminal"), FIND_MS).catch(() => {
    throw new Error(`the daemon does not list the waiting chat; it lists ${JSON.stringify(mine())}; the pane shows:\n${chat.screen()}`);
  });
  const [waiting] = mine();
  if (waiting === undefined) throw new Error("unreachable");
  const { dialog } = (await chat.daemon.call("GET", `/v1/sessions/${waiting.id}/screen-dialog`)).json as ScreenDialogResult;
  const yes = dialog?.choices.find((choice) => choice.label.startsWith("Yes"));
  expect(dialog?.text).toContain(chat.cwd.split("/").at(-1));
  expect(await chat.daemon.call("POST", `/v1/sessions/${waiting.id}/screen-dialog`, { id: dialog?.id, digit: yes?.digit })).toMatchObject({ status: 200 });
  return waiting;
}

it("is listed before the chat exists, answered with Yes over the daemon, and the chat of the same process follows", async () => {
  let waiting: SessionSummary | null = null;
  await chat.start({ prompt: "", permissionMode: "default", width: 100, height: 30, started: () => false, onTrust: async () => { waiting = await trustOverTheDaemon(); } });
  const asked = waiting as SessionSummary | null;
  expect(asked?.summary).toBe("Needs you at the computer: trust this folder");
  expect(asked?.id).toBe(startingChatId({ pid: asked?.pid ?? 0, startedAt: readProcessFacts(asked?.pid ?? 0)?.startedAtMs ?? 0 }));
  await waitUntil(() => mine().length === 1 && mine()[0]?.id !== asked?.id, FIND_MS).catch(() => {
    throw new Error(`the chat did not follow; the daemon lists ${JSON.stringify(mine())}; the pane shows:\n${chat.screen()}`);
  });
  expect(mine()[0]).toMatchObject({ pid: asked?.pid, waitingFor: null });
}, TEST_TIMEOUT_MS);
