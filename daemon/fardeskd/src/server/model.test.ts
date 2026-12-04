import { describe, expect, it } from "vitest";
import { expectApiError } from "../../test/support/apiAssert.js";
import { waitUntil } from "../../test/support/env.js";
import { useRig } from "../../test/support/terminalRig.js";

const rig = useRig();
const MODEL_BODY = { model: "sonnet" };
const TERMINAL_REFUSAL = "This chat runs in a terminal: take it over first, then change the model.";

describe("POST /v1/sessions/:id/model for chats that run in a terminal", () => {
  it("answers unsupported in plain words, and an unknown extra field in the body does not change that", async () => {
    const { id } = await rig.seed(rig.daemon.home.spawnLive());
    expect(await expectApiError(rig.daemon, "POST", `/v1/sessions/${id}/model`, 501, "unsupported", MODEL_BODY)).toBe(TERMINAL_REFUSAL);
    expect(await expectApiError(rig.daemon, "POST", `/v1/sessions/${id}/model`, 501, "unsupported", { ...MODEL_BODY, futureField: 1 })).toBe(TERMINAL_REFUSAL);
    expect(await expectApiError(rig.daemon, "POST", `/v1/sessions/${id}/model`, 501, "unsupported", { model: null })).toBe(TERMINAL_REFUSAL);
    expect(rig.inbox.received).toEqual([]);
  });

  it("answers invalid_request for a name outside the machine's models and for a body without model", async () => {
    const { id } = await rig.seed(rig.daemon.home.spawnLive());
    const refusal = await expectApiError(rig.daemon, "POST", `/v1/sessions/${id}/model`, 400, "invalid_request", { model: "gpt-9" });
    expect(refusal).toContain("unknown model gpt-9");
    await expectApiError(rig.daemon, "POST", `/v1/sessions/${id}/model`, 400, "invalid_request", {});
    await expectApiError(rig.daemon, "POST", `/v1/sessions/${id}/model`, 400, "invalid_request", { model: "" });
  });

  it("answers not_found for an unknown session and conflict for a chat that has ended", async () => {
    await expectApiError(rig.daemon, "POST", "/v1/sessions/nope/model", 404, "not_found", MODEL_BODY);
    const pid = rig.daemon.home.spawnLive();
    const { id } = await rig.seed(pid);
    await rig.daemon.home.killLive(pid);
    await waitUntil(() => rig.daemon.services.sessions().find((session) => session.id === id)?.status === "ended");
    expect(await expectApiError(rig.daemon, "POST", `/v1/sessions/${id}/model`, 409, "conflict", MODEL_BODY)).toContain("has ended");
  });

  it("does not offer the capability for an ended chat and offers it for a running one", async () => {
    const pid = rig.daemon.home.spawnLive();
    const { id } = await rig.seed(pid);
    const capabilitiesOf = (): readonly string[] => rig.daemon.services.sessions().find((session) => session.id === id)?.capabilities ?? [];
    expect(capabilitiesOf()).toContain("model");
    await rig.daemon.home.killLive(pid);
    await waitUntil(() => rig.daemon.services.sessions().find((session) => session.id === id)?.status === "ended");
    expect(capabilitiesOf()).not.toContain("model");
  });
});
