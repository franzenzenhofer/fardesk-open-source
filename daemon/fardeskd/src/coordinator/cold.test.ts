// #237: a cold Coordinator conversation is not resumed; the prompt starts a new one whose first line says why.
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { makeTempDir } from "../../test/support/env.js";
import { sessionSummaryFixtures } from "../contract/fixturesSessions.js";
import type { NewSessionRequest, SessionSummary } from "../contract/schema.js";
import { coldStartNote } from "./cold.js";
import { COORDINATOR_DIR, createCoordinator, type Coordinator } from "./session.js";

const HOUR_MS = 3_600_000;
const NOTE = "(Fardesk started a new Coordinator conversation: the last one was idle for 3 h and holds 150k tokens, so it was not read again.)";

/** A Coordinator conversation in `cwd` whose last turn was `hoursIdle` ago, with a 150k context and the 1-hour cache. */
function conversation(id: string, cwd: string, hoursIdle: number, status: SessionSummary["status"] = "ended"): SessionSummary {
  const lastTurn = Date.now() - hoursIdle * HOUR_MS;
  const base = sessionSummaryFixtures["working"] as SessionSummary;
  const at = (ms: number): string => new Date(ms).toISOString();
  return { ...base, id, cwd, status, contextTokens: 150_000, lastTurnAt: at(lastTurn), cacheExpiresAt: at(lastTurn + HOUR_MS), updatedAt: at(lastTurn) };
}

type Started = { request: NewSessionRequest; resume: string | undefined };
/** `clear`: /clear ran in the running chat `from` (the cold question's "New conversation", or the app's Clear): it continues as `to`. */
type Rig = { coordinator: Coordinator; cwd: string; started: Started[]; stopped: string[]; sent: string[]; known: SessionSummary[]; clear(from: string, to: string): void };
let daemon: TestDaemon | null = null;

afterEach(async () => {
  await daemon?.close();
  daemon = null;
});

async function rig(): Promise<Rig> {
  daemon = await startTestDaemon({ coordinator: { enabled: true }, coldResume: { ask: true } });
  const stateDir = makeTempDir("fd-coord-cold-");
  const owned = new Set<string>();
  const moved = new Map<string, string>();
  const clear = (from: string, to: string): void => {
    owned.delete(from);
    owned.add(to);
    moved.set(from, to);
  };
  const r: Omit<Rig, "coordinator"> = { cwd: join(stateDir, COORDINATOR_DIR), started: [], stopped: [], sent: [], known: [], clear };
  const coordinator = createCoordinator({
    config: { ...daemon.config, stateDir },
    owned: {
      start: (request, extras) => {
        r.started.push({ request, resume: extras?.resume });
        const id = `coordinator-${String(r.started.length)}`;
        owned.add(id);
        return Promise.resolve(id);
      },
      send: (sessionId, text) => { r.sent.push(`${sessionId}: ${text}`); },
      isOwned: (sessionId) => owned.has(sessionId),
      follow: (sessionId) => moved.get(sessionId) ?? sessionId,
      stop: (sessionId) => {
        r.stopped.push(sessionId);
        owned.delete(sessionId);
        return Promise.resolve();
      },
    },
    services: { ...daemon.services, allSessions: () => r.known },
  });
  return Object.assign(r, { coordinator });
}

describe("the Coordinator after a long pause (#237)", () => {
  it("starts a new conversation instead of resuming a cold one, and says so on top of the prompt and in the notice", async () => {
    const r = await rig();
    r.known = [conversation("newest", r.cwd, 3)];
    expect(await r.coordinator.start("hello")).toEqual({ sessionId: "coordinator-1", notice: NOTE });
    expect(r.started).toMatchObject([{ resume: undefined, request: { prompt: `${NOTE}\n\nhello` } }]);
  });

  it("resumes a warm conversation, and ends a running one that went cold before it starts anew", async () => {
    const r = await rig();
    r.known = [conversation("newest", r.cwd, 0.5)];
    expect(await r.coordinator.start("first")).toEqual({ sessionId: "coordinator-1" });
    expect(r.started).toMatchObject([{ resume: "newest", request: { prompt: "first" } }]);
    r.known = [conversation("coordinator-1", r.cwd, 0.2, "idle")];
    expect(await r.coordinator.start("second")).toEqual({ sessionId: "coordinator-1" });
    expect(r.sent).toEqual(["coordinator-1: second"]);
    r.known = [conversation("coordinator-1", r.cwd, 3, "idle")];
    expect(await r.coordinator.start("third")).toEqual({ sessionId: "coordinator-2", notice: NOTE });
    expect(r.stopped).toEqual(["coordinator-1"]);
    expect(r.started[1]).toMatchObject({ resume: undefined, request: { prompt: `${NOTE}\n\nthird` } });
  });

  it("words the note from the facts, and keeps a warm, small, busy or unknown conversation", () => {
    const now = Date.now();
    const config = { coldResume: { ask: true, afterMinutes: 60, minTokens: 50_000 } };
    expect(coldStartNote(config, conversation("c", "/c", 3), now)).toBe(NOTE);
    expect(coldStartNote(config, conversation("c", "/c", 0.5), now)).toBeNull();
    expect(coldStartNote(config, { ...conversation("c", "/c", 3), contextTokens: 10_000 }, now)).toBeNull();
    expect(coldStartNote(config, conversation("c", "/c", 3, "working"), now)).toBeNull();
    expect(coldStartNote(config, undefined, now)).toBeNull();
    expect(coldStartNote({ coldResume: { ...config.coldResume, ask: false } }, conversation("c", "/c", 3), now)).toBeNull();
  });
});

// #246: "New conversation" on the Coordinator's chat runs /clear, and the Coordinator goes on under a new id. It kept
// naming the old id, so `GET /v1/coordinator` and the app's Coordinator screen stayed on the old conversation (shown as
// stopped), and the next prompt ended the new conversation's process and resumed it in another one.
describe("the Coordinator after a /clear (#246)", () => {
  it("names the chat it continues as, and hands the next prompt to that chat", async () => {
    const r = await rig();
    r.known = [conversation("newest", r.cwd, 0.5)];
    expect(await r.coordinator.start("first")).toEqual({ sessionId: "coordinator-1" });
    r.clear("coordinator-1", "coordinator-1-cleared");
    r.known = [conversation("coordinator-1-cleared", r.cwd, 0, "idle"), conversation("coordinator-1", r.cwd, 3)];
    expect(r.coordinator.current()).toBe("coordinator-1-cleared");
    expect(await r.coordinator.start("next")).toEqual({ sessionId: "coordinator-1-cleared" });
    expect(r.sent).toEqual(["coordinator-1-cleared: next"]);
    expect(r.stopped).toEqual([]);
    expect(r.started).toHaveLength(1);
  });
});
