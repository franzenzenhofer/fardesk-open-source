// #240: the open requests are kept in a state file, so a new broker (a restarted daemon) shows them again.
import { chmodSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { ask, bash } from "../../test/support/brokerSetup.js";
import { createBus } from "../core/bus.js";
import { createLogger } from "../core/log.js";
import { createBroker } from "./broker.js";
import { EXIT_PLAN_MODE } from "./describe.js";
import type { Broker } from "./broker.js";
import { createRequestStore, REQUESTS_FILE } from "./requestStore.js";
import type { RequestStore } from "./requestStore.js";

const SHORT_TIMEOUT_MS = 20;
const NOTHING_KEPT = { requests: [], confirming: [] };
const QUESTION = { questions: [{ question: "Tea or coffee?", header: "Drink", options: [{ label: "Tea" }, { label: "Coffee" }] }] };

function brokerOn(store?: RequestStore): Broker {
  let counter = 0;
  return createBroker({ timeoutMs: SHORT_TIMEOUT_MS, bus: createBus(), now: () => new Date("2026-11-15T10:00:00.000Z"), newId: () => `id${String(++counter)}-${String(Date.now())}`, allowBypass: false, ...(store === undefined ? {} : { store }) });
}

function keptIn(dir: string): { store: RequestStore; path: string; count: () => number } {
  const path = join(dir, REQUESTS_FILE);
  const store = createRequestStore(path, createLogger(() => undefined, () => new Date()));
  return { store, path, count: () => (JSON.parse(readFileSync(path, "utf8")) as { requests: unknown[] }).requests.length };
}

describe("open requests across a restart", () => {
  it("are lost without a store: the ledger lives in memory only (the cause in #240)", async () => {
    const first = brokerOn();
    await first.ask(bash("npm test")).answer;
    first.close();
    const second = brokerOn();
    second.restore(() => true);
    expect(second.activities("s1")).toEqual([]);
  });

  it("come back from the store as waiting at the computer, with what they asked", async () => {
    const { store, path, count } = keptIn(makeTempDir());
    const first = brokerOn(store);
    first.restore(() => true);
    const permission = first.ask(bash("npm test"));
    const question = first.ask(ask(QUESTION));
    await Promise.all([permission.answer, question.answer]);
    first.markReach("s1", permission.requestId, "pane");
    first.close();
    expect(count()).toBe(2);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    const second = brokerOn(store);
    second.restore((sessionId) => sessionId === "s1");
    expect(second.handedOff("s1", permission.requestId)).toMatchObject({ shape: { kind: "permission", mark: "npm test" }, typable: false, activity: { summary: "npm test", state: "terminal" } });
    expect(second.handedOff("s1", permission.requestId)?.activity).not.toHaveProperty("typable");
    expect(second.handedOff("s1", question.requestId)?.activity).toMatchObject({ kind: "question", options: ["Tea", "Coffee"], state: "terminal" });
    second.markReach("s1", permission.requestId, "ghostty");
    expect(second.handedOff("s1", permission.requestId)?.typable).toBe(true);
  });

  it("keep a request that was still pending (its hook connection closes with the daemon)", () => {
    const { store } = keptIn(makeTempDir());
    const first = createBroker({ timeoutMs: 60_000, bus: createBus(), now: () => new Date(), newId: () => "pending-1", allowBypass: false, store });
    first.restore(() => true);
    void first.ask(bash("npm test")).answer;
    first.close();
    const second = brokerOn(store);
    second.restore(() => true);
    expect(second.handedOff("s1", "pending-1")?.activity).toMatchObject({ state: "terminal" });
  });

  it("drop what no longer waits: an answered request, a session that left its wait, a chat that ended", async () => {
    const { store, count } = keptIn(makeTempDir());
    const first = brokerOn(store);
    first.restore(() => true);
    const answered = first.ask(bash("npm test"));
    first.decide("s1", answered.requestId, "allow");
    expect(count()).toBe(0);
    const other = first.ask({ ...bash("npm run lint"), sessionId: "s2" });
    await other.answer;
    expect(count()).toBe(1);
    first.cancelSession("s2");
    expect(count()).toBe(0);
    await first.ask({ ...bash("npm run build"), sessionId: "s3" }).answer;
    first.close();
    const second = brokerOn(store);
    second.restore(() => false);
    expect(second.activities("s3")).toEqual([]);
    expect(count()).toBe(0);
  });

  it("carry the time they were asked through the hand-off and a restart, so a card can say how old a request is (N-6)", async () => {
    const asked = new Date("2026-11-15T10:00:00.000Z");
    const restarted = new Date("2026-11-15T21:30:00.000Z");
    const { store } = keptIn(makeTempDir());
    const first = createBroker({ timeoutMs: SHORT_TIMEOUT_MS, bus: createBus(), now: () => asked, newId: () => "aged-1", allowBypass: false, store });
    first.restore(() => true);
    const permission = first.ask(bash("npm test"));
    await permission.answer;
    expect(first.handedOff("s1", "aged-1")?.activity).toMatchObject({ state: "terminal", ts: asked.toISOString() });
    first.close();
    const second = createBroker({ timeoutMs: SHORT_TIMEOUT_MS, bus: createBus(), now: () => restarted, newId: () => "later", allowBypass: false, store });
    second.restore(() => true);
    expect(second.activities("s1")).toEqual([expect.objectContaining({ requestId: "aged-1", ts: asked.toISOString() })]);
  });

  it("never keep a request of a chat this daemon runs itself, nor a Claude Code dialog", () => {
    const { store, count } = keptIn(makeTempDir());
    const broker = brokerOn(store);
    broker.restore(() => true);
    void broker.ask({ ...bash("npm test"), fallback: "none" }).answer;
    void broker.askDialog({ sessionId: "s1", dialogKind: "cold_resume_quota", payload: {}, choices: ["resume"] }).answer;
    expect(count()).toBe(0);
    broker.close();
  });

  it("start empty from a missing or unreadable file, and log a file that cannot be written", () => {
    const dir = makeTempDir();
    const logged: string[] = [];
    const storeAt = (path: string): RequestStore => createRequestStore(path, createLogger((line) => logged.push(line), () => new Date()));
    expect(storeAt(join(dir, REQUESTS_FILE)).load()).toEqual(NOTHING_KEPT);
    writeFileSync(join(dir, REQUESTS_FILE), "{ not json");
    expect(storeAt(join(dir, REQUESTS_FILE)).load()).toEqual(NOTHING_KEPT);
    writeFileSync(join(dir, "plain-file"), "");
    storeAt(join(dir, "plain-file", "inside-a-file.json")).save(NOTHING_KEPT);
    expect(logged.map((line) => (JSON.parse(line) as { msg: string }).msg)).toEqual(["requests_file_unreadable", "requests_file_not_written"]);
  });
});

/** The files set aside next to the request file. */
const setAside = (dir: string): string[] => readdirSync(dir).filter((name) => name.startsWith(`${REQUESTS_FILE}.damaged-`));

/** A daemon start on what is kept in `dir`, then one new request that is saved. */
function startThenSave(dir: string): { logged: string[] } {
  const logged: string[] = [];
  const store = createRequestStore(join(dir, REQUESTS_FILE), createLogger((line) => logged.push(line), () => new Date()));
  const broker = brokerOn(store);
  broker.restore(() => true);
  void broker.ask(bash("npm run next")).answer;
  broker.close();
  return { logged };
}

describe("a request file that cannot be read or parsed is never overwritten (#472)", () => {
  it.each([
    ["cut off", '{ "requests": [ { "toolInput": { "command": "echo private words" }'],
    ["of another shape", '{ "requests": "echo private words" }'],
  ])("sets a file that is %s aside, byte for byte, logs it once without its text, and starts empty", (_name, bytes) => {
    const dir = makeTempDir();
    writeFileSync(join(dir, REQUESTS_FILE), bytes);
    const { logged } = startThenSave(dir);
    startThenSave(dir);
    const [name = ""] = setAside(dir);
    expect(setAside(dir)).toHaveLength(1);
    expect(readFileSync(join(dir, name), "utf8")).toBe(bytes);
    expect(logged.map((line) => (JSON.parse(line) as { msg: string }).msg)).toEqual(["requests_file_unreadable"]);
    expect(logged.join("")).not.toContain("private words");
  });

  it("sets a file that cannot be read aside", () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, REQUESTS_FILE), '{ "requests": [] }', { mode: 0o000 });
    startThenSave(dir);
    const [name = ""] = setAside(dir);
    chmodSync(join(dir, name), 0o600);
    expect(readFileSync(join(dir, name), "utf8")).toBe('{ "requests": [] }');
  });

  it("writes nothing over a damaged file it could not set aside", () => {
    const dir = makeTempDir();
    const path = join(dir, REQUESTS_FILE);
    writeFileSync(path, "{ not json");
    const store = createRequestStore(path, createLogger(() => undefined, () => new Date()));
    chmodSync(dir, 0o500);
    const broker = brokerOn(store);
    broker.restore(() => true);
    chmodSync(dir, 0o700);
    void broker.ask(bash("npm run next")).answer;
    broker.close();
    expect(readFileSync(path, "utf8")).toBe("{ not json");
  });

  it("keeps the valid requests of a file with a damaged one, and the whole file aside", async () => {
    const dir = makeTempDir();
    const { store, path } = keptIn(dir);
    const first = brokerOn(store);
    first.restore(() => true);
    const permission = first.ask(bash("npm test"));
    await permission.answer;
    first.close();
    const file = JSON.parse(readFileSync(path, "utf8")) as { requests: unknown[] };
    const bytes = JSON.stringify({ requests: [{ sessionId: "" }, ...file.requests] });
    writeFileSync(path, bytes);
    const second = brokerOn(store);
    second.restore(() => true);
    expect(second.handedOff("s1", permission.requestId)).not.toBeNull();
    const [name = ""] = setAside(dir);
    expect(readFileSync(join(dir, name), "utf8")).toBe(bytes);
  });
});

const PLAN_ASK = { sessionId: "s1", toolName: EXIT_PLAN_MODE, toolInput: { plan: "# Make tea\n\n1. Boil water." }, cwd: "/work" };
const PLAN_CALL = { id: "toolu_1", tool: EXIT_PLAN_MODE, input: PLAN_ASK.toolInput, startedAt: "2026-11-15T10:00:00.000Z" };

/** A plan approved from the phone and not yet seen to be taken, by a daemon that then stops. */
function approvedThenStopped(store: RequestStore, then: (broker: Broker) => void = () => undefined): string {
  const broker = createBroker({ timeoutMs: 60_000, bus: createBus(), now: () => new Date("2026-11-15T10:00:00.000Z"), newId: () => "plan-1", allowBypass: false, store });
  broker.restore(() => true);
  const { requestId } = broker.ask(PLAN_ASK);
  broker.decide("s1", requestId, "approve_manual");
  then(broker);
  broker.close();
  return requestId;
}

describe("a plan answered but not confirmed across a restart (#525)", () => {
  it("comes back as waiting at the computer, not typable, and stays so over another restart", () => {
    const { store, path, count } = keptIn(makeTempDir());
    const requestId = approvedThenStopped(store);
    // A key of its own: a daemon from before this one does not read it, so it cannot revive an answered plan.
    expect(count()).toBe(0);
    expect((JSON.parse(readFileSync(path, "utf8")) as { confirming: unknown[] }).confirming).toHaveLength(1);
    for (let start = 0; start < 2; start += 1) {
      const next = brokerOn(store);
      next.restore(() => true);
      expect(next.handedOff("s1", requestId)).toMatchObject({ typable: false, shape: { kind: "plan" }, activity: { state: "terminal", plan: PLAN_ASK.toolInput.plan } });
      next.close();
    }
  });

  it.each<[string, (broker: Broker) => void, boolean]>([
    ["a tool result confirmed it", (broker: Broker): void => { broker.toolFinished("s1", PLAN_CALL); }, true],
    ["its chat left the wait", (broker: Broker): void => { broker.cancelSession("s1"); }, true],
    ["its chat ended before the start", (): void => undefined, false],
  ])("does not come back when %s", (_name, then, waits) => {
    const { store } = keptIn(makeTempDir());
    approvedThenStopped(store, then);
    const next = brokerOn(store);
    next.restore(() => waits);
    expect(next.activities("s1")).toEqual([]);
  });

  it("does not come back beside another dialog its chat waits with", () => {
    const { store } = keptIn(makeTempDir());
    approvedThenStopped(store, (broker) => { void broker.ask(bash("npm test")).answer; });
    const next = brokerOn(store);
    next.restore(() => true);
    expect(next.activities("s1")).toEqual([expect.objectContaining({ summary: "npm test" })]);
  });
});
