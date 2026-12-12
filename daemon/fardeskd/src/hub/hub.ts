// The hub: one monitor per peer plus the state table of every machine (this one first).
import { join } from "node:path";
import type { Config } from "../config/config.js";
import type { HubMachine, HubState } from "../contract/schema.js";
import { createLogger, stderrSink } from "../core/log.js";
import type { Logger } from "../core/log.js";
import type { Services } from "../service/types.js";
import { createFanOut } from "./fanOut.js";
import type { FanOut } from "./fanOut.js";
import { createPeerMonitor } from "./monitor.js";
import type { PeerMonitor } from "./monitor.js";
import { createPendingDeliveries } from "./pendingDeliveries.js";
import { createHeldMessages } from "./heldMessages.js";
import type { HeldMessages } from "./heldMessages.js";
import { createMessageQueue } from "./messageQueue.js";
import type { MessageQueue } from "./messageQueue.js";
import type { TailnetPeers } from "./tailnetPeers.js";
import { knownDistro, knownOs } from "./tolerantPeer.js";
import { needsOwner } from "../sessions/needsOwner.js";
import type { WaitFacts } from "../sessions/needsOwner.js";

const PENDING_FILE = "hub-pending.json";
const MESSAGES_FILE = "hub-messages.json";

export type Hub = {
  /** This machine's name. */
  readonly name: string;
  /** Tells every member something and keeps what an offline member missed. */
  readonly fanOut: FanOut;
  /** The messages kept for away members (feature "hub-message-queue") ... */
  readonly held: HeldMessages;
  /** ... and the hand-over once they are back. */
  readonly messages: MessageQueue;
  state(): HubState;
  peer(name: string): PeerMonitor | undefined;
  /** Every machine name the hub serves, itself first. */
  machineNames(): string[];
  close(): void;
};

function count(sessions: readonly WaitFacts[], status: string): number {
  return sessions.filter((session) => session.status === status).length;
}

/** `waiting`: the chats that need the owner, so a wait he dismissed (#260) is not among them. */
function summarize(name: string, sessions: readonly WaitFacts[]): Pick<HubMachine, "name" | "sessions" | "waiting" | "working"> {
  return { name, sessions: sessions.length, waiting: sessions.filter(needsOwner).length, working: count(sessions, "working") };
}

const displayOf = (displayName: string | undefined): { displayName?: string } => (displayName === undefined ? {} : { displayName });

/** An offline peer's last session list is stale: it keeps its count, but nothing is working or waiting there. */
function peerEntry(monitor: PeerMonitor): HubMachine {
  const { online, lastSeen, latencyMs, problem, detail, reason } = monitor.status();
  const machine = monitor.cache.machine();
  const os = knownOs(machine);
  const distro = knownDistro(machine);
  const counts = summarize(monitor.name, monitor.cache.sessions());
  return { ...counts, ...(online ? {} : { waiting: 0, working: 0 }), online, hub: false, lastSeen, latencyMs, problem, detail, ...(reason === null ? {} : { reason }), ...(os === undefined ? {} : { os }), ...(distro === undefined ? {} : { distro }), ...displayOf(machine?.displayName) };
}

export const REFUSED_TITLE = "Message not sent";
export const refusedBody = (member: string): string => `A message the hub kept for ${member} was not taken there. Open the chat to send it again.`;

/** A kept message its member refused: one push to the owner's devices, no chat content in it. No push set up: logged. */
function tellRefused(services: Services, log: Logger, member: string, sessionId: string): void {
  services.noticePhone({ machine: member, sessionId, title: REFUSED_TITLE, body: refusedBody(member) }).catch((error: unknown) => {
    log.info("hub_kept_message_no_push", { peer: member, reason: String(error) });
  });
}

/** One monitor per peer; `onOnline` hears each turn of a peer to online (what was kept for it goes then). */
function watchPeers(monitors: Map<string, PeerMonitor>, { config, log, tailnet }: { config: Config; log: Logger; tailnet: TailnetPeers | undefined }, onOnline: (name: string) => void): void {
  for (const peer of config.peers) {
    if (peer.name === config.name) continue;
    const token = config.coordinator.peerTokens[peer.name] ?? null;
    monitors.set(peer.name, createPeerMonitor({ name: peer.name, url: peer.url, token, probeMs: config.hub.probeMs, log, onOnline: () => { onOnline(peer.name); }, ...(tailnet === undefined ? {} : { tailnet }) }));
  }
}

export function createHub(config: Config, services: Services, log?: Logger, tailnet?: TailnetPeers): Hub {
  const logger = log ?? createLogger(stderrSink, () => new Date());
  const monitors = new Map<string, PeerMonitor>();
  const fanOut = createFanOut({ members: () => [...monitors.keys()], peer: (name) => monitors.get(name), pending: createPendingDeliveries(join(config.stateDir, PENDING_FILE)), log: logger });
  const held = createHeldMessages(join(config.stateDir, MESSAGES_FILE));
  const messages = createMessageQueue({ held, peer: (name) => monitors.get(name), log: logger, onFailed: (member, message) => { tellRefused(services, logger, member, message.sessionId); } });
  watchPeers(monitors, { config, log: logger, tailnet }, (name) => {
    void fanOut.replay(name);
    void messages.replay(name);
  });
  return {
    name: config.name,
    fanOut,
    held,
    messages,
    state(): HubState {
      const ownMachine = services.machine();
      const own: HubMachine = { ...summarize(config.name, services.sessions()), online: true, hub: true, lastSeen: new Date().toISOString(), latencyMs: 0, problem: null, detail: null, os: ownMachine.os, ...(ownMachine.distro === undefined ? {} : { distro: ownMachine.distro }), ...displayOf(ownMachine.displayName) };
      return { hub: config.name, checkedAt: new Date().toISOString(), machines: [own, ...[...monitors.values()].map(peerEntry)] };
    },
    peer: (name) => monitors.get(name),
    machineNames: () => [config.name, ...monitors.keys()],
    close(): void {
      messages.close();
      fanOut.close();
      for (const monitor of monitors.values()) monitor.close();
    },
  };
}

export function startHub(config: Config, services: Services, tailnet?: TailnetPeers): Hub | null {
  return config.hub.enabled ? createHub(config, services, undefined, tailnet) : null;
}
