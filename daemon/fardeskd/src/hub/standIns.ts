// The hub looks after its stand-ins (config `hub.standIns`, standIn/post.ts): each gets a key of its own at every computer,
// every new row of the Coordinator's chat and the memory. After the hub was away it first takes back what was said on them.
import { join } from "node:path";
import { z } from "zod";
import { MASTER_ROUTE } from "../auth/masterRoutes.js";
import { nodeKeySchema, standInHolder } from "../auth/nodeKeys.js";
import type { NodeKeyRequest } from "../auth/nodeKeys.js";
import type { Config } from "../config/config.js";
import { okResultSchema } from "../contract/schema.js";
import type { ErrorCode, Peer, StandInKeys } from "../contract/schema.js";
import { NOTHING_ELSEWHERE } from "../coordinator/chatPart.js";
import type { Elsewhere } from "../coordinator/chatPart.js";
import type { DiaryRow } from "../coordinator/diary.js";
import { request } from "../coordinator/remote.js";
import { MAX_ANSWER_BYTES } from "../core/boundedRead.js";
import { errorFields } from "../core/errorFields.js";
import { FardeskError } from "../core/errors.js";
import { readJsonState, writeJsonState } from "../core/jsonState.js";
import type { Logger } from "../core/log.js";
import { MAX_JSON_BYTES } from "../server/boundedBody.js";
import type { Services } from "../service/types.js";
import { standInReportSchema } from "../standIn/shape.js";
import type { Appointment, StandInLink, StandInReport } from "../standIn/shape.js";
import { forgetDevices } from "./forget.js";
import type { Hub } from "./hub.js";
import { retryTimers } from "./memberPost.js";

const STAND_INS_FILE = "hub-stand-ins.json";
/** After a start the Coordinator waits this long at most for a stand-in that does not answer. */
const FIRST_ASK_MS = 3_000;
/** A stand-in that is still answering, or that could not take something, is asked again after this long. */
const AGAIN_MS = 5_000;
/** A stand-in that has not answered at the start of the hub is away when it has not come online after so many probes either. */
const LATE_PROBES = 6;
/** The rows of one request; the rest of the body has room for the memory. */
const ROWS_BYTES = MAX_JSON_BYTES / 2;

export type StandInParts = { config: Config; hub: Hub; services: Services; log: Logger };
/** For each stand-in: `introduced`, the computers whose keys it got since this hub started; `owed`, the rows (by id) it has not got yet. */
type Desk = StandInParts & { introduced: Map<string, Set<string>>; owed: Map<string, Set<string>> };

function memberOf({ config }: Pick<StandInParts, "config">, name: string): { peer: Peer; token: string } {
  const peer = config.peers.find((candidate) => candidate.name === name);
  const token = config.coordinator.peerTokens[name];
  if (peer === undefined || token === undefined) throw new FardeskError("unsupported", `${name} is not linked to this hub`);
  return { peer, token };
}

const isOnline = (hub: Hub, name: string): boolean => hub.peer(name)?.status().online === true;

async function reportOf(desk: StandInParts, name: string, timeoutMs?: number): Promise<StandInReport> {
  const { peer, token } = memberOf(desk, name);
  return request(peer, token, { method: "GET", path: MASTER_ROUTE.standInChat, limit: MAX_ANSWER_BYTES, ...(timeoutMs === undefined ? {} : { timeoutMs }) }, standInReportSchema);
}

/** The rows in portions a request can carry; one portion without rows still brings the memory. */
function portions(rows: readonly DiaryRow[]): DiaryRow[][] {
  const all: DiaryRow[][] = [[]];
  let bytes = 0;
  for (const row of rows) {
    const size = Buffer.byteLength(JSON.stringify(row));
    if (bytes > 0 && bytes + size > ROWS_BYTES) {
      all.push([]);
      bytes = 0;
    }
    all.at(-1)?.push(row);
    bytes += size;
  }
  return all;
}

const owe = ({ owed }: Desk, name: string, rows: readonly DiaryRow[]): void => { owed.set(name, new Set([...(owed.get(name) ?? []), ...rows.map(({ activity }) => activity.id)])); };

/** Brings the stand-in what it is owed, in the order of the chat, and the memory. What does not get through stays owed; what was forgotten meanwhile is owed no more. */
async function handOver(desk: Desk, name: string): Promise<void> {
  const { owed, services: { shift } } = desk;
  const { peer, token } = memberOf(desk, name);
  const rows = shift.rowsAfter(null).filter(({ activity }) => owed.get(name)?.has(activity.id) === true);
  owed.set(name, new Set(rows.map(({ activity }) => activity.id)));
  for (const portion of portions(rows)) {
    await request(peer, token, { method: "POST", path: MASTER_ROUTE.standInChat, body: { rows: portion, memory: shift.memory() } }, okResultSchema);
    for (const { activity } of portion) owed.get(name)?.delete(activity.id);
  }
}

/** A key for `holder` at one computer: at the hub itself directly, at a member with the hub's own right there. */
async function keyAt(desk: StandInParts, name: string, order: NodeKeyRequest): Promise<string> {
  if (name === desk.config.name) return desk.services.auth.issueNodeKey(order).token;
  const { peer, token } = memberOf(desk, name);
  return (await request(peer, token, { method: "POST", path: MASTER_ROUTE.nodeKey, body: order }, nodeKeySchema)).token;
}

/** One computer that refuses (the key was revoked there, or it is too old) holds up no other. */
async function linkTo(desk: Desk, name: string, order: NodeKeyRequest): Promise<StandInLink[]> {
  try {
    const url = name === desk.config.name ? null : memberOf(desk, name).peer.url;
    return [{ name, url, token: await keyAt(desk, name, order) }];
  } catch (error) {
    desk.log.warn("stand_in_key_refused", { at: name, holder: order.holder, ...errorFields(error) });
    return [];
  }
}

/** Brings the stand-in its keys: once for every computer since this hub started, as soon as both answer. A computer that refused is asked again when any computer comes online. */
async function introduce(desk: Desk, name: string): Promise<void> {
  const { config, config: { coordinator: { fullTools, mayApprove } }, hub, introduced, services } = desk;
  const { peer, token } = memberOf(desk, name);
  const done = introduced.get(name) ?? new Set<string>();
  const computers = hub.machineNames().filter((computer) => computer !== name);
  const reached = computers.filter((computer) => !done.has(computer) && (computer === config.name || isOnline(hub, computer)));
  if (reached.length === 0) return;
  const order: NodeKeyRequest = { holder: standInHolder(name), name: `Stand-in ${name}`, node: await services.auth.nodeAt(new URL(peer.url).hostname) };
  const links = (await Promise.all(reached.map(async (computer) => linkTo(desk, computer, order)))).flat();
  await request(peer, token, { method: "POST", path: MASTER_ROUTE.standIn, body: { hub: config.name, standIns: config.hub.standIns, computers, links, limits: { fullTools, mayApprove } } satisfies Appointment }, okResultSchema);
  introduced.set(name, new Set([...done, ...links.map((link) => link.name)]));
}

/** The stand-in answers again: what was said there comes here, what was said here goes there. True: ask again, it is still answering. */
async function catchUp(desk: Desk, name: string): Promise<boolean> {
  const { services: { shift }, introduced } = desk;
  const report = await reportOf(desk, name);
  await shift.take(report);
  introduced.set(name, new Set([...(introduced.get(name) ?? [])].filter((computer) => report.keysFor.includes(computer))));
  owe(desk, name, shift.rowsAfter(report.known));
  await handOver(desk, name);
  await introduce(desk, name);
  return report.busy;
}

/** Tells a computer that it is no stand-in any more: it forgets its keys and those of the phones there. */
async function dismiss(parts: StandInParts, name: string): Promise<void> {
  const { config } = parts;
  const { peer, token } = memberOf(parts, name);
  await request(peer, token, { method: "POST", path: MASTER_ROUTE.standIn, body: { hub: config.name, standIns: config.hub.standIns, computers: [], links: [], limits: { fullTools: false, mayApprove: false } } satisfies Appointment }, okResultSchema);
}

/** The names of the last start: one that is no stand-in any more loses its keys everywhere, and hears it as soon as it answers; until then its name is kept. */
function dismissFormer(parts: StandInParts): void {
  const { config, hub, services, log } = parts;
  const path = join(config.stateDir, STAND_INS_FILE);
  const before = readJsonState(path, z.array(z.string()), "stand-ins of this hub", []);
  const former = before.filter((name) => !config.hub.standIns.includes(name));
  const untold = new Set(former.filter((name) => config.peers.some((peer) => peer.name === name)));
  const keepNames = (): void => { writeJsonState(path, [...config.hub.standIns, ...untold]); };
  if (before.join() !== [...config.hub.standIns, ...untold].join()) keepNames();
  if (former.length === 0) return;
  const holders = former.map(standInHolder);
  services.auth.dropNodeKeys(holders);
  void forgetDevices(hub.fanOut, holders.map((id) => ({ id, apnsToken: null })), log);
  hub.onOnline((name) => {
    if (!untold.has(name)) return;
    dismiss(parts, name).then(() => { untold.delete(name); keepNames(); }).catch((error: unknown) => { log.warn("stand_in_not_dismissed", { standIn: name, ...errorFields(error) }); });
  });
}

/** "Not now": nothing answered, the computer is busy, or its Tailscale is away for the moment. */
const PASSING: ReadonlySet<ErrorCode> = new Set(["internal", "machine_offline", "rate_limited", "tailscale_unavailable"]);
/** What the stand-in itself refuses (it is too old, its Coordinator is off) stays refused until it changes: it is not asked again and again. */
export const isRefusal = (error: unknown): boolean => error instanceof FardeskError && !PASSING.has(error.code);

/** One thing after the other for each stand-in; what did not get through is caught up a little later. */
function errands(desk: Desk): { run: (name: string, errand: () => Promise<boolean>) => void; close: () => void } {
  const last = new Map<string, Promise<void>>();
  const again = retryTimers((name) => { if (isOnline(desk.hub, name)) run(name, async () => catchUp(desk, name)); }, AGAIN_MS);
  const run = (name: string, errand: () => Promise<boolean>): void => {
    const step = async (): Promise<void> => {
      try {
        if (await errand()) again.later(name);
      } catch (error) {
        desk.log.warn("stand_in_not_up_to_date", { standIn: name, ...errorFields(error) });
        if (!isRefusal(error)) again.later(name);
      }
    };
    last.set(name, (last.get(name) ?? Promise.resolve()).then(step));
  };
  return { run, close: (): void => { again.close(); } };
}

/** What the stand-ins say at the start of this hub. `silent`: the ones that gave no answer in time; one that refuses does not run the chat. */
async function firstReports(desk: Desk, standIns: readonly string[]): Promise<Elsewhere & { silent: string[] }> {
  const answers = await Promise.allSettled(standIns.map(async (name) => reportOf(desk, name, FIRST_ASK_MS)));
  const reports = answers.flatMap((answer) => (answer.status === "fulfilled" ? [answer.value] : []));
  const silent = standIns.filter((_name, index) => { const answer = answers[index]; return answer?.status === "rejected" && !isRefusal(answer.reason); });
  return { reports, silent, isAll: silent.length === 0 };
}

/**
 * The Coordinator of this hub begins with what its stand-ins say. One that is silent may be answering the last message
 * right now: that message is left alone until the stand-in reports (`catchUp`), or has stayed away.
 */
function comeBack(desk: Desk): { close: () => void } {
  const { config: { hub: { standIns, probeMs } }, hub, services: { shift } } = desk;
  let late: NodeJS.Timeout | undefined;
  void shift.comeBack(async () => {
    const first = await firstReports(desk, standIns);
    late = setTimeout(() => {
      if (first.silent.length > 0 && !first.silent.some((name) => isOnline(hub, name))) void shift.comeBack(async () => Promise.resolve(NOTHING_ELSEWHERE));
    }, probeMs * LATE_PROBES);
    late.unref();
    return first;
  });
  return { close: (): void => { clearTimeout(late); } };
}

/** Starts the Coordinator of this hub with what its stand-ins know, and keeps them up to date from then on. */
export function lookAfterStandIns(parts: StandInParts): { close: () => void } {
  const { config: { hub: { standIns } }, hub, services: { shift } } = parts;
  dismissFormer(parts);
  if (standIns.length === 0) return { close: (): void => undefined };
  const desk: Desk = { ...parts, introduced: new Map(), owed: new Map() };
  const { run, close } = errands(desk);
  /** `errand`: true asks for another catching up. */
  const forEachOnline = (errand: (standIn: string) => Promise<boolean>): void => {
    for (const standIn of standIns.filter((name) => isOnline(hub, name))) run(standIn, async () => errand(standIn));
  };
  const start = comeBack(desk);
  hub.onOnline((name) => {
    forEachOnline(async (standIn) => {
      if (standIn === name) return catchUp(desk, standIn);
      await introduce(desk, standIn);
      return false;
    });
  });
  shift.onChanged((rows) => {
    for (const standIn of standIns) owe(desk, standIn, rows);
    forEachOnline(async (standIn) => {
      await handOver(desk, standIn);
      return false;
    });
  });
  return { close: (): void => { start.close(); close(); } };
}

/** The keys a paired phone gets for the stand-ins that answer now, so it can go there while the hub is away. One that cannot answer now is in neither list. */
export async function keysForPhone(parts: StandInParts, deviceId: string): Promise<StandInKeys> {
  const { config, hub, log } = parts;
  const order = parts.services.auth.orderFor(deviceId);
  const refused: string[] = [];
  const keys = await Promise.all(config.hub.standIns.filter((name) => isOnline(hub, name)).map(async (name) => {
    try {
      return [{ name, url: memberOf(parts, name).peer.url, token: await keyAt(parts, name, order) }];
    } catch (error) {
      log.warn("stand_in_key_refused", { at: name, holder: deviceId, ...errorFields(error) });
      if (isRefusal(error)) refused.push(name);
      return [];
    }
  }));
  return { standIns: keys.flat(), refused };
}
