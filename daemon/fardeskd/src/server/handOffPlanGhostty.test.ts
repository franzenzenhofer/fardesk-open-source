// #204: "Tell Claude what to change" on a plan that waits in a Ghostty terminal: as in tmux, Enter is pressed only
// after the screen showed the typed words in the dialog. Real daemon, real hook command, a stand-in osascript that
// records every key, and the screens captured from Claude Code (test/fixtures/screens). No key reaches a real terminal.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fixturePath, waitUntil } from "../../test/support/env.js";
import { startGhosttyHandOff } from "../../test/support/ghosttyHandOff.js";
import type { GhosttyHandOff, HandedOffRequest } from "../../test/support/ghosttyHandOff.js";
import { HOOK_SESSION_ID } from "../../test/support/hookSession.js";

const TERMINAL_ID = "7C1F0E2A-3333-4000-8000-0000000000EE";
const PLAN = "1. Create `tea.txt` in the project folder with the Write tool.\n2. Set its content to `green`.\n";
const WORDS = "use black tea";
const screen = (name: string): string => readFileSync(fixturePath("screens", `${name}.txt`), "utf8");
/** The change field open, and the same with the typed words in place of the option's words. */
const FIELD = screen("plan-dialog-change-selected");
const TYPED = FIELD.replace("❯ 3. Tell Claude what to change", `❯ 3. ${WORDS}`);

type Asked = { plan: string; message: string; open: string; field: string };
const SHORT_CHANGE: Asked = { plan: PLAN, message: WORDS, open: "plan-dialog", field: "plan-dialog-change-selected" };

let rig: GhosttyHandOff;

beforeEach(async () => {
  rig = await startGhosttyHandOff(TERMINAL_ID);
});

afterEach(async () => {
  await rig.close();
});

/** The plan waits at the computer; the phone asks for a change, and its key has opened the field. */
async function revise(asked: Asked = SHORT_CHANGE): Promise<{ answer: Promise<{ status: number; json: unknown }> }> {
  rig.osascript.setScreen(screen(asked.open));
  const request: HandedOffRequest = await rig.handOff("PermissionRequest-exitplanmode.json", (payload) => { payload["tool_input"] = { plan: asked.plan }; });
  const answer = rig.daemon.call("POST", `/v1/sessions/${HOOK_SESSION_ID}/permission/${request.requestId}`, { decision: "revise", message: asked.message });
  await waitUntil(() => rig.osascript.pressed().length === 1);
  rig.osascript.setScreen(screen(asked.field));
  return { answer };
}

describe("asking for a change of a plan that waits in a Ghostty terminal", () => {
  it("puts the words in without Enter and presses Enter once they show in the dialog", async () => {
    const { answer } = await revise();
    await waitUntil(() => rig.osascript.pasted().length === 1);
    rig.osascript.setScreen(TYPED);
    await waitUntil(() => rig.osascript.pressed().length === 2);
    rig.setRegistry("busy");
    expect((await answer).status).toBe(200);
    expect(rig.osascript.pasted()).toEqual([[WORDS, TERMINAL_ID]]);
    expect(rig.osascript.pressed()).toEqual([["digit3", TERMINAL_ID], ["enter", TERMINAL_ID]]);
    expect(rig.osascript.typed()).toEqual([]);
  });

  it("sends a change so long that the plan left the screen (fullscreen, as Claude Code 2.1.355 drew it)", async () => {
    const message = Array.from({ length: 320 }, () => "use black tea and warm the cups first,").join(" ");
    const plan = "**Context:** You asked for a file `tea.txt` holding the word green.\n\n1. Create tea.txt.\n";
    const { answer } = await revise({ plan, message, open: "plan-change-field-fullscreen", field: "plan-change-field-fullscreen" });
    await waitUntil(() => rig.osascript.pasted().length === 1);
    rig.osascript.setScreen(screen("plan-paste-huge-line-fullscreen"));
    await waitUntil(() => rig.osascript.pressed().length === 2);
    rig.setRegistry("busy");
    expect((await answer).status).toBe(200);
    expect(rig.osascript.pressed()).toEqual([["digit3", TERMINAL_ID], ["enter", TERMINAL_ID]]);
  });

  it("does not press Enter when the words do not show", async () => {
    const { answer } = await revise();
    const { status, json } = await answer;
    expect(status).toBe(409);
    expect(JSON.stringify(json)).toContain("Enter was not pressed");
    expect(rig.osascript.pressed()).toEqual([["digit3", TERMINAL_ID]]);
    expect(rig.osascript.typed()).toEqual([]);
  });
});
