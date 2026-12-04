// #240: the open requests are kept in a state file, so a new broker (a restarted daemon) shows them again.
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { ask, bash } from "../../test/support/brokerSetup.js";
import { createBus } from "../core/bus.js";
import { createLogger } from "../core/log.js";
import { createBroker } from "./broker.js";
import type { Broker } from "./broker.js";
import { createRequestStore, REQUESTS_FILE } from "./requestStore.js";
import type { RequestStore } from "./requestStore.js";

const SHORT_TIMEOUT_MS = 20;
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
    expect(storeAt(join(dir, REQUESTS_FILE)).load()).toEqual([]);
    writeFileSync(join(dir, REQUESTS_FILE), "{ not json");
    expect(storeAt(join(dir, REQUESTS_FILE)).load()).toEqual([]);
    storeAt(join(dir, REQUESTS_FILE, "inside-a-file.json")).save([]);
    expect(logged.map((line) => (JSON.parse(line) as { msg: string }).msg)).toEqual(["requests_file_unreadable", "requests_file_not_written"]);
  });
});
