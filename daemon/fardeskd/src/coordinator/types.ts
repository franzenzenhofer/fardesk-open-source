// What the coordinator can do on one machine, and the rows it reports.
import type { BugReportDesk } from "../bugReport/flow.js";
import type { KnownAgent } from "../service/machineNames.js";
import type { RequestAnswers } from "../service/types.js";
import type { Activity, ActivityPage, ClosedTarget, QuestionPart, FolderSearch, LabelRequest, LabelWriter, Machine, NewSessionRequest, PermissionDecision, SessionStatus, SessionSummary, UpdateAllResult } from "../contract/schema.js";

/** What the coordinator reads of a machine's facts: the rest of `Machine` may differ between versions and is not needed here. */
export type MachineFacts = Pick<Machine, "name" | "version"> & {
  displayName?: string | undefined;
  load?: Machine["load"];
  agents?: readonly { id: string; displayName: string; capabilities: readonly string[] }[] | undefined;
};

/** The calls that update a machine; the rest of the endpoint is about its sessions. */
export type UpdateKeys = "machine" | "renameMachine" | "updatePackage" | "updateSignature" | "startUpdate";

/** One machine as the coordinator sees it: this daemon (Services) or a peer daemon over HTTP. */
export type MachineEndpoint = RequestAnswers & {
  sessions(): Promise<SessionSummary[]>;
  /** Every session the machine knows, also old ended ones. */
  allSessions(): Promise<SessionSummary[]>;
  activity(sessionId: string, limit: number): Promise<ActivityPage>;
  message(sessionId: string, text: string): Promise<void>;
  spawn(request: NewSessionRequest): Promise<string>;
  stop(sessionId: string): Promise<void>;
  folders(query: string, limit: number): Promise<FolderSearch>;
  resume(sessionId: string): Promise<string>;
  clear(sessionId: string): Promise<string>;
  compact(sessionId: string): Promise<string>;
  takeover(sessionId: string): Promise<string>;
  kill(sessionId: string): Promise<ClosedTarget>;
  /** Sets the chat image of a session (JPEG or PNG, checked by the machine); resolves with its hash. */
  setImage(sessionId: string, picture: WrittenImage): Promise<string>;
  clearImage(sessionId: string, by: LabelWriter): Promise<void>;
  /** Name, colour and pin of a session; `by` in the request is who writes the name. */
  label(sessionId: string, request: LabelRequest): Promise<void>;
  /** Removes a stopped session from the phone list. */
  hide(sessionId: string): Promise<void>;
  /** This machine's facts, for its version. */
  machine(): Promise<MachineFacts>;
  /** Sets the machine's display name (null = back to its configured name); resolves with the machine's facts. */
  renameMachine(name: string | null): Promise<MachineFacts>;
  /** The machine's own release package (the tarball it was installed from). */
  updatePackage(): Promise<Uint8Array>;
  /** The signature document of that package (feature `signed-update`); null when the machine has none or is older than the feature. */
  updateSignature(): Promise<string | null>;
  /** Hands the machine a release package (and its signature document, when there is one) to install in the background; resolves once it accepted it. */
  startUpdate(bytes: Uint8Array, sha256: string, signature?: string | null): Promise<void>;
  /** One failure record the machine keeps (feature "failure-records"); `not_found` for an id it does not keep. */
  failure(failureId: string): Promise<FailureReading>;
  /** Notes on that record the issue it was reported in (feature "bug-reports"); `unsupported` for a machine older than that. */
  noteFailureIssue(failureId: string, issue: string): Promise<void>;
};

/** A failure record as read from its machine (failures/record.ts); a newer machine may send more fields, which are kept. */
export type FailureReading = { id: string } & Record<string, unknown>;

/** A checked chat image: the type that its magic bytes prove, and the bytes. */
export type ChatImage = { mediaType: "image/jpeg" | "image/png"; bytes: Uint8Array };
/** A chat image with who writes it: an automatic write never replaces a picture the user chose. */
export type WrittenImage = { image: ChatImage; by: LabelWriter };

/**
 * `agent` is the coding agent of the session and `can` what it allows now (its capabilities: message, interrupt, resume, ...).
 * `family`, `name` and `emoji` ("main + companion") only when the chat has one: chats with one family belong to one project.
 */
export type SessionRow = Pick<SessionSummary, "id" | "title" | "status" | "waitingFor" | "summary" | "updatedAt"> & { machine: string; agent: string; can: string[]; dismissed?: true; family?: string; name?: string; emoji?: string };

/** A coding agent of a machine and everything it can do there. */
export type AgentReport = KnownAgent;

/** count = all sessions the machine reported, before any filter. */
export type MachineReport = { machine: string; state: "ok" | "not linked" | "unreachable"; count: number; detail: string | null; agents: AgentReport[] };

export type ListQuery = { machine: string | null; status: SessionStatus | null; limit: number };

/** sessions = the rows that match the query, at most query.limit of them; matching = how many matched in total. */
export type SessionListing = { machines: MachineReport[]; matching: number; sessions: SessionRow[] };

/** One session found by search_sessions: the row plus where it ran. */
export type SearchRow = SessionRow & { cwd: string };
export type SessionSearch = { machines: MachineReport[]; matching: number; sessions: SearchRow[] };
export type SearchQuery = { text: string; machine: string | null; limit: number };

/**
 * One open permission request or question of a session. what = the command or question text. `unreadable`: a waiting
 * session whose requests could not be read (it ended meanwhile, its machine did not answer); `what` says why, there is
 * nothing to answer.
 */
export type PendingRequest = {
  machine: string;
  sessionId: string;
  title: string;
  requestId: string;
  kind: "permission" | "question" | "dialog" | "unreadable";
  what: string;
  options: string[];
  /** Only a plan request ("Ready to code?"): the whole plan; `options` then are the plan decisions, `revise` needs a message. */
  plan?: string;
  /** Only a question: every question of the request with the description and preview of each option (what the terminal shows). */
  questions?: QuestionPart[];
};
/** A permission answer: for a plan request `revise` carries the message telling Claude what to change. */
export type PermissionAnswer = { decision: PermissionDecision; message?: string };
export type PendingQuery = { machine: string | null; sessionId: string | null };

/** `agent`: the coding agent that runs it (one of the machine's agents); absent: the machine's main agent. */
export type SpawnRequest = { cwd: string; prompt: string; model: string | null; worktree: boolean; agent?: string };

export type CoordinatorBackend = {
  listSessions(query: ListQuery): Promise<SessionListing>;
  readActivity(machine: string, sessionId: string, limit: number): Promise<string[]>;
  /** The same rows, not yet put into lines. */
  activities(machine: string, sessionId: string, limit: number): Promise<readonly Activity[]>;
  machineFacts(machine: string): Promise<MachineFacts>;
  sendMessage(machine: string, sessionId: string, text: string): Promise<void>;
  spawnSession(machine: string, request: SpawnRequest): Promise<string>;
  stopSession(machine: string, sessionId: string): Promise<void>;
  findFolders(machine: string, query: string, limit: number): Promise<FolderSearch>;
  searchSessions(query: SearchQuery): Promise<SessionSearch>;
  /** Open requests of one session (machine + sessionId), or of every waiting session (of one machine or all). */
  pendingRequests(query: PendingQuery): Promise<PendingRequest[]>;
  decidePermission(machine: string, sessionId: string, requestId: string, answer: PermissionAnswer): Promise<void>;
  answerQuestion(machine: string, sessionId: string, requestId: string, option: string): Promise<void>;
  answerDialog(machine: string, sessionId: string, requestId: string, answer: string): Promise<void>;
  /** Each of these resolves with the id of the session that continues (resume, clear: may be new; compact, end: the same). */
  resumeSession(machine: string, sessionId: string): Promise<string>;
  clearSession(machine: string, sessionId: string): Promise<string>;
  compactSession(machine: string, sessionId: string): Promise<string>;
  takeoverSession(machine: string, sessionId: string): Promise<string>;
  endSession(machine: string, sessionId: string): Promise<string>;
  /** Sets the chat image shown in the phone list for a session of any machine; resolves with the image hash. */
  setSessionImage(machine: string, sessionId: string, picture: WrittenImage): Promise<string>;
  clearSessionImage(machine: string, sessionId: string, by: LabelWriter): Promise<void>;
  labelSession(machine: string, sessionId: string, request: LabelRequest): Promise<void>;
  hideSession(machine: string, sessionId: string): Promise<void>;
  /** Gives a machine (named by its configured or its display name) a display name, or null to clear it; resolves with the machine's configured name. `conflict` when another machine has that name. */
  renameMachine(machine: string, name: string | null): Promise<string>;
  /** Pushes to every device registered on this daemon; resolves to how many accepted it. */
  notifyPhone(title: string, body: string): Promise<number>;
  /** Brings every machine of the fleet to the newest version in it (the hub's update-all). */
  updateMachines(): Promise<UpdateAllResult>;
  /** One failure record, read from the machine that holds it (this one, or a peer over HTTP). */
  readFailure(machine: string, failureId: string): Promise<FailureReading>;
  /** Notes the issue a record was reported in, on the machine that keeps it: the named one, or this one when the record was found here (`foundOn`). */
  noteFailureIssue(machine: string, failureId: string, issue: string, onOwnMachine: boolean): Promise<void>;
  /** What report_bug needs of this daemon (feature "bug-reports"): the repository, what the scrubber knows, the question gate, the poster. */
  bugReports: BugReportDesk;
};
