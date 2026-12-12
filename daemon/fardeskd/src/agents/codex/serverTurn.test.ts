// The edges of one app-server turn, played with the recorded exchanges of codex-cli 0.170.0
// (test/fixtures/codex/app-server/0.170.0): a phone that does not answer, and everything that breaks the protocol, ends
// only this turn and says why. What each recorded version asks and how it is answered: serverTurnVersions.test.ts.
import { describe, expect, it } from "vitest";
import { pendingOf, recording, turnRig as rig } from "../../../test/support/appServerReplay.js";
import type { Block } from "../../../test/support/appServerReplay.js";

const COMMAND_THREAD = "00000001-0000-7000-8000-000000000001";

describe("a phone that does not answer", () => {
  it("declines the command in time, and the card ends as expired", async () => {
    const { turn, replay, broker } = rig(recording("command").slice(0, 5), { timeoutMs: 50 });
    await turn.exited;
    expect(replay.replies).toEqual([{ id: 0, result: { decision: "decline" } }]);
    expect(broker.activities(COMMAND_THREAD)).toMatchObject([{ kind: "permission", state: "expired" }]);
  });
});

describe("failing", () => {
  it("breaks the path on a line that is not the protocol, and withdraws what the phone was asked", async () => {
    const { turn, broker, lines } = rig(recording("command").slice(0, 5), { after: { 3: (control) => { setTimeout(() => { control.emit("{not json"); }, 30); } } });
    await pendingOf(broker, COMMAND_THREAD);
    const exit = await turn.exited;
    expect(turn.broken()).toContain("not its protocol: {not json");
    expect(exit).toMatchObject({ code: 1 });
    expect(broker.pendingKind(COMMAND_THREAD)).toBeNull();
    expect(lines.some((line) => line.includes("codex_app_server_broken"))).toBe(true);
  });

  it("breaks the path when the server dies mid-turn, and answers nothing after", async () => {
    const { turn, replay, broker } = rig(recording("command").slice(0, 5), { after: { 3: (control) => { setTimeout(() => { control.exit(1); }, 30); } } });
    const asked = await pendingOf(broker, COMMAND_THREAD);
    await turn.exited;
    expect(turn.broken()).toBe("the Codex app-server ended in the middle of the turn");
    expect(broker.activities(COMMAND_THREAD)).toMatchObject([{ requestId: asked.requestId, state: "expired" }]);
    expect(replay.replies).toEqual([]);
  });

  it("breaks the path on a request it cannot read, and refuses one it does not answer without breaking", async () => {
    const bad = recording("command").slice(0, 4);
    const turnBlock = bad[3] as Block;
    bad[3] = { ...turnBlock, server: turnBlock.server.map((wire) => (wire.method === "item/commandExecution/requestApproval" ? { ...wire, params: { threadId: COMMAND_THREAD } } : wire)) };
    const broken = rig(bad);
    await broken.turn.exited;
    expect(broken.turn.broken()).toContain("Fardesk could not read what Codex asked (item/commandExecution/requestApproval)");
    expect(broken.replay.replies).toMatchObject([{ id: 0, error: { code: -32601 } }]);

    const other = recording("command").slice(0, 5);
    const otherTurn = other[3] as Block;
    other[3] = { ...otherTurn, server: otherTurn.server.map((wire) => (wire.method === "item/commandExecution/requestApproval" ? { ...wire, method: "item/permissions/requestApproval" } : wire)) };
    const refused = rig(other.slice(0, 4).concat([{ client: { id: 0, error: { code: -32601, message: "Fardesk does not answer item/permissions/requestApproval" } }, server: (other[4] as Block).server }]));
    await refused.turn.exited;
    expect(refused.turn.broken()).toBeNull();
    expect(refused.replay.replies).toEqual([{ id: 0, error: { code: -32601, message: "Fardesk does not answer item/permissions/requestApproval" } }]);
    expect(refused.broker.activities(COMMAND_THREAD)).toEqual([]);
  });

  it("breaks the path on a turn/completed it cannot read, and does not throw out of the line handler", async () => {
    const odd = JSON.stringify({ method: "turn/completed", params: { turn: { error: { message: null } } } });
    const { turn } = rig(recording("command").slice(0, 4), { after: { 3: (control) => { control.emit(odd); } } });
    const exit = await turn.exited;
    expect(turn.broken()).toContain("Fardesk could not read turn/completed");
    expect(exit).toMatchObject({ code: 1 });
  });

  it("breaks the path when the server does not answer at all", async () => {
    const { turn } = rig(recording("command").slice(0, 2), { answerWaitMs: 50 });
    await expect(turn.thread()).rejects.toThrow("did not answer thread/start");
    expect(turn.broken()).toContain("did not answer thread/start within");
  });
});
