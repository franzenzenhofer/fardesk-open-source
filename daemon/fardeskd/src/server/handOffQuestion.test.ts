// L-2: a question that waits at the computer is answered from the phone only into its own dialog. The screen is read
// first; the option's number goes in only when the question's words and its options are on it, Escape for "Chat about
// this" only when its dialog is shown, and the message only when a fresh read shows the empty prompt back.
// Real daemon, real broker (1 s window), real hook command, real private tmux server; the pane runs a stand-in that
// draws the screens captured from Claude Code 2.1.333 (test/support/fakeQuestionDialog.mjs) and records every key.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildHookCommand } from "../agents/claude/hooks/command.js";
import type { Activity } from "../contract/schema.js";
import { hookSocket, startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { sleep, waitUntil } from "../../test/support/env.js";
import { runHook } from "../../test/support/hookRun.js";
import { HOOK_SESSION_ID, hookFixtureText, seedHookTranscript } from "../../test/support/hookSession.js";
import { DRINK, KETTLE, questionScreen } from "../../test/support/questionScreens.js";
import type { QuestionWords } from "../../test/support/questionScreens.js";
import { createTmuxSandbox } from "../../test/support/terminals.js";
import type { TmuxSandbox } from "../../test/support/terminals.js";

/** The stand-in for Claude Code's question dialog, and how fast the test daemon hands a question off and reads the registry. */
const DIALOG = fileURLToPath(new URL("../../test/support/fakeQuestionDialog.mjs", import.meta.url));
const QUICK = { permissionTimeoutSeconds: 1, intervals: { registryPollMs: 100, transcriptPollMs: 50, pingMs: 60_000, typablePollMs: 150 } };

let sandbox: TmuxSandbox;
let daemon: TestDaemon;
let panePid = 0;
let typed = "";

beforeEach(async () => {
  sandbox = createTmuxSandbox();
  daemon = await startTestDaemon({ ...QUICK, tmuxBinary: sandbox.binary });
  typed = join(daemon.config.stateDir, "question-keys.txt");
});

afterEach(async () => {
  await daemon.close();
  sandbox.dispose();
});

type Screens = { open: string; answered?: string; escaped?: string; words?: QuestionWords };

/** The pane draws `open` (a captured screen, with `words` put in) until a key moves it on, as the real dialog does. */
async function paneShows({ open, answered = "question-answered", escaped = "question-escaped", words = DRINK }: Screens): Promise<void> {
  const folder = join(daemon.config.stateDir, "screens");
  mkdirSync(folder, { recursive: true });
  for (const [name, file] of [["open", open], ["answered", answered], ["escaped", escaped]]) writeFileSync(join(folder, `${name}.txt`), questionScreen(file ?? "", words));
  panePid = sandbox.start(`${process.execPath} ${DIALOG} ${folder} ${typed}`, { width: 120, height: 50 }).panePid;
  await seedHookTranscript(daemon, () => { setRegistry("waiting"); });
}

function setRegistry(status: string): void {
  daemon.home.addRegistry({ fixture: "busy", sessionId: HOOK_SESSION_ID, pid: panePid, overrides: { status } });
}

type Question = Extract<Activity, { kind: "question" }>;
const atComputer = (): Question | undefined =>
  daemon.services.activity(HOOK_SESSION_ID, {}).items.find((item): item is Question => item.kind === "question" && item.state === "terminal");
const keys = (): string[] => readFileSync(typed, { encoding: "utf8", flag: "a+" }).split("\n").filter((line) => line !== "").map((line) => JSON.parse(line) as string);

async function handOff(edit: (input: Record<string, unknown>) => void = () => undefined): Promise<Question> {
  const payload = JSON.parse(hookFixtureText("PermissionRequest-askuserquestion.json")) as Record<string, unknown> & { tool_input: Record<string, unknown> };
  edit(payload.tool_input);
  expect(await runHook(buildHookCommand(hookSocket(daemon), 20), JSON.stringify(payload))).toMatchObject({ code: 0, stdout: "" });
  await waitUntil(() => atComputer()?.typable !== undefined);
  return atComputer() as Question;
}

const answer = async (requestId: string, option: string): ReturnType<TestDaemon["call"]> => daemon.call("POST", `/v1/sessions/${HOOK_SESSION_ID}/answer/${requestId}`, { option });
const chat = async (requestId: string, message?: string): ReturnType<TestDaemon["call"]> =>
  daemon.call("POST", `/v1/sessions/${HOOK_SESSION_ID}/questions/${requestId}/chat`, message === undefined ? {} : { message });

describe("an option of a question that waits at the computer (L-2)", () => {
  it("is typed as its number alone into the question's own dialog; no Enter follows once the dialog closed", async () => {
    await paneShows({ open: "question-dialog" });
    const question = await handOff();
    expect(question).toMatchObject({ typable: true, options: ["Tea", "Coffee"] });
    const answered = answer(question.requestId, "Coffee");
    await waitUntil(() => keys().length > 0);
    setRegistry("busy");
    expect((await answered).status).toBe(200);
    expect(keys()).toEqual(["2"]);
  });

  it.each([
    ["the dialog on the screen asks another question", { open: "question-dialog", words: KETTLE }],
    ["a permission dialog stands below the answered question's words", { open: "question-answered-permission-open" }],
  ] as const)("is not typed, and no Escape is pressed for Chat about this, when %s", async (_name, screens) => {
    await paneShows(screens);
    const question = await handOff();
    for (const response of [await answer(question.requestId, "Tea"), await chat(question.requestId, "1")]) {
      expect(response.status).toBe(409);
      expect(JSON.stringify(response.json)).toContain("not on the screen");
    }
    await sleep(100);
    expect(keys()).toEqual([]);
  });
});

describe("Chat about this on a question that waits at the computer (#143, L-2)", () => {
  it("presses Escape in the question's own dialog, then types the message once the empty prompt is back", async () => {
    await paneShows({ open: "question-dialog" });
    const question = await handOff();
    const talked = chat(question.requestId, "Neither, let us talk about it");
    await waitUntil(() => keys().length > 0);
    setRegistry("busy");
    expect((await talked).status).toBe(200);
    await waitUntil(() => keys().join("").endsWith("\r"));
    expect(keys().join("")).toBe("\u001bNeither, let us talk about it\r");
  });

  it("escapes a dialog of two questions, which the phone cannot answer by an option, when it asks this question first", async () => {
    await paneShows({ open: "question-dialog-two-questions" });
    const question = await handOff((input) => {
      const [first] = input["questions"] as Record<string, unknown>[];
      input["questions"] = [first, { ...first, question: "Which snacks go with the tea?", header: "Snacks", multiSelect: true }];
    });
    expect(question).toMatchObject({ typable: false });
    const talked = chat(question.requestId);
    await waitUntil(() => keys().length > 0);
    setRegistry("busy");
    expect((await talked).status).toBe(200);
    expect(keys()).toEqual(["\u001b"]);
  });

  it("does not type the message when a permission dialog opened instead of the prompt", async () => {
    await paneShows({ open: "question-dialog", escaped: "question-answered-permission-open" });
    const question = await handOff();
    const talked = chat(question.requestId, "1");
    await waitUntil(() => keys().length > 0);
    setRegistry("busy");
    const response = await talked;
    expect(response.status).toBe(409);
    expect(JSON.stringify(response.json)).toContain("does not show the empty prompt, so the message was not typed");
    await sleep(300);
    expect(keys()).toEqual(["\u001b"]);
  });
});
