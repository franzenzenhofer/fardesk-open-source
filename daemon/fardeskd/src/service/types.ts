// The facade the HTTP server and the CLI talk to, and what it needs from the outside.
import type { AnswerDetails } from "../permissions/broker.js";
import type { StoredImage } from "./imageStore.js";
import type { AgentOptions, MessageSettle, OwnedContext, OwnedFactory } from "../agents/types.js";
import type { RunCommand, RunWithInput } from "../config/bind.js";
import type { MessageOutcome } from "../feed/messageOutcome.js";

/**
 * Who sent a message. `clientMessageId`: the app's id of the message; a message that waits for the cold question (#237)
 * is kept once per id. `sender`: the paired device that sent it, or `master` for the machine itself; a message held for
 * the cold question is dropped when that device is revoked or signs out (L-6). `settle`: told once what became of a message
 * answered "queued" (#446).
 */
export type MessageFrom = { clientMessageId?: string | undefined; sender?: string | undefined; settle?: MessageSettle | undefined };
import type {
  ScreenDialogResult,
  LabelWriter,
  MachineHealth,
  ActivityDetail,
  AttachmentResult,
  ClosedTarget,
  NotificationState,
  TelemetryReport,
  ActivityPage,
  CoordinatorMemory,
  CoordinatorState,
  DeviceRequest,
  PushRelayRequest,
  FolderSearch,
  GhosttyAutomation,
  HiddenSession,
  LabelRequest,
  Machine,
  PermissionDecision,
  RecentFolders,
  SessionSummary,
  NewSessionRequest,
} from "../contract/schema.js";
import type { AuditLog } from "../audit/store.js";
import type { AuthService } from "../auth/service.js";
import type { CoordinatorShift } from "./coordinatorShift.js";
import type { StandInPost } from "../standIn/post.js";
import type { Bus } from "../core/bus.js";
import type { Logger } from "../core/log.js";
import type { FailureServices } from "../failures/service.js";
import type { ApnsClient } from "../push/apns.js";
import type { MachineNotice } from "../push/notifier.js";
import type { UpdateRequest, UpdaterOptions } from "../update/updater.js";
import type { ReleaseSignature } from "../update/signature.js";

export type { OwnedContext, OwnedFactory };

/** What the agents are given (`createOwned`, `modelAsk`, `terminal`: agents/types.ts) plus what the core itself takes. */
export type ServiceOptions = AgentOptions & {
  /** Replaces the APNs client built from `config.apns` (null = never push). */
  apns?: ApnsClient | null;
  /** Quiet period before a "done" push (default 20 s); tests shorten it. */
  doneDelayMs?: number;
  run?: RunCommand;
  /** Tailscale commands to try for `whois` on a pairing request (default: `tailscale`, plus the macOS app's CLI). */
  tailscaleCommands?: string[];
  /** How often the Tailscale state in `GET /v1/machine` is read again (default 30 s); tests shorten it. */
  tailscalePollMs?: number;
  /** How long a `whois` answer is trusted (default 60 s); tests shorten it. */
  whoisCacheMs?: number;
  runWithInput?: RunWithInput;
  log?: Logger;
  /** The config file this daemon was started from: where a master-token rotation is written. */
  configPath: string;
  /** Replaces the daemon's own version number; tests run a fleet of different versions. */
  version?: string;
  /** Self-update settings; tests inject the installer and the install folder. */
  update?: Partial<Pick<UpdaterOptions, "installDir" | "installer" | "now" | "staleMs">>;
  /**
   * The publisher key lines of the source (default: PUBLISHER_KEYS). Tests pass their own (usually none), so what a
   * test daemon trusts is exactly the update.trustedKeys of its config, never the real publisher key.
   */
  publisherKeys?: readonly string[];
};

export type ActionResult = { sessionId: string };
export type AttachmentUpload = { mediaType: string; filename: string | null; bytes: Uint8Array };
export type TelemetryQuery = { since?: string | undefined; limit?: number | undefined; kind?: "error" | "event" | undefined };
export type ActivityQuery = { before?: string | undefined; limit?: number | undefined };

/** The answers to what a session waits for: a permission, a question, a Claude Code dialog. */
export type RequestAnswers = {
  /** Allow or deny a request. After a hand-off to the terminal this types the matching key into the dialog (typable ones only). */
  decide(sessionId: string, requestId: string, decision: PermissionDecision, message?: string): Promise<void>;
  /** Answers a question. After a hand-off to the terminal this types the option number into the dialog (single choice only). */
  answer(sessionId: string, requestId: string, option: string, details?: AnswerDetails): Promise<void>;
  /** Answers a Claude Code dialog with one of its choices. */
  answerDialog(sessionId: string, requestId: string, answer: string): Promise<void>;
};

/** Feature "screen-dialogs" (#255): the phone's view of a dialog no request describes. Not for the Coordinator. */
export type ScreenDialogServices = {
  /** The dialog the chat waits at that no request describes, read from its terminal. */
  screenDialog(sessionId: string): Promise<ScreenDialogResult>;
  /** Types the dialog's numbered choice `digit`, only when a fresh read shows the very dialog whose text has `id`. */
  answerScreenDialog(sessionId: string, id: string, digit: string): Promise<void>;
};

/** A chat image as it arrives, with who writes it (an automatic write never replaces a picture the user chose). */
export type ImageUpload = { mediaType: string; bytes: Uint8Array; by: LabelWriter };

/** Failure records (feature "failure-records"): `recordFailure` for the server's error handler, `failure` for GET /v1/failures/:id and the Coordinator. */
export type Services = RequestAnswers & ScreenDialogServices & FailureServices & {
  /** The user wants to talk before answering a question: Claude is told to wait for the next message. 409 for a question that waits at the terminal. */
  chat(sessionId: string, requestId: string, message?: string): Promise<void>;
  /** The Generate button: one model call names the chat "project: current task" and writes it for the user; resolves with the name. */
  generateName(sessionId: string): Promise<string>;
  /** Moves the chat into a visible terminal window on this Mac (feature "open-terminal"); a running owned chat is ended first. */
  openInTerminal(sessionId: string): Promise<ActionResult>;
  bus: Bus;
  auth: AuthService;
  audit: AuditLog;
  machine(): Machine;
  /** Sets the display name of this machine (null or empty = back to the configured name); `conflict` when another machine has that name. */
  renameMachine(name: string | null): Machine;
  /** What clients see: live sessions and the recent ended ones (sessions/visible.ts). */
  sessions(): SessionSummary[];
  /** Every session the store knows, also old and test ones: for the coordinator's search. */
  allSessions(): SessionSummary[];
  activity(sessionId: string, query: ActivityQuery): ActivityPage;
  detail(sessionId: string, activityId: string): ActivityDetail;
  recentFolders(): RecentFolders;
  /** Recently used folders and git repos whose name contains the query, at most `limit`. */
  searchFolders(query: string, limit: number): FolderSearch;
  /** Pushes a "done" notification that opens `sessionId` to every registered device; resolves to how many accepted it. */
  notifyPhone(sessionId: string, title: string, body: string): Promise<number>;
  /** The same for a note an agent sends (`fardeskd notify`): only to the phones that want to hear of finished chats. */
  sendNote(sessionId: string, title: string, body: string): Promise<number>;
  /** Whether a push of this machine shows its words: `push.content` "full", or the relay, whose texts are encrypted for the phone. */
  pushShowsText(): boolean;
  /** A notice about a chat of another machine to every registered device (the hub: a kept message was refused, #261). */
  noticePhone(notice: MachineNotice): Promise<number>;
  /** `from`: who sent it, see `MessageFrom`. */
  message(sessionId: string, text: string, attachmentIds?: string[], from?: MessageFrom): Promise<MessageOutcome>;
  stop(sessionId: string): Promise<void>;
  kill(sessionId: string, closeTab?: boolean): Promise<ClosedTarget>;
  /** Stores an uploaded picture or audio file for the session on this machine. */
  saveAttachment(sessionId: string, upload: AttachmentUpload): AttachmentResult;
  /** The stored bytes of an attachment of this session, found by its exact stored path. */
  readAttachment(sessionId: string, path: string): { mediaType: string; bytes: Uint8Array<ArrayBuffer> };
  /** Stores the chat image (JPEG or PNG, at most 2 MB, magic bytes checked) and answers its hash. */
  setSessionImage(sessionId: string, upload: ImageUpload): string;
  clearSessionImage(sessionId: string, by: LabelWriter): void;
  /** `not_found` when the session has no image. */
  readSessionImage(sessionId: string): StoredImage;
  reportTelemetry(reports: TelemetryReport[]): { accepted: number; duplicates: number };
  telemetry(query: TelemetryQuery): TelemetryReport[];
  notificationState(): NotificationState;
  /** Pauses every push of this machine for `minutes` (0 = resume). */
  pauseNotifications(minutes: number): NotificationState;
  resume(sessionId: string): Promise<ActionResult>;
  takeover(sessionId: string): Promise<ActionResult>;
  fork(sessionId: string): Promise<ActionResult>;
  /** Types /clear into the session. Resolves with the id of the session that continues in its place (owned: re-keyed; terminal: the new registry id). */
  clear(sessionId: string): Promise<ActionResult>;
  /** Types /compact into the session and resolves when it is done (owned) or typed (terminal). The id stays; an ended session is resumed as owned first. */
  compact(sessionId: string): Promise<ActionResult>;
  /** Switches the model of the running chat's following turns (null: the default model). Only a chat Fardesk runs itself can; a terminal chat answers `unsupported`, a name outside the machine's `models` `invalid_request`. */
  setModel(sessionId: string, model: string | null): Promise<ActionResult>;
  newSession(request: NewSessionRequest): Promise<ActionResult>;
  /** Sends a prompt to the Coordinator's chat (service/coordinate.ts): one chat with one id that always takes messages. */
  coordinator(prompt: string): Promise<ActionResult>;
  coordinatorState(): CoordinatorState;
  /** What the Coordinator keeps in mind over every cut, restart and Clear; the owner deletes single lines, or everything it knows. */
  coordinatorMemory(): CoordinatorMemory;
  forgetCoordinatorNote(noteId: string): void;
  forgetCoordinator(): Promise<void>;
  /** Whether the Coordinator runs on this computer, and what the computers hand each other of its chat. */
  shift: CoordinatorShift;
  /** This computer as the stand-in of its hub. */
  standIn: StandInPost;
  /** Lists Ghostty terminals once so macOS asks for the Automation consent; answers the resulting status. */
  ghosttyProbe(): Promise<GhosttyAutomation>;
  /** Stopped sessions the user removed from the list, so Settings can bring them back. */
  hiddenSessions(): HiddenSession[];
  /** Removes a stopped session from the list (`conflict` when it is not stopped) or brings it back. A session that runs again is listed again. */
  hide(sessionId: string, hidden: boolean): void;
  mute(sessionId: string, muted: boolean): void;
  /**
   * The owner dismisses the chat's current wait at the computer (#260, feature "dismiss-attention"): it leaves every count
   * of chats that need him until it waits anew. Nothing reaches the computer. `conflict` unless `attentionId` is the
   * chat's current wait.
   */
  dismissAttention(sessionId: string, attentionId: string): void;
  label(sessionId: string, request: LabelRequest): void;
  /** Remembers the APNs token; `deviceId` is the paired device that handed it over (also through the hub). */
  registerDevice(request: DeviceRequest, deviceId?: string): void;
  /** Remembers the relay registration a paired phone handed over (feature "push-relay"); `conflict` unless this machine is in relay mode. */
  registerPushRelay(deviceId: string, request: PushRelayRequest): void;
  /** Forgets that relay registration and unregisters it at the relay; with `callerDeviceId` (a paired device) only its own (`forbidden` for another's). */
  forgetPushRelay(relayId: string, callerDeviceId?: string): Promise<void>;
  /** Forgets every relay registration and APNs token that these paired devices (or these tokens) handed over: the hub's fan-out of a revoke. */
  forgetPushOf(deviceIds: string[], apnsTokens: string[]): Promise<void>;
  /** Re-reads claudeHomes from the config file: sessions of an added home show up without a restart. */
  reloadHomes(): { homes: string[] };
  /** Installs the Fardesk hooks in every Claude home that lacks them and answers the health after it. */
  repairHooks(): MachineHealth;
  /** The release package this machine is installed from (GET /v1/update/package); `not_found` when it has none. */
  updatePackage(): Buffer<ArrayBuffer>;
  /** The signature document of this machine's release package (GET /v1/update/signature, feature `signed-update`); null when it has none. */
  updateSignature(): string | null;
  /** While this machine trusts a key: checks a package's signature (403 `forbidden`) and returns the signed statement; null when it trusts none. */
  verifyUpdatePackage(bytes: Uint8Array, signature: string | null): ReleaseSignature | null;
  /** Installs a release package in the background (POST /v1/machine/update): `invalid_request` for a bad hash or package, `forbidden` for a refused signature, `conflict` while an update runs. */
  startUpdate(bytes: Uint8Array, sha256: string, request?: UpdateRequest): Promise<void>;
  close(): Promise<void>;
};
