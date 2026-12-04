// The services that reach into an agent, over agents the core has never heard of.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { stubHost } from "../../test/support/agentHost.js";
import { makeTempDir } from "../../test/support/env.js";
import { adapterOf, runningWith } from "../../test/support/fakeAgents.js";
import { createLogger } from "../core/log.js";
import type { Logger } from "../core/log.js";
import { startAgents } from "../agents/runtime.js";
import type { AgentActions, AgentAnswers } from "../agents/types.js";
import type { AttachmentStore } from "../attachments/store.js";
import { FardeskError } from "../core/errors.js";
import type { Broker } from "../permissions/broker.js";
import { agentChecks, agentServices } from "./agentServices.js";

const ATTACHMENTS = { resolve: (sessionId: string, ids: string[]) => ids.map((id) => ({ id: `${sessionId}:${id}` })) } as unknown as AttachmentStore;

type Call = [string, ...unknown[]];

const reply = <T>(calls: Call[], entry: Call, value: T): Promise<T> => {
  calls.push(entry);
  return Promise.resolve(value);
};

const recordingActions = (calls: Call[]): AgentActions => ({
  start: (request) => reply(calls, ["start", request.cwd], "started"),
  message: (sessionId, text, attached) => reply<"delivered">(calls, ["message", sessionId, text, attached], "delivered"),
  interrupt: (sessionId) => reply(calls, ["interrupt", sessionId], undefined),
  end: (sessionId, closeTab) => reply<"none">(calls, ["end", sessionId, closeTab], "none"),
  resume: (sessionId) => reply(calls, ["resume", sessionId], "resumed"),
  takeover: (sessionId) => reply(calls, ["takeover", sessionId], "taken"),
  fork: (sessionId) => reply(calls, ["fork", sessionId], "forked"),
  openInTerminal: (sessionId) => reply(calls, ["openInTerminal", sessionId], "opened"),
  clear: (sessionId) => reply(calls, ["clear", sessionId], "cleared"),
  compact: (sessionId) => reply(calls, ["compact", sessionId], undefined),
});

const brokerCalls: Call[] = [];
const noteBroker = (name: string) => (...args: unknown[]): void => { brokerCalls.push([name, ...args]); };
const BROKER = { decide: noteBroker("decide"), answer: noteBroker("answer"), chat: noteBroker("chat") } as unknown as Broker;

async function rig(calls: Call[], answers?: AgentAnswers, log?: Logger): Promise<ReturnType<typeof agentServices>> {
  const full = adapterOf("full", ["list", "read", "start"], () => runningWith("full", ["f1"], recordingActions(calls))().then((runtime) => ({ ...runtime, ...(answers === undefined ? {} : { answers }) })));
  const reader = adapterOf("reader", ["list", "read"], runningWith("reader", ["r1"]));
  const noStart = adapterOf("nostart", ["list", "read", "start"], runningWith("nostart", ["n1"]));
  return agentServices(await startAgents(stubHost(), [full, reader, noStart]), BROKER, ATTACHMENTS, { log });
}

describe("the actions of a session", () => {
  it("go to the agent that owns it, with what it needs, and answer the id that continues", async () => {
    const calls: Call[] = [];
    const services = await rig(calls);
    await expect(services.message("f1", "hi", ["a", "b"])).resolves.toBe("delivered");
    await expect(services.message("f1", "hi")).resolves.toBe("delivered");
    await services.stop("f1");
    await expect(services.kill("f1")).resolves.toBe("none");
    await expect(services.kill("f1", true)).resolves.toBe("none");
    await expect(services.clear("f1")).resolves.toEqual({ sessionId: "cleared" });
    await expect(services.compact("f1")).resolves.toEqual({ sessionId: "f1" });
    await expect(services.resume("f1")).resolves.toEqual({ sessionId: "resumed" });
    await expect(services.takeover("f1")).resolves.toEqual({ sessionId: "taken" });
    await expect(services.fork("f1")).resolves.toEqual({ sessionId: "forked" });
    await expect(services.openInTerminal("f1")).resolves.toEqual({ sessionId: "opened" });
    expect(calls.map((call) => call[0])).toEqual(["message", "message", "interrupt", "end", "end", "clear", "compact", "resume", "takeover", "fork", "openInTerminal"]);
    expect(calls[0]).toEqual(["message", "f1", "hi", [{ id: "f1:a" }, { id: "f1:b" }]]);
    expect(calls[1]).toEqual(["message", "f1", "hi", []]);
    expect(calls[3]).toEqual(["end", "f1", false]);
    expect(calls[4]).toEqual(["end", "f1", true]);
  });

  it("say which chat a chat under a new id was made from, so it joins that chat's family (#242)", async () => {
    const full = adapterOf("full", ["list", "read"], runningWith("full", ["f1"], recordingActions([])));
    const sameIdActions = { ...recordingActions([]), resume: (sessionId: string): Promise<string> => Promise.resolve(sessionId) };
    const kept = adapterOf("kept", ["list", "read"], runningWith("kept", ["k1"], sameIdActions));
    const made: [string, string][] = [];
    const services = agentServices(await startAgents(stubHost(), [full, kept]), BROKER, ATTACHMENTS, { derived: (child, parent) => { made.push([child, parent]); } });
    await services.fork("f1");
    await services.resume("f1");
    await services.takeover("f1");
    await services.clear("f1");
    await services.compact("f1");
    await services.resume("k1");
    expect(made).toEqual([["forked", "f1"], ["resumed", "f1"], ["taken", "f1"], ["cleared", "f1"]]);
  });

  it("are not_found for a session nobody lists and unsupported with the agent's words where the agent lacks the action", async () => {
    const services = await rig([]);
    await expect(services.message("nobody", "hi")).rejects.toThrow(new FardeskError("not_found", "no session nobody"));
    await expect(services.message("r1", "hi")).rejects.toThrow(new FardeskError("unsupported", "reader is read only"));
    await expect(services.stop("r1")).rejects.toThrow("reader is read only");
  });
});

describe("a new session", () => {
  it("starts with the main agent by default, and with a named one that can start", async () => {
    const calls: Call[] = [];
    const services = await rig(calls);
    const request = { cwd: makeTempDir("fd-work-"), prompt: "go", worktree: false, model: null };
    await expect(services.newSession(request)).resolves.toEqual({ sessionId: "started" });
    await expect(services.newSession({ ...request, agent: "full" })).resolves.toEqual({ sessionId: "started" });
    expect(calls.filter((call) => call[0] === "start")).toHaveLength(2);
  });

  it("starts in the folder with the home folder written out, and never starts the agent in a folder this computer lacks (#238)", async () => {
    const home = makeTempDir("fd-home-");
    mkdirSync(join(home, "code"));
    vi.stubEnv("HOME", home);
    const calls: Call[] = [];
    const lines: string[] = [];
    const services = await rig(calls, undefined, createLogger((line) => lines.push(line), () => new Date()));
    await expect(services.newSession({ cwd: "~/code", prompt: "go", worktree: false, model: null })).resolves.toEqual({ sessionId: "started" });
    expect(calls).toEqual([["start", join(home, "code")]]);
    await expect(services.newSession({ cwd: "~/gone", prompt: "go", worktree: false, model: null })).rejects.toMatchObject({ code: "invalid_request", message: "The folder ~/gone does not exist on this computer. Pick a folder on this computer." });
    expect(calls).toHaveLength(1);
    expect(lines.filter((line) => line.includes("session_start_failed") && line.includes("~/gone") && line.includes("invalid_request"))).toHaveLength(1);
    vi.unstubAllEnvs();
  });

  it("is refused by an agent that cannot start, one that says it can but has no way to, and an unknown one", async () => {
    const services = await rig([]);
    const request = { cwd: "/work", prompt: "go", worktree: false, model: null };
    await expect(services.newSession({ ...request, agent: "reader" })).rejects.toThrow("reader is read only");
    await expect(services.newSession({ ...request, agent: "nostart" })).rejects.toThrow("nostart is read only");
    await expect(services.newSession({ ...request, agent: "pi" })).rejects.toThrow('unknown agent "pi"');
  });
});

describe("the answers to a request", () => {
  it("go through the broker unless the agent has a way of its own", async () => {
    brokerCalls.length = 0;
    const own: Call[] = [];
    const answers: AgentAnswers = {
      decide: (...args) => reply(own, ["decide", ...args], undefined),
      answer: (...args) => reply(own, ["answer", ...args], undefined),
      chat: (...args) => reply(own, ["chat", ...args], undefined),
    };
    const services = await rig([], answers);
    await services.decide("f1", "r", "allow");
    await services.answer("f1", "r", "yes");
    await services.chat("f1", "r", "talk");
    expect(own.map((call) => call[0])).toEqual(["decide", "answer", "chat"]);
    expect(brokerCalls).toEqual([]);
    await services.decide("r1", "r", "deny", "no");
    await services.answer("r1", "r", "no", { notes: [null] });
    await services.chat("r1", "r");
    await services.decide("nobody", "r", "allow");
    expect(brokerCalls.map((call) => call[0])).toEqual(["decide", "answer", "chat", "decide"]);
    expect(brokerCalls[0]).toEqual(["decide", "r1", "r", "deny", "no"]);
  });
});

describe("the checks of the agents", () => {
  const health = (): { homesWithoutHooks: string[]; unreadableSessions: number } => ({ homesWithoutHooks: ["old"], unreadableSessions: 2 });

  it("probe the first terminal that can be probed and repair whatever the agents repair", async () => {
    const probing = adapterOf("probing", ["list"], () => runningWith("probing", [])().then((runtime) => ({ ...runtime, probeTerminal: (): Promise<"denied"> => Promise.resolve("denied"), repair: (): string[] => ["still-missing"] })));
    const checks = agentChecks(await startAgents(stubHost(), [adapterOf("plain", ["list"], runningWith("plain", [])), probing]), health);
    await expect(checks.ghosttyProbe()).resolves.toBe("denied");
    expect(checks.repairHooks()).toEqual({ homesWithoutHooks: ["still-missing"], unreadableSessions: 2 });
  });

  it("say nothing is known and nothing was repaired when no agent has a terminal or hooks", async () => {
    const checks = agentChecks(await startAgents(stubHost(), [adapterOf("plain", ["list"], runningWith("plain", []))]), health);
    await expect(checks.ghosttyProbe()).resolves.toBe("unknown");
    expect(checks.repairHooks()).toEqual({ homesWithoutHooks: [], unreadableSessions: 2 });
  });
});
