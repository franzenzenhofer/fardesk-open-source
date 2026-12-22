// A Claude Code that asks whether to trust its folder has no state file yet, so no chat existed for the phone and it waited
// at the computer unseen. It is listed as a chat that waits, its question is shown and answered from the phone, and the
// real chat takes its place. Real daemon, real tmux server; the program is a stand-in (test/support/startingClaude.ts).
import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { sleep, waitUntil } from "../../test/support/env.js";
import { startingClaude } from "../../test/support/startingClaude.js";
import type { StartingClaude } from "../../test/support/startingClaude.js";
import { createTmuxSandbox } from "../../test/support/terminals.js";
import type { TmuxSandbox } from "../../test/support/terminals.js";
import { isProcessAlive } from "../core/processes.js";
import type { ScreenDialogResult, SessionSummary } from "../contract/schema.js";

const TYPABLE_POLL_MS = 150;

let daemon: TestDaemon;
let sandbox: TmuxSandbox;
let starting: StartingClaude;
let sessionId = "";

beforeEach(async () => {
  sandbox = createTmuxSandbox();
  daemon = await startTestDaemon({ tmuxBinary: sandbox.binary, intervals: { registryPollMs: 100, transcriptPollMs: 50, pingMs: 60_000, typablePollMs: TYPABLE_POLL_MS } });
  sessionId = randomUUID();
  starting = startingClaude({ claudeHome: daemon.home.dir, sessionId });
});

afterEach(async () => {
  await daemon.close();
  sandbox.dispose();
});

const listed = (): SessionSummary[] => daemon.services.sessions().filter((session) => session.cwd === realpathSync(starting.folder) || session.cwd === starting.folder);

async function waitingStart(): Promise<SessionSummary> {
  sandbox.start(starting.command, { width: 100, height: 30 });
  await waitUntil(() => listed().length > 0, 15_000);
  const [session] = listed();
  if (session === undefined) throw new Error("unreachable");
  return session;
}

const dialogOf = async (id: string): Promise<ScreenDialogResult> => (await daemon.call("GET", `/v1/sessions/${id}/screen-dialog`)).json as ScreenDialogResult;

describe("a Claude Code that waits at the folder trust question", () => {
  it("is listed as a chat that needs its owner, with the question, before Claude Code registered it", async () => {
    const session = await waitingStart();
    expect(session).toMatchObject({ title: "kettle", status: "waiting", waitingFor: "terminal", summary: "Needs you at the computer: trust this folder", home: null, owned: false });
    const { shown, dialog } = await dialogOf(session.id);
    expect(shown).toBe(true);
    expect(dialog?.text).toContain("Trust this folder?\n\n/Users/dev/projects/kettle");
    expect(dialog?.choices).toEqual([{ digit: "1", label: "No, exit" }, { digit: "2", label: "Yes, I trust this folder" }]);
  });

  it("goes on when the phone chooses Yes, and the registered chat takes its place in the list", async () => {
    const session = await waitingStart();
    const { dialog } = await dialogOf(session.id);
    const stream = await daemon.openStream();
    const answer = await daemon.call("POST", `/v1/sessions/${session.id}/screen-dialog`, { id: dialog?.id, digit: "2" });
    expect(answer).toMatchObject({ status: 200 });
    // The open phone hears that the wait is over: only a whole list can say that a chat left it.
    await waitUntil(() => stream.events.some((event, index) => index > 0 && event.type === "hello" && !event.sessions.some((one) => one.id === session.id)), 10_000);
    await waitUntil(() => listed().map((one) => one.id).join() === sessionId, 10_000);
    expect(listed()[0]).toMatchObject({ status: "idle", waitingFor: null, pid: session.pid });
  });

  it("ends when the phone chooses No, and leaves the list", async () => {
    const session = await waitingStart();
    const { dialog } = await dialogOf(session.id);
    expect((await daemon.call("POST", `/v1/sessions/${session.id}/screen-dialog`, { id: dialog?.id, digit: "1" })).status).toBe(200);
    await waitUntil(() => listed().length === 0, 10_000);
    expect(isProcessAlive(session.pid ?? 0)).toBe(false);
  });

  it("takes no message as an answer, and no choice of a dialog the phone did not see", async () => {
    const session = await waitingStart();
    expect((await daemon.call("POST", `/v1/sessions/${session.id}/message`, { text: "hello" })).status).toBe(409);
    expect((await daemon.call("POST", `/v1/sessions/${session.id}/screen-dialog`, { id: "0".repeat(64), digit: "2" })).status).toBe(409);
    expect(session.capabilities).toEqual(["list", "read", "live"]);
    for (const action of ["takeover", "clear", "fork"]) expect((await daemon.call("POST", `/v1/sessions/${session.id}/${action}`, {})).status, action).toBeGreaterThanOrEqual(400);
    await sleep(3 * TYPABLE_POLL_MS);
    expect(listed().map((one) => one.id)).toEqual([session.id]);
  });
});
