import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { z } from "zod";
import { notificationTypeSchema, peerSchema, permissionModeSchema, pushModeSchema, type NotificationType, type PermissionMode, type Peer } from "../contract/schema.js";
import { FardeskError } from "../core/errors.js";
import { writeJsonState } from "../core/jsonState.js";
import { DEFAULT_SCAN_ROOTS, scanRootSchema } from "../folders/search.js";
import { CODEX_SANDBOXES, DEFAULT_CLAUDE_BINARY, DEFAULT_CODEX_BINARY, DEFAULT_CODEX_SANDBOX } from "../agents/defaults.js";
import { newMasterToken } from "../auth/masterToken.js";
import { claudeHomeSchema, duplicateHomeName } from "./claudeHomes.js";
import { PUBLIC_REPOSITORY, repositorySchema } from "../bugReport/repository.js";
import { PRIVATE_DIR_MODE, PRIVATE_FILE_MODE } from "./fileModes.js";

import { bindAddressProblem, peerAddressProblem } from "./tailnetOnly.js";
import { isTailnetAddress } from "./tailnetAddress.js";
import { trustedKeysOf } from "../update/publisherKey.js";
import { expandHome } from "./homePath.js";

export { resolveBindAddress, runCommand, type RunCommand } from "./bind.js";
export { expandHome } from "./homePath.js";

const MIN_TOKEN_LENGTH = 32;
const CONFIG_ENV_VAR = "FARDESK_CONFIG";
const DEFAULT_CONFIG_RELATIVE = ".config/fardesk/config.json";
/**
 * The longest permission wait: 24 days, the last whole day below Node's timer limit of 2^31-1 ms (a longer timer fires
 * after 1 ms). Not the 12-hour default: an owner who chose a longer wait keeps it.
 */
export const MAX_PERMISSION_TIMEOUT_SECONDS = 24 * 24 * 60 * 60;

export const CONFIG_DEFAULTS = {
  bind: { address: "tailscale", port: 4780 },
  claudeHomes: [{ path: "~/.claude", name: ".claude" }],
  claudeBinary: DEFAULT_CLAUDE_BINARY,
  codex: { enabled: true, start: true, binary: DEFAULT_CODEX_BINARY, sandbox: DEFAULT_CODEX_SANDBOX, appServer: false },
  agents: {} as Record<string, unknown>,
  stateDir: "~/.local/state/fardesk",
  models: ["default", "fable", "opus", "sonnet", "haiku"],
  intervals: { registryPollMs: 1000, transcriptPollMs: 500, pingMs: 20000, typablePollMs: 5000, transcriptScanMs: 10000 },
  // 12 hours: a waiting permission stays answerable from the phone (#240). An owner value in the config file wins.
  permissionTimeoutSeconds: 43_200,
  activityPageLimit: { default: 50, max: 200 },
  detail: { maxOutputLines: 40, maxDiffLines: 400 },
  owned: { permissionMode: "default" as PermissionMode, allowBypass: false, interruptTimeoutMs: 5000 },
  delivery: { timeoutMs: 8000, pollMs: 200 },
  kill: { timeoutMs: 5000, pollMs: 100 },
  summaryMaxChars: 80,
  notifications: ["done", "permission", "question", "ended"] as NotificationType[],
  apns: null,
  tmuxBinary: "tmux",
  osascriptBinary: "osascript",
  auth: { maxFailures: 5, windowSeconds: 300 },
  pairing: { allowedUsers: [] as string[], allowedTags: [] as string[] },
  peers: [] as Peer[],
  sessions: { maxEnded: 200, maxFolders: 20, readsPerPoll: 20, tidyList: true, listEnded: 10, listEndedWithinHours: 28, listQuietAfterHours: 72, stallAfterMinutes: 10, stallToolAfterMinutes: 60, autoImages: true },
  coordinator: {
    permissionMode: "default" as PermissionMode,
    fullTools: true,
    mayApprove: true,
    peerTokens: {} as Record<string, string>,
    model: null as string | null,
    nameChats: true,
    nameChatsModel: "haiku",
    nameChatsEverySeconds: 60,
    bugReports: { repository: PUBLIC_REPOSITORY as string | null },
  },
  push: { content: "generic" as PushContent, terminalWaitAfterSeconds: 20 },
  coldResume: { ask: true, afterMinutes: 60, minTokens: 50_000 },
  hub: { enabled: false, probeMs: 5000, standIns: [] as string[] },
  hubAddress: null as string | null,
  hubUrl: null as string | null,
  folders: { scanRoots: DEFAULT_SCAN_ROOTS },
  update: { trustedKeys: [] as string[] },
};

export const pushContentSchema = z.enum(["generic", "full"]);
export type PushContent = z.infer<typeof pushContentSchema>;

const authSchema = z.strictObject({
  maxFailures: z.number().int().positive().default(CONFIG_DEFAULTS.auth.maxFailures),
  windowSeconds: z.number().int().positive().default(CONFIG_DEFAULTS.auth.windowSeconds),
});

const sessionsSchema = z.strictObject({
  maxEnded: z.number().int().positive().default(CONFIG_DEFAULTS.sessions.maxEnded),
  maxFolders: z.number().int().positive().default(CONFIG_DEFAULTS.sessions.maxFolders),
  readsPerPoll: z.number().int().positive().default(CONFIG_DEFAULTS.sessions.readsPerPoll),
  /**
   * Clients get the live sessions that work, wait or moved lately, plus the newest `listEnded` ended ones of the last `listEndedWithinHours` hours (owner, 2026-11-24: a chat stopped longer than that belongs under Older chats), without
   * test temp folders, deleted folders and old coordinator sessions (sessions/visible.ts). Test daemons turn it off.
   */
  tidyList: z.boolean().default(CONFIG_DEFAULTS.sessions.tidyList),
  listEnded: z.number().int().positive().default(CONFIG_DEFAULTS.sessions.listEnded),
  listEndedWithinHours: z.number().int().positive().default(CONFIG_DEFAULTS.sessions.listEndedWithinHours),
  /** The older form of the window, in days: still read so an existing config keeps working; `listEndedWithinHours` wins when both are set. */
  listEndedWithinDays: z.number().int().positive().optional(),
  /** A live session that is idle with nothing in the background for this many hours leaves the list until it moves again (pinned ones stay). */
  listQuietAfterHours: z.number().int().positive().default(CONFIG_DEFAULTS.sessions.listQuietAfterHours),
  /** A working session with no transcript line and no registry change for this long is reported as stalled (`stalledSince`); the longer limit holds while a tool call runs. */
  stallAfterMinutes: z.number().int().positive().default(CONFIG_DEFAULTS.sessions.stallAfterMinutes),
  stallToolAfterMinutes: z.number().int().positive().default(CONFIG_DEFAULTS.sessions.stallToolAfterMinutes),
  /** A chat without a picture of its own shows a generated one (service/autoImage.ts). Test daemons turn it off. */
  autoImages: z.boolean().default(CONFIG_DEFAULTS.sessions.autoImages),
});

/**
 * enabled: absent, the Coordinator runs where the placement rule puts it (coordinator/placement.ts: on the hub, or on a
 * computer without a hub; never on a member); false turns it off on purpose; true also names chats.
 * permissionMode: "bypassPermissions" also needs
 * `owned.allowBypass`. fullTools (default true, owner 2026-12-08: the Coordinator is on and powerful): Bash, Edit, Write,
 * WebFetch and the other built-in tools; false = only Read and Grep plus the fardesk tools. mayApprove (default true):
 * `answer_request` may allow permission requests of other sessions; false = only deny and revise. Both widen what text in
 * a chat can talk the Coordinator into (prompt injection): narrow them in config.json on a computer that needs it.
 */
const coordinatorSchema = z.strictObject({
  enabled: z.boolean().optional(),
  permissionMode: permissionModeSchema.default(CONFIG_DEFAULTS.coordinator.permissionMode),
  fullTools: z.boolean().default(CONFIG_DEFAULTS.coordinator.fullTools),
  mayApprove: z.boolean().default(CONFIG_DEFAULTS.coordinator.mayApprove),
  peerTokens: z.record(z.string().min(1), z.string().min(1)).default(CONFIG_DEFAULTS.coordinator.peerTokens),
  model: z.string().min(1).nullable().default(CONFIG_DEFAULTS.coordinator.model),
  /** Chats that show the same title in the list, or a title that does not say what the chat is about, get a short name of their own: one small call to `nameChatsModel` per batch, checked every `nameChatsEverySeconds`. A name the user chose is never replaced. */
  nameChats: z.boolean().default(CONFIG_DEFAULTS.coordinator.nameChats),
  nameChatsModel: z.string().min(1).default(CONFIG_DEFAULTS.coordinator.nameChatsModel),
  nameChatsEverySeconds: z.number().int().positive().default(CONFIG_DEFAULTS.coordinator.nameChatsEverySeconds),
  /** Where report_bug files a bug report after the owner's Send (feature "bug-reports"): "owner/name" on GitHub, null for none. */
  bugReports: z.strictObject({ repository: repositorySchema.nullable().default(CONFIG_DEFAULTS.coordinator.bugReports.repository) }).default(CONFIG_DEFAULTS.coordinator.bugReports),
});

/**
 * enabled: Codex sessions of the Codex homes are listed; false hides them all.
 * start: Fardesk may run Codex chats itself (`codex exec`, one process per turn) when the Codex command answers `--version`; false: every Codex chat is read only.
 * binary: the Codex command. sandbox: the `-s` value of every turn Fardesk runs (the Codex CLI's own three values).
 * appServer: the turns of those chats run through `codex app-server`, so Codex can ask the phone for approvals and answers;
 * only for a Codex version whose exchanges were recorded (agents/codex/appServerVersions.ts), else as before.
 */
export const codexSchema = z.strictObject({
  enabled: z.boolean().default(CONFIG_DEFAULTS.codex.enabled),
  start: z.boolean().default(CONFIG_DEFAULTS.codex.start),
  binary: z.string().min(1).default(CONFIG_DEFAULTS.codex.binary),
  sandbox: z.enum(CODEX_SANDBOXES).default(CONFIG_DEFAULTS.codex.sandbox),
  appServer: z.boolean().default(CONFIG_DEFAULTS.codex.appServer),
});
export type CodexSettings = z.infer<typeof codexSchema>;

/** content: "generic" pushes only "Fardesk" plus the machine name; "full" adds session titles, summaries and assistant text (they pass Apple's servers). */
/** terminalWaitAfterSeconds: a session that waits at the computer (a dialog only the terminal shows) or stalls is pushed once it has waited this long. */
const pushSchema = z.strictObject({
  content: pushContentSchema.default(CONFIG_DEFAULTS.push.content),
  terminalWaitAfterSeconds: z.number().int().positive().default(CONFIG_DEFAULTS.push.terminalWaitAfterSeconds),
  /** "direct": this machine pushes with its own APNs key (config.apns); "relay": through the Fardesk push relay, end-to-end encrypted; "off": no pushes. Absent: "direct" when config.apns is set, else "relay" (`resolvePushMode`). */
  mode: pushModeSchema.optional(),
});

/**
 * #237: a message to a chat whose prompt cache has expired re-reads the whole conversation at the full price. ask: the
 * daemon holds such a message and asks the phone first (continue, compact first, or a new conversation). afterMinutes: the
 * last turn must be at least this old (60 = the 1-hour prompt cache Claude Code writes; never earlier than the cache the
 * transcript names). minTokens: smaller chats are sent without asking (the re-read is cheap).
 */
const coldResumeSchema = z.strictObject({
  ask: z.boolean().default(CONFIG_DEFAULTS.coldResume.ask),
  afterMinutes: z.number().int().nonnegative().default(CONFIG_DEFAULTS.coldResume.afterMinutes),
  minTokens: z.number().int().nonnegative().default(CONFIG_DEFAULTS.coldResume.minTokens),
});

const ownedSchema = z.strictObject({
  /** The mode of sessions without a mode of their own. "bypassPermissions" needs `allowBypass`. */
  permissionMode: permissionModeSchema.default(CONFIG_DEFAULTS.owned.permissionMode),
  /** Sessions started or resumed through Fardesk may skip permission prompts (bypassPermissions) only while this is true. */
  allowBypass: z.boolean().default(CONFIG_DEFAULTS.owned.allowBypass),
  interruptTimeoutMs: z.number().int().positive().default(CONFIG_DEFAULTS.owned.interruptTimeoutMs),
});

/** Advanced: tailnet login names and tags that may pair although they are not the user of this computer (families, teams). */
const pairingSchema = z.strictObject({
  allowedUsers: z.array(z.string().min(1)).default(CONFIG_DEFAULTS.pairing.allowedUsers),
  allowedTags: z.array(z.string().min(1)).default(CONFIG_DEFAULTS.pairing.allowedTags),
});

const bindSchema = z.strictObject({
  address: z.string().min(1),
  port: z.number().int().min(1).max(65535),
});

/** scanRoots: where find_folders and the new-session folder search look for projects, each `depth` levels deep (`~` = the home folder). */
const foldersSchema = z.strictObject({ scanRoots: z.array(scanRootSchema).default(CONFIG_DEFAULTS.folders.scanRoots) });

/** Self-builders trust their own publisher key here (public/docs/RELEASE-SIGNING.md); every line must parse, see trustedKeysOf. */
const updateSchema = z.strictObject({ trustedKeys: z.array(z.string()).default(CONFIG_DEFAULTS.update.trustedKeys) });

function trustedKeysProblem(lines: readonly string[]): string | null {
  try {
    trustedKeysOf(lines);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : "a trusted key is malformed";
  }
}

/** A positive whole number with its default: every block below loads with any of its fields left out (#306). */
const positive = (value: number): z.ZodDefault<z.ZodNumber> => z.number().int().positive().default(value);

const intervalsSchema = z.strictObject({
  registryPollMs: positive(CONFIG_DEFAULTS.intervals.registryPollMs),
  transcriptPollMs: positive(CONFIG_DEFAULTS.intervals.transcriptPollMs),
  pingMs: positive(CONFIG_DEFAULTS.intervals.pingMs),
  typablePollMs: positive(CONFIG_DEFAULTS.intervals.typablePollMs),
  /** Every project folder is scanned for transcripts this often; in between only the transcripts of live sessions are looked at. */
  transcriptScanMs: z.number().int().nonnegative().default(CONFIG_DEFAULTS.intervals.transcriptScanMs),
});

/** default: rows of an activity page when the app names no limit; max: a larger limit is cut to it, not refused. */
const activityPageLimitSchema = z.strictObject({ default: positive(CONFIG_DEFAULTS.activityPageLimit.default), max: positive(CONFIG_DEFAULTS.activityPageLimit.max) });
const detailSchema = z.strictObject({ maxOutputLines: positive(CONFIG_DEFAULTS.detail.maxOutputLines), maxDiffLines: positive(CONFIG_DEFAULTS.detail.maxDiffLines) });
const deliverySchema = z.strictObject({ timeoutMs: positive(CONFIG_DEFAULTS.delivery.timeoutMs), pollMs: positive(CONFIG_DEFAULTS.delivery.pollMs) });
const killSchema = z.strictObject({ timeoutMs: positive(CONFIG_DEFAULTS.kill.timeoutMs), pollMs: positive(CONFIG_DEFAULTS.kill.pollMs) });

const hubSchema = z.strictObject({
  enabled: z.boolean().default(CONFIG_DEFAULTS.hub.enabled),
  probeMs: z.number().int().positive().default(CONFIG_DEFAULTS.hub.probeMs),
  /**
   * Computers of `peers` that take over while the hub is away, best first: the phone switches to one, its Coordinator goes
   * on, and it reaches the other computers. Each gets a key of its own at every computer and a copy of the Coordinator's
   * chat and memory. Empty (the default): nobody does.
   */
  standIns: z.array(z.string().min(1)).default(CONFIG_DEFAULTS.hub.standIns),
});

export const configSchema = z.strictObject({
  name: z.string().min(1),
  bind: bindSchema.default(CONFIG_DEFAULTS.bind),
  token: z.string().min(MIN_TOKEN_LENGTH),
  /** Each entry is a path or `{ path, name }`; a path alone is named after its folder. */
  claudeHomes: z.array(claudeHomeSchema).default(CONFIG_DEFAULTS.claudeHomes),
  /** Where Codex CLI keeps its sessions (listed; written to only where `codex.start` allows). Absent: `$CODEX_HOME`, else ~/.codex when that folder exists. */
  codexHomes: z.array(claudeHomeSchema).optional(),
  codex: codexSchema.default(CONFIG_DEFAULTS.codex),
  /** The options of an agent that has no legacy key above: `agents.<id>`, parsed by that agent's own `configSchema`. */
  agents: z.record(z.string().min(1), z.unknown()).default(CONFIG_DEFAULTS.agents),
  claudeBinary: z.string().min(1).default(CONFIG_DEFAULTS.claudeBinary),
  stateDir: z.string().min(1).default(CONFIG_DEFAULTS.stateDir),
  models: z.array(z.string().min(1)).default(CONFIG_DEFAULTS.models),
  intervals: intervalsSchema.default(CONFIG_DEFAULTS.intervals),
  permissionTimeoutSeconds: z
    .number()
    .int()
    .positive()
    .max(MAX_PERMISSION_TIMEOUT_SECONDS, `at most ${MAX_PERMISSION_TIMEOUT_SECONDS} seconds (24 days): a longer wait overflows the timer and hands every request to the terminal at once`)
    .default(CONFIG_DEFAULTS.permissionTimeoutSeconds),
  activityPageLimit: activityPageLimitSchema.default(CONFIG_DEFAULTS.activityPageLimit),
  detail: detailSchema.default(CONFIG_DEFAULTS.detail),
  owned: ownedSchema.default(CONFIG_DEFAULTS.owned),
  delivery: deliverySchema.default(CONFIG_DEFAULTS.delivery),
  kill: killSchema.default(CONFIG_DEFAULTS.kill),
  summaryMaxChars: z.number().int().positive().default(CONFIG_DEFAULTS.summaryMaxChars),
  notifications: z.array(notificationTypeSchema).default(CONFIG_DEFAULTS.notifications),
  apns: z
    .strictObject({ keyPath: z.string().min(1), keyId: z.string().min(1), teamId: z.string().min(1), topic: z.string().min(1) })
    .nullable()
    .default(CONFIG_DEFAULTS.apns),
  tmuxBinary: z.string().min(1).default(CONFIG_DEFAULTS.tmuxBinary),
  osascriptBinary: z.string().min(1).default(CONFIG_DEFAULTS.osascriptBinary),
  auth: authSchema.default(CONFIG_DEFAULTS.auth),
  pairing: pairingSchema.default(CONFIG_DEFAULTS.pairing),
  peers: z.array(peerSchema).default(CONFIG_DEFAULTS.peers),
  sessions: sessionsSchema.default(CONFIG_DEFAULTS.sessions),
  coordinator: coordinatorSchema.default(CONFIG_DEFAULTS.coordinator),
  push: pushSchema.default(CONFIG_DEFAULTS.push),
  coldResume: coldResumeSchema.default(CONFIG_DEFAULTS.coldResume),
  hub: hubSchema.default(CONFIG_DEFAULTS.hub),
  /** On a member: the tailnet address of the hub. Its node may use this machine's master token (the hub calls the members with it). */
  hubAddress: z.string().refine(isTailnetAddress, "hubAddress must be a tailnet address (100.64.0.0/10)").nullable().default(CONFIG_DEFAULTS.hubAddress),
  /** On a member: where the hub answers, when that is not `http://<hubAddress>:<this machine's port>` (the hub link step uses one port everywhere). */
  hubUrl: z.url({ protocol: /^http$/ }).nullable().default(CONFIG_DEFAULTS.hubUrl),
  folders: foldersSchema.default(CONFIG_DEFAULTS.folders),
  update: updateSchema.default(CONFIG_DEFAULTS.update),
}).superRefine((config, context) => {
  const bypassWithoutPermission = (path: string[]): void => {
    context.addIssue({ code: "custom", path, message: "bypassPermissions needs owned.allowBypass: true" });
  };
  if (config.owned.permissionMode === "bypassPermissions" && !config.owned.allowBypass) bypassWithoutPermission(["owned", "permissionMode"]);
  if (config.coordinator.permissionMode === "bypassPermissions" && !config.owned.allowBypass) bypassWithoutPermission(["coordinator", "permissionMode"]);
  // A malformed trusted key fails the load: skipping it could leave no key and so turn the signature check off unseen.
  const keyProblem = trustedKeysProblem(config.update.trustedKeys);
  if (keyProblem !== null) context.addIssue({ code: "custom", path: ["update", "trustedKeys"], message: keyProblem });
  if (config.hub.standIns.length > 0 && !config.hub.enabled) context.addIssue({ code: "custom", path: ["hub", "standIns"], message: "only a hub (hub.enabled) has stand-ins" });
  const strangers = config.hub.standIns.filter((name) => !config.peers.some((peer) => peer.name === name));
  if (strangers.length > 0) context.addIssue({ code: "custom", path: ["hub", "standIns"], message: `not in peers: ${strangers.join(", ")}` });
  const duplicate = duplicateHomeName(config.claudeHomes);
  if (duplicate !== null) {
    context.addIssue({ code: "custom", path: ["claudeHomes"], message: `two homes are named "${duplicate}": give each its own name with { "path": ..., "name": ... }` });
  }
});

export type Config = z.infer<typeof configSchema>;

export function defaultConfigPath(): string {
  return process.env[CONFIG_ENV_VAR] ?? join(homedir(), DEFAULT_CONFIG_RELATIVE);
}

/** An unknown key names itself with its full path: an old config that still holds a removed key fails loudly with that key. */
function describeIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      if (issue.code !== "unrecognized_keys") return `${issue.path.join(".") || "(root)"}: ${issue.message}`;
      return issue.keys.map((key) => `${[...issue.path, key].join(".")}: this key was removed or never existed, delete it from the config file`).join("; ");
    })
    .join("; ");
}

/** Tailscale only (ticket #92): a bind address or a peer outside the tailnet is refused at load. */
function requireTailnetOnly(config: Config, path: string): Config {
  const problems = [
    bindAddressProblem(config.bind.address),
    ...config.peers.map((peer) => peerAddressProblem(peer.name, peer.url)),
    ...(config.hubUrl === null ? [] : [peerAddressProblem("hub", config.hubUrl)]),
  ].filter((problem): problem is string => problem !== null);
  if (problems.length > 0) throw new FardeskError("invalid_request", `invalid config ${path}: ${problems.join("; ")}`);
  return config;
}

function readJson(path: string): unknown {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    throw new FardeskError("invalid_request", `cannot read config file ${path}: ${(error as Error).message}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new FardeskError("invalid_request", `config file ${path} is not valid JSON: ${(error as Error).message}`);
  }
  if (typeof parsed === "object" && parsed !== null && "tls" in parsed) {
    throw new FardeskError("invalid_request", `invalid config ${path}: remove tls: Fardesk 4 uses Tailscale for encryption`);
  }
  return parsed;
}

export function readConfigFile(path: string): Record<string, unknown> {
  const raw = readJson(path);
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new FardeskError("invalid_request", `config file ${path} must hold a JSON object`);
  }
  return raw as Record<string, unknown>;
}

// Rewrites only the given top-level keys, keeps every other key as written, validates the result, atomic + mode 600.
export function updateConfigFile(path: string, patch: Record<string, unknown>): void {
  const merged = { ...readConfigFile(path), ...patch };
  const parsed = configSchema.safeParse(merged);
  if (!parsed.success) throw new FardeskError("invalid_request", `refusing to write invalid config ${path}: ${describeIssues(parsed.error)}`);
  requireTailnetOnly(parsed.data, path);
  writeJsonState(path, merged);
}

function expandPaths(config: Config): Config {
  return {
    ...config,
    claudeHomes: config.claudeHomes.map((home) => ({ ...home, path: expandHome(home.path) })),
    ...(config.codexHomes === undefined ? {} : { codexHomes: config.codexHomes.map((home) => ({ ...home, path: expandHome(home.path) })) }),
    stateDir: expandHome(config.stateDir),
    apns: config.apns === null ? null : { ...config.apns, keyPath: expandHome(config.apns.keyPath) },
    folders: { scanRoots: config.folders.scanRoots.map((root) => ({ ...root, dir: expandHome(root.dir) })) },
  };
}

export function loadConfig(path: string): Config {
  const parsed = configSchema.safeParse(readJson(path));
  if (!parsed.success) {
    throw new FardeskError("invalid_request", `invalid config ${path}: ${describeIssues(parsed.error)}`);
  }
  return expandPaths(requireTailnetOnly(parsed.data, path));
}

export function writeInitialConfig(path: string, name: string): Config {
  if (existsSync(path)) throw new FardeskError("conflict", `config file ${path} already exists`);
  mkdirSync(dirname(path), { recursive: true, mode: PRIVATE_DIR_MODE });
  const token = newMasterToken();
  writeFileSync(path, `${JSON.stringify({ name, token }, null, 2)}\n`, { mode: PRIVATE_FILE_MODE, flag: "wx" });
  return loadConfig(path);
}
