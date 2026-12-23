// The Coordinator's chat as the rest of the daemon offers it while it runs on this computer: one chat with one id
// (coordinator/chatId.ts) that always takes messages, whichever piece it runs in. Every service that names a chat by its id
// is led to the piece here. Whether it runs here is coordinatorShift.ts.
import type { AgentHostRuntime } from "../agents/types.js";
import type { AttachmentStore } from "../attachments/store.js";
import type { Config } from "../config/config.js";
import type { CoordinatorState, Machine, StreamEvent } from "../contract/schema.js";
import { errorFields } from "../core/errorFields.js";
import { FardeskError } from "../core/errors.js";
import type { Logger } from "../core/log.js";
import { COORDINATOR_ID, isCoordinatorChat } from "../coordinator/chatId.js";
import { CUT_LIMITS } from "../coordinator/cut.js";
import type { Memory } from "../coordinator/memory.js";
import type { Fleet, FleetMachine } from "../coordinator/fleet.js";
import { createCoordinator } from "../coordinator/session.js";
import type { Coordinator } from "../coordinator/session.js";
import { createWatches } from "../coordinator/watches.js";
import { createActivityPager } from "./activityPager.js";
import type { ActivityPager } from "./activityPager.js";
import { currentRow, emptyChat, listed, wholeFeed } from "./coordinatorChat.js";
import type { CoordinatorChat } from "./coordinatorChat.js";
import type { Closer, Core } from "./core.js";
import type { ActionResult, Services } from "./types.js";

/** How often the background looks whether the chat is quiet and its piece due for a cut, and whether a watched chat is done. */
const QUIET_LOOK_MS = 30_000;
const WATCH_LOOK_MS = 5_000;

/** Calls that take the chat's id first and mean the same for the Coordinator's chat as for any other: they go to its piece. */
const LED_TO_THE_PIECE = [
  "stop", "kill", "decide", "answer", "answerDialog", "chat", "screenDialog", "answerScreenDialog", "mute", "dismissAttention",
] as const satisfies readonly (keyof Services)[];
/** There is one Coordinator, and it keeps its place, its name and its picture. */
const REFUSED = ["fork", "openInTerminal", "hide", "label", "generateName", "setSessionImage", "clearSessionImage"] as const satisfies readonly (keyof Services)[];
type Mapped = Pick<Services, (typeof LED_TO_THE_PIECE)[number] | (typeof REFUSED)[number]>;

export type CoordinateParts = { config: Config; core: Core; attachments: AttachmentStore; deviceNames: () => string[]; log: Logger; closers: Closer[] };
/** What the Coordinator runs with: this computer's agent, the memory, and the other computers once a hub knows them. */
export type Crew = { host: AgentHostRuntime; memory: Memory; others: Fleet };
export type CoordinatorServices = Pick<Services, "coordinator" | "coordinatorState" | "coordinatorMemory" | "forgetCoordinatorNote" | "forgetCoordinator">;
/** What the daemon offers apart from the Coordinator; its lists do not show the pieces. */
export type Base = Omit<Services, "bus" | "auth" | "audit" | "close" | "shift" | "standIn" | keyof CoordinatorServices>;
/** The services with the Coordinator in them. */
export type Coordinated = Base & CoordinatorServices;

/** The services while the Coordinator runs on another computer, or nowhere. */
export function noCoordinator(base: Base, why: string): Coordinated {
  const refuse = (): never => { throw new FardeskError("unsupported", why); };
  return {
    ...base,
    coordinator: async () => Promise.reject(new FardeskError("unsupported", why)), coordinatorState: () => ({ sessionId: null }),
    coordinatorMemory: refuse, forgetCoordinatorNote: refuse, forgetCoordinator: async () => Promise.reject(new FardeskError("unsupported", why)),
  };
}

type Chat = CoordinatorChat & { base: Base; coordinator: Coordinator; attachments: AttachmentStore; page: ActivityPager };

const COMMANDS: Record<string, "clear" | "compact"> = { "/clear": "clear", "/compact": "compact" };

async function say({ coordinator }: Chat, text: string, attached: ReturnType<AttachmentStore["resolve"]>): Promise<ActionResult> {
  const command = attached.length === 0 ? COMMANDS[text.trim()] : undefined;
  await (command === undefined ? coordinator.send(text, attached) : coordinator.startAnew(command));
  return { sessionId: COORDINATOR_ID };
}

/** Every call of the two lists goes on to `base`; for the Coordinator's chat with the id of its piece, or not at all. */
function mapped({ base, diary, coordinator }: Chat): Mapped {
  type ById = (id: string, ...rest: unknown[]) => unknown;
  const mine = (id: string): boolean => isCoordinatorChat(diary, id);
  const led = (name: (typeof LED_TO_THE_PIECE)[number]): ById => (id, ...rest) => (base[name] as ById)(mine(id) ? (coordinator.current() ?? id) : id, ...rest);
  const refused = (name: (typeof REFUSED)[number]): ById => (id, ...rest) => {
    if (mine(id)) throw new FardeskError("unsupported", "there is one Coordinator, and it keeps its place, its name and its picture");
    return (base[name] as ById)(id, ...rest);
  };
  // One cast for both lists: each entry keeps its own signature (`Mapped`), only the first argument is looked at.
  return Object.fromEntries([...LED_TO_THE_PIECE.map((name) => [name, led(name)]), ...REFUSED.map((name) => [name, refused(name)])]) as Mapped;
}

type OwnWay = Pick<Services, "sessions" | "allSessions" | "activity" | "detail" | "message" | "clear" | "compact" | "resume" | "takeover" | "setModel" | "saveAttachment" | "readAttachment">;

/** The calls that work differently for a chat that runs in pieces and never ends. */
function ownWay(chat: Chat, memory: Memory): OwnWay {
  const { base, core, diary, coordinator, attachments, page } = chat;
  const mine = (id: string): boolean => isCoordinatorChat(diary, id);
  const always = Promise.resolve({ sessionId: COORDINATOR_ID });
  const anew = async (kind: "clear" | "compact"): Promise<ActionResult> => coordinator.startAnew(kind).then(async () => always);
  return {
    sessions: () => [...listed(chat), ...base.sessions()],
    allSessions: () => [...listed(chat), ...base.allSessions()],
    activity: (id, query) => (mine(id) ? page(wholeFeed(chat), id, query) : base.activity(id, query)),
    detail: (id, activityId) => base.detail(mine(id) ? (diary.pieceOf(activityId) ?? coordinator.current() ?? id) : id, activityId),
    async message(id, text, attachmentIds, from): ReturnType<Services["message"]> {
      if (!mine(id)) return base.message(id, text, attachmentIds, from);
      await say(chat, text, attachments.resolve(id, attachmentIds ?? []));
      return "delivered";
    },
    clear: async (id) => (mine(id) ? anew("clear") : base.clear(id)),
    compact: async (id) => (mine(id) ? anew("compact") : base.compact(id)),
    resume: async (id) => (mine(id) ? always : base.resume(id)),
    takeover: async (id) => (mine(id) ? always : base.takeover(id)),
    async setModel(id, model): Promise<ActionResult> {
      if (!mine(id)) return base.setModel(id, model);
      const piece = coordinator.current();
      if (piece !== null && core.store.find(piece)?.summary.status !== "ended") await base.setModel(piece, model);
      memory.chooseModel(model);
      return always;
    },
    saveAttachment: (id, upload) => (mine(id) ? attachments.save({ sessionId: coordinator.current() ?? COORDINATOR_ID, cwd: chat.shown.piece.cwd, ...upload }) : base.saveAttachment(id, upload)),
    readAttachment: (id, path) => (mine(id) ? attachments.readByPath(id, path) : base.readAttachment(id, path)),
  };
}

/** Whether something was said that must not get lost: the owner's message, or an answer that is done. */
function isWorthKeeping(event: StreamEvent, piece: string | null): boolean {
  if (event.type === "session") return event.session.status !== "working" && event.session.id === piece;
  return event.type === "activity" && event.activity.kind === "user" && event.sessionId === piece;
}

/** The diary follows what is said; the quiet look and the look for watched chats run in the background. Call the result to end both. */
function runInBackground(coordinator: Coordinator, core: Core, log: Logger): () => void {
  const failed = (error: unknown): void => { log.warn("coordinator_background_failed", errorFields(error)); };
  const unsubscribe = core.bus.subscribe((event) => { if (isWorthKeeping(event, coordinator.current())) coordinator.keep(); });
  const timers = [setInterval(() => { coordinator.lookQuietly().catch(failed); }, QUIET_LOOK_MS), setInterval(() => { coordinator.lookForDone().catch(failed); }, WATCH_LOOK_MS)];
  for (const timer of timers) timer.unref();
  return () => {
    timers.forEach(clearInterval);
    unsubscribe();
  };
}

/** The Coordinator with everything it needs of this daemon. */
function coordinatorOf(base: Base, { config, core, deviceNames, log }: CoordinateParts, { host, memory, others }: Crew, began: () => void): Coordinator {
  const { diary, store, broker } = core;
  const own = (): FleetMachine => ({ name: config.name, displayName: base.machine().displayName, online: true, sessions: base.sessions() });
  return createCoordinator({
    config, owned: host, diary, memory, watches: createWatches(memory, Date.now), limits: CUT_LIMITS, log, now: Date.now, fleet: () => [own(), ...others()],
    services: base, began,
    sessions: { all: () => store.list(), rows: (id) => (store.find(id) === undefined ? [] : store.activities(id)), look: (): void => { store.poll(); } },
    reports: { broker, deviceNames },
  });
}

/** The Coordinator running on this computer. `end`: it stops to look around; the chat itself is left with `coordinator.leave()`. */
export type Acting = { services: Coordinated; chat: CoordinatorChat; coordinator: Coordinator; end: () => void };

/** `parts.config`: the computers it works with; on a stand-in that is the hub's list, with the stand-in's own keys. */
export function act(base: Base, parts: CoordinateParts, crew: Crew): Acting {
  const { config, core, attachments, log } = parts;
  const { memory } = crew;
  // The apps get the row now: the list may have told of the piece while the chat still ran in the one before, or not know it yet.
  const began = (): void => {
    core.store.poll();
    core.bus.publish({ type: "session", session: currentRow(chat) });
  };
  const coordinator = coordinatorOf(base, parts, crew, began);
  const chat: Chat = { base, core, diary: core.diary, coordinator, attachments, page: createActivityPager(config, attachments.picture), summaryChars: config.summaryMaxChars, shown: { piece: emptyChat(config, core, core.agents.forStart(undefined).descriptor.id) } };
  const services: Coordinated = {
    ...base, ...mapped(chat), ...ownWay(chat, memory),
    machine: (): Machine => ({ ...base.machine(), coordinatorEnabled: true }),
    coordinator: async (prompt) => say(chat, prompt, []),
    coordinatorState(): CoordinatorState {
      const [row] = listed(chat);
      return row === undefined ? { sessionId: null } : { sessionId: row.id, status: row.status };
    },
    coordinatorMemory: () => ({ notes: [...memory.notes()] }),
    forgetCoordinatorNote: (noteId): void => { memory.forget(noteId); },
    forgetCoordinator: async () => coordinator.startAnew("forget"),
  };
  return { services, chat, coordinator, end: runInBackground(coordinator, core, log) };
}
