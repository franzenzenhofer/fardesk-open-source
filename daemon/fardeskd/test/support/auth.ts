// Pairing helpers for the tests: a device gets its token the one way there is, a one-time code.
import { loginResultSchema, pairCodeResultSchema } from "../../src/contract/schema.js";
import type { LoginResult } from "../../src/contract/schema.js";
import { TEST_TOKEN } from "./daemon.js";
import type { TestDaemon } from "./daemon.js";

/** Mints a one-time pairing code (opens the pairing window) with `token`, the master token unless named; fails on any other answer than 200. */
export async function openPairWindow(daemon: TestDaemon, token: string = TEST_TOKEN): Promise<string> {
  const minted = await daemon.call("POST", "/v1/auth/pair-code", undefined, token);
  if (minted.status !== 200) throw new Error(`minting a pairing code failed with ${minted.status}: ${JSON.stringify(minted.json)}`);
  return pairCodeResultSchema.parse(minted.json).code;
}

/** Redeems a pairing code from loopback without a token; the answer as it came, for tests of a refusal. */
export async function redeem(daemon: TestDaemon, code: string, deviceName = "Test iPhone"): Promise<{ status: number; json: unknown }> {
  return daemon.call("POST", "/v1/auth/pair", { code, deviceName }, null);
}

/** Mints a one-time code with the master token and exchanges it for a device token of its own. */
export async function pairAs(daemon: TestDaemon, deviceName: string): Promise<LoginResult> {
  const response = await redeem(daemon, await openPairWindow(daemon), deviceName);
  if (response.status !== 200) throw new Error(`pairing failed with ${response.status}`);
  return loginResultSchema.parse(response.json);
}
