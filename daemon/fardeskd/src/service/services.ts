// The one facade the server and the CLI talk to.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createDeviceRegistry, REGISTRY_FILE } from "../auth/deviceRegistry.js";
import { createAuditLog } from "../audit/store.js";
import type { AuditLog } from "../audit/store.js";
import { createAuthService } from "../auth/service.js";
import { pushRelayServices } from "./pushRelayServices.js";
import type { AuthService } from "../auth/service.js";
import type { RunCommand } from "../config/bind.js";
import { runCommand } from "../config/bind.js";
import type { Config } from "../config/config.js";
import { MAC_APP_CLI, tailscaleCommandsFor } from "../config/tailscale.js";
import type { ActivityPage, HiddenSession, Machine, MachineHealth } from "../contract/schema.js";
import { FardeskError } from "../core/errors.js";
import { errorFields } from "../core/errorFields.js";
import { createLogger, stderrSink } from "../core/log.js";
import type { Logger } from "../core/log.js";
import { createSessionDetail, pagedFeed } from "../sessions/feed.js";
import { isInsideOrEqual } from "../core/paths.js";
import type { LocalServices as CoordinatorServices } from "../coordinator/backend.js";
import { createCoordinator } from "../coordinator/session.js";
import { coordinatorPlace, coordinatorRefusal, type CoordinatorPlace } from "../coordinator/placement.js";
import { createFolderSearcher } from "../folders/search.js";
import { createAttachmentStore, type AttachmentStore } from "../attachments/store.js";
import { picturesBus, withPictures, type PictureLookup } from "../attachments/userPictures.js";
import { createTelemetryStore } from "../telemetry/store.js";
import { createFailureServices } from "../failures/service.js";
import { startTailscaleWatch } from "./tailscaleWatch.js";
import type { TailscaleWatch } from "./tailscaleWatch.js";
import { createCore } from "./core.js";
import { drawAutoImage } from "./autoImage.js";
import { checkImage, createImageStore } from "./imageStore.js";
import type { ImageStore, StoredImage } from "./imageStore.js";
import type { Closer, Core } from "./core.js";
import { machineAgentFacts } from "../agents/machineAgents.js";
import { agentChecks, agentServices } from "./agentServices.js";
import { coldWiringOf, sendersGone } from "./coldMessages.js";
import { reloadHomes } from "./homes.js";
import { startHousekeeping } from "./housekeeping.js";
import { createNameOnRequest } from "./nameOnRequest.js";
import { createMachineRename, displayNameField } from "./machineRename.js";
import { createUpdater } from "../update/updater.js";
import { trustedKeysAtStart } from "../update/signingState.js";
import type { Updater } from "../update/updater.js";
import { collectMachineFacts } from "./machine.js";
import type { MachineFacts } from "./machine.js";
import { createVisibleList, forgetRevived, hiddenRootsOf } from "./visibleList.js";
import type { VisibleList } from "./visibleList.js";
import { currentWaitOf } from "./attentionDismissals.js";
import type { CoordinatorState, SessionSummary } from "../contract/schema.js";
import type { MessageOutcome } from "../feed/messageOutcome.js";
import type { ActionResult, ServiceOptions, Services } from "./types.js";

type Reads = Pick<Services, "machine" | "sessions" | "allSessions" | "hiddenSessions" | "activity" | "detail" | "recentFolders">;
type Writes = Pick<Services, "answerDialog" | "mute" | "dismissAttention" | "hide" | "registerDevice">;

/** Runs every closer, the last one added first, even when one of them throws; then throws the first failure, if there was one. */
export async function runClosers(closers: Closer[]): Promise<void> {
  const failures: unknown[] = [];
  for (const close of closers.toReversed()) {
    try {
      await close();
    } catch (error) {
      failures.push(error);
    }
  }
  const [first] = failures;
  if (first !== undefined) throw first instanceof Error ? first : new FardeskError("internal", "a closer failed with a value that is not an error");
}

/**
 * Runs `work`, then every closer (also one `work` added while it ran). When `work` fails, its error is the one that ends
 * the call: a closer that fails after it is logged, never allowed to replace it.
 */
export async function closeAfter(closers: Closer[], work: () => Promise<void>, log: Logger): Promise<void> {
  try {
    await work();
  } catch (error) {
    await runClosers(closers).catch((closeError: unknown) => { log.warn("close_after_failure", errorFields(closeError)); });
    throw error;
  }
  await runClosers(closers);
}

const refuseCoordinator = (place: Exclude<CoordinatorPlace, "here">) => (): Promise<ActionResult> =>
  Promise.reject(new FardeskError("unsupported", coordinatorRefusal(place)));

/**
 * A text message to the Coordinator's own chat after that chat ended is a prompt for the Coordinator: it resumes the
 * conversation with its tools. The list hides the coordinator folder, so the app never learns the chat ended, keeps its
 * last state ("Your turn") and sends a plain message, which an ended chat refuses. Pictures still take the plain way.
 */
export function goesToCoordinator(sessionId: string, attachmentIds: readonly string[] | undefined, coordinatorId: string | null, sessions: readonly SessionSummary[]): boolean {
  if (coordinatorId !== sessionId || (attachmentIds?.length ?? 0) > 0) return false;
  return sessions.find((session) => session.id === sessionId)?.status === "ended";
}

/** The coordinator's session and its status, also once it ended and the list hides it, so an app never shows a stopped Coordinator as "Your turn". */
export function coordinatorStateOf(sessionId: string | null, sessions: readonly SessionSummary[]): CoordinatorState {
  const status = sessionId === null ? undefined : sessions.find((session) => session.id === sessionId)?.status;
  return status === undefined ? { sessionId } : { sessionId, status };
}

/** `deviceNames`: the paired devices, which report_bug's scrubber must know (feature "bug-reports"). */
function coordinate(config: Config, { agents, store, broker }: Core, services: CoordinatorServices, deviceNames: () => string[]): Pick<Services, "coordinator" | "coordinatorState" | "message"> {
  const host = agents.host();
  const place = coordinatorPlace(config);
  if (place !== "here" || host === undefined) return { coordinator: refuseCoordinator(place === "here" ? "off" : place), coordinatorState: () => ({ sessionId: null }), message: services.message };
  const coordinator = createCoordinator({ config, owned: host, services, reports: { broker, deviceNames } });
  const ask = async (prompt: string): Promise<ActionResult> => {
    const started = await coordinator.start(prompt);
    store.refresh();
    return started;
  };
  return {
    coordinator: ask,
    coordinatorState: () => coordinatorStateOf(coordinator.current(), services.allSessions()),
    message: async (sessionId, text, attachmentIds, from): Promise<MessageOutcome> => {
      if (!goesToCoordinator(sessionId, attachmentIds, coordinator.current(), services.allSessions())) return services.message(sessionId, text, attachmentIds, from);
      await ask(text);
      return "delivered";
    },
  };
}

function reach(config: Config, { store, notifier, pushMode }: Core): Pick<Services, "searchFolders" | "notifyPhone" | "sendNote" | "noticePhone" | "pushShowsText"> {
  const searcher = createFolderSearcher({ recent: () => store.recentFolders(), roots: config.folders.scanRoots, now: Date.now });
  return {
    searchFolders: (query, limit) => searcher.search(query, limit),
    notifyPhone: async (sessionId, title, body) => notifier.ping(sessionId, title, body),
    sendNote: async (sessionId, title, body) => notifier.note(sessionId, title, body),
    noticePhone: async (notice) => notifier.notice(notice),
    pushShowsText: () => config.push.content === "full" || pushMode === "relay",
  };
}

type MachineParts = { facts: MachineFacts; visible: VisibleList; tailscale: TailscaleWatch; updater: Updater };

const homesWithoutHooksOf = (core: Core): string[] => core.agents.started.flatMap((agent) => agent.runtime.machine?.().health?.homesWithoutHooks ?? []);

const healthOf = (core: Core): MachineHealth => ({ homesWithoutHooks: homesWithoutHooksOf(core), unreadableSessions: core.store.unreadable() });

/** What `GET /v1/machine` says: the daemon's facts, what its agents report, and the live state of the services. */
function machineOf(core: Core, machine: MachineParts, sessionsCount: number): Machine {
  const { claudeVersion, homes, ghosttyAutomation, features, agents } = machineAgentFacts(core.agents.started);
  return { ...machine.facts, features: [...machine.facts.features, ...features], claudeVersion, health: healthOf(core), homes, agents, sessionsCount, ghosttyAutomation, tailscale: machine.tailscale.current(), update: machine.updater.status(), pushMode: core.pushMode, ...displayNameField(core.machineLabelStore) };
}

function reads(config: Config, core: Core, machine: MachineParts, pictures: PictureLookup): Reads {
  const { broker, store, hiddenStore } = core;
  const hiddenRoots = hiddenRootsOf(config);
  const { visible } = machine;
  return {
    machine: () => machineOf(core, machine, visible.get().length),
    sessions: () => visible.get(),
    allSessions: () => store.list(),
    hiddenSessions: (): HiddenSession[] => {
      forgetRevived(core);
      return store.list().filter((session) => hiddenStore.isHidden(session.id)).map(({ id, title, cwd, updatedAt, label }) => ({ id, title: label.name ?? title, cwd, updatedAt }));
    },
    activity(sessionId, query): ActivityPage {
      const limit = Math.min(query.limit ?? config.activityPageLimit.default, config.activityPageLimit.max);
      const page = pagedFeed(store, broker, sessionId, query.before === undefined ? { limit } : { before: query.before, limit });
      return { ...page, items: page.items.map((activity) => withPictures(activity, sessionId, pictures)) };
    },
    detail: createSessionDetail(store, config.detail),
    // The coordinator's own folder and temp folders are no place to start a session: never offered.
    recentFolders: () => ({ folders: store.recentFolders().folders.filter((folder) => !hiddenRoots.some((root) => isInsideOrEqual(folder.path, root))) }),
  };
}

/** A chat made from another one joins its family (#242) and is shown with it at once when it is listed already. */
function derivedInto({ families, store }: Core): (childId: string, parentId: string) => void {
  return (childId, parentId) => {
    families.derived(childId, parentId);
    store.changed(childId);
  };
}

/** An emoji pair replaces the photo in the label (#319): its file goes with it. */
function labelWithPicture({ store, labelStore }: Core, imageStore: ImageStore): Pick<Services, "label"> {
  return {
    label(sessionId, request): void {
      store.get(sessionId);
      const before = labelStore.get(sessionId).image;
      const after = labelStore.patch(sessionId, request).image;
      if (before !== null && after === null) imageStore.clear(sessionId);
      store.recompute(sessionId);
    },
  };
}

function images(config: Config, core: Core): Pick<Services, "setSessionImage" | "clearSessionImage" | "readSessionImage" | "label"> {
  const { store, labelStore, families } = core;
  const imageStore = createImageStore(config.stateDir);
  return {
    // The writer's right is checked before any file changes; the label names the new picture only once its bytes are in
    // place, and the old file of the other type goes last: a failed write leaves the old hash and the old bytes (#318).
    setSessionImage(sessionId, { mediaType, bytes, by }): string {
      store.get(sessionId);
      const type = checkImage(mediaType, bytes);
      labelStore.checkImageWrite(sessionId, by);
      const hash = imageStore.save(sessionId, type, bytes);
      labelStore.setImage(sessionId, hash, by);
      imageStore.dropOthers(sessionId, type);
      store.recompute(sessionId);
      return hash;
    },
    ...labelWithPicture(core, imageStore),
    clearSessionImage(sessionId, by): void {
      store.get(sessionId);
      labelStore.setImage(sessionId, null, by);
      imageStore.clear(sessionId);
      store.recompute(sessionId);
    },
    readSessionImage(sessionId): StoredImage {
      store.get(sessionId);
      const hasOwn = labelStore.get(sessionId).image !== null;
      return hasOwn || !config.sessions.autoImages ? imageStore.read(sessionId) : drawAutoImage(sessionId, families.familyOf(sessionId));
    },
  };
}

function intake(config: Config, { store, pauseStore }: Core, attachments: AttachmentStore): Pick<Services, "saveAttachment" | "readAttachment" | "reportTelemetry" | "telemetry" | "notificationState" | "pauseNotifications"> {
  const telemetry = createTelemetryStore({ dir: config.stateDir });
  return {
    saveAttachment: (sessionId, upload) => attachments.save({ sessionId, cwd: store.get(sessionId).summary.cwd, ...upload }),
    readAttachment: (sessionId, path): ReturnType<AttachmentStore["readByPath"]> => {
      store.get(sessionId);
      return attachments.readByPath(sessionId, path);
    },
    reportTelemetry: (reports) => telemetry.append(reports),
    telemetry: (query) => telemetry.list(query),
    notificationState: () => ({ pausedUntil: pauseStore.pausedUntil() }),
    pauseNotifications: (minutes) => ({ pausedUntil: pauseStore.pause(minutes) }),
  };
}

/** Tells every open stream the whole list as it is now: a removal is the one change a session event cannot carry. */
function announceListOf(core: Core, read: Pick<Reads, "machine" | "sessions">): () => void {
  return (): void => {
    core.bus.publish({ type: "hello", machine: read.machine(), sessions: read.sessions() });
  };
}

function writes({ store, devices, muteStore, hiddenStore, broker, dismissals }: Core, visible: VisibleList, announceList: () => void): Writes {
  return {
    answerDialog: (sessionId, requestId, answer): Promise<void> => { broker.answerDialog(sessionId, requestId, answer); return Promise.resolve(); },
    mute(sessionId, muted): void {
      store.get(sessionId);
      muteStore.set(sessionId, muted);
      store.recompute(sessionId);
    },
    dismissAttention(sessionId, attentionId): void {
      dismissals.dismiss(sessionId, currentWaitOf(store.get(sessionId).summary, attentionId));
      store.recompute(sessionId);
    },
    hide(sessionId, hidden): void {
      if (hidden && store.get(sessionId).summary.status !== "ended") throw new FardeskError("conflict", `session ${sessionId} is not stopped: only a stopped session can be removed from the list`);
      if (!hidden) store.get(sessionId);
      hiddenStore.set(sessionId, hidden);
      visible.invalidate();
      announceList();
    },
    registerDevice: (request, deviceId): void => {
      devices.upsert(request, deviceId);
    },
  };
}

function updates(updater: Updater): Pick<Services, "updatePackage" | "updateSignature" | "verifyUpdatePackage" | "startUpdate"> {
  return {
    updatePackage: () => updater.readPackage(),
    updateSignature: () => updater.readSignature(),
    verifyUpdatePackage: (bytes, signature) => updater.verifyPackage(bytes, signature),
    startUpdate: async (bytes, sha256, request) => updater.start(bytes, sha256, request),
  };
}

const tailscaleCommandsOf = (options: ServiceOptions): string[] => options.tailscaleCommands ?? tailscaleCommandsFor(process.platform, existsSync(MAC_APP_CLI));

type AuthParts = { config: Config; options: ServiceOptions; core: Core; machine: () => Machine; run: RunCommand; log: Logger; audit: AuditLog };

function authFor({ config, options, core, machine, run, log, audit }: AuthParts): AuthService {
  return createAuthService({
    config,
    configPath: options.configPath,
    registry: createDeviceRegistry({ path: join(config.stateDir, REGISTRY_FILE), now: () => new Date() }),
    pushDevices: core.devices,
    relay: core.relay,
    apns: core.apns,
    machine,
    run,
    tailscaleCommands: tailscaleCommandsOf(options),
    whoisCacheMs: options.whoisCacheMs,
    log,
    audit,
    now: () => Date.now(),
  });
}

/** The machine's facts; a test may name the version it wants reported. */
function factsFor(config: Config, options: ServiceOptions): ReturnType<typeof collectMachineFacts> {
  const collected = collectMachineFacts(config);
  return { ...collected, version: options.version ?? collected.version };
}

/** New homes can bring new sessions: the built list is dropped with the reload. */
function reloadVisibleHomes({ config, options, core, visible }: { config: Config; options: ServiceOptions; core: Core; visible: VisibleList }): { homes: string[] } {
  visible.invalidate();
  return reloadHomes(config, options.configPath, core.store);
}

export async function createServices(config: Config, options: ServiceOptions): Promise<Services> {
  const log = options.log ?? createLogger(stderrSink, () => new Date());
  const run: RunCommand = options.run ?? runCommand;
  const closers: Closer[] = [];
  try {
    const facts = factsFor(config, options);
    const core = await createCore(config, options, log, closers);
    const visible = createVisibleList(config, core, closers);
    const attachments = createAttachmentStore({ stateDir: config.stateDir, log });
    const tailscale = startTailscaleWatch({ commands: tailscaleCommandsOf(options), run, log, pollMs: options.tailscalePollMs });
    closers.push(() => { tailscale.close(); });
    const updater = createUpdater({ stateDir: config.stateDir, machineName: config.name, ownVersion: facts.version, trustedKeys: trustedKeysAtStart(config.update.trustedKeys, log, options.publisherKeys), ...options.update });
    const read = reads(config, core, { facts, visible, tailscale, updater }, attachments.picture);
    const ask = core.agents.ask();
    closers.push(startHousekeeping({ config, core, sessions: read.sessions, log, ask }));
    const audit = createAuditLog({ stateDir: config.stateDir });
    const auth = authFor({ config, options, core, machine: read.machine, run, log, audit });
    const announce = announceListOf(core, read);
    core.store.onVanished(announce);
    const failures = createFailureServices({ stateDir: config.stateDir, machine: read.machine, log });
    // A device revoked or signed out here, or on the hub (its forget call), takes its held messages with it (L-6).
    const gone = sendersGone();
    auth.onRetired((retired) => { gone.tell(retired.map((device) => device.id)); });
    const cold = { ...coldWiringOf(config, core.store, log, (close) => { closers.push(close); }), onSendersGone: (forget: (deviceIds: readonly string[]) => void): void => { gone.listen(forget); } };
    const base = core.agents.gate({ ...read, ...failures, ...agentServices(core.agents, core.broker, attachments, { cold, log, derived: derivedInto(core) }), ...agentChecks(core.agents, () => healthOf(core)), ...intake(config, core, attachments), ...images(config, core), ...reach(config, core), ...writes(core, visible, announce), ...updates(updater), ...pushRelayServices(core, gone), renameMachine: createMachineRename({ config, store: core.machineLabelStore, read: read.machine, announce }), generateName: createNameOnRequest({ core, log, ask }), reloadHomes: (): { homes: string[] } => reloadVisibleHomes({ config, options, core, visible }) });
    return { bus: picturesBus(core.bus, attachments.picture), auth, audit, ...base, ...coordinate(config, core, base, () => auth.devices("").devices.map((device) => device.name)), close: async (): Promise<void> => runClosers(closers) };
  } catch (error) {
    // The start-up error is the one to report: a closer that fails on the way out is logged, never allowed to replace it.
    await runClosers(closers).catch((closeError: unknown) => { log.warn("close_after_failed_start", { error: String(closeError) }); });
    throw error;
  }
}
