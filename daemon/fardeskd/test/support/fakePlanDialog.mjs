// A stand-in for Claude Code's "Ready to code?" dialog in a tmux pane (#204): it draws the screens captured from
// Claude Code 2.1.333 (test/fixtures/screens) and moves between them as the real dialog did, recording every key.
// Usage: node fakePlanDialog.mjs <screens dir> <file the keys are appended to, one JSON string per line>
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

const [screens = "", typed = ""] = process.argv.slice(2);
const screen = (name) => readFileSync(join(screens, `${name}.txt`), "utf8");
const CHANGE_LABEL = "❯ 3. Tell Claude what to change";

let state = "open";
let words = "";

function draw(text) {
  process.stdout.write(`\u001b[2J\u001b[H${text.replace(/\n/g, "\r\n")}`);
}

function onKey(key) {
  appendFileSync(typed, `${JSON.stringify(key)}\n`);
  if (state === "open" && (key === "1" || key === "2")) {
    state = "closed";
    draw(screen("plan-approved-write-asks"));
  } else if (state === "open" && key === "3") {
    state = "change";
    draw(screen("plan-dialog-change-selected"));
  } else if (state === "change" && key === "\r") {
    state = "closed";
    draw("sent\n");
  } else if (state === "change") {
    words += key;
    draw(screen("plan-dialog-change-selected").replace(CHANGE_LABEL, `❯ 3. ${words}`));
  }
}

process.stdin.setRawMode(true);
process.stdin.setEncoding("utf8");
process.stdin.on("data", onKey);
draw(screen("plan-dialog"));
