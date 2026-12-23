// Who gets a piece of work (owner, 2026-12-23: "if there are suitable tabs open, it launches it in there, or else it starts
// a new one, and it always takes the token costs into account"). A fixed rule, so the choice costs no model call.
import { basename } from "node:path";
import type { FolderSearch } from "../contract/schema.js";
import { wordsOf } from "../folders/rank.js";
import { coldVerdict, tokenWords } from "../permissions/coldRule.js";
import type { ColdLimits } from "../permissions/coldRule.js";
import { CUT_LIMITS, isBusy } from "./cut.js";
import type { Chat, FleetMachine } from "./fleet.js";

export type WorkPlace = { machine: string; cwd: string };
export type WorkChoice =
  | { kind: "chat"; chat: Chat; why: string }
  | { kind: "folder"; place: WorkPlace; why: string }
  /** The words name more than one project: the owner says which. */
  | { kind: "several"; projects: string[] }
  | { kind: "none" };

/** From here a chat reads so much with every step that a new one costs less: the same size at which the Coordinator cuts its own. */
const LARGE_TOKENS = CUT_LIMITS.messageTokens;
const WORKTREES = "/.claude/worktrees/";

/** The project folder of a chat: a worktree inside a repository belongs to that repository. */
const rootOf = (cwd: string): string => cwd.split(WORKTREES)[0] ?? cwd;
const projectOf = (cwd: string): string => basename(rootOf(cwd));

/** The items whose project the words mean: the very name wins over a name that only contains the words. */
function meant<T>(items: readonly T[], cwdOf: (item: T) => string, project: string): T[] {
  const words = wordsOf(project);
  const path = project.trim().replace(/\/+$/, "");
  if (path.includes("/")) return items.filter((item) => rootOf(cwdOf(item)) === path);
  const named = items.filter((item) => words.every((word) => projectOf(cwdOf(item)).toLowerCase().includes(word)));
  const exact = named.filter((item) => projectOf(cwdOf(item)).toLowerCase().split(/[\s_-]+/).join(" ") === words.flatMap((word) => word.split(/[_-]+/)).join(" "));
  return exact.length > 0 ? exact : named;
}

const projectsIn = <T>(items: readonly T[], cwdOf: (item: T) => string): string[] => [...new Set(items.map((item) => projectOf(cwdOf(item))))];

/** Why the work does not go into this open chat; null: it does. */
function against({ session }: Chat, pause: ColdLimits, nowMs: number): string | null {
  if (session.capabilities?.includes("message") !== true) return "takes no messages";
  if (isBusy(session)) return "is busy";
  if (typeof coldVerdict(session, { ...pause, ask: true }, nowMs) === "object") return `would read its ${tokenWords(session.contextTokens ?? 0)} tokens again after the long pause`;
  return (session.contextTokens ?? 0) >= LARGE_TOKENS ? `is large (${tokenWords(session.contextTokens ?? 0)} tokens)` : null;
}

const byNewest = (a: Chat, b: Chat): number => b.session.updatedAt.localeCompare(a.session.updatedAt);

/** The place among the chats: the newest open chat of the project that is free, warm and small, else a new one in its folder. */
export function choiceFromChats(fleet: readonly FleetMachine[], project: string, pause: ColdLimits, nowMs: number): WorkChoice {
  const all = fleet.filter(({ online }) => online).flatMap(({ name, sessions }) => sessions.map((session) => ({ machine: name, session })));
  const cwdOf = ({ session }: Chat): string => session.cwd;
  const chats = meant(all, cwdOf, project).toSorted(byNewest);
  const projects = projectsIn(chats, cwdOf);
  const [newest] = chats;
  if (newest === undefined) return { kind: "none" };
  if (projects.length > 1) return { kind: "several", projects };
  const open = chats.filter(({ session }) => session.status !== "ended");
  const free = open.find((chat) => against(chat, pause, nowMs) === null);
  if (free !== undefined) return { kind: "chat", chat: free, why: `it is open, free and small (${tokenWords(free.session.contextTokens ?? 0)} tokens)` };
  const why = open[0] === undefined ? "no chat of this project is open" : `the open chat there ${against(open[0], pause, nowMs) ?? ""}`;
  return { kind: "folder", place: { machine: newest.machine, cwd: rootOf(newest.session.cwd) }, why };
}

export type FoundFolders = { machine: FleetMachine; folders: FolderSearch["folders"] };

/** The place among the folders of a project no listed chat ran in: one used before, then the computer with the least to do. */
export function choiceFromFolders(found: readonly FoundFolders[], project: string): WorkChoice {
  const all = found.flatMap(({ machine, folders }) => folders.map(({ path, recent }) => ({ machine, path, recent })));
  const folders = meant(all, ({ path }) => path, project);
  const projects = projectsIn(folders, ({ path }) => path);
  if (projects.length > 1) return { kind: "several", projects };
  const working = ({ sessions }: FleetMachine): number => sessions.filter(({ status }) => status === "working").length;
  const [best] = folders.toSorted((a, b) => Number(b.recent) - Number(a.recent) || working(a.machine) - working(b.machine));
  return best === undefined ? { kind: "none" } : { kind: "folder", place: { machine: best.machine.name, cwd: best.path }, why: "no chat of this project is open" };
}

/** Where the owner's projects live on each computer, for a project that does not exist yet: the folder most chats ran in. */
export function projectHomes(fleet: readonly FleetMachine[]): WorkPlace[] {
  return fleet.filter(({ online }) => online).flatMap(({ name, sessions }) => {
    const parents = sessions.map(({ cwd }) => rootOf(cwd)).map((cwd) => cwd.slice(0, cwd.lastIndexOf("/"))).filter((parent) => parent !== "");
    const counted = new Map<string, number>();
    for (const parent of parents) counted.set(parent, (counted.get(parent) ?? 0) + 1);
    const [most] = [...counted].toSorted(([, a], [, b]) => b - a);
    return most === undefined ? [] : [{ machine: name, cwd: most[0] }];
  });
}
