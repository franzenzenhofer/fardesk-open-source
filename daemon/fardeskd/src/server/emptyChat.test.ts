// #224: a chat that was created and never written to (Claude Code runs, no transcript exists yet) is not hidden. It is
// listed and found by id as "Your turn" (idle) with an empty feed, and it can be ended: its process goes, and nothing of
// it stays behind, neither in the list nor as a process.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { expectApiError, expectApiKilled } from "../../test/support/apiAssert.js";
import { startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { makeTempDir, waitUntil } from "../../test/support/env.js";
import { isProcessAlive } from "../core/processes.js";
import { activityPageSchema, sessionSummarySchema } from "../contract/schema.js";

let daemon: TestDaemon;

beforeEach(async () => {
  daemon = await startTestDaemon();
});

afterEach(async () => {
  await daemon.close();
});

/** A chat as Claude Code registers it when it starts without a first message: a live process, no transcript. */
async function emptyChat(): Promise<{ id: string; pid: number }> {
  const id = randomUUID();
  const { pid } = daemon.home.addRegistry({ fixture: "idle", sessionId: id, overrides: { cwd: makeTempDir("fd-empty-") } });
  await waitUntil(() => daemon.services.sessions().some((session) => session.id === id));
  return { id, pid };
}

describe("a chat that was created and never written to", () => {
  it("is listed and found by id as the user's turn, with an empty feed", async () => {
    const { id } = await emptyChat();
    const listed = ((await daemon.call("GET", "/v1/sessions")).json as unknown[]).map((row) => sessionSummarySchema.parse(row)).find((session) => session.id === id);
    expect(listed?.status).toBe("idle");
    const page = activityPageSchema.parse((await daemon.call("GET", `/v1/sessions/${id}/activity`)).json);
    expect(page.items).toEqual([]);
  });

  it("can be ended: its process goes, and it leaves the list instead of staying behind", async () => {
    const { id, pid } = await emptyChat();
    expect(await expectApiKilled(daemon, `/v1/sessions/${id}/kill`)).toBe("none");
    expect(isProcessAlive(pid)).toBe(false);
    await waitUntil(() => !daemon.services.sessions().some((session) => session.id === id));
    await expectApiError(daemon, "POST", `/v1/sessions/${id}/kill`, 404, "not_found");
  });
});
