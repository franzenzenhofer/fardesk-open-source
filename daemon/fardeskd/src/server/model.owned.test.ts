import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { expectApiError } from "../../test/support/apiAssert.js";
import { startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { makeTempDir } from "../../test/support/env.js";
import { TEST_MODEL } from "../../test/support/owned.js";
import { CLAUDE_HOME, removeProjectFolders } from "../../test/support/projectFolders.js";
import { createStateFile } from "../agents/claude/owned/stateFile.js";
import { actionResultSchema } from "../contract/schema.js";

const TEST_TIMEOUT_MS = 240_000;
let daemon: TestDaemon | null = null;
let cwd = "";

afterEach(async () => {
  await daemon?.close();
  daemon = null;
  removeProjectFolders(cwd);
});

const stateOf = (running: TestDaemon): ReturnType<ReturnType<typeof createStateFile>["read"]> => createStateFile(join(running.config.stateDir, "owned.json")).read();

describe("POST /v1/sessions/:id/model for a chat Fardesk runs (real claude, haiku)", () => {
  it("switches the model, answers the same id, accepts unknown extra fields and keeps the choice in the state file", async () => {
    cwd = makeTempDir("fd-owned-model-");
    daemon = await startTestDaemon({ claudeHomes: [CLAUDE_HOME], intervals: { registryPollMs: 200, transcriptPollMs: 100, pingMs: 60_000 } });
    const id = randomUUID();
    const started = await daemon.call("POST", "/v1/sessions/new", { cwd, sessionId: id, worktree: false, model: TEST_MODEL });
    expect(started.status).toBe(200);

    const switched = await daemon.call("POST", `/v1/sessions/${id}/model`, { model: "sonnet", futureField: true });
    expect(switched.status).toBe(200);
    expect(actionResultSchema.parse(switched.json)).toEqual({ sessionId: id });
    expect(stateOf(daemon)).toEqual([{ sessionId: id, cwd, model: "sonnet" }]);

    const reset = await daemon.call("POST", `/v1/sessions/${id}/model`, { model: null });
    expect(actionResultSchema.parse(reset.json)).toEqual({ sessionId: id });
    expect(stateOf(daemon)).toEqual([{ sessionId: id, cwd, model: null }]);
  }, TEST_TIMEOUT_MS);

  it("refuses a name outside the machine's models and leaves the model as it was", async () => {
    cwd = makeTempDir("fd-owned-model-");
    daemon = await startTestDaemon({ claudeHomes: [CLAUDE_HOME], intervals: { registryPollMs: 200, transcriptPollMs: 100, pingMs: 60_000 } });
    const id = randomUUID();
    await daemon.call("POST", "/v1/sessions/new", { cwd, sessionId: id, worktree: false, model: TEST_MODEL });

    expect(await expectApiError(daemon, "POST", `/v1/sessions/${id}/model`, 400, "invalid_request", { model: "gpt-9" })).toContain("unknown model gpt-9");
    expect(stateOf(daemon)).toEqual([{ sessionId: id, cwd, model: TEST_MODEL }]);
  }, TEST_TIMEOUT_MS);
});
