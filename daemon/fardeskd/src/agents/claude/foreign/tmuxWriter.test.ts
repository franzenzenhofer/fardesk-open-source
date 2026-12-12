// #308: text and Enter of one message are two tmux commands. One writer per pane keeps two messages apart, a failed
// Enter is pressed again without typing the text again, and a failed paste leaves no buffer with the text behind.
// Real panes on a private tmux server; the command runner passed in delays or fails single tmux commands.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { runCommand, runCommandWithInput } from "../../../config/bind.js";
import type { RunCommand } from "../../../config/bind.js";
import { makeTempDir, sleep, waitUntil } from "../../../../test/support/env.js";
import { createTmuxSandbox } from "../../../../test/support/terminals.js";
import type { TmuxSandbox } from "../../../../test/support/terminals.js";
import { PASTE_ABOVE_CHARACTERS, sendText } from "./tmux.js";

const ENTER_DELAY_MS = 300;

let sandbox: TmuxSandbox;
let typed: string;
let pane: string;

beforeEach(() => {
  sandbox = createTmuxSandbox();
  typed = join(makeTempDir(), "typed.txt");
  pane = sandbox.start(`sh -c 'while IFS= read -r line; do printf "%s\\n" "$line" >> ${typed}; done; true'`).pane;
});

afterEach(() => {
  sandbox.dispose();
});

/** Every line the pane took, empty ones too (an Enter alone). */
const lines = (): string[] => readFileSync(typed, { encoding: "utf8", flag: "a+" }).split("\n").slice(0, -1);
const pressesEnter = (args: string[]): boolean => args.at(-1) === "Enter";

/** A runner that runs `act` before the n-th tmux command for which `matches` holds (counted from 1). */
function onCommand(matches: (args: string[]) => boolean, nth: number, act: () => Promise<void>): RunCommand {
  let seen = 0;
  return async (command, args) => {
    if (matches(args)) {
      seen += 1;
      if (seen === nth) await act();
    }
    return runCommand(command, args);
  };
}

const send = async (run: RunCommand, text: string): Promise<void> => sendText({ tmuxBinary: sandbox.binary, pane, run, runWithInput: runCommandWithInput, text });

it("keeps two messages sent at once apart: each one's Enter comes before the next one's text", async () => {
  const run = onCommand(pressesEnter, 1, async () => sleep(ENTER_DELAY_MS));
  await Promise.all([send(run, "first message"), send(run, "second message")]);
  await waitUntil(() => lines().length >= 2);
  expect(lines()).toEqual(["first message", "second message"]);
});

it("presses only Enter again when the first Enter fails, so the text is typed once", async () => {
  const run = onCommand(pressesEnter, 1, async () => Promise.reject(new Error("server busy")));
  await send(run, "only once");
  await waitUntil(() => lines().length >= 1);
  expect(lines()).toEqual(["only once"]);
});

it("deletes the buffer with the text when the paste fails", async () => {
  const run = onCommand((args) => args.includes("paste-buffer"), 1, async () => Promise.reject(new Error("pane gone")));
  await expect(send(run, "x".repeat(PASTE_ABOVE_CHARACTERS + 1))).rejects.toThrow("paste text");
  expect((await runCommand(sandbox.binary, ["list-buffers", "-F", "#{buffer_name}"])).trim()).toBe("");
});
