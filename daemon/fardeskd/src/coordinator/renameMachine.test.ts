// rename_machine and the two names of a machine (#149): real local daemon, real peer daemon over HTTP.
import { describe, expect, it } from "vitest";
import { LOCAL_NAME, PEER_NAME, UNLINKED_NAME, linkedPairSuite, rejection, runTool } from "../../test/support/coordinator.js";

const suite = linkedPairSuite();
const ALL = { machine: null, status: null, limit: 100 };


describe("rename_machine", () => {
  it("renames the peer over HTTP and answers both names in listings", async () => {
    expect(await suite.backend.renameMachine(PEER_NAME, "  Office Mac ")).toBe(PEER_NAME);
    expect(suite.pair.peer.services.machine()).toMatchObject({ name: PEER_NAME, displayName: "Office Mac" });
    const listing = await suite.backend.listSessions(ALL);
    expect(listing.sessions.find((row) => row.id === suite.pair.peerSessionId)?.machine).toBe(`Office Mac (${PEER_NAME})`);
    expect(listing.sessions.find((row) => row.id === suite.pair.localSessionId)?.machine).toBe(LOCAL_NAME);
    expect(listing.machines.find((report) => report.machine === `Office Mac (${PEER_NAME})`)).toMatchObject({ state: "ok" });
  });

  it("accepts the configured name, the display name, any case of it and the label of the answers", async () => {
    const spellings = [PEER_NAME, "Office Mac", "office mac", `Office Mac (${PEER_NAME})`];
    for (const spelling of spellings) {
      const lines = await suite.backend.readActivity(spelling, suite.pair.peerSessionId, 2);
      expect(lines.length).toBeGreaterThan(0);
      const only = await suite.backend.listSessions({ ...ALL, machine: spelling });
      expect(only.sessions.map((row) => row.id)).toEqual([suite.pair.peerSessionId]);
      const found = await suite.backend.searchSessions({ text: "", machine: spelling, limit: 10 });
      expect(found.sessions.map((row) => row.machine)).toEqual([`Office Mac (${PEER_NAME})`]);
    }
    expect((await suite.backend.pendingRequests({ machine: "Office Mac", sessionId: suite.pair.peerSessionId })).every((request) => request.machine === `Office Mac (${PEER_NAME})`)).toBe(true);
    expect((await suite.backend.pendingRequests({ machine: "office mac", sessionId: null })).every((request) => request.machine.startsWith("Office Mac"))).toBe(true);
  });

  it("lists every known machine with both names when a name matches nothing", async () => {
    const unknown = await rejection(suite.backend.readActivity("nowhere", "x", 1));
    expect(unknown.code).toBe("not_found");
    expect(unknown.message).toContain(`Office Mac (${PEER_NAME})`);
  });

  it("refuses a display name another machine has: display vs display, in any case", async () => {
    const clash = await rejection(suite.backend.renameMachine(LOCAL_NAME, "OFFICE mac"));
    expect(clash).toMatchObject({ code: "conflict" });
    expect(clash.message).toContain('another machine is already called "OFFICE mac"');
    expect(suite.pair.local.services.machine().displayName).toBeUndefined();
  });

  it("refuses another machine's configured name, also of a machine that is not linked", async () => {
    expect((await rejection(suite.backend.renameMachine(LOCAL_NAME, PEER_NAME.toUpperCase()))).code).toBe("conflict");
    expect((await rejection(suite.backend.renameMachine(PEER_NAME, UNLINKED_NAME))).code).toBe("conflict");
    expect((await rejection(suite.backend.renameMachine(PEER_NAME, LOCAL_NAME))).code).toBe("conflict");
  });

  it("renames this machine through its own services and by its display name", async () => {
    expect(await suite.backend.renameMachine(LOCAL_NAME, "Main")).toBe(LOCAL_NAME);
    expect(suite.pair.local.services.machine()).toMatchObject({ name: LOCAL_NAME, displayName: "Main" });
    expect(await suite.backend.renameMachine("main", "Main Mac")).toBe(LOCAL_NAME);
    expect((await suite.backend.listSessions(ALL)).sessions.find((row) => row.id === suite.pair.localSessionId)?.machine).toBe(`Main Mac (${LOCAL_NAME})`);
  });

  it("refuses an unknown machine and a name that is too long", async () => {
    expect((await rejection(suite.backend.renameMachine("nowhere", "X"))).code).toBe("not_found");
    expect((await rejection(suite.backend.renameMachine(PEER_NAME, "x".repeat(41)))).code).toBe("invalid_request");
    expect((await rejection(suite.backend.renameMachine(UNLINKED_NAME, "Free name"))).code).toBe("unsupported");
  });

  it("clears a name with an empty text, which frees it for another machine", async () => {
    expect(await suite.backend.renameMachine("Office Mac", null)).toBe(PEER_NAME);
    expect(suite.pair.peer.services.machine().displayName).toBeUndefined();
    expect((await suite.backend.listSessions(ALL)).sessions.find((row) => row.id === suite.pair.peerSessionId)?.machine).toBe(PEER_NAME);
    expect(await suite.backend.renameMachine(LOCAL_NAME, "Office Mac")).toBe(LOCAL_NAME);
  });

  it("is a tool that names both names and refuses a clash as a tool error", async () => {
    const done = await runTool(suite.backend, "rename_machine", { machine: PEER_NAME, name: "Lab" });
    expect(done).toEqual({ isError: false, text: `${PEER_NAME} is now called "Lab" (configured name ${PEER_NAME})` });
    const clash = await runTool(suite.backend, "rename_machine", { machine: PEER_NAME, name: "office mac" });
    expect(clash).toMatchObject({ isError: true, text: expect.stringContaining("conflict: another machine is already called") as string });
    const cleared = await runTool(suite.backend, "rename_machine", { machine: "Lab", name: "   " });
    expect(cleared).toEqual({ isError: false, text: `${PEER_NAME} shows under its configured name again` });
  });
});
