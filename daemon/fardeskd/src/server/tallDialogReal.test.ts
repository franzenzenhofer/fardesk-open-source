// #254, #255 and #579 end to end with the real Claude Code (haiku): a chat in a tmux pane of 100 x 30 asks for something whose
// permission dialog is taller than the pane. The daemon hands the request off after 2 s; the phone's Allow through the
// route reads the screen and types the key only when it proves the dialog is this request's:
// - classic renderer: the lines above the screen that the dialog reaches into are read from the pane's history (#254);
// - fullscreen renderer (nothing above the screen): a Bash dialog is proven by the end of its command (#255), a file's
//   dialog by the end of its content (#579); a file of lines so short that too little of it is on the screen cannot be
//   proven: its card says so from the start (`typable: false`), and nothing is typed;
// - a chat started the way Fardesk opens a tab (CLASSIC_RENDERER_ENV) gets the classic renderer even when the user's
//   setting says fullscreen, so its file dialog is answered too.
// One turn that asks for the call, and one more after it ran. The chat gets only this test's hooks and renderer
// (test/support/realTerminalChat.ts): nothing in the Claude home is changed.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sleep, waitUntil } from "../../test/support/env.js";
import { CLAUDE_INSTALL_WAIT_MS, TURN_TIMEOUT_MS, transcriptText } from "../../test/support/owned.js";
import { openRealTerminalChat, permissionAtComputer } from "../../test/support/realTerminalChat.js";
import type { ChatStart, Permission, RealTerminalChat } from "../../test/support/realTerminalChat.js";
import { CLASSIC_RENDERER_ENV } from "../agents/claude/foreign/openTerminal.js";

const TEST_TIMEOUT_MS = 300_000 + CLAUDE_INSTALL_WAIT_MS;
/** The command's output in the transcript (JSON): two printed lines one after the other. The command itself has `")\nprint("` there. */
const RAN = "cups are ready\\ntea report line 104";
const COMMAND = ["python3 - <<'PY'", ...Array.from({ length: 104 }, (_, index) => `print("tea report line ${String(index + 1).padStart(3, "0")}: the kettle is warm and the cups are ready")`), "PY"].join("\n");
const BASH_PROMPT = `Run exactly this Bash command with the Bash tool, verbatim, in one single call, nothing else first. It only prints text:\n\n${COMMAND}\n`;
const LINES = Array.from({ length: 150 }, (_, index) => `Line ${String(index + 1).padStart(3, "0")}: green tea, black tea, white tea, oolong; the kettle sings at ninety degrees.`);
const WRITE_PROMPT = `Use the Write tool once to create the file notes.txt in the current folder with exactly these 150 lines, nothing else first:\n\n${LINES.join("\n")}\n`;
const SHORT_PROMPT = `Use the Write tool once to create the file notes.txt in the current folder with exactly these 60 lines, nothing else first:\n\n${Array.from({ length: 60 }, (_, index) => `cup ${String(index + 1)}`).join("\n")}\n`;
const MORE_LINES = /↑ \d+ more lines/;

type ChatTest = () => Promise<void>;

/** Runs one test with a chat of its own: the five wait for the model most of the time, so they do it side by side. */
const withChat = (run: (chat: RealTerminalChat) => Promise<void>): ChatTest => async () => {
  const chat = await openRealTerminalChat("fd-tall-term-");
  try {
    await run(chat);
  } finally {
    await chat.close();
  }
};

type Start = Pick<ChatStart, "prompt" | "tui" | "env">;

/** Starts the chat in a pane of 100 x 30; resolves with its `tool` request once that waits at the computer, its tall dialog on the pane. */
async function tallAtComputer(chat: RealTerminalChat, tool: string, start: Start): Promise<{ sessionId: string; request: Permission }> {
  await chat.start({ ...start, permissionMode: "default", width: 100, height: 30, started: (screen) => screen.includes(tool) });
  await waitUntil(() => permissionAtComputer(chat, tool) !== null && MORE_LINES.test(chat.screen()), TURN_TIMEOUT_MS).catch(() => {
    throw new Error(`no tall ${tool} dialog waits at the computer; the pane shows:\n${chat.screen()}`);
  });
  const found = permissionAtComputer(chat, tool);
  if (found === null) throw new Error("unreachable");
  return found;
}

const allow = async (chat: RealTerminalChat, { sessionId, request }: { sessionId: string; request: Permission }): Promise<{ status: number; json: unknown }> =>
  chat.daemon.call("POST", `/v1/sessions/${sessionId}/permission/${request.requestId}`, { decision: "allow" });

const notesWritten = (chat: RealTerminalChat): boolean => existsSync(join(chat.cwd, "notes.txt")) && readFileSync(join(chat.cwd, "notes.txt"), "utf8").includes(LINES.at(-1) ?? "");

/** Allow is accepted for the tall Bash dialog, and the command runs. */
const commandRuns = (start: Omit<Start, "prompt">): ChatTest => withChat(async (chat) => {
  const waiting = await tallAtComputer(chat, "Bash", { prompt: BASH_PROMPT, ...start });
  expect((await allow(chat, waiting)).status).toBe(200);
  await waitUntil(() => transcriptText(waiting.sessionId).includes(RAN), TURN_TIMEOUT_MS);
});

/** Allow is accepted for the tall Write dialog, and the file is written. */
const fileIsWritten = (start: Omit<Start, "prompt">): ChatTest => withChat(async (chat) => {
  const waiting = await tallAtComputer(chat, "Write", { prompt: WRITE_PROMPT, ...start });
  expect((await allow(chat, waiting)).status).toBe(200);
  await waitUntil(() => notesWritten(chat), TURN_TIMEOUT_MS);
});

describe.concurrent("a permission dialog taller than the terminal, real Claude Code (haiku) in a pane of 100 x 30 (#254, #255, #579)", () => {
  it("classic renderer: Allow reads the lines above the screen, types the key, and the command runs", commandRuns({ tui: "default" }), TEST_TIMEOUT_MS);

  it("fullscreen renderer: Allow proves a Bash dialog by its command's end, types the key, and the command runs", commandRuns({ tui: "fullscreen" }), TEST_TIMEOUT_MS);

  it("fullscreen renderer: Allow proves a file's dialog by the end of its content, and the file is written", fileIsWritten({ tui: "fullscreen" }), TEST_TIMEOUT_MS);

  it("fullscreen renderer: a file whose end on the screen proves too little is no card with buttons, and nothing is typed", withChat(async (chat) => {
    const waiting = await tallAtComputer(chat, "Write", { prompt: SHORT_PROMPT, tui: "fullscreen" });
    await waitUntil(() => permissionAtComputer(chat, "Write")?.request.typable === false, 15_000);
    const answer = await allow(chat, waiting);
    expect(answer.status).toBe(409);
    expect(JSON.stringify(answer.json)).toContain("cannot be answered from the phone");
    await sleep(1_000);
    expect(chat.screen()).toContain("Do you want to create notes.txt?");
    expect(notesWritten(chat)).toBe(false);
  }), TEST_TIMEOUT_MS);

  it("a chat started as Fardesk opens a tab gets the classic renderer over a fullscreen setting: its file dialog is answered", fileIsWritten({ tui: "fullscreen", env: [`${CLASSIC_RENDERER_ENV}=1`] }), TEST_TIMEOUT_MS);
});
