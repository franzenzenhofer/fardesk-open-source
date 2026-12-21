// The coordinator's view of all machines: this daemon plus the linked peers.
import { FardeskError, errorMessage } from "../core/errors.js";
import type { Activity, PermissionDecision, SessionSummary } from "../contract/schema.js";
import { updateAll } from "../update/updateAll.js";
import { activityLine } from "./lines.js";
import { createReportDesk } from "./reportDesk.js";
import type { ReportWiring } from "./reportDesk.js";
import { knownMachines, machinesOf, requireEndpoint, resolveMachine, resolveKnown } from "./local.js";
import { describeMachine } from "../service/machineNames.js";
import type { KnownMachine } from "../service/machineNames.js";
import { checkedDisplayName } from "../service/machineRename.js";
import type { BackendConfig, LocalServices, Machine } from "./local.js";
import type { CoordinatorBackend, FailureReading, ListQuery, MachineEndpoint, MachineReport, PendingRequest, SearchRow, SessionListing, SessionRow, SessionSearch } from "./types.js";

export { createLocalEndpoint } from "./local.js";
export type { LocalServices } from "./local.js";

/** How far back pending_requests looks in a session's feed for open requests. */
const PENDING_SCAN_ROWS = 100;

/** The chat's family (#242), its own name and its emoji pair, each only when it has one: chats of one family share a look. */
const familyLook = ({ family, label }: SessionSummary): Pick<SessionRow, "family" | "name" | "emoji"> => ({
  ...(family === undefined ? {} : { family }),
  ...(label.name === null ? {} : { name: label.name }),
  ...(label.emoji === undefined ? {} : { emoji: `${label.emoji.main} + ${label.emoji.companion}` }),
});

/** `dismissed`: the owner dismissed this wait at the computer from a phone (#260): it waits, but does not need him. */
export const sessionRow = (machine: string, session: SessionSummary): SessionRow => {
  const { id, title, status, waitingFor, summary, updatedAt, agent, capabilities } = session;
  const dismissed = session.attentionDismissed === true ? { dismissed: true as const } : {};
  return { machine, id, title, agent, can: capabilities ?? [], status, waitingFor, summary, updatedAt, ...dismissed, ...familyLook(session) };
};

type Report<R> = { report: MachineReport; rows: R[] };
type Read = (machine: Machine) => Promise<SessionSummary[]>;

async function report<R>(machine: Machine, read: Read, pick: (session: SessionSummary) => R | null): Promise<Report<R>> {
  const base = { machine: machine.name, count: 0, agents: [] };
  if (machine.endpoint === null) return { report: { ...base, state: "not linked", detail: null }, rows: [] };
  try {
    const sessions = await read(machine);
    const rows = sessions.map(pick).filter((row): row is R => row !== null);
    return { report: { ...base, state: "ok", count: sessions.length, detail: null }, rows };
  } catch (error) {
    return { report: { ...base, state: "unreachable", detail: error instanceof Error ? error.message : "request failed" }, rows: [] };
  }
}

async function across<R>(machines: Machine[], only: string | null, read: Read, pick: (machine: string, session: SessionSummary) => R | null): Promise<Report<R>[]> {
  // Every machine is reported (count, reachable); only the rows are limited to the chosen machine.
  return Promise.all(machines.map(async (machine) => report(machine, read, (session) => (only === null || machine.name === only ? pick(machine.name, session) : null))));
}

const visibleRead: Read = async (machine) => (machine.endpoint === null ? [] : machine.endpoint.sessions());
const fullRead: Read = async (machine) => (machine.endpoint === null ? [] : machine.endpoint.allSessions());

function openRequest(machine: string, session: { id: string; title: string }, activity: Activity): PendingRequest | null {
  const base = { machine, sessionId: session.id, title: session.title, requestId: "" };
  if (activity.kind === "permission" && activity.state === "pending" && activity.plan !== undefined) {
    return { ...base, requestId: activity.requestId, kind: "permission", what: `${activity.title}\n${activity.plan}`, options: [...(activity.planChoices ?? [])], plan: activity.plan };
  }
  if (activity.kind === "permission" && activity.state === "pending") {
    return { ...base, requestId: activity.requestId, kind: "permission", what: `${activity.title}: ${activity.summary}`, options: ["allow", "deny", "allow_always"] };
  }
  if (activity.kind === "question" && activity.state === "pending") {
    return { ...base, requestId: activity.requestId, kind: "question", what: activity.text, options: activity.options, ...(activity.questions === undefined ? {} : { questions: activity.questions }) };
  }
  if (activity.kind === "dialog" && activity.state === "pending") {
    return { ...base, requestId: activity.requestId, kind: "dialog", what: `${activity.dialogKind}: ${JSON.stringify(activity.payload)}`, options: activity.choices };
  }
  return null;
}

async function requestsOf(machines: Machine[], machine: string, session: { id: string; title: string }): Promise<PendingRequest[]> {
  const page = await requireEndpoint(machines, machine).activity(session.id, PENDING_SCAN_ROWS);
  return page.items.map((activity) => openRequest(machine, session, activity)).filter((row): row is PendingRequest => row !== null);
}

/** One waiting session whose requests could not be read: said in the answer, so the requests of every other session still show. */
function unreadable(row: SessionRow | undefined, reason: unknown): PendingRequest[] {
  if (row === undefined) return [];
  return [{ machine: row.machine, sessionId: row.id, title: row.title, requestId: "", kind: "unreadable", what: `the open requests of ${row.id} could not be read: ${errorMessage(reason)}`, options: [] }];
}

type Reads = Pick<CoordinatorBackend, "listSessions" | "searchSessions" | "pendingRequests">;
type Actions = Omit<CoordinatorBackend, keyof Reads | "notifyPhone" | "updateMachines" | "renameMachine" | "readFailure" | "noteFailureIssue" | "bugReports">;
type On = (machine: string) => Promise<MachineEndpoint>;

const matchesText = (session: SessionSummary, needle: string): boolean =>
  [session.title, session.cwd, session.summary].some((field) => field.toLowerCase().includes(needle));

function listing<R extends SessionRow>(results: Report<R>[], limit: number, newestFirst: boolean): { machines: MachineReport[]; matching: number; sessions: R[] } {
  const rows = results.flatMap((entry) => entry.rows);
  const ordered = newestFirst ? rows.toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt)) : rows;
  return { machines: results.map((entry) => entry.report), matching: rows.length, sessions: ordered.slice(0, limit) };
}

/** Answers name a machine "<display name> (<configured name>)" when they differ, else by its configured name; both forms are accepted back. */
type Labels = Map<string, string>;
const labelsOf = (known: KnownMachine[]): Labels => new Map(known.map((machine) => [machine.name, describeMachine(machine)]));
const named = <T extends { machine: string }>(labels: Labels, rows: T[]): T[] => rows.map((row) => ({ ...row, machine: labels.get(row.machine) ?? row.machine }));
const relabel = <R extends SessionRow>(labels: Labels, found: { machines: MachineReport[]; matching: number; sessions: R[] }): { machines: MachineReport[]; matching: number; sessions: R[] } =>
  ({ ...found, machines: named(labels, found.machines), sessions: named(labels, found.sessions) });
const only = (known: KnownMachine[], wanted: string | null): string | null => (wanted === null ? null : resolveKnown(known, wanted));

/** Each machine report also says which coding agents the machine has and what each can do. */
const withAgents = <R extends SessionRow>(known: KnownMachine[], found: { machines: MachineReport[]; matching: number; sessions: R[] }): { machines: MachineReport[]; matching: number; sessions: R[] } =>
  ({ ...found, machines: found.machines.map((report) => ({ ...report, agents: [...(known.find((machine) => machine.name === report.machine)?.agents ?? [])] })) });

function reads(machines: Machine[]): Reads {
  return {
    async listSessions(query: ListQuery): Promise<SessionListing> {
      const known = await knownMachines(machines);
      const pick = (machine: string, session: SessionSummary): SessionRow | null =>
        query.status === null || session.status === query.status ? sessionRow(machine, session) : null;
      return relabel(labelsOf(known), withAgents(known, listing(await across(machines, only(known, query.machine), visibleRead, pick), query.limit, false)));
    },
    async searchSessions(query): Promise<SessionSearch> {
      const known = await knownMachines(machines);
      const needle = query.text.toLowerCase();
      const pick = (machine: string, session: SessionSummary): SearchRow | null =>
        matchesText(session, needle) ? { ...sessionRow(machine, session), cwd: session.cwd } : null;
      return relabel(labelsOf(known), withAgents(known, listing(await across(machines, only(known, query.machine), fullRead, pick), query.limit, true)));
    },
    async pendingRequests(query): Promise<PendingRequest[]> {
      const known = await knownMachines(machines);
      const labels = labelsOf(known);
      if (query.sessionId !== null) {
        if (query.machine === null) throw new FardeskError("invalid_request", "pending_requests needs the machine together with sessionId");
        return named(labels, await requestsOf(machines, resolveKnown(known, query.machine), { id: query.sessionId, title: query.sessionId }));
      }
      const waiting = await across(machines, only(known, query.machine), visibleRead, (machine, session) => (session.status === "waiting" ? sessionRow(machine, session) : null));
      const rows = waiting.flatMap((entry) => entry.rows);
      const found = await Promise.allSettled(rows.map(async (row) => requestsOf(machines, row.machine, row)));
      return named(labels, found.flatMap((result, index) => (result.status === "fulfilled" ? result.value : unreadable(rows[index], result.reason))));
    },
  };
}

/**
 * A failure record from the machine that wrote it. The hub answers for its members: a failure of the forward itself (the
 * member offline, an upload cut off) is written on the hub, so a record the named member does not keep is looked for on
 * this machine too, and then says where it was found.
 */
function failureReader(machines: Machine[], ownName: string, on: On): Pick<CoordinatorBackend, "readFailure" | "noteFailureIssue"> {
  return {
    noteFailureIssue: async (machine, failureId, issue, onOwnMachine) => (await on(onOwnMachine ? ownName : machine)).noteFailureIssue(failureId, issue),
    async readFailure(machine, failureId): Promise<FailureReading> {
      const target = await resolveMachine(machines, machine);
      try {
        return await (await on(target)).failure(failureId);
      } catch (error) {
        if (!(error instanceof FardeskError) || error.code !== "not_found" || target === ownName) throw error;
        const own = await requireEndpoint(machines, ownName).failure(failureId).catch(() => null);
        if (own === null) throw error;
        return { ...own, foundOn: `${ownName}, not ${target}: this machine wrote it while it passed the request on to ${target}` };
      }
    },
  };
}

/** Gives a machine a display name; refused when another machine already has that name (configured or display, any case). */
function renamer(machines: Machine[]): Pick<CoordinatorBackend, "renameMachine"> {
  return {
    async renameMachine(machine, name): Promise<string> {
      const known = await knownMachines(machines);
      const target = resolveKnown(known, machine);
      await requireEndpoint(machines, target).renameMachine(checkedDisplayName(name, target, known));
      return target;
    },
  };
}

const refuseApproval = (what: string): never => {
  throw new FardeskError("unsupported", `the Coordinator may not approve ${what}: set coordinator.mayApprove to true in config.json to allow it`);
};

/** Without `coordinator.mayApprove` the coordinator may deny a request but never allow one: that stays with the human. */
function guardApproval(mayApprove: boolean, decision: PermissionDecision): void {
  if (!mayApprove && decision !== "deny" && decision !== "revise") refuseApproval("permission requests");
}

/** A Claude Code dialog answer can spend quota or approve something (extra usage, a trust prompt), so it is an approval too (L17); a plain question's option is not. */
function guardDialog(mayApprove: boolean): void {
  if (!mayApprove) refuseApproval("dialogs (a dialog answer can spend quota or approve something)");
}

function actions(on: On, mayApprove: boolean): Actions {
  return {
    readActivity: async (machine, sessionId, limit) => (await (await on(machine)).activity(sessionId, limit)).items.map(activityLine),
    sendMessage: async (machine, sessionId, text) => (await on(machine)).message(sessionId, text),
    spawnSession: async (machine, request) => (await on(machine)).spawn(request),
    stopSession: async (machine, sessionId) => (await on(machine)).stop(sessionId),
    findFolders: async (machine, query, limit) => (await on(machine)).folders(query, limit),
    decidePermission: async (machine, sessionId, requestId, { decision, message }): Promise<void> => {
      guardApproval(mayApprove, decision);
      await (await on(machine)).decide(sessionId, requestId, decision, message);
    },
    answerQuestion: async (machine, sessionId, requestId, option) => (await on(machine)).answer(sessionId, requestId, option),
    answerDialog: async (machine, sessionId, requestId, answer): Promise<void> => {
      guardDialog(mayApprove);
      await (await on(machine)).answerDialog(sessionId, requestId, answer);
    },
    resumeSession: async (machine, sessionId) => (await on(machine)).resume(sessionId),
    clearSession: async (machine, sessionId) => (await on(machine)).clear(sessionId),
    compactSession: async (machine, sessionId) => (await on(machine)).compact(sessionId),
    takeoverSession: async (machine, sessionId) => (await on(machine)).takeover(sessionId),
    setSessionImage: async (machine, sessionId, picture) => (await on(machine)).setImage(sessionId, picture),
    clearSessionImage: async (machine, sessionId, by) => (await on(machine)).clearImage(sessionId, by),
    labelSession: async (machine, sessionId, request) => (await on(machine)).label(sessionId, request),
    hideSession: async (machine, sessionId) => (await on(machine)).hide(sessionId),
    async endSession(machine, sessionId): Promise<string> {
      await (await on(machine)).kill(sessionId);
      return sessionId;
    },
  };
}

/** currentSession = the coordinator's own session id: the one a tapped notification opens and report_bug asks in; `reports`: the question gate and the paired devices (services.ts). */
export function createCoordinatorBackend(config: BackendConfig, services: LocalServices, currentSession: () => string | null, reports?: ReportWiring): CoordinatorBackend {
  const machines = machinesOf(config, services);
  const on: On = async (machine) => requireEndpoint(machines, await resolveMachine(machines, machine));
  return {
    ...reads(machines),
    ...renamer(machines),
    ...actions(on, config.coordinator.mayApprove),
    ...failureReader(machines, config.name, on),
    bugReports: createReportDesk({ config, services, machines, currentSession }, reports),
    updateMachines: async () => updateAll(machines, config.name, services.verifyUpdatePackage),
    async notifyPhone(title, body): Promise<number> {
      const sessionId = currentSession();
      if (sessionId === null) throw new FardeskError("conflict", "the coordinator session has no id yet");
      return services.notifyPhone(sessionId, title, body);
    },
  };
}
