// A stand-in takes over while its hub is away: three real daemons, the hub really stops and starts again.
import { afterEach, describe, expect, it } from "vitest";
import { restartTestDaemon, TEST_TOKEN } from "../../test/support/daemon.js";
import { waitUntil } from "../../test/support/env.js";
import { coordinatorRow, HUB, MEMBER, partWith, saidOn, saidRow, STAND_IN, startStandInRig, stateOf } from "../../test/support/standInRig.js";
import type { StandInRig } from "../../test/support/standInRig.js";
import { authDeviceListSchema, coordinatorMemorySchema } from "../contract/schema.js";
import { MASTER_ROUTE } from "../auth/masterRoutes.js";
import { ACTING_DEVICE_HEADER } from "../server/context.js";
import { TAKE_OVER_PATH } from "./shape.js";

const LONG_AGO = new Date(Date.now() - 3 * 60 * 60_000);
const TEST_TIMEOUT_MS = 60_000;
let rig: StandInRig | undefined;

afterEach(async () => {
  await rig?.close();
  rig = undefined;
});

async function started(): Promise<StandInRig> {
  rig = await startStandInRig();
  const { standIn } = rig;
  await waitUntil(() => standIn.services.standIn.keysFor().length === 2);
  return rig;
}

const keysAt = async (daemon: StandInRig["member"]): Promise<string[]> => authDeviceListSchema.parse((await daemon.call("GET", "/v1/auth/devices")).json).devices.filter(({ revoked }) => !revoked).map(({ name }) => name);

describe("a stand-in of the hub", () => {
  it("gets a key of its own at every computer, and every new row of the chat with the memory", async () => {
    const { hub, standIn, member } = await started();
    expect(standIn.services.standIn.keysFor().toSorted()).toEqual([MEMBER, HUB]);
    expect(await keysAt(member)).toEqual([`Stand-in ${STAND_IN}`]);
    expect(await keysAt(hub())).toEqual(["Test iPhone", `Stand-in ${STAND_IN}`]);

    await hub().services.shift.take(partWith([saidRow("Ship the game on Friday.", LONG_AGO)], "The game ships on Friday."));
    await waitUntil(() => saidOn(standIn).length === 1);
    await waitUntil(() => standIn.services.shift.memory().notes.length === 1);
    expect(saidOn(standIn)).toEqual(["Ship the game on Friday."]);
    expect(saidOn(member)).toEqual([]);
  }, TEST_TIMEOUT_MS);

  it("stays a plain member while the hub answers: it refuses to take over and shows no Coordinator", async () => {
    const { standIn, keyForPhone, takeOver, member } = await started();
    const key = await keyForPhone();
    expect(await takeOver(key)).toMatchObject({ status: 409, json: { error: { code: "conflict" } } });
    expect((await standIn.call("GET", "/v1/hub", undefined, key)).status).toBe(404);
    expect(await standIn.call("GET", `/m/${MEMBER}/v1/sessions`, undefined, key)).toMatchObject({ status: 503, json: { error: { code: "machine_offline" } } });
    expect(coordinatorRow(standIn)).toBeUndefined();
    expect(standIn.services.machine().coordinatorEnabled).toBe(false);
    // A computer no hub appointed cannot take over at all.
    expect(await member.call("POST", TAKE_OVER_PATH, {})).toMatchObject({ status: 501, json: { error: { code: "unsupported" } } });
  }, TEST_TIMEOUT_MS);

  it("is the hub for the phone while the hub is away, and steps back with everything said meanwhile", async () => {
    const { hub, hubBack, standIn, keyForPhone, takeOver } = await started();
    await hub().services.shift.take(partWith([saidRow("Ship the game on Friday.", LONG_AGO)], "The game ships on Friday."));
    await waitUntil(() => standIn.services.shift.memory().notes.length === 1);
    const key = await keyForPhone();
    await hub().stop();

    expect(await Promise.all([takeOver(key), takeOver(key)])).toMatchObject([{ status: 200 }, { status: 200 }]);
    await waitUntil(async () => (await stateOf(standIn, key)).machines.some(({ name, online }) => name === MEMBER && online));
    const state = await stateOf(standIn, key);
    expect(state.hub).toBe(STAND_IN);
    expect(state.standIns).toBeUndefined();
    expect(state.machines.find(({ name }) => name === HUB)).toMatchObject({ online: false, reason: "daemon-not-running" });
    expect((await standIn.call("GET", `/m/${MEMBER}/v1/sessions`, undefined, key)).status).toBe(200);
    expect(coordinatorRow(standIn)).toMatchObject({ title: "Coordinator", status: "idle" });
    expect(standIn.services.machine().coordinatorEnabled).toBe(true);
    expect(coordinatorMemorySchema.parse((await standIn.call("GET", "/v1/coordinator/memory", undefined, key)).json).notes).toMatchObject([{ text: "The game ships on Friday." }]);

    await hubBack();
    await waitUntil(async () => (await standIn.call("GET", "/v1/hub", undefined, key)).status === 404);
    expect(coordinatorRow(standIn)).toBeUndefined();
    expect(coordinatorRow(hub())).toBeDefined();
    expect(saidOn(hub())).toEqual(["Ship the game on Friday."]);
  }, TEST_TIMEOUT_MS);

  it("brings the hub what it missed, closes gaps of its own, and forgets with the hub", async () => {
    const { hub, hubBack, standIn } = await started();
    await hub().stop();
    // The stand-in slept while this was said on the hub, and something newer was said on another computer.
    await hubBack({ standIns: [] });
    await hub().services.shift.take(partWith([saidRow("Said while the stand-in slept.", LONG_AGO)], "Old note.", LONG_AGO));
    await standIn.services.shift.take(partWith([], "Newer note."));
    await hubBack();
    await waitUntil(() => saidOn(standIn).length === 1 && standIn.services.standIn.keysFor().length === 2);
    const notesOf = (daemon: StandInRig["standIn"]): string[] => daemon.services.shift.memory().notes.map(({ text }) => text);
    await waitUntil(() => notesOf(hub()).length === 2 && notesOf(standIn).length === 2);
    expect([notesOf(hub()), notesOf(standIn)]).toEqual([["Old note.", "Newer note."], ["Old note.", "Newer note."]]);

    expect(await hub().call("DELETE", "/v1/coordinator/memory")).toMatchObject({ status: 200 });
    await waitUntil(() => standIn.services.shift.memory().notes.length === 0);
    await waitUntil(() => saidOn(standIn).every((text) => text !== "Said while the stand-in slept."));
    expect(standIn.services.shift.rowsAfter(null)).toHaveLength(1);
  }, TEST_TIMEOUT_MS);

  it("takes back what was forgotten on it before anything was said there", async () => {
    const { hub, hubBack, standIn, keyForPhone, takeOver } = await started();
    await hub().services.shift.take(partWith([saidRow("The secret plan.", LONG_AGO)], "A secret.", LONG_AGO));
    await waitUntil(() => standIn.services.shift.memory().notes.length === 1);
    const key = await keyForPhone();
    await hub().stop();
    expect(await takeOver(key)).toMatchObject({ status: 200 });
    expect(await standIn.call("DELETE", "/v1/coordinator/memory", undefined, key)).toMatchObject({ status: 200 });
    await hubBack();
    await waitUntil(() => saidOn(hub()).length === 1 && hub().services.shift.memory().notes.length === 0);
    expect(saidOn(hub())).toEqual([expect.stringContaining("forgotten")]);
  }, TEST_TIMEOUT_MS);

  it("misses nothing of what was said while it could not be reached", async () => {
    const { hub, standIn } = await started();
    const { config } = standIn;
    await standIn.stop();
    // The hub still takes it for online: this hand-over fails, and the next one must not hide that.
    await hub().services.shift.take(partWith([saidRow("one", LONG_AGO)], "First.", LONG_AGO));
    const again = await restartTestDaemon(standIn, { name: config.name, bind: config.bind, hubAddress: config.hubAddress, hubUrl: config.hubUrl, coordinator: {} });
    if (rig !== undefined) rig.standIn = again;
    await hub().services.shift.take(partWith([saidRow("two")], "Second."));
    await waitUntil(() => saidOn(again).length === 2);
    expect(saidOn(again)).toEqual(["one", "two"]);
  }, TEST_TIMEOUT_MS);

  it("does not begin while another stand-in is at work, and steps back for one the owner named first", async () => {
    const { hub, hubBack, standIn, member, keysForPhone, takeOver } = await started();
    await hubBack({ standIns: [STAND_IN, MEMBER] });
    await waitUntil(() => member.services.standIn.keysFor().length === 2 && standIn.services.standIn.keysFor().length === 2);
    const [first = "", second] = await keysForPhone([STAND_IN, MEMBER]);
    await hub().stop();
    expect(await member.call("POST", TAKE_OVER_PATH, {}, second)).toMatchObject({ status: 200 });
    expect(await takeOver(first)).toMatchObject({ status: 409, json: { error: { message: expect.stringContaining(`${MEMBER} stands in`) as string } } });
    // Both begin at the same moment, so neither sees the other; when one was quicker, both try again.
    await waitUntil(async () => {
      for (const { services } of [standIn, member]) services.standIn.handBack();
      const both = await Promise.all([takeOver(first), member.call("POST", TAKE_OVER_PATH, {}, second)]);
      return both.every(({ status }) => status === 200);
    });
    await waitUntil(() => member.services.standIn.wiring() === null, 15_000);
    expect(standIn.services.standIn.wiring()).not.toBeNull();
  }, TEST_TIMEOUT_MS);

  it("may do no more than the Coordinator of the hub", async () => {
    const { hub, hubBack, standIn, keyForPhone, takeOver } = await started();
    await hub().stop();
    await hubBack({}, { fullTools: false, mayApprove: false });
    const key = await keyForPhone();
    await waitUntil(async () => (await hub().call("GET", "/v1/hub")).status === 200 && standIn.services.standIn.keysFor().length === 2);
    await waitUntil(async () => (await keysAt(hub())).includes(`Stand-in ${STAND_IN}`));
    await hub().stop();
    expect(await takeOver(key)).toMatchObject({ status: 200 });
    expect(standIn.services.standIn.wiring()?.config.coordinator).toMatchObject({ fullTools: false, mayApprove: false });
  }, TEST_TIMEOUT_MS);

  it("keeps its duty over a restart of its own, and takes the rows of a long chat in portions", async () => {
    const { hub, standIn } = await started();
    const rows = Array.from({ length: 1_200 }, (_unused, index) => saidRow(`${String(index)} ${"x".repeat(1_000)}`, new Date(LONG_AGO.getTime() + index)));
    await hub().services.shift.take(partWith(rows, "A long chat."));
    await waitUntil(() => saidOn(standIn).length === rows.length);
    expect(saidOn(standIn)).toEqual(saidOn(hub()));

    const { config } = standIn;
    const again = await restartTestDaemon(standIn, { name: config.name, bind: config.bind, hubAddress: config.hubAddress, hubUrl: config.hubUrl, coordinator: {} });
    if (rig !== undefined) rig.standIn = again;
    expect(again.services.standIn.keysFor()).toHaveLength(2);
    expect(saidOn(again)).toHaveLength(rows.length);
  }, TEST_TIMEOUT_MS);
});

describe("the keys around a stand-in", () => {
  it("lose their right with the phone that is revoked at the hub, and with the stand-in that is one no more", async () => {
    const { hub, hubBack, standIn, member, phone, keyForPhone } = await started();
    const key = await keyForPhone();
    expect((await standIn.call("GET", "/v1/machine", undefined, key)).status).toBe(200);
    expect((await hub().call("POST", "/v1/auth/revoke", { device: phone.id })).status).toBe(200);
    await waitUntil(async () => (await standIn.call("GET", "/v1/machine", undefined, key)).status === 401);

    await hub().stop();
    await hubBack({ standIns: [] });
    await waitUntil(async () => (await keysAt(member)).length === 0);
    expect(await keysAt(hub())).toEqual([]);
    // The computer itself hears it too: it holds no key any more and cannot take over on an old copy.
    await waitUntil(() => standIn.services.standIn.keysFor().length === 0);
    expect(await standIn.call("POST", TAKE_OVER_PATH, {})).toMatchObject({ status: 501 });
  }, TEST_TIMEOUT_MS);

  it("are the hub's alone to order: a phone behind an older hub that forwards everything is refused", async () => {
    const { standIn, phone } = await started();
    const asPhone = { authorization: `Bearer ${TEST_TOKEN}`, [ACTING_DEVICE_HEADER]: phone.id, "content-type": "application/json" };
    const statusOf = async (method: string, path: string): Promise<number> => (await fetch(`${standIn.url}${path}`, { method, headers: asPhone, ...(method === "GET" ? {} : { body: "{}" }) })).status;
    expect(await Promise.all([statusOf("GET", MASTER_ROUTE.standInChat), statusOf("POST", MASTER_ROUTE.standInChat), statusOf("POST", MASTER_ROUTE.standIn), statusOf("POST", MASTER_ROUTE.nodeKey)])).toEqual([401, 401, 401, 401]);
  }, TEST_TIMEOUT_MS);

  it("stay revoked on the computer where the owner revoked them", async () => {
    const { hubBack, member } = await started();
    const [key] = authDeviceListSchema.parse((await member.call("GET", "/v1/auth/devices")).json).devices;
    expect((await member.call("POST", "/v1/auth/revoke", { device: key?.id })).status).toBe(200);
    await hubBack();
    const order = { holder: `stand-in:${STAND_IN}`, name: `Stand-in ${STAND_IN}`, node: { stableId: "loopback", tags: [] } };
    expect(await member.call("POST", MASTER_ROUTE.nodeKey, order)).toMatchObject({ status: 403, json: { error: { code: "forbidden" } } });
    expect(await keysAt(member)).toEqual([]);
  }, TEST_TIMEOUT_MS);

  it("are refused by name to a phone that was revoked there, and one that does not answer is in neither list", async () => {
    const { hub, phone, standIn, keyForPhone } = await started();
    await keyForPhone();
    const ask = async (): Promise<unknown> => (await hub().call("POST", "/v1/hub/stand-in-keys", {}, phone.token)).json;
    expect((await standIn.call("POST", "/v1/auth/revoke", { device: "Test iPhone" })).status).toBe(200);
    expect(await ask()).toEqual({ standIns: [], refused: [STAND_IN] });
    await standIn.stop();
    expect(await ask()).toEqual({ standIns: [], refused: [] });
  }, TEST_TIMEOUT_MS);

  it("count only from the node they were ordered for, and a new order takes the place of the old one", async () => {
    const { member } = await started();
    const order = async (holder: string, stableId: string): Promise<string> =>
      ((await member.call("POST", MASTER_ROUTE.nodeKey, { holder, name: "Phone", node: { stableId, tags: [] } })).json as { token: string }).token;
    const elsewhere = await order("phone-1", "another-node");
    expect((await member.call("GET", "/v1/machine", undefined, elsewhere)).status).toBe(401);
    const [first, second] = [await order("phone-2", "loopback"), await order("phone-2", "loopback")];
    expect((await member.call("GET", "/v1/machine", undefined, second)).status).toBe(200);
    expect((await member.call("GET", "/v1/machine", undefined, first)).status).toBe(401);
  }, TEST_TIMEOUT_MS);
});
