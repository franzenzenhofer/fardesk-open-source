// The Claude Code runtime (PLAN-AGENT-ADAPTERS, AA-8): everything the daemon does with Claude Code sits behind this one
// factory: the hook receiver, the runner of the chats Fardesk starts itself, the terminals (tmux, Ghostty), the answers
// typed into a dialog at the computer, the actions of the app and the facts about this machine's Claude homes.
import { join } from "node:path";
import { FardeskError } from "../../core/errors.js";
import { isAutomationCwd } from "./sessions/automation.js";
import { mayBypass } from "./service/mayBypass.js";
import { homeNames, homePaths } from "../../config/claudeHomes.js";
import type { NewSessionRequest } from "../../contract/schema.js";
import type { AgentActions, AgentHost, AgentHostRuntime, AgentMachineInfo, AgentRuntime, StartOutcome } from "../types.js";
import type { OwnedRunner } from "./owned/types.js";
import { programs } from "../program.js";
import { claudeProgram } from "./program.js";
import { canOpenTerminal } from "./foreign/openTerminal.js";
import { consentHint, createGhostty } from "./foreign/ghostty.js";
import type { Ghostty } from "./foreign/ghostty.js";
import { createHookReceiver } from "./hooks/receiver.js";
import { homesWithoutHooks, repairHooks } from "./hooks/state.js";
import { HOOK_SOCKET_FILE } from "./hooks/socket.js";
import { createClaudeSessionSource } from "./sessions/claudeSource.js";
import { createClaudeProcessCheck } from "./sessions/processFit.js";
import { createActions, sendOwned } from "./service/actions.js";
import { watchClaudeVersion } from "./service/claudeVersion.js";
import { createHookHandler } from "./service/hooks.js";
import { createModelAsk } from "./service/modelAsk.js";
import type { ModelAsk } from "./service/modelAsk.js";
import { unlessOwned } from "./owned/unlessOwned.js";
import { ownedLookups } from "./service/ownedLookups.js";
import { createPlacementCache } from "./service/placements.js";
import { createTerminalAnswers, watchHandOffs } from "./service/terminalAnswer.js";
import { createTerminalOpen, OPEN_TERMINAL_FEATURE } from "./service/terminalOpen.js";
import { newChatId, waitUntilListed } from "./service/newChat.js";
import type { TerminalOpen } from "./service/terminalOpen.js";
import type { TerminalDeps } from "./service/terminal.js";
import { createStartingChats } from "./service/startingChats.js";
import type { StartingChats } from "./service/startingChats.js";
import { createTypableTrigger, createTypableWatch } from "./service/typable.js";
import type { TypableWatch } from "./service/typable.js";

const OWNED_NOT_LISTED = "Claude did not start on the computer: the new chat never registered";
/** The store hides chats in the system temp folder (automation), so such a chat could never be listed: refuse it before anything starts. */
export const TEMP_FOLDER_REFUSAL = "Chats in the system's temporary folder are not listed. Pick another folder.";
const GHOSTTY_CACHE_MS = 3000;
const GHOSTTY_TIMEOUT_MS = 15_000;

/** The actions of the app, built from the runner, the terminals and the pieces that deliver a message. */
/** Why a new chat cannot get its terminal tab right now; null when it can. Never asks osascript: status and `ps` only. */
async function tabBlocker(ghostty: Ghostty, machineName: string, isRunning: () => Promise<boolean>): Promise<string | null> {
  const automation = ghostty.status();
  if (automation !== "ok") {
    const why = automation === "denied" ? "was refused" : "is not allowed yet";
    return `Ghostty control ${why} on ${machineName} (${consentHint(machineName)})`;
  }
  const running = await isRunning().catch(() => true);
  return running ? null : `Ghostty is not running on ${machineName}`;
}

/**
 * Asks Ghostty once when the daemon is ready, detached (#157): a daemon starts after every install and update, so the
 * macOS consent dialog appears then, while someone is at the computer, and not later behind a New Session.
 */
function probeAtStart(ghostty: Ghostty, log: AgentHost["log"]): void {
  ghostty.probe().then(
    (automation) => { log.info("ghostty_probe_at_start", { automation }); },
    (error: unknown) => { log.warn("ghostty_probe_at_start_failed", { error: (error as Error).message }); },
  );
}

type ActionParts = { owned: OwnedRunner; terminal: TerminalOpen; messaging: ReturnType<typeof createActions>; host: AgentHost; ghostty: Ghostty };

/**
 * The request for the chat this daemon runs when the terminal tab did not confirm. The tab's osascript may still
 * complete later and then runs `claude --session-id <id>` itself, so the fallback must not use that id: two claude
 * processes on one id would double the first prompt. A fresh id is picked instead, and the start outcome returns it.
 */
export function fallbackRequest(request: NewSessionRequest): NewSessionRequest {
  const withoutId = Object.fromEntries(Object.entries(request).filter(([key]) => key !== "sessionId")) as NewSessionRequest;
  return { ...withoutId, terminal: false };
}

/**
 * New Session never fails because of Ghostty (#157): without confirmed control (unknown, pending, denied) or without a
 * running Ghostty, the chat starts as one this daemon runs itself, as before 4.9, and the phone is told why.
 */
async function startVisible(parts: ActionParts, request: NewSessionRequest, startOwned: (request: NewSessionRequest) => Promise<string>): Promise<string | StartOutcome> {
  const machineName = parts.host.config.name;
  const isRunning = parts.host.options.terminal?.running ?? ((): Promise<boolean> => parts.ghostty.running());
  let blocker = await tabBlocker(parts.ghostty, machineName, isRunning);
  if (blocker === null) {
    try {
      return (await parts.terminal.startSession(request)).sessionId;
    } catch (error) {
      if (parts.ghostty.status() === "ok") throw error;
      blocker = await tabBlocker(parts.ghostty, machineName, isRunning);
    }
  }
  parts.host.log.warn("terminal_start_fell_back", { reason: blocker });
  const sessionId = await startOwned(fallbackRequest(request));
  return { sessionId, notice: `Started without a terminal tab: ${blocker ?? "Ghostty did not open it"}. The chat runs on ${machineName} and answers here.` };
}

/**
 * A chat Fardesk runs answers once the list shows it (feature "start-empty"): the app opens it at once and finds it
 * there. One that never shows up is ended again: it must not stay behind as a hidden, idle process (#224).
 */
async function startOwnedChat({ owned, host }: Pick<ActionParts, "owned" | "host">, request: NewSessionRequest): Promise<string> {
  const sessionId = await owned.start({ ...request, sessionId: newChatId(host.sessions, request) });
  try {
    await waitUntilListed(sessionId, { sessions: host.sessions, alive: () => owned.isOwned(sessionId), ...host.options.terminal?.listedWait }, OWNED_NOT_LISTED);
  } catch (error) {
    if (owned.isOwned(sessionId)) await owned.stop(sessionId).catch((stopError: unknown) => { host.log.warn("owned_start_not_ended", { sessionId, error: String(stopError) }); });
    throw error;
  }
  return sessionId;
}

function actionsOf(parts: ActionParts): AgentActions {
  const { owned, terminal, messaging, host } = parts;
  const afterOwning = async (pending: Promise<string>): Promise<string> => {
    const sessionId = await pending;
    host.sessions.refresh();
    return sessionId;
  };
  const startOwned = async (request: NewSessionRequest): Promise<string> => startOwnedChat(parts, request);
  return {
    start: async (request): Promise<string | StartOutcome> => {
      if (isAutomationCwd(request.cwd)) throw new FardeskError("invalid_request", TEMP_FOLDER_REFUSAL);
      return request.terminal === true ? startVisible(parts, request, startOwned) : startOwned(request);
    },
    message: messaging.message,
    interrupt: messaging.stop,
    end: messaging.kill,
    resume: async (sessionId) => afterOwning(owned.resume(sessionId)),
    takeover: async (sessionId) => afterOwning(owned.takeover(sessionId)),
    fork: async (sessionId) => afterOwning(owned.fork(sessionId)),
    openInTerminal: async (sessionId) => (await terminal.openSession(sessionId)).sessionId,
    clear: messaging.clear,
    compact: messaging.compact,
    setModel: messaging.setModel,
  };
}

/** The model call for names: the test's own, else one through the first Claude home's login (none: no login to ask with). */
function askOf(host: AgentHost): ModelAsk | null {
  if (host.options.modelAsk !== undefined) return host.options.modelAsk;
  const [home] = homePaths(host.config.claudeHomes);
  const finder = host.options.programs === undefined ? {} : { programs: host.options.programs };
  return home === undefined ? null : createModelAsk({ claudeBinary: host.config.claudeBinary, claudeHome: home, model: host.config.coordinator.nameChatsModel, log: host.log, ...finder });
}

function ghosttyOf({ config, log, run }: AgentHost): Ghostty {
  return createGhostty({ stateDir: config.stateDir, osascriptBinary: config.osascriptBinary, run, log, cacheMs: GHOSTTY_CACHE_MS, timeoutMs: GHOSTTY_TIMEOUT_MS, now: Date.now, machineName: config.name });
}

type Wiring = { typablePids: Set<number>; shellChildren: Map<number, number>; owned: OwnedRunner; starting: StartingChats };

/** What the Claude source is told on top of the core's: which chats Fardesk runs, which terminals can be typed into. */
function sourceOf(host: AgentHost, { typablePids, shellChildren, owned, starting }: Wiring): ReturnType<typeof createClaudeSessionSource> {
  const { source } = host;
  return createClaudeSessionSource({
    ...source,
    isOwned: (id) => owned.isOwned(id),
    isBusy: (id) => owned.isBusy(id),
    isTypable: (pid) => typablePids.has(pid),
    shellChildren: (pid) => shellChildren.get(pid) ?? null,
    onLeftWaiting: unlessOwned(owned, source.onLeftWaiting),
    onToolFinished: unlessOwned(owned, source.onToolFinished),
    // A plan answer Claude Code did not take: the plan waits at the computer again, and the phone hears it once (#204).
    onAnswerUnconfirmed: unlessOwned(owned, (id) => {
      for (const activity of host.requests.reopenUnconfirmed(id)) host.notifier.handOff(id, activity);
    }),
  }, host.emit, { isGenuineProcess: host.options.isGenuineProcess ?? createClaudeProcessCheck(), startingChats: () => starting.list() });
}

/** Why Claude Code cannot start here ("Claude Code was not found on this computer"); nothing when it is found. Asked at every report: it can be installed or moved while the daemon runs. */
function missingOf(host: AgentHost): Pick<AgentMachineInfo, "missing"> {
  const missing = (host.options.programs ?? programs).missing(claudeProgram(host.config.claudeBinary));
  return missing === null ? {} : { missing };
}

function machineOf(host: AgentHost, version: () => string | null, ghostty: Ghostty, canOpen: boolean): () => AgentMachineInfo {
  const { config } = host;
  return () => ({
    version: version(),
    homes: homeNames(config.claudeHomes),
    health: { homesWithoutHooks: homesWithoutHooks(config) },
    features: canOpen ? [OPEN_TERMINAL_FEATURE] : [],
    ghosttyAutomation: ghostty.status(),
    ...missingOf(host),
  });
}

function hostRuntimeOf(owned: Wiring["owned"], ask: ModelAsk | null): AgentHostRuntime {
  return {
    start: async (request, extras) => owned.start(request, extras),
    send: (sessionId, text, attached): void => { sendOwned(owned, sessionId, text, attached); },
    isOwned: (sessionId) => owned.isOwned(sessionId),
    isBusy: (sessionId) => owned.isBusy(sessionId),
    stop: async (sessionId) => owned.stop(sessionId),
    ask,
  };
}

type Parts = Wiring & {
  ghostty: Ghostty;
  terminalDeps: TerminalDeps;
  placements: ReturnType<typeof createPlacementCache>;
  typable: ReturnType<typeof createTypableTrigger>;
  answers: ReturnType<typeof createTerminalAnswers>;
  terminal: TerminalOpen;
  receiver: Awaited<ReturnType<typeof createHookReceiver>>;
};

async function partsOf(host: AgentHost): Promise<Parts> {
  const { config, log, run, runWithInput, requests: broker, options } = host;
  const owned = options.createOwned({ config, broker, log, ...ownedLookups(host.sessions) });
  const ghostty = ghosttyOf(host);
  const placements = createPlacementCache(Date.now);
  const typable = createTypableTrigger();
  const answers = createTerminalAnswers({ config, store: host.sessions, owned, run, runWithInput, ghostty, log, placements }, broker);
  const terminal = createTerminalOpen({ config, core: { store: host.sessions, owned }, ghostty, log, available: options.terminal?.available, listedWait: options.terminal?.listedWait });
  const onEvent = createHookHandler({ broker, owned, store: host.sessions, typable, notifier: host.notifier, log, mayBypass: async (sessionId) => mayBypass({ pidOf: (id) => host.sessions.find(id)?.process?.pid ?? null, run, log }, sessionId) });
  // The one step that can fail for a reason outside the config (a state folder whose socket path is too long): release the runner first.
  const receiver = await createHookReceiver({ socketPath: join(config.stateDir, HOOK_SOCKET_FILE), onEvent, log }).catch(async (error: unknown) => {
    await owned.close();
    throw error;
  });
  const terminalDeps = { tmuxBinary: config.tmuxBinary, run, runWithInput, ghostty, log };
  return { owned, typablePids: new Set<number>(), shellChildren: new Map<number, number>(), starting: createStartingChats(terminalDeps, config.claudeHomes), ghostty, terminalDeps, placements, typable, answers, terminal, receiver };
}

/** The typable watch needs the sessions, so it starts once the store lists them (ready); close stops it with the rest. */
function watchOf(host: AgentHost, parts: Parts, canOpen: boolean): { ready(): void; close(): void } {
  let watch: TypableWatch | null = null;
  return {
    ready(): void {
      watch = createTypableWatch({ deps: parts.terminalDeps, store: host.sessions, typable: parts.typablePids, shellChildren: parts.shellChildren, placements: parts.placements, starting: parts.starting, intervalMs: host.config.intervals.typablePollMs, now: Date.now });
      parts.typable.attach(watch);
      watch.refresh().catch((error: unknown) => { host.log.warn("typable_refresh_failed", { error: (error as Error).message }); });
      if (canOpen) probeAtStart(parts.ghostty, host.log);
    },
    close(): void { watch?.close(); },
  };
}

export async function createClaudeRuntime(host: AgentHost): Promise<AgentRuntime> {
  const { config, log, run, options } = host;
  const parts = await partsOf(host), { owned } = parts;
  const stopHandOffs = watchHandOffs({ bus: host.events, broker: host.requests }, parts.answers, log);
  const version = watchClaudeVersion(config, run, log);
  const canOpen = (options.terminal?.available ?? canOpenTerminal)(), watch = watchOf(host, parts, canOpen);
  const deps = { config, store: host.sessions, owned, run, runWithInput: host.runWithInput, ghostty: parts.ghostty, log, placements: parts.placements, ...(host.options.isGenuineProcess === undefined ? {} : { isGenuine: host.options.isGenuineProcess }) };
  const messaging = createActions(deps);
  return {
    source: sourceOf(host, parts),
    actions: actionsOf({ owned, terminal: parts.terminal, messaging, host, ghostty: parts.ghostty }),
    answers: parts.answers,
    host: hostRuntimeOf(owned, askOf(host)),
    machine: machineOf(host, () => version.current(), parts.ghostty, canOpen),
    repair: () => repairHooks(config, new Date()),
    probeTerminal: async () => parts.ghostty.probe(),
    ready: (): void => { watch.ready(); },
    // The server must answer while owned sessions come back: one `claude --resume` can take minutes, and on
    // 2026-11-16 that kept a Mac daemon unreachable. A failed restore (e.g. a corrupt state file) is
    // logged as an error; each session that cannot resume is dropped and logged by the runner itself.
    restore: () => owned.restore().then(
      () => { host.sessions.refresh(); },
      (error: unknown) => { log.error("owned_restore_failed", { error: error instanceof Error ? error.message : String(error) }); },
    ),
    async close(): Promise<void> {
      watch.close(); messaging.close();
      version.close();
      stopHandOffs();
      await parts.receiver.close();
      await owned.close();
    },
  };
}
