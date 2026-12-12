// A test daemon on every interface plus a (fake) Tailscale, reached through this computer's own network address: the
// caller is then not loopback, and the node it stands for is whatever the fake `tailscale whois` says it is.
import { networkInterfaces } from "node:os";
import { describe } from "vitest";
import { WebSocket } from "ws";
import { loginResultSchema } from "../../src/contract/schema.js";
import type { LoginResult } from "../../src/contract/schema.js";
import { openPairWindow } from "./auth.js";
import { SELF_ADDRESS, createFakeTailscale } from "./fakeTailscale.js";
import type { FakeDevice, FakeTailscale } from "./fakeTailscale.js";
import { startTestDaemon } from "./daemon.js";
import type { TestDaemon } from "./daemon.js";

export const TAILNET = "example.ts.net";
export const OWNER = "owner@example.com";
export const SELF_STABLE_ID = "node-self";
const LOOPBACK = "127.0.0.1";

const networkAddress: string | null = Object.values(networkInterfaces())
  .flatMap((list) => list ?? [])
  .find((entry) => entry.family === "IPv4" && !entry.internal)?.address ?? null;

/** True (skip the suite) when this computer has no address but loopback. A skipped security suite is never silent: it says so in the run. */
export function skipWithoutNetwork(suite: string, warn: (line: string) => void = console.warn, address = networkAddress): boolean {
  if (address !== null) return false;
  warn(`\n!!! SKIPPED: "${suite}" calls the daemon from a network address other than loopback, and this computer has none: these Tailscale security checks did not run.\n`);
  return true;
}

/** A suite that needs this computer's network address: skipped with a warning line on a computer without one. */
export function describeOnNetwork(name: string, body: () => void): void {
  describe.skipIf(skipWithoutNetwork(name))(name, body);
}

export const phoneNode = (stableId: string): FakeDevice => ({ name: `phone.${TAILNET}.`, login: OWNER, stableId });

export type NetworkRig = { daemon: TestDaemon; tailscale: FakeTailscale; address: string };

/** The daemon listens on 0.0.0.0; the whois cache lives `whoisCacheMs`; this computer's node is `SELF_STABLE_ID`. */
export async function startNetworkRig(overrides: Record<string, unknown> = {}, whoisCacheMs = 60_000): Promise<NetworkRig> {
  const tailscale = createFakeTailscale(SELF_ADDRESS);
  tailscale.setDevice(SELF_ADDRESS, { name: `studio.${TAILNET}.`, login: OWNER, stableId: SELF_STABLE_ID });
  const daemon = await startTestDaemon(overrides, { tailscaleCommands: [tailscale.binary], whoisCacheMs }, { address: "0.0.0.0" });
  return { daemon, tailscale, address: networkAddress ?? LOOPBACK };
}

const urlOf = ({ daemon, address }: NetworkRig, path: string): string => `http://${address}:${daemon.config.bind.port}${path}`;

type Answer = { status: number; json: unknown };

async function send(rig: NetworkRig, path: string, init: RequestInit): Promise<Answer> {
  const response = await fetch(urlOf(rig, path), init);
  return { status: response.status, json: await response.json() };
}

export async function callFromNetwork(rig: NetworkRig, method: string, path: string, token: string): Promise<Answer> {
  return send(rig, path, { method, headers: { authorization: `Bearer ${token}` } });
}

/** Redeems a pairing code from the network address (the node the fake whois names for it); `path` names a hub's route to a member. */
export async function redeemFromNetwork(rig: NetworkRig, code: string, deviceName = "Test iPhone", path = "/v1/auth/pair"): Promise<Answer> {
  return send(rig, path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, deviceName }) });
}

/** Pairs a device the one way there is: a code minted with the master token (from loopback), redeemed from the network address. */
export async function pairFromNetwork(rig: NetworkRig, deviceName = "Test iPhone"): Promise<Answer> {
  return redeemFromNetwork(rig, await openPairWindow(rig.daemon), deviceName);
}

export async function pairedTokenFromNetwork(rig: NetworkRig): Promise<LoginResult> {
  const result = await pairFromNetwork(rig);
  if (result.status !== 200) throw new Error(`pairing from the network address failed with ${result.status}`);
  return loginResultSchema.parse(result.json);
}

export function streamFromNetwork(rig: NetworkRig, token: string): WebSocket {
  return new WebSocket(urlOf(rig, "/v1/stream").replace("http", "ws"), { headers: { authorization: `Bearer ${token}` } });
}
