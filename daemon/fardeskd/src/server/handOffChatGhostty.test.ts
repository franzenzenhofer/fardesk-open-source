// "Chat about this" on a question that waits at the computer in a Ghostty terminal (#143): Escape goes to that terminal
// through Ghostty's AppleScript, then the message is typed as the next prompt. Real daemon, real hook command, real
// broker (1 s window), a fake `ghostty -> zsh -> claude` process tree and a stand-in osascript whose screen read answers
// the screens captured from Claude Code 2.1.333 (L-2: Escape only into the question's own dialog, the message only
// once the empty prompt is back).
import { afterEach, beforeEach, expect, it } from "vitest";
import { sleep, waitUntil } from "../../test/support/env.js";
import { startGhosttyHandOff } from "../../test/support/ghosttyHandOff.js";
import type { GhosttyHandOff } from "../../test/support/ghosttyHandOff.js";
import { HOOK_SESSION_ID } from "../../test/support/hookSession.js";
import { questionScreen } from "../../test/support/questionScreens.js";

const TERMINAL_ID = "7C1F0E2A-3333-4000-8000-0000000000CC";

let rig: GhosttyHandOff;

beforeEach(async () => {
  rig = await startGhosttyHandOff(TERMINAL_ID);
});

afterEach(async () => {
  await rig.close();
});

it("presses Escape in the Ghostty terminal, then types the message there as the next prompt", async () => {
  rig.osascript.setScreen(questionScreen("question-dialog"));
  const { requestId } = await rig.handOff("PermissionRequest-askuserquestion.json");
  const chat = rig.daemon.call("POST", `/v1/sessions/${HOOK_SESSION_ID}/questions/${requestId}/chat`, { message: "Let us talk first" });
  await waitUntil(() => rig.osascript.escaped().length === 1);
  expect(rig.osascript.escaped()).toEqual([TERMINAL_ID]);
  rig.osascript.setScreen(questionScreen("question-escaped"));
  rig.setRegistry("busy");
  expect((await chat).status).toBe(200);
  await waitUntil(() => rig.osascript.typed().length === 1);
  expect(rig.osascript.typed()).toEqual([["Let us talk first", TERMINAL_ID]]);
});

it("types no message when the terminal does not show the empty prompt after Escape", async () => {
  rig.osascript.setScreen(questionScreen("question-dialog"));
  const { requestId } = await rig.handOff("PermissionRequest-askuserquestion.json");
  const chat = rig.daemon.call("POST", `/v1/sessions/${HOOK_SESSION_ID}/questions/${requestId}/chat`, { message: "1" });
  await waitUntil(() => rig.osascript.escaped().length === 1);
  rig.osascript.setScreen(questionScreen("question-answered-permission-open"));
  rig.setRegistry("busy");
  const response = await chat;
  expect(response.status).toBe(409);
  expect(JSON.stringify(response.json)).toContain("does not show the empty prompt");
  await sleep(100);
  expect(rig.osascript.typed()).toEqual([]);
});
