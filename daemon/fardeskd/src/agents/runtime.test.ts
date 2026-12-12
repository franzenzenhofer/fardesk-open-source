import { describe, expect, it } from "vitest";
import { NOT_AN_ERROR, adapterOf, runningWith, sourceOf } from "../../test/support/fakeAgents.js";
import { FardeskError } from "../core/errors.js";
import { stubHost } from "../../test/support/agentHost.js";
import { startAgents } from "./runtime.js";
import { claudeDescriptor } from "./claude/descriptor.js";
import { within } from "./codex/turns.js";
import type { AgentHost, AgentHostRuntime, AgentRuntime } from "./types.js";

const closed: string[] = [];
const running = (id: string, ...ids: string[]): (() => Promise<AgentRuntime>) => runningWith(id, ids, {}, closed);

const hostWith = (errors: string[]): AgentHost => stubHost({ lines: errors });

describe("startAgents", () => {
  it("starts every adapter in order and skips one that finds nothing here", async () => {
    const agents = await startAgents(hostWith([]), [
      adapterOf("one", ["list", "read", "start"], running("one", "a1")),
      adapterOf("absent", ["list", "read"], () => Promise.resolve(null)),
      adapterOf("two", ["list", "read"], running("two", "b1")),
    ]);
    expect(agents.started.map((agent) => agent.descriptor.id)).toEqual(["one", "two"]);
    expect(agents.sources().map((entry) => entry.agent)).toEqual(["one", "two"]);
  });

  it("stops the start when the default agent fails, closes what was started and lets the error through", async () => {
    closed.length = 0;
    const errors: string[] = [];
    const failing = adapterOf("broken", ["list", "read", "start"], () => Promise.reject(new Error("no login")));
    await expect(startAgents(hostWith(errors), [adapterOf("one", ["list"], running("one")), adapterOf("two", ["list"], running("two")), failing])).rejects.toThrow("no login");
    expect(closed).toEqual(["two", "one"]);
    const stubborn = adapterOf("stubborn", ["list"], () => Promise.resolve({ source: sourceOf(), actions: {}, close: () => Promise.reject(NOT_AN_ERROR) }));
    await expect(startAgents(hostWith(errors), [stubborn, adapterOf("one", ["list"], running("one")), failing])).rejects.toThrow("no login");
    expect(errors.some((line) => line.includes("agent_close_failed") && line.includes("plain text"))).toBe(true);
    const agents = await startAgents(hostWith(errors), [adapterOf("two", ["list"], () => Promise.resolve({ source: sourceOf(), actions: {}, close: () => Promise.reject(new Error("stuck")) }))]);
    await agents.close();
    expect(errors.some((line) => line.includes("agent_close_failed") && line.includes("stuck"))).toBe(true);
  });

  it("logs and skips an optional agent that fails, so one broken plug-in never stops the daemon", async () => {
    const errors: string[] = [];
    const broken = adapterOf("broken", ["list", "read"], () => Promise.reject(new Error("bad config")));
    const plain = adapterOf("plain", ["list"], () => Promise.reject(NOT_AN_ERROR));
    const agents = await startAgents(hostWith(errors), [adapterOf("main", ["list", "read", "start"], running("main", "m1")), broken, plain, adapterOf("after", ["list"], running("after", "a1"))]);
    expect(agents.started.map((agent) => agent.descriptor.id)).toEqual(["main", "after"]);
    expect(errors.some((line) => line.includes("agent_start_failed") && line.includes("broken") && line.includes("bad config"))).toBe(true);
    expect(errors.some((line) => line.includes("agent_start_failed") && line.includes("plain text"))).toBe(true);
  });

  it("starts the adapters side by side, so one that is slow to ask its program does not hold up the next one", async () => {
    const opened = { next: (): void => undefined };
    const slow = adapterOf("slow", ["list"], async () => new Promise<null>((resolve) => { opened.next = (): void => { resolve(null); }; }));
    const after = adapterOf("after", ["list"], () => { opened.next(); return running("after", "a1")(); });
    const starting = startAgents(hostWith([]), [adapterOf("main", ["list", "read", "start"], running("main")), slow, after]);
    expect(await within(starting, 1000)).toBe(true);
    expect((await starting).started.map((agent) => agent.descriptor.id)).toEqual(["main", "after"]);
  });

  it("maps a session id to the agent that lists it, the first one on a clash, and nobody for an unknown id", async () => {
    const agents = await startAgents(hostWith([]), [adapterOf("one", ["list"], running("one", "a1", "same")), adapterOf("two", ["list"], running("two", "b1", "same"))]);
    expect(agents.owner("a1")?.descriptor.id).toBe("one");
    expect(agents.owner("b1")?.descriptor.id).toBe("two");
    expect(agents.owner("same")?.descriptor.id).toBe("one");
    expect(agents.owner("nope")).toBeUndefined();
  });

  it("offers the host of the first agent that has one, and none when no agent has", async () => {
    const host: AgentHostRuntime = { start: (): Promise<string> => Promise.resolve("s"), send: (): void => undefined, isOwned: (): boolean => false, stop: (): Promise<void> => Promise.resolve(), ask: null };
    const withHost = adapterOf("two", ["list"], () => Promise.resolve({ source: sourceOf(), actions: {}, host, close: () => Promise.resolve() }));
    expect((await startAgents(hostWith([]), [adapterOf("one", ["list"], running("one")), withHost])).host()).toBe(host);
    expect((await startAgents(hostWith([]), [adapterOf("one", ["list"], running("one"))])).host()).toBeUndefined();
    expect((await startAgents(hostWith([]), [adapterOf("one", ["list"], running("one"))])).ask()).toBeNull();
    expect((await startAgents(hostWith([]), [withHost])).ask()).toBeNull();
    const ask = (): Promise<string> => Promise.resolve("named");
    const asking = adapterOf("three", ["list"], () => Promise.resolve({ source: sourceOf(), actions: {}, host: { ...host, ask }, close: () => Promise.resolve() }));
    expect((await startAgents(hostWith([]), [asking])).ask()).toBe(ask);
  });

  it("starts a new session with the named agent or the first that can start, and refuses the others", async () => {
    const agents = await startAgents(hostWith([]), [adapterOf("reader", ["list", "read"], running("reader")), adapterOf("one", ["list", "read", "start"], running("one")), adapterOf("two", ["start"], running("two"))]);
    expect(agents.forStart(undefined).descriptor.id).toBe("one");
    expect(agents.forStart("two").descriptor.id).toBe("two");
    expect(() => agents.forStart("reader")).toThrow(new FardeskError("unsupported", "reader is read only"));
    expect(() => agents.forStart("pi")).toThrow('unknown agent "pi"');
  });

  it("gates a service action by the capabilities of the session's agent, and closes the runtimes last to first", async () => {
    closed.length = 0;
    const agents = await startAgents(hostWith([]), [adapterOf("full", claudeDescriptor.capabilities, running("full", "f1")), adapterOf("reader", ["list", "read"], running("reader", "r1"))]);
    const gated = agents.gate({ message: () => Promise.resolve("sent") } as unknown as Parameters<typeof agents.gate>[0]);
    await expect(gated.message("f1", "hi")).resolves.toBe("sent");
    expect(() => gated.message("r1", "hi")).toThrow("reader is read only");
    await agents.close();
    expect(closed).toEqual(["reader", "full"]);
  });
});
