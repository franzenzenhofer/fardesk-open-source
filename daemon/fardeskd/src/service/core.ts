// Builds the parts of the daemon in dependency order and remembers how to close each of them.
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Config } from "../config/config.js";
import { codexHomesOf } from "../config/codexHomes.js";
import type { PushMode } from "../contract/schema.js";
import { createBus } from "../core/bus.js";
import type { Bus } from "../core/bus.js";
import type { Logger } from "../core/log.js";
import { MS_PER_MINUTE, MS_PER_SECOND } from "../core/time.js";
import { createBroker } from "../permissions/broker.js";
import type { Broker } from "../permissions/broker.js";
import { createRequestStore, REQUESTS_FILE } from "../permissions/requestStore.js";
import type { ApnsClient } from "../push/apns.js";
import { createDeviceStore } from "../push/deviceStore.js";
import type { DeviceStore } from "../push/deviceStore.js";
import { createNotifier } from "../push/notifier.js";
import { resolvePushMode } from "../push/pushMode.js";
import { createRelayPush } from "../push/relayPush.js";
import type { RelayPush } from "../push/relayPush.js";
import { RELAY_DEVICES_FILE } from "../push/relayStore.js";
import { startAgents } from "../agents/runtime.js";
import type { Agents } from "../agents/runtime.js";
import { runCommand, runCommandWithInput, spawnOwned } from "../config/bind.js";
import type { AgentHost, AgentSessions } from "../agents/types.js";
import { createFamilyRoots } from "../sessions/familyRoot.js";
import { createFamilyStore } from "../sessions/familyStore.js";
import type { FamilyStore } from "../sessions/familyStore.js";
import { createSessionStore } from "../sessions/store.js";
import { markStateDir } from "../config/stateMarker.js";
import type { SessionStore } from "../sessions/store.js";
import { apnsFromConfig } from "./apnsSetup.js";
import { createAutoColourStore } from "../colour/autoColourStore.js";
import { withAutoImage } from "./autoImage.js";
import { createHiddenStore } from "./hiddenStore.js";
import type { HiddenStore } from "./hiddenStore.js";
import { createLabelStore } from "./labelStore.js";
import type { LabelStore } from "./labelStore.js";
import { createMachineLabelStore } from "./machineLabelStore.js";
import type { MachineLabelStore } from "./machineLabelStore.js";
import { createMuteStore } from "./muteStore.js";
import type { MuteStore } from "./muteStore.js";
import { createPauseStore } from "./pauseStore.js";
import type { PauseStore } from "./pauseStore.js";
import type { ServiceOptions } from "./types.js";
import { createAttentionDismissals } from "./attentionDismissals.js";
import type { AttentionDismissals } from "./attentionDismissals.js";
import { chatIdOf } from "../coordinator/chatId.js";
import { DIARY_FILE, openDiary } from "../coordinator/diary.js";
import type { Diary } from "../coordinator/diary.js";

const DEVICES_FILE = "devices.json";
const DISMISSALS_FILE = "attention-dismissed.json";
const MUTES_FILE = "mutes.json";
const LABELS_FILE = "labels.json";
const MACHINE_LABEL_FILE = "machine-label.json";
const HIDDEN_FILE = "hidden-sessions.json";
const AUTO_COLOURS_FILE = "auto-colours.json";
const FAMILIES_FILE = "families.json";
const PAUSE_FILE = "notification-pause.json";
const FALLBACK_TITLE = "Chat";

export type Closer = () => void | Promise<void>;

export type Core = {
  bus: Bus;
  broker: Broker;
  /** The coding agents running on this machine (agents/runtime.ts). */
  agents: Agents;
  store: SessionStore;
  devices: DeviceStore;
  muteStore: MuteStore;
  labelStore: LabelStore;
  machineLabelStore: MachineLabelStore;
  hiddenStore: HiddenStore;
  /** The waits at the computer the owner dismissed from a phone (#260). */
  dismissals: AttentionDismissals;
  /** The family of every chat (#242). */
  families: FamilyStore;
  pauseStore: PauseStore;
  /** Every row of the Coordinator's chat, and which sessions are its pieces; empty where the Coordinator never ran. */
  diary: Diary;
  apns: ApnsClient | null;
  /** The phones that get pushes through the relay (config.push.mode "relay"). */
  relay: RelayPush;
  pushMode: PushMode;
  notifier: Notifier;
};

type Notifier = ReturnType<typeof createNotifier>;
type Parts = Omit<Core, "notifier">;
type StoreParts = Pick<Core, "bus" | "broker" | "muteStore" | "labelStore" | "families" | "dismissals">;

function storeDeps(config: Config, log: Logger, parts: StoreParts): AgentHost["source"] {
  const { bus, broker, muteStore, labelStore, families, dismissals } = parts;
  return {
    claudeHomes: config.claudeHomes,
    codexHomes: codexHomesOf(config),
    bus,
    log,
    registryPollMs: config.intervals.registryPollMs,
    transcriptPollMs: config.intervals.transcriptPollMs,
    transcriptScanMs: config.intervals.transcriptScanMs,
    summaryMaxChars: config.summaryMaxChars,
    limits: { maxEnded: config.sessions.maxEnded, maxEndedReadsPerRefresh: config.sessions.readsPerPoll, maxFolders: config.sessions.maxFolders },
    // a test daemon (tidyList off) names invented folders: they would all count as gone
    tidyFolders: config.sessions.tidyList,
    pendingKind: (id) => broker.pendingKind(id),
    waitsAtTerminal: (id) => broker.waitsAtTerminal(id),
    isMuted: (id) => muteStore.isMuted(id),
    labelOf: (id) => (config.sessions.autoImages ? withAutoImage(labelStore.get(id), id, families.familyOf(id)) : labelStore.get(id)),
    autoColors: createAutoColourStore(join(config.stateDir, AUTO_COLOURS_FILE)),
    families,
    dismissals,
    stall: { afterMs: config.sessions.stallAfterMinutes * MS_PER_MINUTE, toolAfterMs: config.sessions.stallToolAfterMinutes * MS_PER_MINUTE },
    onLeftWaiting: (id): void => {
      broker.cancelSession(id);
    },
    onToolFinished: (id, call): void => {
      broker.toolFinished(id, call);
    },
  };
}

function resolveApns(config: Config, options: ServiceOptions, closers: Closer[]): ApnsClient | null {
  if (options.apns !== undefined) return options.apns;
  const own = apnsFromConfig(config, Date.now);
  if (own !== null) closers.push(() => { own.close(); });
  return own;
}

function createPushNotifier(setup: { config: Config; log: Logger; doneDelayMs?: number | undefined }, core: Parts): Notifier {
  const { config, log } = setup;
  return createNotifier({
    bus: core.bus,
    apns: core.pushMode === "direct" ? core.apns : null,
    relay: core.pushMode === "relay" ? core.relay.channel : undefined,
    devices: core.devices,
    describe: (id) => core.store.find(id)?.summary ?? { title: FALLBACK_TITLE, summary: "" },
    isMuted: (id) => core.muteStore.isMuted(id),
    chatId: (id) => chatIdOf(core.diary, id),
    notificationsEnabled: config.notifications,
    machineName: config.name,
    displayName: () => core.machineLabelStore.displayName(),
    content: config.push.content,
    ...(setup.doneDelayMs === undefined ? {} : { doneDelayMs: setup.doneDelayMs }),
    isPaused: () => core.pauseStore.isPaused(),
    isKnown: (id) => core.store.find(id) !== undefined,
    isWorking: (id) => core.store.find(id)?.summary.status === "working",
    backgroundJobs: (id) => core.store.find(id)?.summary.background ?? 0,
    attention: {
      terminalWaitAfterMs: config.push.terminalWaitAfterSeconds * MS_PER_SECOND,
      current: (id) => core.store.find(id)?.summary,
      alreadyToldWaiting: (id) => core.broker.waitsAtTerminal(id),
    },
    stillWaiting: (id, requestId) => core.broker.handedOff(id, requestId) !== null && core.store.find(id)?.summary.status === "waiting",
    log,
  });
}

/** A mute belongs to the chat, so the Coordinator stays muted when its next piece begins. */
function mutesByChat(mutes: MuteStore, diary: Diary): MuteStore {
  return { isMuted: (id) => mutes.isMuted(chatIdOf(diary, id)), set: (id, muted): void => { mutes.set(chatIdOf(diary, id), muted); } };
}

function createPreferenceStores(stateDir: string, diary: Diary): Pick<Core, "muteStore" | "labelStore" | "machineLabelStore" | "hiddenStore" | "dismissals"> {
  return {
    muteStore: mutesByChat(createMuteStore(join(stateDir, MUTES_FILE)), diary),
    dismissals: createAttentionDismissals(join(stateDir, DISMISSALS_FILE)),
    labelStore: createLabelStore(join(stateDir, LABELS_FILE)),
    machineLabelStore: createMachineLabelStore(join(stateDir, MACHINE_LABEL_FILE)),
    hiddenStore: createHiddenStore(join(stateDir, HIDDEN_FILE)),
  };
}

type Late = { store: () => SessionStore; notifier: () => Notifier };

/** The session store as the agents see it: every call goes to the store that exists a moment after the runtimes. */
function lazySessions(late: Late): AgentSessions {
  const store = late.store;
  return {
    list: () => store().list(),
    find: (sessionId) => store().find(sessionId),
    get: (sessionId) => store().get(sessionId),
    recompute: (sessionId): void => { store().recompute(sessionId); },
    refresh: (): void => { store().refresh(); },
    poll: (): void => { store().poll(); },
  };
}

type HostParts = { config: Config; options: ServiceOptions; log: Logger; bus: Bus; broker: Broker; source: AgentHost["source"] };

/** What every agent adapter is handed (agents/types.ts); the store and the notifier are reached late. */
function hostOf({ config, options, log, bus, broker, source }: HostParts, late: Late): AgentHost {
  return {
    config, log, now: Date.now, run: options.run ?? runCommand, runWithInput: options.runWithInput ?? runCommandWithInput, spawn: spawnOwned, requests: broker,
    emit: { activity: (sessionId, activity): void => { bus.publish({ type: "activity", sessionId, activity }); }, changed: (sessionId): void => { late.store().changed(sessionId); } },
    events: bus, source, sessions: lazySessions(late),
    notifier: { done: (input): void => { late.notifier().done(input); }, handOff: (sessionId, activity): void => { late.notifier().handOff(sessionId, activity); } },
    options,
  };
}

/** Asks every agent to start what needs the sessions, and to bring back what ran before a restart (never waiting for it). */
function startAgentWork(agents: Agents, closers: Closer[]): void {
  for (const { runtime } of agents.started) runtime.ready?.();
  const restoring = Promise.all(agents.started.map(async ({ runtime }) => runtime.restore?.()));
  closers.push(async () => {
    await restoring;
  });
}

/** The broker, with the open requests kept in the state folder across a restart (#240). */
function brokerOf(config: Config, bus: Bus, log: Logger): Broker {
  const store = createRequestStore(join(config.stateDir, REQUESTS_FILE), log);
  return createBroker({ timeoutMs: config.permissionTimeoutSeconds * MS_PER_SECOND, bus, now: () => new Date(), newId: randomUUID, allowBypass: config.owned.allowBypass, store });
}

export async function createCore(config: Config, options: ServiceOptions, log: Logger, closers: Closer[]): Promise<Core> {
  // The marker lets `fardeskd uninstall --purge` tell this folder from any other that a stateDir could name.
  markStateDir(config.stateDir);
  const bus = createBus(log);
  const diary = openDiary(join(config.stateDir, DIARY_FILE), log);
  const { muteStore, labelStore, machineLabelStore, hiddenStore, dismissals } = createPreferenceStores(config.stateDir, diary);
  const broker = brokerOf(config, bus, log);
  closers.push(() => { broker.close(); });
  const families = createFamilyStore(join(config.stateDir, FAMILIES_FILE), createFamilyRoots(homedir()));
  const source = storeDeps(config, log, { bus, broker, muteStore, labelStore, families, dismissals });
  const agents = await startAgents(hostOf({ config, options, log, bus, broker, source }, { store: () => store, notifier: () => notifier }));
  closers.push(async () => agents.close());
  const store = createSessionStore(source, agents.sources());
  closers.push(() => { store.close(); });
  // The store has read the registry once: a kept request comes back only while its session still waits (#240).
  broker.restore((id) => store.find(id)?.summary.status === "waiting");
  // Runs first on shutdown (closers run in reverse): the hook connections the receiver then closes end nothing kept.
  closers.push(() => { broker.stopKeeping(); });
  const devices = createDeviceStore(join(config.stateDir, DEVICES_FILE), () => new Date());
  const apns = resolveApns(config, options, closers);
  const parts: Parts = { bus, broker, agents, store, devices, pushMode: resolvePushMode(config.push, apns !== null), muteStore, labelStore, machineLabelStore, hiddenStore, dismissals, families, diary, pauseStore: createPauseStore(join(config.stateDir, PAUSE_FILE), () => new Date()), apns, relay: createRelayPush({ path: join(config.stateDir, RELAY_DEVICES_FILE), now: () => new Date(), log }) };
  const notifier = createPushNotifier({ config, log, doneDelayMs: options.doneDelayMs }, parts);
  closers.push(() => { notifier.close(); });
  startAgentWork(agents, closers);
  return { ...parts, notifier };
}
