import { describe, expect, it } from "vitest";
import { TEST_MODEL, startIdleSession, transcriptText, useOwnedEnv, waitForIdle, waitForTranscript } from "../../../../test/support/owned.js";
import { createStateFile } from "./stateFile.js";

const TEST_TIMEOUT_MS = 240_000;
const OTHER_MODEL = "sonnet";
const env = useOwnedEnv();

/** The model id of every assistant line of the transcript, in order. */
function assistantModels(sessionId: string): string[] {
  return transcriptText(sessionId)
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line): { type?: string; message?: { model?: string } } => JSON.parse(line) as { type?: string; message?: { model?: string } })
    .flatMap((entry) => (entry.type === "assistant" && entry.message?.model !== undefined ? [entry.message.model] : []));
}

describe("setModel (real claude, haiku then sonnet)", () => {
  it("switches the model of the next turn, keeps the session and persists the new model", async () => {
    const id = await startIdleSession(env());
    const before = assistantModels(id).at(-1);
    expect(before).toContain(TEST_MODEL);

    await env().runner.setModel(id, OTHER_MODEL);

    expect(env().runner.isOwned(id)).toBe(true);
    expect(createStateFile(env().statePath).read()).toEqual([{ sessionId: id, cwd: env().cwd, model: OTHER_MODEL }]);
    env().runner.send(id, "Reply with the single word PINEAPPLE.");
    await waitForTranscript(id, "PINEAPPLE");
    await waitForIdle(env(), id);
    const after = assistantModels(id).at(-1);
    expect(after).toContain(OTHER_MODEL);
    expect(after).not.toBe(before);
  }, TEST_TIMEOUT_MS);

  it("keeps null in the state file when the default model is chosen", async () => {
    const id = await startIdleSession(env());

    await env().runner.setModel(id, "default");

    expect(createStateFile(env().statePath).read()).toEqual([{ sessionId: id, cwd: env().cwd, model: null }]);
  }, TEST_TIMEOUT_MS);

  it("rejects an unknown session", async () => {
    await expect(env().runner.setModel("nope", OTHER_MODEL)).rejects.toMatchObject({ code: "not_found" });
  });
});
