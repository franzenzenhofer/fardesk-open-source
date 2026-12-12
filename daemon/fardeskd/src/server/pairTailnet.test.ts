// Pairing from a non-local address: the daemon listens on every interface and the test calls it through this
// computer's own network address, so the caller is not loopback and Tailscale (a real fake executable) is asked.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { TEST_TOKEN } from "../../test/support/daemon.js";
import { OWNER, TAILNET, describeOnNetwork, pairFromNetwork, startNetworkRig } from "../../test/support/networkNode.js";
import type { NetworkRig } from "../../test/support/networkNode.js";
import { UNAUTHENTICATED_AUDIT_FILE, auditEntrySchema } from "../audit/store.js";
import { PAIRING_REFUSED_MESSAGE, PAIRING_UNVERIFIED_MESSAGE } from "../auth/tailnetCaller.js";
import { loginResultSchema } from "../contract/schema.js";

let rig: NetworkRig | null = null;

afterEach(async () => {
  await rig?.daemon.close();
  rig = null;
});

async function start(overrides: Record<string, unknown> = {}): Promise<NetworkRig> {
  rig = await startNetworkRig(overrides);
  return rig;
}

const refusalAudit = ({ daemon }: NetworkRig): ReturnType<typeof auditEntrySchema.parse>[] =>
  readFileSync(join(daemon.config.stateDir, UNAUTHENTICATED_AUDIT_FILE), "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => auditEntrySchema.parse(JSON.parse(line)));

describeOnNetwork("POST /v1/auth/pair from another address", () => {
  it("pairs a device of the same tailnet user", async () => {
    const started = await start();
    started.tailscale.setDevice(started.address, { name: `phone.${TAILNET}.`, login: OWNER });
    const result = await pairFromNetwork(started);
    expect(result.status).toBe(200);
    expect(loginResultSchema.parse(result.json).token).not.toBe(TEST_TOKEN);
  });

  it("answers 403 with a fixed text and writes one audit line with the device name", async () => {
    const started = await start();
    started.tailscale.setDevice(started.address, { name: `laptop.${TAILNET}.`, login: "guest@example.com" });
    const result = await pairFromNetwork(started);
    expect(result).toEqual({ status: 403, json: { error: { code: "forbidden", message: PAIRING_REFUSED_MESSAGE } } });
    const lines = refusalAudit(started);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ event: "pairing_failed", route: "/v1/auth/pair", result: 403, peer: "laptop", deviceId: null });
  });

  it("pairs a user the config allows by name", async () => {
    const started = await start({ pairing: { allowedUsers: ["guest@example.com"] } });
    started.tailscale.setDevice(started.address, { name: `laptop.${TAILNET}.`, login: "guest@example.com" });
    expect((await pairFromNetwork(started)).status).toBe(200);
  });

  it("refuses when whois fails", async () => {
    const started = await start();
    const result = await pairFromNetwork(started);
    expect(result).toEqual({ status: 403, json: { error: { code: "forbidden", message: PAIRING_UNVERIFIED_MESSAGE } } });
    expect(refusalAudit(started)).toHaveLength(1);
  });
});
