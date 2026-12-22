// The hub gives up on a member before the app gives up on the hub (#264): a member that stops answering while the hub
// still counts it online gets the app the hub's plain reason inside the app's own window, not the app's timeout.
import { describe, expect, it } from "vitest";
import { errorResponseSchema } from "../contract/schema.js";
import { TEST_TOKEN, startTestDaemon } from "../../test/support/daemon.js";
import { waitUntilAsync } from "../../test/support/env.js";
import { fakeMember } from "../../test/support/fakeMember.js";
import { hubConfig } from "../../test/support/hubRig.js";
import { NO_ANSWER_IN_TIME } from "./failure.js";
import { forwardTimeoutMs } from "./transferRoutes.js";

/** What the app waits for a short call and for a message (FardeskAPI.defaultTimeout and sendTimeout). */
const APP_SHORT_MS = 15_000;
const APP_SEND_MS = 30_000;
const SILENT_MS = 16_000;
/** The longest look at a member counted away (probe.ts RECHECK_TIMEOUT_MS). */
const LOOK_MS = 8_000;

describe("the hub's deadline for a member", () => {
  it("is inside the app's window for a short call and for a message, also after a look at the member", () => {
    for (const spent of [0, LOOK_MS]) {
      expect(spent + forwardTimeoutMs("/v1/sessions/s1/label", spent)).toBeLessThan(APP_SHORT_MS);
      expect(spent + forwardTimeoutMs("/v1/sessions/s1/message", spent)).toBeLessThan(APP_SEND_MS);
    }
  });

  it("answers the app with the plain reason when the member stops answering", async () => {
    const member = await fakeMember({ status: 200, delayMs: SILENT_MS });
    const hub = await startTestDaemon(await hubConfig(member.url));
    try {
      await waitUntilAsync(async () => {
        const state = (await hub.call("GET", "/v1/hub")).json as { machines: { name: string; online: boolean }[] };
        return state.machines.some((machine) => machine.name === "Peer A" && machine.online);
      });
      const headers = { authorization: `Bearer ${TEST_TOKEN}`, "content-type": "application/json" };
      const response = await hub.fetch("/m/Peer%20A/v1/sessions/s1/label", {
        method: "POST", headers, body: JSON.stringify({ pinned: true }), signal: AbortSignal.timeout(APP_SHORT_MS),
      });
      expect(response.status).toBe(503);
      const error = errorResponseSchema.parse(await response.json()).error;
      expect(error.code).toBe("machine_offline");
      expect(error.message).toContain(NO_ANSWER_IN_TIME);
    } finally {
      await hub.close();
    }
  }, 30_000);
});
