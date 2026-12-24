// Three real daemons on loopback, a hub, its stand-in and one more computer, and a phone that is paired with the hub.
import { fileURLToPath } from "node:url";
import { expect } from "vitest";
import { hubStateSchema, loginResultSchema, pairCodeResultSchema, standInKeysSchema } from "../../src/contract/schema.js";
import type { HubState, SessionSummary, StandInKeys } from "../../src/contract/schema.js";
import { COORDINATOR_ID } from "../../src/coordinator/chatId.js";
import type { ChatPart } from "../../src/coordinator/chatPart.js";
import type { DiaryRow } from "../../src/coordinator/diary.js";
import { EMPTY_MEMORY } from "../../src/coordinator/memory.js";
import { TAKE_OVER_PATH } from "../../src/standIn/shape.js";
import { restartTestDaemon, startTestDaemon, TEST_TOKEN } from "./daemon.js";
import type { TestDaemon } from "./daemon.js";
import { waitUntil } from "./env.js";
import { freePort } from "./ports.js";

export const HUB = "Linux";
export const STAND_IN = "Studio";
export const MEMBER = "Laptop";
const TAILNET_HUB = "100.64.0.1";
const FAKE_CLAUDE = fileURLToPath(new URL("./fakeDialogClaude.mjs", import.meta.url));
const PEERS = [STAND_IN, MEMBER] as const;

type Overrides = Record<string, unknown>;
type Answer = { status: number; json: unknown };

export type StandInRig = {
  hub: () => TestDaemon;
  standIn: TestDaemon;
  member: TestDaemon;
  /** The phone, with its own token at the hub. */
  phone: { id: string; token: string };
  /** The hub starts again in its folders, on its port. `limits`: of its Coordinator. */
  hubBack: (hub?: Overrides, limits?: Overrides) => Promise<void>;
  /** The keys the phone gets for these stand-ins while the hub is there; each time it asks they are new ones. */
  keysForPhone: (standIns: readonly (typeof PEERS)[number][]) => Promise<string[]>;
  /** The one for the first stand-in. */
  keyForPhone: () => Promise<string>;
  /** Asks the stand-in to take over, with the phone's key there. */
  takeOver: (key: string) => Promise<Answer>;
  close: () => Promise<void>;
};

async function pairPhone(hub: TestDaemon): Promise<StandInRig["phone"]> {
  const { code } = pairCodeResultSchema.parse((await hub.call("POST", "/v1/auth/pair-code")).json);
  const { deviceId, token } = loginResultSchema.parse((await hub.call("POST", "/v1/auth/pair", { code, deviceName: "Test iPhone" }, null)).json);
  return { id: deviceId, token };
}

/** `coordinator`: that section of every computer's config; without it a program answers that never says a word. */
export async function startStandInRig(coordinator: Overrides = {}, shared: Overrides = { claudeBinary: FAKE_CLAUDE }): Promise<StandInRig> {
  const port = { [HUB]: await freePort(), [STAND_IN]: await freePort(), [MEMBER]: await freePort() };
  const urlOf = (name: keyof typeof port): string => `http://127.0.0.1:${String(port[name])}`;
  const configOf = (name: keyof typeof port, more: Overrides): Overrides => ({ ...shared, name, bind: { address: "127.0.0.1", port: port[name] }, ...more });
  const asMember = (name: (typeof PEERS)[number]): Overrides => configOf(name, { hubAddress: TAILNET_HUB, hubUrl: urlOf(HUB), coordinator });
  const asHub = (hub: Overrides = {}, limits: Overrides = {}): Overrides => configOf(HUB, {
    hub: { enabled: true, probeMs: 100, standIns: [STAND_IN], ...hub },
    peers: PEERS.map((name) => ({ name, url: urlOf(name) })), coordinator: { ...coordinator, ...limits, peerTokens: Object.fromEntries(PEERS.map((name) => [name, TEST_TOKEN])) },
  });
  const [standIn, member] = await Promise.all([startTestDaemon(asMember(STAND_IN)), startTestDaemon(asMember(MEMBER))]);
  let hub = await startTestDaemon(asHub());
  const phone = await pairPhone(hub);
  const keysForPhone: StandInRig["keysForPhone"] = async (names) => {
    let keys: StandInKeys["standIns"] = [];
    await waitUntil(async () => {
      keys = standInKeysSchema.parse((await hub.call("POST", "/v1/hub/stand-in-keys", {}, phone.token)).json).standIns;
      return keys.length === names.length;
    });
    expect(keys).toMatchObject(names.map((name) => ({ name, url: urlOf(name) })));
    return keys.map(({ token }) => token);
  };
  return {
    hub: () => hub, standIn, member, phone,
    async hubBack(changed, limits): Promise<void> { hub = await restartTestDaemon(hub, asHub(changed, limits)); },
    keysForPhone, keyForPhone: async () => (await keysForPhone([STAND_IN]))[0] ?? "",
    takeOver: async (key) => standIn.call("POST", TAKE_OVER_PATH, {}, key),
    async close(): Promise<void> { await Promise.all([hub.close(), standIn.close(), member.close()]); },
  };
}

export const stateOf = async (daemon: TestDaemon, key: string): Promise<HubState> => hubStateSchema.parse((await daemon.call("GET", "/v1/hub", undefined, key)).json);
export const coordinatorRow = (daemon: TestDaemon): SessionSummary | undefined => daemon.services.sessions().find(({ id }) => id === COORDINATOR_ID);
/** What a computer has of the chat, in its order. */
export const saidOn = ({ services }: TestDaemon): string[] => services.shift.rowsAfter(null).map(({ activity }) => ("text" in activity ? activity.text : activity.kind));

let rowsMade = 0;
/** Something the owner said in a piece that ran on another computer. */
export function saidRow(text: string, at = new Date()): DiaryRow {
  rowsMade += 1;
  return { piece: "piece-elsewhere", activity: { id: `row-${String(rowsMade)}`, ts: at.toISOString(), kind: "user", text } };
}

/** Writes rows and a note into a computer's copy, as another computer hands them over. */
export const partWith = (rows: DiaryRow[], note: string, at = new Date()): ChatPart => ({
  rows, memory: { ...EMPTY_MEMORY, notes: [{ id: note, text: note, at: at.toISOString() }], changedAt: at.toISOString() },
});
