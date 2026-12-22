// One session id in the homes of two real agents (#506): the daemon acts on neither until one copy is gone.
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { codexLine, createCodexHome } from "../../test/support/codexHome.js";
import type { CodexTestHome } from "../../test/support/codexHome.js";
import { startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { waitUntil } from "../../test/support/env.js";

const ID = "019e0000-0000-7000-8000-000000000506";
const daemons: TestDaemon[] = [];
afterEach(async () => {
  await Promise.all(daemons.splice(0).map(async (daemon) => daemon.close()));
});

async function clashing(): Promise<{ daemon: TestDaemon; codex: CodexTestHome }> {
  const codex = createCodexHome();
  const rollout = [codexLine.meta(ID, "/work/project", "2026-11-24T09:59:01.000Z")];
  codex.addThread({ id: ID, title: "copy", updatedAtMs: Date.now() - 3_600_000, rollout });
  const daemon = await startTestDaemon({ codexHomes: [codex.dir] });
  daemons.push(daemon);
  daemon.home.addTranscript({ fixture: "01b-minimal-session", sessionId: ID });
  await waitUntil(() => daemon.services.sessions().some((session) => session.id === ID && session.agent === "claude"));
  return { daemon, codex };
}

const act = async (daemon: TestDaemon, path: string, body?: unknown): Promise<{ status: number; json: unknown }> =>
  daemon.call("POST", `/v1/sessions/${ID}/${path}`, body);

const CLASH = { error: { code: "conflict", message: expect.stringContaining("(Claude, Codex)") as string } };

describe("a session id two agents list", () => {
  it("answers send and stop with a conflict, and routes again once one copy is gone", async () => {
    const { daemon, codex } = await clashing();
    expect(await act(daemon, "message", { text: "hello" })).toMatchObject({ status: 409, json: CLASH });
    expect(await act(daemon, "stop")).toMatchObject({ status: 409, json: CLASH });
    const database = new DatabaseSync(join(codex.dir, "state_5.sqlite"));
    database.prepare("DELETE FROM threads WHERE id = ?").run(ID);
    database.close();
    await waitUntil(async () => !JSON.stringify((await act(daemon, "stop")).json).includes("(Claude, Codex)"));
  });
});
