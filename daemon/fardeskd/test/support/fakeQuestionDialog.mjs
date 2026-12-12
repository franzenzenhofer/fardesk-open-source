// A stand-in for Claude Code's question dialog in a tmux pane (L-2): it draws the screens captured from Claude Code
// 2.1.333 (test/fixtures/screens/question-*.txt, with the test's question put in) and moves between them as the real
// dialog did: a number key answers and closes it, Escape declines it and brings the prompt back. Every key is recorded.
// Usage: node fakeQuestionDialog.mjs <folder with open.txt, answered.txt, escaped.txt> <file the keys are appended to, one JSON string per line>
import { runFakeDialog } from "./dialogKit.mjs";

const ESCAPE = "\u001b";

let state = "open";

runFakeDialog("open", (key, { screen, draw }) => {
  if (state !== "open") return;
  if (/^[1-9]$/.test(key)) {
    state = "answered";
    draw(screen("answered"));
  } else if (key === ESCAPE) {
    state = "escaped";
    draw(screen("escaped"));
  }
});
