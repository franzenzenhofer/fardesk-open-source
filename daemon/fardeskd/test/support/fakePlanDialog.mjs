// A stand-in for Claude Code's "Ready to code?" dialog in a tmux pane (#204): it draws the screens captured from
// Claude Code 2.1.333 (test/fixtures/screens) and moves between them as the real dialog did, recording every key.
// Usage: node fakePlanDialog.mjs <screens dir> <file the keys are appended to, one JSON string per line>
import { runFakeDialog } from "./dialogKit.mjs";

const CHANGE_LABEL = "❯ 3. Tell Claude what to change";

let state = "open";
let words = "";

runFakeDialog("plan-dialog", (key, { screen, draw }) => {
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
});
