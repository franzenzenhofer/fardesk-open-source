// A member that takes over while its hub is away: it becomes the hub for the phones, reaches the other computers with its
// own keys and runs the Coordinator on its copy of the chat. The hub appoints it (hub/standIns.ts); a phone that does not
// reach the hub asks it to take over; it refuses as long as it reaches the hub itself or another stand-in is at work, so
// only one Coordinator acts.
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { hubUrlOf } from "../auth/hubPairing.js";
import type { Config } from "../config/config.js";
import type { HubReason } from "../contract/schema.js";
import { FardeskError } from "../core/errors.js";
import { readJsonState, writeJsonState } from "../core/jsonState.js";
import type { Logger } from "../core/log.js";
import { NOTHING_ELSEWHERE } from "../coordinator/chatPart.js";
import { createHub } from "../hub/hub.js";
import type { Hub, HubWiring } from "../hub/hub.js";
import { probePeer, RECHECK_TIMEOUT_MS } from "../hub/probe.js";
import type { Services } from "../service/types.js";
import { appointmentSchema } from "./shape.js";
import type { Appointment } from "./shape.js";

const STAND_IN_FILE = "stand-in.json";
const NOBODY: Appointment = { hub: "none", standIns: [], computers: [], links: [], limits: { fullTools: false, mayApprove: false } };
/** The hub is away only when nothing at all answers there; a refusal or an error is an answer. */
const AWAY: readonly (HubReason | null)[] = ["not-reachable", "not-on-tailscale", "daemon-not-running"];
/** The Coordinator goes on once every computer was asked, or after this long. */
const LOOK_AROUND_MS = 2_000;
const LOOK_STEP_MS = 50;
/** Another stand-in that does not say within this time that it is at work is taken for asleep. */
const OTHERS_WITHIN_MS = 3_000;
/** At work it looks this often whether it still has to be. */
const DUTY_LOOK_MS = 1_000;

export type StandInPost = {
  /** The hub's word: this computer stands in for it, and here are the keys; or it does no more. `unsupported` where that cannot be. */
  appoint(appointment: Appointment): void;
  /** The computers it holds a key for. */
  keysFor(): string[];
  /** Becomes the hub. `conflict` while the hub answers this computer or another stand-in is at work; `unsupported` when no hub appointed it. */
  takeOver(): Promise<void>;
  /** The hub is back. */
  handBack(): void;
  /** This daemon ends. */
  close(): void;
  /** What the hub routes work on while it stands in; null: it does not. */
  wiring(): HubWiring | null;
};

export type StandInParts = { config: Config; services: () => Services; log: Logger };

/** The config of the hub it becomes: the hub's computers with this computer's own keys. What the owner switched off for the Coordinator on either computer stays off. */
function asHub(config: Config, { links, limits }: Appointment): Config {
  const { coordinator } = config;
  return {
    ...config, hub: { ...config.hub, enabled: true, standIns: [] },
    peers: links.map(({ name, url }) => ({ name, url: url ?? hubUrlOf(config) })),
    coordinator: {
      ...coordinator, fullTools: coordinator.fullTools && limits.fullTools, mayApprove: coordinator.mayApprove && limits.mayApprove,
      peerTokens: Object.fromEntries(links.map(({ name, token }) => [name, token])),
    },
  };
}

const isAnswer = ({ online, reason }: { online: boolean; reason: HubReason | null }): boolean => online || !AWAY.includes(reason);

async function hubAnswers(config: Config, { hub, links }: Appointment): Promise<boolean> {
  const link = links.find(({ name }) => name === hub);
  if (link === undefined) throw new FardeskError("unsupported", "no hub made this computer its stand-in");
  return isAnswer(await probePeer({ name: hub, baseUrl: hubUrlOf(config), token: link.token }, RECHECK_TIMEOUT_MS));
}

/** The other stand-in that is at work now: a member says it runs the Coordinator only while it stands in. */
async function otherAtWork({ name: own }: Config, { standIns, links }: Appointment): Promise<string | undefined> {
  const others = links.filter(({ name }) => name !== own && standIns.includes(name));
  const looks = await Promise.all(others.map(async ({ name, url, token }) => (url === null ? null : probePeer({ name, baseUrl: url, token }, OTHERS_WITHIN_MS))));
  return others.find((_other, index) => looks[index]?.machine?.coordinatorEnabled === true)?.name;
}

/** Any answer of the hub ends the duty, a refusal too. When two stand-ins began at the same moment, the one the owner named first goes on. */
function isDutyOver(hub: Hub, { name: own }: Config, appointment: Appointment): boolean {
  const status = hub.peer(appointment.hub)?.status();
  const isHubBack = status !== undefined && status.reason !== "unknown" && isAnswer(status);
  const better = appointment.standIns.slice(0, Math.max(0, appointment.standIns.indexOf(own)));
  return isHubBack || better.some((name) => { const peer = hub.peer(name); return peer?.status().online === true && peer.cache.machine()?.coordinatorEnabled === true; });
}

async function lookAround(hub: Hub): Promise<void> {
  const until = Date.now() + LOOK_AROUND_MS;
  while (Date.now() < until && hub.state().machines.some(({ reason }) => reason === "unknown")) await sleep(LOOK_STEP_MS);
}

/** What the hub gave it, in its own file: a restart of this daemon keeps it. */
function appointmentIn(path: string): { get: () => Appointment; add: (next: Appointment) => void } {
  let kept = readJsonState(path, appointmentSchema, "stand-in keys", NOBODY);
  return {
    get: () => kept,
    add(next): void {
      const renewed = new Set(next.links.map(({ name }) => name));
      const links = [...kept.links.filter(({ name }) => !renewed.has(name)), ...next.links].filter(({ name }) => next.computers.includes(name));
      writeJsonState(path, { ...next, links });
      kept = { ...next, links };
    },
  };
}

type Duty = HubWiring & { close: () => void };

/** Becomes the hub: it watches the computers, and the Coordinator goes on here once it has seen them. `over`: another computer is the hub again. */
function begin({ config, services, log }: StandInParts, appointment: Appointment, over: () => void): Duty {
  const own = asHub(config, appointment);
  const { shift } = services();
  const hub = createHub(own, services(), { log, keptPerMember: 0 });
  const look = (): void => { if (isDutyOver(hub, config, appointment)) over(); };
  hub.onOnline(look);
  const timer = setInterval(look, DUTY_LOOK_MS);
  timer.unref();
  shift.begin(own);
  void shift.comeBack(async () => lookAround(hub).then(() => NOTHING_ELSEWHERE));
  log.info("stand_in_began", { hub: appointment.hub });
  return { hub, config: own, close: (): void => { clearInterval(timer); hub.close(); } };
}

/** The time at work: from the moment the hub does not answer until it is back, or another stand-in does the work. */
function work(parts: StandInParts, appointment: () => Appointment): Pick<StandInPost, "takeOver" | "handBack" | "close" | "wiring"> {
  let duty: Duty | null = null;
  let taking: Promise<void> | null = null;
  const handBack = (): void => {
    if (duty === null) return;
    duty.close();
    duty = null;
    parts.services().shift.end();
    parts.log.info("stand_in_ended");
  };
  const take = async (): Promise<void> => {
    const [isHubThere, other] = await Promise.all([hubAnswers(parts.config, appointment()), otherAtWork(parts.config, appointment())]);
    if (isHubThere) throw new FardeskError("conflict", `the hub ${appointment().hub} answers this computer: ask the hub`);
    if (other !== undefined) throw new FardeskError("conflict", `${other} stands in for the hub already: ask that computer`);
    duty = begin(parts, appointment(), handBack);
  };
  return {
    handBack,
    close: (): void => { duty?.close(); },
    wiring: () => duty,
    async takeOver(): Promise<void> {
      if (duty !== null) return;
      taking ??= take().finally(() => { taking = null; });
      await taking;
    },
  };
}

export function createStandInPost(parts: StandInParts): StandInPost {
  const { config, services } = parts;
  const appointment = appointmentIn(join(config.stateDir, STAND_IN_FILE));
  return {
    ...work(parts, appointment.get),
    keysFor: () => appointment.get().links.map(({ name }) => name),
    appoint(next): void {
      const { auth, shift: { never } } = services();
      if (config.hub.enabled || config.hubAddress === null) throw new FardeskError("unsupported", "this computer is no member of a hub");
      if (never !== null) throw new FardeskError("unsupported", never);
      appointment.add(next);
      if (!next.standIns.includes(config.name)) auth.dropPhoneKeys();
    },
  };
}
