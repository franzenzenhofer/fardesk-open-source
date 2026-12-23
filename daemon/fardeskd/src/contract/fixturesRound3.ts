import type { FixtureCases } from "./fixtureTypes.js";
import { FAKE_DEVICE_TOKEN } from "./fixturesAuth.js";

const onlinePeer = {
  name: "Studio",
  online: true,
  hub: false,
  lastSeen: "2026-11-16T09:30:00.000Z",
  latencyMs: 42,
  problem: null,
  detail: null,
  sessions: 5,
  waiting: 1,
  working: 2,
  os: "macos",
} as const;

const offlinePeer = {
  name: "Laptop",
  online: false,
  hub: false,
  lastSeen: "2026-11-16T07:18:00.000Z",
  latencyMs: null,
  problem: "This computer did not answer in time. It may be asleep or without Tailscale.",
  detail: "no answer within 5 s",
  sessions: 3,
  waiting: 0,
  working: 0,
} as const;

const hubSelf = {
  name: "Linux",
  online: true,
  hub: true,
  lastSeen: "2026-11-16T09:30:05.000Z",
  latencyMs: 0,
  problem: null,
  detail: null,
  sessions: 2,
  waiting: 0,
  working: 1,
  os: "linux",
} as const;

export const hubMachineFixtures: FixtureCases<"HubMachine"> = {
  online: onlinePeer,
  offline: offlinePeer,
  hub: hubSelf,
  renamed: { ...onlinePeer, displayName: "Office Mac" },
  neverSeen: { ...offlinePeer, lastSeen: null, problem: "This computer is not linked to the hub yet.", detail: "not linked: no token for it in coordinator.peerTokens", sessions: 0, reason: "refused" },
  slow: { ...onlinePeer, latencyMs: null, problem: "This computer is slow to answer, still trying.", detail: "no answer within 5 s", reason: "slow" },
  notReachable: { ...offlinePeer, reason: "not-reachable" },
  notOnTailscale: { ...offlinePeer, problem: "This computer is not on Tailscale or is asleep.", detail: "tailscale status: peer Online=false", reason: "not-on-tailscale" },
  daemonNotRunning: { ...offlinePeer, problem: "Fardesk is not running on this computer.", detail: "connection refused (ECONNREFUSED)", reason: "daemon-not-running" },
  unknownReason: { ...offlinePeer, lastSeen: null, problem: "not checked yet", detail: null, sessions: 0, reason: "unknown" },
};

export const hubStateFixtures: FixtureCases<"HubState"> = {
  threeMachines: { hub: "Linux", checkedAt: "2026-11-16T09:30:05.000Z", machines: [hubSelf, onlinePeer, offlinePeer] },
  neverSeenPeer: {
    hub: "Linux",
    checkedAt: "2026-11-16T09:30:05.000Z",
    machines: [hubSelf, { ...offlinePeer, lastSeen: null, problem: "This computer is not linked to the hub yet.", detail: "not linked: no token for it in coordinator.peerTokens", sessions: 0 }],
  },
  everyReason: {
    hub: "Linux",
    checkedAt: "2026-11-16T09:30:05.000Z",
    machines: [
      hubSelf,
      { ...onlinePeer, latencyMs: null, problem: "This computer is slow to answer, still trying.", detail: "no answer within 5 s", reason: "slow" },
      { ...offlinePeer, reason: "not-reachable" },
      { ...offlinePeer, problem: "This computer is not on Tailscale or is asleep.", detail: "tailscale status: peer Online=false", reason: "not-on-tailscale" },
      { ...offlinePeer, problem: "Fardesk is not running on this computer.", detail: "connection refused (ECONNREFUSED)", reason: "daemon-not-running" },
      { ...offlinePeer, problem: "This computer no longer accepts the hub. Link it again.", detail: "refused the hub's token (HTTP 401)", reason: "refused" },
      { ...offlinePeer, problem: "not checked yet", detail: null, reason: "unknown" },
    ],
  },
  aloneHub: { hub: "Linux", checkedAt: "2026-11-16T09:30:05.000Z", machines: [hubSelf] },
  withStandIn: { hub: "Linux", checkedAt: "2026-11-16T09:30:05.000Z", machines: [hubSelf, onlinePeer], standIns: [{ name: "Studio", url: "http://100.64.0.8:4780" }] },
};

export const standInKeysFixtures: FixtureCases<"StandInKeys"> = {
  none: { standIns: [], refused: [] },
  oneStandIn: { standIns: [{ name: "Studio", url: "http://100.64.0.8:4780", token: FAKE_DEVICE_TOKEN }], refused: ["Laptop"] },
};

export const hubMessageListFixtures: FixtureCases<"HubMessageList"> = {
  empty: { messages: [] },
  everyState: {
    messages: [
      { clientMessageId: "6F1C2A4E-8B3D-4C5E-9A7F-1D2E3F4A5B6C", machine: "Studio", sessionId: "sess_7f3a91", state: "delivered", at: "2026-11-16T09:31:00.000Z" },
      { clientMessageId: "0B9D8C7E-6F5A-4B3C-2D1E-0F9A8B7C6D5E", machine: "Studio", sessionId: "sess_7f3a92", state: "failed", reason: "no session sess_7f3a92", at: "2026-11-16T09:31:05.000Z" },
      { clientMessageId: "1A2B3C4D-5E6F-4A8B-9C0D-1E2F3A4B5C6D", machine: "Laptop", sessionId: "sess_7f3a93", state: "held", at: "2026-11-16T09:32:00.000Z" },
    ],
  },
};

export const notificationPauseRequestFixtures: FixtureCases<"NotificationPauseRequest"> = {
  oneHour: { minutes: 60 },
  resume: { minutes: 0 },
};

export const notificationStateFixtures: FixtureCases<"NotificationState"> = {
  paused: { pausedUntil: "2026-11-16T10:42:00.000Z" },
  on: { pausedUntil: null },
};
export const hiddenSessionListFixtures: FixtureCases<"HiddenSessionList"> = {
  two: {
    sessions: [
      { id: "sess_old1", title: "Fix the crawler retry", cwd: "/Users/dev/crawler", updatedAt: "2026-11-20T18:02:11.000Z" },
      { id: "sess_old2", title: "Release notes", cwd: "/Users/dev/site", updatedAt: "2026-11-18T09:40:00.000Z" },
    ],
  },
  none: { sessions: [] },
};

export const machineUpdateResultFixtures: FixtureCases<"MachineUpdateResult"> = { running: { ok: true, state: "running" } };

export const updateAllResultFixtures: FixtureCases<"UpdateAllResult"> = {
  mixedFleet: {
    source: "Studio",
    version: "4.3.0",
    machines: [
      { name: "Studio", from: "4.3.0", result: "current", message: "already on 4.3.0" },
      { name: "Linux", from: "4.2.0", result: "started", message: "installing 4.3.0, restarts when done" },
      { name: "Laptop", from: null, result: "failed", message: "Laptop did not answer" },
    ],
  },
};
