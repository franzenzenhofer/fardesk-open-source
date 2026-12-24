// A request that timed out stays visible with its question, and from the phone it can be answered by typing into the terminal dialog.
// Real daemon, real broker (1 s window), real hook command, real private tmux server, real local APNs server.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sleep, waitUntil } from "../../test/support/env.js";
import { HOOK_SESSION_ID, hookFixtureText, seedHookTranscript } from "../../test/support/hookSession.js";
import { hookSocket, startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { createTestApnsClient, startApnsServer } from "../../test/support/apnsServer.js";
import type { ApnsTestServer } from "../../test/support/apnsServer.js";
import { runHook } from "../../test/support/hookRun.js";
import { BASH_DIALOG } from "../../test/support/ghosttyHandOff.js";
import { TALL_BASH_COMMAND } from "../../test/support/tallBashCommand.js";
import { createTmuxSandbox } from "../../test/support/terminals.js";
import type { TmuxSandbox } from "../../test/support/terminals.js";
import type { Activity, StreamEvent } from "../contract/schema.js";
import { createLogger } from "../core/log.js";
import { buildHookCommand } from "../agents/claude/hooks/command.js";
import { HAND_OFF_LEAD } from "../push/notifier.js";
import { CANCEL_FOOTER } from "../permissions/dialogScreen.js";

const DEVICE = { apnsToken: "ef".repeat(32), environment: "sandbox", name: "iPhone", notifications: ["done", "permission", "question"] };
const QUESTION = "Do you prefer tea or coffee?";

let daemon: TestDaemon;
let sandbox: TmuxSandbox;
let apns: ApnsTestServer;
let typed = "";
let panePid = 0;

const LINE_START_CHARS = 30;

/** Starts a pane that runs `command` and resolves once it shows the end of `text`: before that the daemon reads an empty screen, and keeps that answer. */
async function startShowing(text: string, command: string, size?: { width: number; height: number }): Promise<{ pane: string; panePid: number }> {
  const started = sandbox.start(command, size);
  const end = (text.trimEnd().split("\n").at(-1) ?? "").trim().slice(0, LINE_START_CHARS);
  await waitUntil(() => execFileSync(sandbox.binary, ["capture-pane", "-p", "-t", started.pane], { encoding: "utf8" }).includes(end));
  return started;
}

beforeEach(async () => {
  sandbox = createTmuxSandbox();
  apns = await startApnsServer();
  daemon = await startTestDaemon(
    { permissionTimeoutSeconds: 1, push: { content: "full" }, tmuxBinary: sandbox.binary, intervals: { registryPollMs: 100, transcriptPollMs: 50, pingMs: 60_000, typablePollMs: 150 } },
    { apns: createTestApnsClient(apns), log: createLogger(() => undefined, () => new Date()), doneDelayMs: 0 },
  );
  await daemon.call("POST", "/v1/devices", DEVICE);
  typed = join(daemon.config.stateDir, "typed.txt");
  // The pane shows the permission dialog of the Bash fixture, as Claude Code draws it, then records what is typed.
  const dialog = join(daemon.config.stateDir, "dialog.txt");
  writeFileSync(dialog, `${BASH_DIALOG}\n`);
  panePid = (await startShowing(BASH_DIALOG, `sh -c 'cat ${dialog}; while IFS= read -r line; do printf "%s\\n" "$line" >> ${typed}; done; true'`)).panePid;
  await seedHookTranscript(daemon, () => { setRegistry("waiting"); });
});

afterEach(async () => {
  await daemon.close();
  await apns.stop();
  sandbox.dispose();
});

function setRegistry(status: string): void {
  daemon.home.addRegistry({ fixture: "busy", sessionId: HOOK_SESSION_ID, pid: panePid, overrides: { status } });
}

const summary = (): { waitingFor: string | null; status: string; pid: number | null } | undefined => daemon.services.sessions().find((session) => session.id === HOOK_SESSION_ID);

type Request = Extract<Activity, { kind: "question" | "permission" }>;
const openRequest = (): Request | undefined =>
  daemon.services.activity(HOOK_SESSION_ID, {}).items.find((item): item is Request => (item.kind === "question" || item.kind === "permission") && item.state !== "expired");

const typedText = (): string => readFileSync(typed, { encoding: "utf8", flag: "a+" });

/** The answer was refused because the screen does not show the request's own dialog, and nothing reached the pane. */
async function refusedOffScreen(response: { status: number; json: unknown }): Promise<void> {
  expect(response.status).toBe(409);
  expect(JSON.stringify(response.json)).toContain("not on the screen");
  await sleep(100);
  expect(typedText()).toBe("");
}
/** Allow from the phone on a typable permission types "1" and Enter into the pane; the route answers once the session moves on. */
async function allowedByKey(request: Request): Promise<void> {
  expect(request).toMatchObject({ kind: "permission", state: "terminal", typable: true });
  const decision = daemon.call("POST", `/v1/sessions/${HOOK_SESSION_ID}/permission/${request.requestId}`, { decision: "allow" });
  await waitUntil(() => typedText() === "1\n");
  setRegistry("busy");
  expect((await decision).status).toBe(200);
}
const alerts = (): { body: string; category: string }[] =>
  apns.requests.map((request) => {
    const { aps } = JSON.parse(request.body) as { aps: { alert: { body: string }; category: string } };
    return { body: aps.alert.body, category: aps.category };
  });

async function handOff(fixture: string, edit: (input: Record<string, unknown>) => void = () => undefined): Promise<Request> {
  const payload = JSON.parse(hookFixtureText(fixture)) as Record<string, unknown> & { tool_input: Record<string, unknown> };
  edit(payload.tool_input);
  const run = await runHook(buildHookCommand(hookSocket(daemon), 20), JSON.stringify(payload));
  expect(run).toMatchObject({ code: 0, stdout: "" });
  await waitUntil(() => openRequest()?.state === "terminal" && openRequest()?.typable !== undefined);
  await waitUntil(() => summary()?.waitingFor === "terminal");
  return openRequest() as Request;
}

describe("a question that timed out", () => {
  it("names the question in both pushes and keeps it with its options in the session", async () => {
    const request = await handOff("PermissionRequest-askuserquestion.json");
    await waitUntil(() => alerts().length === 2);
    expect(alerts()[0]).toEqual({ category: "QUESTION", body: QUESTION });
    expect(alerts()[1]).toEqual({ category: "TERMINAL", body: `${HAND_OFF_LEAD}: ${QUESTION}` });
    expect(request).toMatchObject({ kind: "question", text: QUESTION, options: ["Tea", "Coffee"], state: "terminal", typable: true });
    expect(summary()).toMatchObject({ status: "waiting", waitingFor: "terminal" });
  });

  // L-2: the pane shows a permission dialog, not the question's own: "2" there could answer the permission. The answer
  // into the question's own dialog is in handOffQuestion.test.ts.
  it("reads the screen first and types nothing when it shows another dialog than the question's own", async () => {
    const request = await handOff("PermissionRequest-askuserquestion.json");
    await refusedOffScreen(await daemon.call("POST", `/v1/sessions/${HOOK_SESSION_ID}/answer/${request.requestId}`, { option: "Coffee" }));
  });

  it("refuses an option that is not in the dialog without typing anything", async () => {
    const request = await handOff("PermissionRequest-askuserquestion.json");
    const response = await daemon.call("POST", `/v1/sessions/${HOOK_SESSION_ID}/answer/${request.requestId}`, { option: "Cocoa" });
    expect(response.status).toBe(400);
    await sleep(100);
    expect(typedText()).toBe("");
  });

  it("offers no buttons for a dialog shape it does not know, and types nothing", async () => {
    const request = await handOff("PermissionRequest-askuserquestion.json", (input) => {
      const [first] = input["questions"] as Record<string, unknown>[];
      input["questions"] = [first, { ...first, question: "And a snack?" }];
    });
    expect(request).toMatchObject({ kind: "question", state: "terminal", typable: false });
    const response = await daemon.call("POST", `/v1/sessions/${HOOK_SESSION_ID}/answer/${request.requestId}`, { option: "Tea" });
    expect(response.status).toBe(409);
    expect(JSON.stringify(response.json)).toContain("Fix it");
    await sleep(100);
    expect(typedText()).toBe("");
  });
});

describe("Chat about this on a question that waits at the computer (#143)", () => {
  const twoQuestions = (input: Record<string, unknown>): void => {
    const [first] = input["questions"] as Record<string, unknown>[];
    input["questions"] = [first, { ...first, question: "And a snack?", multiSelect: true }];
  };
  // An answered request leaves the feed (the transcript goes on from there): the phone learns it from the stream.
  const streamed = (events: StreamEvent[], requestId: string): Activity | undefined =>
    events.flatMap((event) => (event.type === "activity" && "requestId" in event.activity && event.activity.requestId === requestId ? [event.activity] : [])).at(-1);

  // L-2: Escape into the permission dialog the pane shows would deny that permission, and the message after it could
  // answer whatever opened next. Escape into the question's own dialog is in handOffQuestion.test.ts.
  it("presses no Escape and types no message when the screen shows another dialog than the question's own", async () => {
    const stream = await daemon.openStream();
    const request = await handOff("PermissionRequest-askuserquestion.json", twoQuestions);
    expect(request).toMatchObject({ kind: "question", state: "terminal", typable: false });
    await refusedOffScreen(await daemon.call("POST", `/v1/sessions/${HOOK_SESSION_ID}/questions/${request.requestId}/chat`, { message: "1 Neither, let us talk about it" }));
    expect(JSON.stringify(streamed(stream.events, request.requestId) ?? {})).not.toContain("Chat about this");
  });

  it("refuses a permission on the chat route and types nothing", async () => {
    const request = await handOff("PermissionRequest-bash.json");
    const response = await daemon.call("POST", `/v1/sessions/${HOOK_SESSION_ID}/questions/${request.requestId}/chat`, {});
    expect(response.status).toBe(400);
    await sleep(100);
    expect(typedText()).toBe("");
  });
});

describe("a permission that timed out", () => {
  it("names the tool in the hand-off push and types the allow key on Allow", async () => {
    const request = await handOff("PermissionRequest-bash.json");
    await waitUntil(() => alerts().length === 2);
    expect(alerts()[1]).toEqual({ category: "TERMINAL", body: `${HAND_OFF_LEAD}: Bash: touch a1.txt` });
    await allowedByKey(request);
    await waitUntil(() => openRequest() === undefined);
  });

  it("reads the screen first and types nothing when it shows the dialog of another command (#240)", async () => {
    const request = await handOff("PermissionRequest-bash.json", (input) => { input["command"] = "npm test"; });
    expect(request).toMatchObject({ kind: "permission", summary: "npm test", state: "terminal", typable: true });
    await refusedOffScreen(await daemon.call("POST", `/v1/sessions/${HOOK_SESSION_ID}/permission/${request.requestId}`, { decision: "allow" }));
  });

  it("types nothing while the session has two open requests: the terminal shows one dialog, and it may be the other one", async () => {
    const first = await handOff("PermissionRequest-bash.json");
    // A second request of the same session (parallel tool calls) is handed off too.
    const second = JSON.parse(hookFixtureText("PermissionRequest-bash.json")) as { tool_input: Record<string, unknown> };
    second.tool_input["command"] = "touch second.txt";
    expect(await runHook(buildHookCommand(hookSocket(daemon), 20), JSON.stringify(second))).toMatchObject({ code: 0, stdout: "" });
    const open = (): number => daemon.services.activity(HOOK_SESSION_ID, {}).items.filter((item) => item.kind === "permission" && item.state === "terminal").length;
    await waitUntil(() => open() === 2);
    const response = await daemon.call("POST", `/v1/sessions/${HOOK_SESSION_ID}/permission/${first.requestId}`, { decision: "allow" });
    expect(response.status).toBe(409);
    expect(JSON.stringify(response.json)).toContain("has 2 open requests, so nothing was typed");
    await sleep(100);
    expect(typedText()).toBe("");
  });

  // #304: both answers passed the checks before either typed, so the second key went into the chat after the dialog closed.
  it("types the keys of one answer only when two phones answer at once; the other gets 409 and types nothing", async () => {
    const request = await handOff("PermissionRequest-bash.json");
    const path = `/v1/sessions/${HOOK_SESSION_ID}/permission/${request.requestId}`;
    const answers = [daemon.call("POST", path, { decision: "allow" }), daemon.call("POST", path, { decision: "allow" })];
    await waitUntil(() => typedText().includes("\n"));
    setRegistry("busy");
    const [first, second] = await Promise.all(answers);
    expect([first?.status, second?.status].toSorted()).toEqual([200, 409]);
    expect(JSON.stringify([first?.json, second?.json])).toContain("another answer");
    await sleep(100);
    expect(typedText()).toBe("1\n");
  });

  it("does not type Always allow: its key depends on the dialog", async () => {
    const request = await handOff("PermissionRequest-bash.json");
    const response = await daemon.call("POST", `/v1/sessions/${HOOK_SESSION_ID}/permission/${request.requestId}`, { decision: "allow_always" });
    expect(response.status).toBe(409);
    await sleep(100);
    expect(typedText()).toBe("");
  });

  it("is gone from the session as soon as the registry leaves waiting", async () => {
    await handOff("PermissionRequest-bash.json");
    setRegistry("busy");
    await waitUntil(() => openRequest() === undefined);
    await waitUntil(() => summary()?.waitingFor === null);
  });
});

/** The session moves to another pane, in one step: its registry entry names that pane's process instead of the one before. */
function moveTo(pid: number, status = "waiting"): void {
  daemon.home.removeRegistry(panePid);
  panePid = pid;
  daemon.home.addRegistry({ fixture: "busy", sessionId: HOOK_SESSION_ID, pid, overrides: { status, waitingFor: "dialog open" } });
}

/** A pane of 100 x 30 that prints `text` (no echo of typed keys, as in Claude Code's raw mode) and records what is typed. */
async function showInSmallPane(text: string, status = "waiting"): Promise<void> {
  const dialog = join(daemon.config.stateDir, "pane-dialog.txt");
  writeFileSync(dialog, text);
  const started = await startShowing(text, `sh -c 'stty -echo; cat ${dialog}; while IFS= read -r line; do printf "%s\\n" "$line" >> ${typed}; done; true'`, { width: 100, height: 30 });
  moveTo(started.panePid, status);
}

const screenFixture = (name: string): string => readFileSync(new URL(`../../test/fixtures/screens/${name}`, import.meta.url), "utf8");

// #255: a chat waits at a dialog that no request describes (Claude Code's model picker, captured from 2.1.334): the phone
// gets its words and numbered choices, and a choice is typed only into the very same dialog.
describe("a dialog no request describes (feature screen-dialogs, #255)", () => {
  type Shown = { shown?: boolean; dialog?: { id: string; text: string; choices: { digit: string; label: string }[] }; reason?: string };
  const screenDialog = async (): Promise<Shown> => (await daemon.call("GET", `/v1/sessions/${HOOK_SESSION_ID}/screen-dialog`)).json as Shown;
  // The list must name the new pane's process first: until then the session still points at the first pane.
  const waitingAtDialog = async (): Promise<void> => { await waitUntil(() => summary()?.pid === panePid && summary()?.waitingFor === "terminal"); };

  it("shows the dialog's own words and choices, and types the chosen number only into that same dialog", async () => {
    expect(await daemon.call("GET", "/v1/machine")).toMatchObject({ json: { features: expect.arrayContaining(["screen-dialogs"]) as unknown } });
    await showInSmallPane(screenFixture("dialog-model-picker.txt").replace(/\n+$/u, ""));
    await waitingAtDialog();
    const shown = await screenDialog();
    expect(shown).toMatchObject({ shown: true });
    const { dialog } = shown;
    expect(dialog?.text.split("\n")[0]).toBe("Select model");
    expect(dialog?.choices.map((choice) => choice.digit)).toEqual(["1", "2", "3", "4", "5"]);
    const answer = await daemon.call("POST", `/v1/sessions/${HOOK_SESSION_ID}/screen-dialog`, { id: dialog?.id, digit: "2" });
    expect(answer.status).toBe(200);
    await waitUntil(() => typedText() === "2\n");
  });

  it("types nothing when the screen no longer shows the words the phone was shown", async () => {
    await showInSmallPane(screenFixture("dialog-model-picker.txt").replace(/\n+$/u, ""));
    await waitingAtDialog();
    const response = await daemon.call("POST", `/v1/sessions/${HOOK_SESSION_ID}/screen-dialog`, { id: "0".repeat(64), digit: "2" });
    expect(response.status).toBe(409);
    expect(JSON.stringify(response.json)).toContain("does not show the dialog the phone showed");
    await sleep(200);
    expect(typedText()).toBe("");
  });

  it("offers the options of a dialog without numbers, and refuses a choice it does not have", async () => {
    await showInSmallPane(screenFixture("dialog-trust-folder.txt"));
    await waitingAtDialog();
    const { dialog } = await screenDialog();
    expect(dialog?.choices).toEqual([{ digit: "1", label: "No, exit" }, { digit: "2", label: "Yes, I trust this folder" }]);
    expect((await daemon.call("POST", `/v1/sessions/${HOOK_SESSION_ID}/screen-dialog`, { id: dialog?.id, digit: "3" })).status).toBe(409);
    expect(typedText()).toBe("");
  });

  it("shows a dialog soon that was not drawn yet when the phone first asked", async () => {
    const [dialog, drawn] = [join(daemon.config.stateDir, "late-dialog.txt"), join(daemon.config.stateDir, "drawn")];
    writeFileSync(dialog, screenFixture("dialog-trust-folder.txt"));
    const { panePid: latePid } = sandbox.start(`sh -c 'until [ -e ${drawn} ]; do sleep 0.1; done; cat ${dialog}; sleep 300; true'`, { width: 100, height: 30 });
    moveTo(latePid);
    await waitingAtDialog();
    expect((await screenDialog()).shown).toBe(false);
    writeFileSync(drawn, "");
    await waitUntil(async () => (await screenDialog()).shown === true);
  });

  it("has nothing to show while the chat does not wait, and refuses an answer then", async () => {
    await showInSmallPane(screenFixture("dialog-model-picker.txt"), "busy");
    await waitUntil(() => summary()?.pid === panePid && summary()?.waitingFor === null);
    expect(await screenDialog()).toEqual({ shown: false, reason: "the chat does not wait at a dialog at the computer" });
    expect((await daemon.call("POST", `/v1/sessions/${HOOK_SESSION_ID}/screen-dialog`, { id: "a".repeat(64), digit: "1" })).status).toBe(409);
  });

  it("leaves a dialog that a request describes to that request's card", async () => {
    await showInSmallPane(screenFixture("question-answered-permission-open.txt"));
    await handOff("PermissionRequest-bash.json");
    expect(await screenDialog()).toEqual({ shown: false, reason: "the chat waits for a request: answer it on its card" });
  });
});

// #254: the dialog of a Bash command of 106 lines, as Claude Code 2.1.334 drew it in a pane of 100 x 30
// (test/fixtures/screens/permission-tall-bash-*.txt): the top frame and the command's first line are above the screen.
describe("a permission whose dialog is taller than the terminal (#254)", () => {
  const fixtureLines = (name: string): string[] => screenFixture(name).replace(/\n$/u, "").split("\n");

  /** Resolves once the list names the new pane's process: before that the daemon reads the first pane. */
  async function showTallDialog(dialog: string): Promise<void> {
    await showInSmallPane(dialog);
    await waitUntil(() => summary()?.pid === panePid);
  }

  it("is answered from the phone: the screen is read with the lines above it that the dialog reaches into", async () => {
    // The classic renderer: the dialog's top went into the pane's history (from the tool-call line down to the footer).
    const lines = fixtureLines("permission-tall-bash-history.txt");
    const from = lines.findIndex((line) => line.startsWith("⏺ Bash("));
    const footer = lines.findLastIndex((line) => CANCEL_FOOTER.test(line));
    await showTallDialog(`${lines.slice(from, footer + 1).join("\n")}\n`);
    await allowedByKey(await handOff("PermissionRequest-bash.json", (input) => { input["command"] = TALL_BASH_COMMAND; }));
  });

  it("is answered from the phone when the terminal keeps no lines above the screen (fullscreen): by the command's end (#255)", async () => {
    await showTallDialog(fixtureLines("permission-tall-bash-fullscreen.txt").join("\n"));
    await allowedByKey(await handOff("PermissionRequest-bash.json", (input) => { input["command"] = TALL_BASH_COMMAND; }));
  });

  const OTHER_COMMAND = TALL_BASH_COMMAND.replace("line 104: the kettle", "line 104: the teapot");

  it("shows no buttons when the top cannot be read and the end on the screen does not prove the request (#579)", async () => {
    await showTallDialog(fixtureLines("permission-tall-bash-fullscreen.txt").join("\n"));
    const request = await handOff("PermissionRequest-bash.json", (input) => { input["command"] = OTHER_COMMAND; });
    expect(request).toMatchObject({ kind: "permission", state: "terminal", typable: false });
    const response = await daemon.call("POST", `/v1/sessions/${HOOK_SESSION_ID}/permission/${request.requestId}`, { decision: "allow" });
    expect(response.status).toBe(409);
    expect(JSON.stringify(response.json)).toContain("cannot be answered from the phone");
    await sleep(100);
    expect(typedText()).toBe("");
  });

  it("does not judge a second request by the dialog of the first: its own comes after the first is answered (#579)", async () => {
    await showTallDialog(fixtureLines("permission-tall-bash-fullscreen.txt").join("\n"));
    const first = await handOff("PermissionRequest-bash.json", (input) => { input["command"] = TALL_BASH_COMMAND; });
    expect(first).toMatchObject({ typable: true });
    await handOff("PermissionRequest-bash.json", (input) => { input["command"] = OTHER_COMMAND; });
    const requests = (): Request[] => daemon.services.activity(HOOK_SESSION_ID, {}).items.filter((item): item is Request => item.kind === "permission" && item.state === "terminal");
    await waitUntil(() => requests().length === 2 && requests().every((request) => request.typable !== undefined));
    expect(requests().map((request) => request.typable)).toEqual([true, true]);
  });

  it("types nothing when the dialog on the screen was cut after the hand-off and its end is another command's, and says why", async () => {
    const request = await handOff("PermissionRequest-bash.json", (input) => { input["command"] = OTHER_COMMAND; });
    expect(request).toMatchObject({ typable: true });
    await showTallDialog(fixtureLines("permission-tall-bash-fullscreen.txt").join("\n"));
    const response = await daemon.call("POST", `/v1/sessions/${HOOK_SESSION_ID}/permission/${request.requestId}`, { decision: "allow" });
    expect(response.status).toBe(409);
    expect(JSON.stringify(response.json)).toContain("taller than the terminal");
    expect(JSON.stringify(response.json)).toContain("tap Fix it to take the chat over");
    await sleep(100);
    expect(typedText()).toBe("");
  });
});
