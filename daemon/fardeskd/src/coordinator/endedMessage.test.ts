// A message to the ended Coordinator chat goes to the Coordinator, which resumes it (owner report 2026-11-27: "Not sent").
import { describe, expect, it } from "vitest";
import { sessionSummaryFixtures } from "../contract/fixturesSessions.js";
import { coordinatorStateOf, goesToCoordinator } from "../service/services.js";

const base = sessionSummaryFixtures["working"];
if (base === undefined) throw new Error("fixture missing");
const ended = { ...base, id: "coord", status: "ended" as const };
const live = { ...base, id: "coord" };

describe("goesToCoordinator", () => {
  it("routes text for the ended coordinator chat to the coordinator", () => {
    expect(goesToCoordinator("coord", undefined, "coord", [ended])).toBe(true);
    expect(goesToCoordinator("coord", [], "coord", [ended])).toBe(true);
  });

  it("leaves a live coordinator chat, other chats and pictures on the plain way", () => {
    expect(goesToCoordinator("coord", undefined, "coord", [live])).toBe(false);
    expect(goesToCoordinator("other", undefined, "coord", [{ ...ended, id: "other" }])).toBe(false);
    expect(goesToCoordinator("coord", ["img"], "coord", [ended])).toBe(false);
    expect(goesToCoordinator("coord", undefined, null, [ended])).toBe(false);
  });
});

describe("coordinatorStateOf", () => {
  it("says the coordinator ended, which the list no longer shows", () => {
    expect(coordinatorStateOf("coord", [ended])).toEqual({ sessionId: "coord", status: "ended" });
    expect(coordinatorStateOf("coord", [live])).toEqual({ sessionId: "coord", status: "working" });
  });

  it("leaves the status out without a session, or for one this machine no longer knows", () => {
    expect(coordinatorStateOf(null, [ended])).toEqual({ sessionId: null });
    expect(coordinatorStateOf("gone", [ended])).toEqual({ sessionId: "gone" });
  });
});
