// The question screens captured from Claude Code 2.1.333 (test/fixtures/screens/question-*.txt, L-2), with the words
// of another question put in: a stand-in then draws the real layout for the question a test's hook asks.
import { readFileSync } from "node:fs";
import { fixturePath } from "./env.js";

export type QuestionWords = { header: string; question: string; options: [string, string] };

/** The question the captured screens show (made up). */
export const KETTLE: QuestionWords = { header: "Kettle", question: "Which tea should the kettle brew for the morning meeting?", options: ["Green tea", "Black tea"] };
/** The question of the hook fixture PermissionRequest-askuserquestion.json. */
export const DRINK: QuestionWords = { header: "Drink", question: "Do you prefer tea or coffee?", options: ["Tea", "Coffee"] };

/** The captured screen `name` with `words` in place of the captured question's header, words and options. */
export function questionScreen(name: string, words: QuestionWords = DRINK): string {
  return readFileSync(fixturePath("screens", `${name}.txt`), "utf8")
    .replaceAll(KETTLE.question, words.question)
    .replaceAll(KETTLE.header, words.header)
    .replaceAll(KETTLE.options[0], words.options[0])
    .replaceAll(KETTLE.options[1], words.options[1]);
}
