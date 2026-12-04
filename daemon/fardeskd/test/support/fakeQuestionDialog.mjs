// A stand-in for Claude Code's question dialog in a tmux pane (L-2): it draws the screens captured from Claude Code
// 2.1.333 (test/fixtures/screens/question-*.txt, with the test's question put in) and moves between them as the real
// dialog did: a number key answers and closes it, Escape declines it and brings the prompt back. Every key is recorded.
// Usage: node fakeQuestionDialog.mjs <folder with open.txt, answered.txt, escaped.txt> <file the keys are appended to, one JSON string per line>
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

const [screens = "", typed = ""] = process.argv.slice(2);
const screen = (name) => readFileSync(join(screens, `${name}.txt`), "utf8");
const ESCAPE = "\u001b";

let state = "open";

function draw(text) {
  process.stdout.write(`\u001b[2J\u001b[H${text.replace(/\n/g, "\r\n")}`);
}

function onKey(key) {
  appendFileSync(typed, `${JSON.stringify(key)}\n`);
  if (state !== "open") return;
  if (/^[1-9]$/.test(key)) {
    state = "answered";
    draw(screen("answered"));
  } else if (key === ESCAPE) {
    state = "escaped";
    draw(screen("escaped"));
  }
}

process.stdin.setRawMode(true);
process.stdin.setEncoding("utf8");
process.stdin.on("data", onKey);
draw(screen("open"));
