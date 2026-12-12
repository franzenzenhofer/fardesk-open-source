// The skeleton of a fake Claude Code dialog in a tmux pane (fakeQuestionDialog.mjs, fakePlanDialog.mjs): it reads the
// screens folder and the key log from its arguments, draws a screen, records every key as one JSON string per line and
// hands the key to the dialog's own state machine.
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Runs a dialog: draws `first`, then calls `react(key, kit)` for every key, after the key is recorded.
 * @param {string} first
 * @param {(key: string, kit: { screen: (name: string) => string, draw: (text: string) => void }) => void} react
 * @returns {void}
 */
export function runFakeDialog(first, react) {
  const [screens = "", typed = ""] = process.argv.slice(2);
  const screen = (name) => readFileSync(join(screens, `${name}.txt`), "utf8");
  const draw = (text) => {
    process.stdout.write(`\u001b[2J\u001b[H${text.replace(/\n/g, "\r\n")}`);
  };
  process.stdin.setRawMode(true);
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (key) => {
    appendFileSync(typed, `${JSON.stringify(key)}\n`);
    react(key, { screen, draw });
  });
  draw(screen(first));
}
