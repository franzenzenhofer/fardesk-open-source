// #240: a permission that waits at the computer in a Ghostty terminal is answered from the phone. The screen is read
// first; Allow presses "1" alone, Deny presses Escape; a screen without this request's dialog, or one that cannot be
// read, gets no key at all. Real daemon, real hook command, real broker (1 s window), a fake `ghostty -> zsh -> claude`
// process tree and a stand-in osascript. No key ever reaches a real terminal.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fixturePath, sleep, waitUntil } from "../../test/support/env.js";
import { BASH_DIALOG, DIALOG_TOP, startGhosttyHandOff } from "../../test/support/ghosttyHandOff.js";
import type { GhosttyHandOff } from "../../test/support/ghosttyHandOff.js";
import { HOOK_SESSION_ID } from "../../test/support/hookSession.js";

const TERMINAL_ID = "7C1F0E2A-3333-4000-8000-0000000000DD";
/** The screen once the dialog is answered: the call runs, no dialog. */
const AFTER_THE_DIALOG = "⏺ Bash(touch a1.txt)\n  ⎿  done\n\n> ";

let rig: GhosttyHandOff;

beforeEach(async () => {
  rig = await startGhosttyHandOff(TERMINAL_ID);
});

afterEach(async () => {
  await rig.close();
});

const decide = async (requestId: string, decision: string): Promise<{ status: number; json: unknown }> =>
  rig.daemon.call("POST", `/v1/sessions/${HOOK_SESSION_ID}/permission/${requestId}`, { decision });

/** Allow presses "1" alone; the dialog then closes (the screen moves on, the session is busy again) and the answer is 200. */
async function allowedWithOneKey(requestId: string): Promise<void> {
  const answer = decide(requestId, "allow");
  await waitUntil(() => rig.osascript.pressed().length === 1);
  rig.osascript.setScreen(AFTER_THE_DIALOG);
  rig.setRegistry("busy");
  expect((await answer).status).toBe(200);
  expect(rig.osascript.pressed()).toEqual([["digit1", TERMINAL_ID]]);
}

describe("a permission waiting in a Ghostty terminal", () => {
  it("can be answered from the phone: Allow presses 1 alone once the screen shows its dialog", async () => {
    rig.osascript.setScreen(BASH_DIALOG);
    const request = await rig.handOff("PermissionRequest-bash.json");
    expect(request).toMatchObject({ kind: "permission", summary: "touch a1.txt", typable: true });
    await allowedWithOneKey(request.requestId);
    expect([rig.osascript.typed(), rig.osascript.escaped()]).toEqual([[], []]);
  });

  it("presses Enter after the 1 only while the screen still shows this dialog", async () => {
    rig.osascript.setScreen(BASH_DIALOG);
    const request = await rig.handOff("PermissionRequest-bash.json");
    const answer = decide(request.requestId, "allow");
    await waitUntil(() => rig.osascript.pressed().length === 2);
    rig.setRegistry("busy");
    expect((await answer).status).toBe(200);
    expect(rig.osascript.pressed()).toEqual([["digit1", TERMINAL_ID], ["enter", TERMINAL_ID]]);
  });

  it("Deny presses Escape there", async () => {
    rig.osascript.setScreen(BASH_DIALOG);
    const request = await rig.handOff("PermissionRequest-bash.json");
    const answer = decide(request.requestId, "deny");
    await waitUntil(() => rig.osascript.escaped().length === 1);
    rig.setRegistry("busy");
    expect((await answer).status).toBe(200);
    expect(rig.osascript.escaped()).toEqual([TERMINAL_ID]);
    expect(rig.osascript.pressed()).toEqual([]);
  });

  it("answers a web search from the phone on the dialog Claude Code 2.1.355 drew for it (#240)", async () => {
    rig.osascript.setScreen(readFileSync(fixturePath("screens", "permission-websearch.txt"), "utf8"));
    const request = await rig.handOff("PermissionRequest-bash.json", (payload) => {
      payload["tool_name"] = "WebSearch";
      payload["tool_input"] = { query: "how long to steep green tea", mode: "standard" };
    });
    expect(request).toMatchObject({ kind: "permission", typable: true });
    await allowedWithOneKey(request.requestId);
  });

  it.each([
    ["the screen shows no such dialog", AFTER_THE_DIALOG, "not on the screen"],
    ["the screen cannot be read", null, "cannot be read"],
  ])("types nothing when %s", async (_name, screen, words) => {
    if (screen !== null) rig.osascript.setScreen(screen);
    const request = await rig.handOff("PermissionRequest-bash.json");
    for (const decision of ["allow", "deny"]) {
      const response = await decide(request.requestId, decision);
      expect(response.status).toBe(409);
      expect(JSON.stringify(response.json)).toContain(words);
    }
    await sleep(100);
    expect([rig.osascript.pressed(), rig.osascript.escaped(), rig.osascript.typed()]).toEqual([[], [], []]);
  });
});

// M-1 (security review of 2026-12-01): the request's words count only inside the open dialog, from its top frame to its
// question; an Edit or Write counts only by its path, in a dialog whose question names the file.
describe("a permission whose words are on the screen, but not as its own dialog (M-1)", () => {
  /** The fixture's folder: Claude Code shows a file path relative to it. */
  const CWD = "/home/dev/fardesk-spike/c";
  const write = (filePath: string) => (payload: Record<string, unknown>): void => {
    payload["tool_name"] = "Write";
    payload["tool_input"] = { file_path: filePath, content: "green\n" };
  };
  const createDialog = (shown: string, name: string): string =>
    [DIALOG_TOP, " Create file", ` ${shown}`, "╌╌╌╌", "  1 green", "╌╌╌╌", ` Do you want to create ${name}?`, " ❯ 1. Yes", "   2. No"].join("\n");

  async function refused(requestId: string): Promise<void> {
    const response = await decide(requestId, "allow");
    expect(response.status).toBe(409);
    expect(JSON.stringify(response.json)).toContain("not on the screen");
    await sleep(100);
    expect([rig.osascript.pressed(), rig.osascript.escaped(), rig.osascript.typed()]).toEqual([[], [], []]);
  }

  it("types nothing when the command stands only in the tool-call line above another command's dialog", async () => {
    const other = [DIALOG_TOP, " Bash command", "", "   rm -rf build", "   Clean the build", "", " Do you want to proceed?", " ❯ 1. Yes", "   2. No"].join("\n");
    rig.osascript.setScreen(`⏺ Bash(touch a1.txt)\n  ⎿  Running…\n\n${other}`);
    const request = await rig.handOff("PermissionRequest-bash.json");
    expect(request).toMatchObject({ kind: "permission", summary: "touch a1.txt", typable: true });
    await refused(request.requestId);
  });

  it("types nothing for a Write when the screen shows a Bash dialog whose command names the same file", async () => {
    rig.osascript.setScreen(BASH_DIALOG);
    const request = await rig.handOff("PermissionRequest-bash.json", write(`${CWD}/a1.txt`));
    expect(request).toMatchObject({ kind: "permission", tool: "Write", typable: true });
    await refused(request.requestId);
  });

  it("types nothing for a Write of a file with the same name in another folder", async () => {
    rig.osascript.setScreen(createDialog("notes/a1.txt", "a1.txt"));
    const request = await rig.handOff("PermissionRequest-bash.json", write(`${CWD}/other/a1.txt`));
    await refused(request.requestId);
  });

  it("presses 1 for a Write once the dialog shows its path, relative to the chat's folder", async () => {
    rig.osascript.setScreen(createDialog("notes/a1.txt", "a1.txt"));
    const request = await rig.handOff("PermissionRequest-bash.json", write(`${CWD}/notes/a1.txt`));
    await allowedWithOneKey(request.requestId);
  });
});
