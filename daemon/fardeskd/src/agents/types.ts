// The one interface between the core and a coding agent (PLAN-AGENT-ADAPTERS). The core, the coordinator and the app
// never name a concrete agent: they work on this model and on the capabilities an agent declares.
import type { z } from "zod";
import type { StoredAttachment } from "../attachments/store.js";
import type { Activity, ActivityDetail, ClosedTarget, GhosttyAutomation, NewSessionRequest, PermissionDecision, PermissionMode, ScreenDialogResult, SessionSummary } from "../contract/schema.js";
import type { RunCommand, RunWithInput, SpawnOwned } from "../config/bind.js";
import type { Config } from "../config/config.js";
import type { CommandContext, UninstallItem, UninstallScope } from "../cli/types.js";
import type { Bus } from "../core/bus.js";
import type { Logger } from "../core/log.js";
import type { MessageOutcome } from "../feed/messageOutcome.js";
import type { AnswerDetails, Broker } from "../permissions/broker.js";
import type { Notifier } from "../push/notifier.js";
import type { SessionStore } from "../sessions/store.js";
import type { StoreDeps } from "../sessions/storeDeps.js";
import type { ModelAsk } from "./claude/service/modelAsk.js";
import type { OwnedRunner, SessionExtras } from "./claude/owned/types.js";
import type { LiveProcess } from "./claude/sessions/claudeRegistry.js";
import type { ProgramFinder } from "./program.js";

export type { ModelAsk, OwnedRunner, SessionExtras };

export const CAPABILITIES = [
  "list", "read", "detail", "live", "message", "attach", "interrupt", "end", "approve", "answer", "question-chat",
  "dialog", "start", "resume", "takeover", "fork", "open-terminal", "clear", "compact", "name", "model",
] as const;
export type Capability = (typeof CAPABILITIES)[number];

/** Data the app and the coordinator see: no code on the app side needs to know the agent. */
export type AgentDescriptor = {
  /** "claude", "codex", "pi": the wire value of `SessionSummary.agent`. */
  id: string;
  /** "Claude", "Codex", "Pi". */
  displayName: string;
  /** The most this agent can ever do on this machine: the hard gate. */
  capabilities: readonly Capability[];
  /** "claude --resume {id}", "codex resume {id}". */
  resumeCommand?: string;
  /** SF Symbol hint for an agent the app has no avatar asset for. */
  symbol?: string;
  /** The refusal for an action the agent cannot do, kept word for word. */
  readOnlyMessage: string;
};

/** What a source knows about one session: the summary without the overlays the core owns. */
export type SessionFacts = Omit<SessionSummary, "agent" | "label" | "muted" | "autoColor" | "capabilities" | "family" | "attentionDismissed"> & {
  /** A subset of `descriptor.capabilities` that applies right now (UI hint). */
  capabilities: readonly Capability[];
};

/** What a source keeps for its own actions about one session; the store hands it out as part of the record. A source without such facts leaves it out. */
export type SourceRecord = {
  transcriptPath: string | null;
  process: LiveProcess | null;
  permissionMode: string | null;
  /** The agent's home folder (path) the session was found in. */
  home: string | null;
};

/** Read side, required for every adapter. */
export type SessionSource = {
  /** `full`: something just happened (a session started or ended, an action ran), so look at everything. Must not throw for one bad home. */
  refresh(full: boolean): void;
  list(): readonly SessionFacts[];
  find(sessionId: string): SessionFacts | undefined;
  activities(sessionId: string): readonly Activity[];
  detail?(sessionId: string, activityId: string, limits: { maxOutputLines: number; maxDiffLines: number }): ActivityDetail;
  unreadable(): number;
  close(): void;
  /** Every session that exists, also one that cannot be read into facts yet (default: the listed ones): their automatic colours are kept. */
  present?(): readonly string[];
  /** Builds the facts of this session again now (what they depend on changed: a request, a terminal). */
  recompute?(sessionId: string): void;
  /** The agent's own facts about a session (its transcript file, its process, its home). */
  record?(sessionId: string): SourceRecord | undefined;
  /** The raw rows of a session that `detail` is built from. */
  lines?(sessionId: string): readonly unknown[];
  /** Runs after the core has published what `refresh` found (what must follow the session events, never precede them). */
  afterPublish?(): void;
};

/** What the session store multiplexes over: one source per running agent, under the agent's id. */
export type AgentSource = { agent: string; source: SessionSource };

/** What a source tells the core: a session changed between two refreshes (a transcript grew), publish it. */
export type SourceEvents = { changed(sessionId: string): void };

/**
 * Write side: a method present = the agent implements it (the registry test keeps methods and capabilities in step).
 * approve / answer / question-chat / dialog have no method: the core broker answers them; the adapter registers
 * requests through `host.requests` and turns the broker's answer into its agent's reply format.
 */
/** A start that went differently than asked: the session id plus what the phone should be told. */
export type StartOutcome = { sessionId: string; notice: string };

/** What became of a message answered "queued": delivered = the transcript shows it; lost = it never arrived (the reason says why); forgotten = the watch gave up without knowing. */
export type MessageFate = "delivered" | "lost" | "forgotten";
/** Told once, later, what became of a queued message (#446). */
export type MessageSettle = (fate: MessageFate, reason: string) => void;

export type AgentActions = Partial<{
  start(request: NewSessionRequest): Promise<string | StartOutcome>;
  /** `settle`: called once when a message answered "queued" turns out delivered or lost (#446); never for any other outcome. */
  message(sessionId: string, text: string, attachments: readonly StoredAttachment[], settle?: MessageSettle): Promise<MessageOutcome>;
  interrupt(sessionId: string): Promise<void>;
  end(sessionId: string, closeTab: boolean): Promise<ClosedTarget>;
  resume(sessionId: string): Promise<string>;
  takeover(sessionId: string): Promise<string>;
  fork(sessionId: string): Promise<string>;
  openInTerminal(sessionId: string): Promise<string>;
  clear(sessionId: string): Promise<string>;
  compact(sessionId: string): Promise<void>;
  /** null: the default model. */
  setModel(sessionId: string, model: string | null): Promise<void>;
}>;

/** What a caller of `createServices` may hand the agents of a machine: a test injects its own runner, model call or terminal. */
export type OwnedContext = {
  config: Config;
  broker: Broker;
  log: Logger;
  findCwd: (sessionId: string) => string;
  findHome: (sessionId: string) => string;
  findMode: (sessionId: string) => PermissionMode | null;
};
export type OwnedFactory = (context: OwnedContext) => OwnedRunner;

export type AgentOptions = {
  /** The runner of the sessions Fardesk starts itself (default: the real one). */
  createOwned: OwnedFactory;
  /** The model call of the housekeeping (the chat names); a test hands in its own. */
  modelAsk?: ModelAsk;
  /** Opening a chat in a visible terminal; a test hands in its own answer. */
  /** `available`: whether a terminal tab can be opened at all; `running`: whether Ghostty runs now (default: from `ps`);
   * `listedWait`: how long a new chat is looked for in the list (a test shortens it). */
  terminal?: { available?: () => boolean; running?: () => Promise<boolean>; listedWait?: { waitMs?: number; pollMs?: number } };
  /** Whether the live process a registry file names is the session that wrote it (default: asked from `ps`); a test hands in its own. */
  isGenuineProcess?: (process: { pid: number; startedAt: number }) => boolean;
  /** The lookup of the agents' programs (default: the daemon's own, agents/program.ts); a test hands in its own. */
  programs?: ProgramFinder;
};

/** The part of the core's session store an agent uses from its actions: look sessions up, ask for a fresh read, rebuild one. */
export type AgentSessions = Pick<SessionStore, "find" | "get" | "list" | "recompute" | "refresh" | "poll">;

/** Everything the core hands an adapter. Adapters never import core modules beyond these types. */
export type AgentHost = {
  /** The daemon's config: an adapter reads its own section (`agents.<id>`, or the legacy keys it maps) and nothing else. */
  config: Config;
  log: Logger;
  now(): number;
  run: RunCommand;
  runWithInput: RunWithInput;
  /** Starts a process that lives as long as a chat Fardesk runs itself and is spoken to over stdin/stdout (the only way for an agent to start one: every other command has a deadline). */
  spawn: SpawnOwned;
  /** The core broker: what the phone is asked and what it answered. */
  requests: Broker;
  emit: { activity: (sessionId: string, activity: Activity) => void; changed: (sessionId: string) => void };
  /** What happens in the core (a request was handed to the computer): an adapter may listen. */
  events: Pick<Bus, "subscribe">;
  /** What the session store hands every source it multiplexes (homes, limits, clocks, the pending lookups). */
  source: StoreDeps & Required<Pick<StoreDeps, "onToolFinished">>;
  /** The core's session store: it exists a moment after the runtimes, so an adapter uses it from its actions, never while it starts. */
  sessions: AgentSessions;
  /** The pushes an agent's own events cause (a chat is done, a request was handed to the computer). Same lateness as `sessions`. */
  notifier: Pick<Notifier, "done" | "handOff">;
  options: AgentOptions;
};

export type AgentMachineInfo = {
  version: string | null;
  homes: readonly string[];
  health?: { homesWithoutHooks: string[] };
  /** Feature names this agent adds to `Machine.features`. */
  features?: readonly string[];
  /** Whether the daemon may drive this agent's terminals (macOS Automation consent). */
  ghosttyAutomation?: GhosttyAutomation;
  /** Why the agent's program cannot be started here ("Claude Code was not found on this computer"); absent: nothing is missing.
   * The machine then lists the agent without the capabilities that start its program (`Machine.agents[].unavailable`). */
  missing?: string;
};

/** What an agent does with the answer the phone gave to a request: typed into its dialog at the computer, else through the broker. */
export type AgentAnswers = {
  decide(sessionId: string, requestId: string, decision: PermissionDecision, message?: string): Promise<void>;
  answer(sessionId: string, requestId: string, option: string, details?: AnswerDetails): Promise<void>;
  chat(sessionId: string, requestId: string, message?: string): Promise<void>;
  /** Feature "screen-dialogs" (#255): the dialog no request describes, read from the chat's terminal. Absent: the agent cannot. */
  screenDialog?(sessionId: string): Promise<ScreenDialogResult>;
  /** Types a numbered choice of that dialog, only after a fresh read shows the very same dialog. */
  answerScreenDialog?(sessionId: string, id: string, digit: string): Promise<void>;
};

/** Can run a Fardesk-owned session with in-process MCP tools: the coordinator and the housekeeping (names) run on it. */
export type AgentHostRuntime = {
  start(request: NewSessionRequest, extras?: SessionExtras): Promise<string>;
  send(sessionId: string, text: string, attached: readonly StoredAttachment[]): void;
  isOwned(sessionId: string): boolean;
  /** It has a message it has not finished answering. Known at once; the session list shows it one look later. */
  isBusy(sessionId: string): boolean;
  stop(sessionId: string): Promise<void>;
  /** One small model call through the agent's own login; absent: the agent has no login to ask with here. */
  ask: ModelAsk | null;
};

export type AgentRuntime = {
  source: SessionSource;
  actions: AgentActions;
  /** What this agent can do on this machine as configured: a subset of `descriptor.capabilities` (e.g. pi without its
   * rpc mode cannot start or message). Absent: the descriptor's. The gate and `Machine.agents` use this one. */
  capabilities?: readonly Capability[];
  /** The refusal for an action a chat of this agent cannot do on this machine, when it differs from the descriptor's (Codex that Fardesk can run still says why one chat is held). Absent: the descriptor's. */
  readOnlyMessage?: string;
  machine?(): AgentMachineInfo;
  /** E.g. Claude hooks repair; merged into `POST /v1/machine/hooks/repair`. */
  repair?(): string[];
  /** Only Claude today. */
  host?: AgentHostRuntime;
  answers?: AgentAnswers;
  /** Lists the terminals once so the OS asks for its consent; answers the resulting status. */
  probeTerminal?(): Promise<GhosttyAutomation>;
  /** Called once the session store lists the sessions: starts what needs them (a watch over the terminals). */
  ready?(): void;
  /** Resumes what ran before a restart; never blocks the server. */
  restore?(): Promise<void>;
  close(): Promise<void>;
};

/** One fact of `fardeskd status`: its line, whether it is as it should be, and what to do when it is not. */
export type StatusItem = { area: string; line: string; ok: boolean; fix: string | null };

/** The `fardeskd` commands that belong to one agent, and what `status` says about it. */
export type AgentCli = {
  commands: Record<string, (context: CommandContext) => number | Promise<number>>;
  /** The usage lines of those commands, as in `fardeskd --help`. */
  usage: readonly string[];
  /** What this agent adds to `fardeskd status`. */
  status?(context: CommandContext, config: Config): Promise<StatusItem[]>;
  /** `fardeskd uninstall`: what this agent changed outside Fardesk's own folders (hooks, settings), found and undone. */
  uninstall?(scope: UninstallScope): UninstallItem[];
};

export type AgentAdapter = {
  descriptor: AgentDescriptor;
  /** The environment variable in which this agent names the running chat to every command it starts. */
  sessionVariable: string;
  /** The skills folders this agent reads on this computer, of the homes that exist; `config` null: it cannot be read (uninstall). */
  skillFolders(config: Config | null, home: string): string[];
  /** Why a command cannot reach the daemon from inside this agent's own sandbox, in plain words with the way out; null when nothing blocks it. */
  blockedNetwork?(env: NodeJS.ProcessEnv): string | null;
  /** Commands of the command line that only make sense for this agent (its hooks, its homes). */
  cli?: AgentCli;
  /** `agents.<id>` in config.json; legacy keys are mapped by the adapter. */
  configSchema: z.ZodType;
  /** The read side alone: what a session store without the rest of a runtime lists. null: the agent is turned off here. */
  createSource(deps: StoreDeps, events: SourceEvents): SessionSource | null;
  /** null: the agent is not present or turned off on this machine. */
  create(host: AgentHost): Promise<AgentRuntime | null>;
};
