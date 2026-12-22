// Fixtures of the screen dialog routes (feature "screen-dialogs", #255): what the phone gets for a chat that waits at a
// dialog no request describes, and the answer it sends back. The words are those of Claude Code 2.1.334's model picker.
import type { FixtureCases } from "./fixtureTypes.js";

// Ids are SHA-256 hex; written as repeats so no 64-sign key-like string stands in the source.
const PICKER_ID = "3d9a5e1c".repeat(8);
const NOTICE_ID = "7c1e4a90".repeat(8);
const TRUST_ID = "5b2f8d06".repeat(8);

export const screenDialogResultFixtures: FixtureCases<"ScreenDialogResult"> = {
  choices: {
    shown: true,
    dialog: {
      id: PICKER_ID,
      text: [
        "Select model",
        "Your pick is the default for new sessions. For other models, use --model.",
        "",
        "  1. Default (recommended)  Sonnet 5.5 · Efficient for routine tasks",
        "❯ 2. Haiku ✔                Haiku 5.5 · Fastest for quick answers",
        "",
        "s to use this session only · Enter to save · Esc to cancel",
      ].join("\n"),
      choices: [
        { digit: "1", label: "Default (recommended) Sonnet 5.5 · Efficient for routine tasks" },
        { digit: "2", label: "Haiku ✔ Haiku 5.5 · Fastest for quick answers" },
      ],
      cut: false,
      readAt: "2026-12-02T09:40:12.000Z",
    },
  },
  /** Options without numbers: counted from the top, chosen by moving the pointer. A chat that waits before it exists. */
  trustFolder: {
    shown: true,
    dialog: {
      id: TRUST_ID,
      text: "Trust this folder?\n\n/Users/dev/projects/kettle\n\nFiles here can run code without asking. Learn more\n\n❯ No, exit\n  Yes, I trust this folder\n\nenter to confirm · esc to cancel",
      choices: [{ digit: "1", label: "No, exit" }, { digit: "2", label: "Yes, I trust this folder" }],
      cut: false,
      readAt: "2026-12-22T16:05:00.000Z",
    },
  },
  /** Nothing to choose between: its words, no choices. */
  wordsOnly: {
    shown: true,
    dialog: { id: NOTICE_ID, text: "Setup notes\n\nThe tool server kettle needs a restart.\n\nEsc to cancel", choices: [], cut: false, readAt: "2026-12-02T09:41:00.000Z" },
  },
  /** Longer than the daemon shows whole: the start of its words, no choices. */
  cut: {
    shown: true,
    dialog: { id: NOTICE_ID.replace("7c1e", "8d2f"), text: "Release notes\n\n- faster start\n- quieter tips", choices: [], cut: true, readAt: "2026-12-02T09:42:30.000Z" },
  },
  none: { shown: false, reason: "the chat does not wait at a dialog at the computer" },
};

export const screenDialogAnswerRequestFixtures: FixtureCases<"ScreenDialogAnswerRequest"> = { choose: { id: PICKER_ID, digit: "2" } };
