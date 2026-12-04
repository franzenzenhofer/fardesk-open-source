// #204 end to end with the real Claude Code (haiku): a chat in a tmux pane, in plan mode, shows its plan at the
// computer; the daemon hands the request off after 2 s, reads the "Ready to code?" dialog on the pane, and the phone's
// approve_manual through the route types the key; the chat leaves plan mode (its next write asks for permission).
// Smallest number of model calls: one planning turn (Claude Code writes its plan file, loads ExitPlanMode and calls it:
// 3 calls, seen on 2.1.333) and one after the approval (the write it then asks for). The test ends the chat there.
//
// The chat gets only this test's hooks (test/support/realTerminalChat.ts): nothing in the Claude home is changed.
// When the installed Claude Code draws a plan dialog whose options the table in dialogScreen.ts does not know, the test
// is skipped with a loud line that names the options it saw.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { waitUntil } from "../../test/support/env.js";
import { CLAUDE_INSTALL_WAIT_MS, TURN_TIMEOUT_MS, transcriptText } from "../../test/support/owned.js";
import { openRealTerminalChat, permissionAtComputer } from "../../test/support/realTerminalChat.js";
import type { RealTerminalChat } from "../../test/support/realTerminalChat.js";

const TEST_TIMEOUT_MS = 300_000;
// A plan with text: a plan that only replies makes Claude Code show "Exit plan mode?" without a plan (seen on 2.1.333).
const PROMPT = "Make a two-line plan to create tea.txt containing the word green, then call ExitPlanMode. Do not create the file yet.";
const APPROVED = "User has approved your plan";

let chat: RealTerminalChat;

beforeEach(async () => {
  chat = await openRealTerminalChat("fd-plan-term-");
}, CLAUDE_INSTALL_WAIT_MS + 10_000);

afterEach(async () => {
  await chat.close();
});

/** The option lines of the plan dialog on the screen, for the loud skip. */
const optionLines = (text: string): string[] => text.split("\n").filter((line) => /^\W*\d\.\s/.test(line)).map((line) => line.trim());

describe("a plan at the computer, real Claude Code (haiku)", () => {
  it("is answered from the daemon's route by a key typed into the dialog, and the chat leaves plan mode", async (context) => {
    const { daemon } = chat;
    await chat.start({ prompt: PROMPT, permissionMode: "plan", width: 120, height: 50, started: (screen) => screen.includes("plan mode") });
    await waitUntil(() => permissionAtComputer(chat, "ExitPlanMode") !== null, TURN_TIMEOUT_MS).catch(() => {
      const mine = daemon.services.sessions().filter((session) => session.cwd === chat.cwd);
      const seen = mine.map((session) => ({ id: session.id, status: session.status, waitingFor: session.waitingFor, activity: daemon.services.activity(session.id, {}).items.slice(-3) }));
      throw new Error(`no plan waits at the computer; the daemon sees ${JSON.stringify(seen)}; the pane shows:\n${chat.screen()}`);
    });
    const found = permissionAtComputer(chat, "ExitPlanMode");
    if (found === null) throw new Error("unreachable");
    const { sessionId, request: plan } = found;
    if (plan.typable !== true) {
      const shown = chat.screen();
      // The dialog is there but its options are not in the table: this Claude Code draws another dialog. Loud, never silent.
      if (shown.includes("Ready to code?")) {
        console.warn(`\n!!! SKIPPED (#204): the plan dialog of the installed Claude Code does not match the table in dialogScreen.ts. Options seen: ${JSON.stringify(optionLines(shown))}\n`);
        context.skip();
      }
      throw new Error(`the plan at the computer is not typable; the screen shows:\n${shown}`);
    }
    expect(plan.planChoices).toContain("approve_manual");
    const answer = await daemon.call("POST", `/v1/sessions/${sessionId}/permission/${plan.requestId}`, { decision: "approve_manual" });
    expect(answer.status).toBe(200);
    await waitUntil(() => transcriptText(sessionId).includes(APPROVED), TURN_TIMEOUT_MS);
    // Out of plan mode, Claude goes on with the plan and asks before it writes tea.txt (in plan mode a write is refused,
    // never asked). The transcript names the new mode only with the next prompt, so the request is the sign.
    await waitUntil(() => daemon.services.activity(sessionId, {}).items.some((item) => item.kind === "permission" && item.tool !== "ExitPlanMode"), TURN_TIMEOUT_MS);
  }, TEST_TIMEOUT_MS);
});
