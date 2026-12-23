// Whether the Coordinator runs on this computer right now. On the hub, and on a computer without one, it always does. On a
// member it runs only while that member stands in for its hub (standIn/post.ts); before and after, the member keeps a copy
// of the chat and refuses the calls. The rest of the daemon does not know the difference: each call is led to what holds now.
import { join } from "node:path";
import type { Config } from "../config/config.js";
import { withoutCoordinator } from "../coordinator/chatId.js";
import { takePart } from "../coordinator/chatPart.js";
import type { ChatPart, ChatReport, Elsewhere } from "../coordinator/chatPart.js";
import type { DiaryRow } from "../coordinator/diary.js";
import type { Fleet, FleetMachine } from "../coordinator/fleet.js";
import { MEMORY_FILE, openMemory } from "../coordinator/memory.js";
import type { MemoryState } from "../coordinator/memory.js";
import { placeOf } from "../coordinator/note.js";
import { coordinatorPlace, coordinatorRefusal } from "../coordinator/placement.js";
import { errorFields } from "../core/errorFields.js";
import { act, noCoordinator } from "./coordinate.js";
import type { Acting, Base, Coordinated, CoordinateParts } from "./coordinate.js";
import { outerBus, withoutPieces } from "./coordinatorChat.js";
import type { Services } from "./types.js";

export type CoordinatorShift = {
  /** Why the Coordinator can never run on this computer; null: it can. */
  readonly never: string | null;
  /** The Coordinator runs here from now on, for the computers of `config`; `comeBack` lets it go on with the chat. */
  begin(config: Config): void;
  /** Goes on where the chat stands, with what was said `elsewhere` meanwhile. */
  comeBack(elsewhere?: () => Promise<Elsewhere>): Promise<void>;
  /** Another computer goes on: calls are refused at once, the answer on its way is finished in the background. */
  end(): void;
  /** The hub's live lists of the other computers: what the Coordinator knows about their chats without asking. */
  joinFleet(others: Fleet): void;
  /** What was said on this computer, for the hub that was away. */
  report(): ChatReport;
  /** What was said on another computer. */
  take(part: ChatPart | ChatReport): Promise<void>;
  memory(): MemoryState;
  /** Every row after the row `id` (null: all of them). */
  rowsAfter(id: string | null): readonly DiaryRow[];
  /** Called with the rows that came in; with none when only the memory changed. */
  onChanged(listener: (rows: readonly DiaryRow[]) => void): void;
};

/** `leaving`: how many turns here have ended but still finish an answer. */
type Now = { acting: Acting | null; leaving: number; back: Promise<void>; others: Fleet };

/** Each call goes to the services that hold at that moment. */
function ledTo(away: Coordinated, now: Now): Coordinated {
  type Call = (...rest: unknown[]) => unknown;
  const led = (name: string): Call => (...rest) => ((now.acting?.services ?? away) as unknown as Record<string, Call>)[name]?.(...rest);
  // One cast: every entry of the services is a function and keeps its own signature.
  return Object.fromEntries(Object.keys(away).map((name) => [name, led(name)])) as unknown as Coordinated;
}

type ShiftParts = { base: Base; parts: CoordinateParts; now: Now; never: string | null };

type Turns = Pick<CoordinatorShift, "begin" | "comeBack" | "end" | "take">;

/** Everyone reads the lists again, and a chat that is open its newest page. */
const announce = ({ base, parts: { core: { bus } } }: ShiftParts): void => { bus.publish({ type: "hello", machine: base.machine(), sessions: [] }); };

/** Who acts: the beginning, the end, and what comes in from other computers meanwhile. */
function turns(shift: ShiftParts, memory: ReturnType<typeof openMemory>): Turns {
  const { base, parts, parts: { core, log }, now, never } = shift;
  const host = core.agents.host();
  const failed = (error: unknown): void => { log.warn("coordinator_background_failed", errorFields(error)); };
  const take = async (part: ChatPart | ChatReport): Promise<void> => {
    if (now.acting === null) takePart({ diary: core.diary, memory }, part);
    else if (await now.acting.coordinator.adopt(part)) announce(shift);
  };
  return {
    take,
    begin(config): void {
      if (never !== null || host === undefined || now.acting !== null) return;
      now.acting = act(base, { ...parts, config }, { host, memory, others: () => now.others() });
      announce(shift);
    },
    async comeBack(elsewhere): Promise<void> {
      now.back = now.acting?.coordinator.comeBack(elsewhere).catch(failed) ?? Promise.resolve();
      return now.back;
    },
    end(): void {
      const { acting } = now;
      if (acting === null) return;
      now.acting = null;
      acting.end();
      now.leaving += 1;
      // Its last words come in like those of another computer: somebody may act here again by then.
      void acting.coordinator.leave().then(async (rows) => take({ rows, memory: memory.state() })).catch(failed).finally(() => { now.leaving -= 1; });
      announce(shift);
    },
  };
}

function createShift(shift: ShiftParts): CoordinatorShift {
  const { parts: { config, core: { diary, store } }, now, never } = shift;
  const memory = openMemory(join(config.stateDir, MEMORY_FILE), () => new Date());
  const isFromHere = ({ piece }: DiaryRow): boolean => piece === placeOf(config.name) || store.find(piece) !== undefined;
  return {
    never, ...turns(shift, memory),
    joinFleet: (others): void => { now.others = (): FleetMachine[] => others().map((machine) => ({ ...machine, sessions: withoutCoordinator(machine.sessions) })); },
    report: (): ChatReport => ({ rows: diary.rows().filter(isFromHere), memory: memory.state(), known: diary.rows().findLast((row) => !isFromHere(row))?.activity.id ?? null, busy: now.leaving > 0 }),
    memory: () => memory.state(),
    rowsAfter: (id) => diary.after(id),
    onChanged(listener): void {
      diary.onAdded(listener);
      memory.onChanged(() => { listener([]); });
    },
  };
}

/** The services with the Coordinator in them, the bus everyone outside listens to, and the shift. */
export function coordinate(daemon: Base, parts: CoordinateParts): Coordinated & Pick<Services, "bus" | "shift"> {
  const { config, core, closers } = parts;
  const base: Base = { ...daemon, ...withoutPieces(core.diary, daemon) };
  const place = coordinatorPlace(config);
  const never = place === "off" || core.agents.host() === undefined ? coordinatorRefusal("off") : null;
  const now: Now = { acting: null, leaving: 0, back: Promise.resolve(), others: () => [] };
  const shift = createShift({ base, parts, now, never });
  const services = ledTo(noCoordinator(base, coordinatorRefusal(place)), now);
  closers.push(async () => {
    now.acting?.end();
    await now.back;
  });
  if (place === "here") {
    shift.begin(config);
    // A hub with stand-ins asks them first what was said meanwhile (hub/standIns.ts).
    if (config.hub.standIns.length === 0) void shift.comeBack();
  }
  return { ...services, shift, bus: outerBus(core.bus, () => ({ diary: core.diary, chat: now.acting?.chat ?? null, machine: services.machine, sessions: services.sessions })) };
}
