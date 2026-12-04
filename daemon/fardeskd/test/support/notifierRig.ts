// The notifier on real pieces for its tests: a real APNs client against two local APNs servers, a real device store.
import { join } from "node:path";
import { afterEach } from "vitest";
import type { PushContent } from "../../src/config/config.js";
import { sessionSummaryFixtures } from "../../src/contract/fixturesSessions.js";
import { sessionSummarySchema } from "../../src/contract/schema.js";
import type { NotificationType, SessionSummary } from "../../src/contract/schema.js";
import { createBus } from "../../src/core/bus.js";
import { createLogger } from "../../src/core/log.js";
import { createApnsClient } from "../../src/push/apns.js";
import type { ApnsClient } from "../../src/push/apns.js";
import { createDeviceStore } from "../../src/push/deviceStore.js";
import type { DeviceStore } from "../../src/push/deviceStore.js";
import { createNotifier } from "../../src/push/notifier.js";
import type { Notifier } from "../../src/push/notifier.js";
import { APNS_TEST_CERT, startApnsServer } from "./apnsServer.js";
import type { ApnsTestServer } from "./apnsServer.js";
import { makeTempDir } from "./env.js";
import { createRelayClient } from "../../src/push/relayClient.js";
import type { RelayChannel } from "../../src/push/relayDelivery.js";
import { createRelayDeviceStore } from "../../src/push/relayStore.js";
import type { RelayDeviceStore } from "../../src/push/relayStore.js";
import { startRelayServer } from "./relayServer.js";
import type { RelayTestServer } from "./relayServer.js";

export const TOKEN_A = "aa".repeat(32);
export const TOKEN_B = "bb".repeat(32);
export const ALL: NotificationType[] = ["done", "permission", "question", "ended"];
export const NOW = "2026-11-15T10:00:00.000Z";

const servers: ApnsTestServer[] = [];
const relayServers: RelayTestServer[] = [];
const clients: ApnsClient[] = [];
const notifiers: Notifier[] = [];

afterEach(async () => {
  for (const notifier of notifiers.splice(0)) notifier.close();
  for (const client of clients.splice(0)) client.close();
  for (const server of servers.splice(0)) await server.stop();
  for (const server of relayServers.splice(0)) await server.stop();
});

/** A real relay stand-in plus the real relay store and client the notifier pushes through. */
export type RelayRig = { server: RelayTestServer; devices: RelayDeviceStore; channel: RelayChannel };

async function startRelay(): Promise<RelayRig> {
  const server = await startRelayServer();
  relayServers.push(server);
  const devices = createRelayDeviceStore(join(makeTempDir(), "push-relay.json"), () => new Date(NOW));
  return { server, devices, channel: { devices, client: createRelayClient() } };
}

/** The relay registration of one phone, as the app hands it over. */
export function registerRelay(rig: RelayRig, relayId: string, notifications: NotificationType[], deviceId = "device-1"): void {
  rig.devices.upsert(deviceId, { relayUrl: rig.server.url, relayId, sendSecret: "s".repeat(43), key: RELAY_KEY, notifications });
}

export const RELAY_KEY = "QUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUE";
export const RELAY_ID_A = "Zk3vQ9mT2xLp7WcR5nYb8H";
export const RELAY_ID_B = "Yj2uP8lS1wKo6VbQ4mXa7G";

export type Setup = {
  bus: ReturnType<typeof createBus>;
  sandbox: ApnsTestServer;
  production: ApnsTestServer;
  devices: DeviceStore;
  notifier: Notifier;
  logs: string[];
  /** Present when the setup asked for `relay: true`. */
  relay: RelayRig | null;
  muted: Set<string>;
  state: { paused: boolean; working: Set<string>; unknown: Set<string>; settled: Set<string>; background: Map<string, number> };
};

type Options = { relay?: boolean; displayName?: string; enabled?: NotificationType[]; withApns?: boolean; doneDelayMs?: number; content?: PushContent; current?: Map<string, SessionSummary> };

/** Two local APNs servers and a real client that talks to them. */
async function startApns(): Promise<{ sandbox: ApnsTestServer; production: ApnsTestServer; client: ApnsClient }> {
  const sandbox = await startApnsServer();
  const production = await startApnsServer();
  servers.push(sandbox, production);
  const client = createApnsClient({
    tokenSource: { token: (): string => "jwt" },
    topic: "com.example.fardesk",
    hosts: { sandbox: sandbox.host, production: production.host },
    ca: APNS_TEST_CERT,
  });
  clients.push(client);
  return { sandbox, production, client };
}

const newState = (): Setup["state"] => ({ paused: false, working: new Set<string>(), unknown: new Set<string>(), settled: new Set<string>(), background: new Map<string, number>() });

export async function setup(options: Options = {}): Promise<Setup> {
  const { sandbox, production, client } = await startApns();
  const relay = options.relay === true ? await startRelay() : null;
  const bus = createBus();
  const [logs, muted]: [string[], Set<string>] = [[], new Set<string>()];
  const state = newState();
  const devices = createDeviceStore(join(makeTempDir(), "devices.json"), () => new Date(NOW));
  const notifier = createNotifier({
    bus,
    apns: options.withApns === false ? null : client,
    ...(relay === null ? {} : { relay: relay.channel }),
    devices,
    describe: (id) => ({ title: `Title of ${id}`, summary: id === "s-quiet" ? "" : "Session summary" }),
    isMuted: (id) => muted.has(id),
    notificationsEnabled: options.enabled ?? ALL,
    machineName: "mac-mini",
    displayName: () => options.displayName ?? null,
    content: options.content ?? "full",
    isPaused: () => state.paused,
    isWorking: (id) => state.working.has(id),
    backgroundJobs: (id) => state.background.get(id) ?? 0,
    isKnown: (id) => !state.unknown.has(id),
    stillWaiting: (_id, requestId) => !state.settled.has(requestId),
    doneDelayMs: options.doneDelayMs ?? 0,
    ...(options.current === undefined ? {} : { attention: { terminalWaitAfterMs: 20, current: (id: string): SessionSummary | undefined => options.current?.get(id), alreadyToldWaiting: (): boolean => false } }),
    log: createLogger((line) => logs.push(line), () => new Date(NOW)),
  });
  notifiers.push(notifier);
  return { bus, sandbox, production, devices, notifier, logs, muted, state, relay };
}

export function register(devices: DeviceStore, token: string, notifications: NotificationType[], environment: "sandbox" | "production" = "sandbox"): void {
  devices.upsert({ apnsToken: token, environment, name: "iPhone", notifications });
}

export const session = (status: SessionSummary["status"], id = "s1", summary = "All fine"): SessionSummary => ({ ...sessionSummarySchema.parse(sessionSummaryFixtures.working), id, title: "t", cwd: "/work", status, waitingFor: null, summary, startedAt: NOW, updatedAt: NOW });

export function payload(server: ApnsTestServer, index = 0): { aps: Record<string, unknown> } & Record<string, string> {
  return JSON.parse(server.requests[index]?.body ?? "{}") as { aps: Record<string, unknown> } & Record<string, string>;
}
