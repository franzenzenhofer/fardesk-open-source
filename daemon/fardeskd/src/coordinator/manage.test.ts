import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LOCAL_NAME, PEER_NAME, UNLINKED_NAME, runTool, linkedPairSuite } from "../../test/support/coordinator.js";
import { HOOK_SESSION_ID, fireHook, pendingRequestId, seedHookSession } from "../../test/support/hookSession.js";
import { createCoordinatorBackend } from "./backend.js";
import { COORDINATOR_DIR, coordinatorSessions } from "./session.js";
import type { PendingRequest } from "./types.js";

const suite = linkedPairSuite();

describe("search_sessions", () => {
  it("finds sessions of every machine by title or folder text, case-insensitive, from the full list", async () => {
    const peerSession = suite.pair.peer.services.allSessions().find((session) => session.id === suite.pair.peerSessionId);
    const word = (peerSession?.title ?? "").split(" ")[0] ?? "";
    const found = await suite.backend.searchSessions({ text: word.toUpperCase(), machine: null, limit: 20 });
    expect(found.sessions.map((row) => row.id)).toContain(suite.pair.peerSessionId);
    expect(found.sessions.every((row) => typeof row.cwd === "string")).toBe(true);
    const onlyLocal = await suite.backend.searchSessions({ text: word, machine: LOCAL_NAME, limit: 20 });
    expect(onlyLocal.sessions.every((row) => row.machine === LOCAL_NAME)).toBe(true);
    expect((await runTool(suite.backend, "search_sessions", { text: "zz-nothing-zz" })).text).toContain('"matching":0');
  });
});

describe("pending_requests and answer_request", () => {
  it("show what a waiting peer session asks and allow it, which releases the waiting hook", async () => {
    await seedHookSession(suite.pair.peer);
    const hook = fireHook(suite.pair.peer, "PermissionRequest-bash.json");
    const requestId = await pendingRequestId(suite.pair.peer, "permission");
    const listed = JSON.parse((await runTool(suite.backend, "pending_requests", { machine: PEER_NAME, sessionId: HOOK_SESSION_ID })).text) as PendingRequest[];
    expect(listed).toEqual([expect.objectContaining({ machine: PEER_NAME, sessionId: HOOK_SESSION_ID, requestId, kind: "permission" }) as PendingRequest]);
    const everywhere = await suite.backend.pendingRequests({ machine: null, sessionId: null });
    expect(everywhere.map((request) => request.requestId)).toContain(requestId);
    const answered = await runTool(suite.backend, "answer_request", { machine: PEER_NAME, sessionId: HOOK_SESSION_ID, requestId, decision: "allow" });
    expect(answered).toEqual({ text: "permission allow", isError: false });
    expect((await hook).stdout).toContain("allow");
    expect((await runTool(suite.backend, "pending_requests", { machine: PEER_NAME, sessionId: HOOK_SESSION_ID })).text).toBe("no open requests");
  });

  it("show a plan request with its whole plan and revise it with a message, which denies the waiting hook", async () => {
    await seedHookSession(suite.pair.peer);
    const hook = fireHook(suite.pair.peer, "PermissionRequest-exitplanmode.json");
    const requestId = await pendingRequestId(suite.pair.peer, "permission");
    const listed = JSON.parse((await runTool(suite.backend, "pending_requests", { machine: PEER_NAME, sessionId: HOOK_SESSION_ID })).text) as PendingRequest[];
    expect(listed).toEqual([
      expect.objectContaining({ requestId, kind: "permission", plan: "# Create notes\n\n1. Write notes.txt containing hi.\n2. Check the file.", options: ["approve_auto", "approve_manual", "revise"] }) as PendingRequest,
    ]);
    expect(await runTool(suite.backend, "answer_request", { machine: PEER_NAME, sessionId: HOOK_SESSION_ID, requestId, decision: "revise" })).toMatchObject({ isError: true });
    const answered = await runTool(suite.backend, "answer_request", { machine: PEER_NAME, sessionId: HOOK_SESSION_ID, requestId, decision: "revise", message: "add a line saying bye" });
    expect(answered).toEqual({ text: "permission revise", isError: false });
    expect((await hook).stdout).toContain("add a line saying bye");
  });

  it("refuse an answer without decision or option, and a sessionId without machine", async () => {
    expect(await runTool(suite.backend, "answer_request", { machine: PEER_NAME, sessionId: "x", requestId: "y" })).toMatchObject({ isError: true });
    expect(await runTool(suite.backend, "pending_requests", { sessionId: "x" })).toMatchObject({ isError: true, text: expect.stringContaining("needs the machine") as string });
  });

  it("refuse an answer that gives more than one of decision, option and answer, instead of picking one (DSC-21)", async () => {
    const both = await runTool(suite.backend, "answer_request", { machine: PEER_NAME, sessionId: "x", requestId: "y", decision: "allow", answer: "1" });
    expect(both).toEqual({ isError: true, text: expect.stringContaining("invalid_request: give only one of") as string });
  });

  it("still show the open requests of every other chat when one waiting chat cannot be read, and name that chat", async () => {
    await seedHookSession(suite.pair.peer);
    const hook = fireHook(suite.pair.peer, "PermissionRequest-bash.json");
    const requestId = await pendingRequestId(suite.pair.peer, "permission");
    const { config, services } = suite.pair.local;
    const listed = services.sessions().find((session) => session.id === suite.pair.localSessionId);
    if (listed === undefined) throw new Error("the local test session is not listed");
    // a chat that ended between the list read and the read of its requests: listed as waiting, gone when asked
    const gone = { ...listed, id: "chat-that-just-ended", status: "waiting" as const };
    const backend = createCoordinatorBackend(config, { ...services, sessions: () => [...services.sessions(), gone] }, () => null);
    const found = await backend.pendingRequests({ machine: null, sessionId: null });
    expect(found.map((request) => request.requestId)).toContain(requestId);
    expect(found).toContainEqual(expect.objectContaining({ machine: LOCAL_NAME, sessionId: gone.id, kind: "unreadable", what: expect.stringContaining("chat-that-just-ended") as string }) as PendingRequest);
    await runTool(suite.backend, "answer_request", { machine: PEER_NAME, sessionId: HOOK_SESSION_ID, requestId, decision: "deny" });
    await hook;
  });
});

describe("resume, clear, compact and end", () => {
  it("name the cause when the machine is not linked or the session is unknown", async () => {
    for (const name of ["resume_session", "clear_session", "compact_session", "end_session"]) {
      expect(await runTool(suite.backend, name, { machine: UNLINKED_NAME, sessionId: "x" })).toMatchObject({ isError: true, text: expect.stringContaining("not linked") as string });
      expect(await runTool(suite.backend, name, { machine: PEER_NAME, sessionId: "no-such-session" })).toMatchObject({ isError: true });
    }
  });
});

describe("take_over_session", () => {
  it("takes over the named session on the named machine and returns the session id that continues", async () => {
    const { config, services } = suite.pair.local;
    const taken: string[] = [];
    const backend = createCoordinatorBackend(config, { ...services, takeover: (sessionId) => { taken.push(sessionId); return Promise.resolve({ sessionId: "continues-here" }); } }, () => null);
    const result = await runTool(backend, "take_over_session", { machine: LOCAL_NAME, sessionId: "the-blocked-chat" });
    expect(result).toEqual({ text: "took over - session continues-here", isError: false });
    expect(taken).toEqual(["the-blocked-chat"]);
  });

  it("refuses an unknown machine, naming it, and an unlinked machine", async () => {
    expect(await runTool(suite.backend, "take_over_session", { machine: "no-such-machine", sessionId: "x" })).toMatchObject({ isError: true, text: expect.stringContaining("unknown machine") as string });
    expect(await runTool(suite.backend, "take_over_session", { machine: UNLINKED_NAME, sessionId: "x" })).toMatchObject({ isError: true, text: expect.stringContaining("not linked") as string });
  });
});

describe("GET /v1/sessions?scope=all", () => {
  it("returns the full store for scope=all, the client list by default, and rejects other scopes", async () => {
    const all = await suite.pair.peer.call("GET", "/v1/sessions?scope=all");
    expect(all.status).toBe(200);
    expect((all.json as { id: string }[]).length).toBe(suite.pair.peer.services.allSessions().length);
    expect((await suite.pair.peer.call("GET", "/v1/sessions")).status).toBe(200);
    expect((await suite.pair.peer.call("GET", "/v1/sessions?scope=everything")).status).toBe(400);
  });
});

describe("coordinatorSessions", () => {
  it("keeps only sessions in the coordinator folder, newest first", () => {
    const folder = join("/state", COORDINATOR_DIR);
    const session = suite.pair.local.services.allSessions()[0];
    if (session === undefined) throw new Error("the pair has a local session");
    const sessions = [
      { ...session, id: "old", cwd: folder, updatedAt: "2026-11-16T10:00:00.000Z" },
      { ...session, id: "project", cwd: "/state/coordinator-app", updatedAt: "2026-11-16T12:00:00.000Z" },
      { ...session, id: "new", cwd: folder, updatedAt: "2026-11-16T11:00:00.000Z" },
    ];
    expect(coordinatorSessions(sessions, folder).map((entry) => entry.id)).toEqual(["new", "old"]);
  });
});
