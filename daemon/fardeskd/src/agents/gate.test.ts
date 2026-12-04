import { describe, expect, it } from "vitest";
import { FardeskError } from "../core/errors.js";
import type { Services } from "../service/types.js";
import { ACTION_CAPABILITY } from "./capabilities.js";
import { READ_ONLY_CAPABILITIES } from "./chatFacts.js";
import { codexDescriptor } from "./codex/descriptor.js";
import { gate } from "./gate.js";
import type { AgentOf, DescriptorOf } from "./gate.js";
import { descriptorOf } from "./registry.js";

type Gated = Pick<Services, keyof typeof ACTION_CAPABILITY>;
type Call = { action: string; args: unknown[] };

/** Every gated action records its call and answers with the action's name: the gate is checked on what reaches it. */
function recordingServices(calls: Call[]): Gated {
  const record = (action: string) => (...args: unknown[]): Promise<string> => {
    calls.push({ action, args });
    return Promise.resolve(action);
  };
  return Object.fromEntries(Object.keys(ACTION_CAPABILITY).map((action) => [action, record(action)])) as unknown as Gated;
}

const AGENTS: Record<string, string> = { c1: "claude", x1: "codex", f1: "from-the-future" };
const agentOf: AgentOf = (sessionId) => AGENTS[sessionId];
// Codex as a machine runs it that cannot run Codex itself (not installed, or codex.start off): the descriptor narrowed to what it only reads.
const READ_ONLY_CODEX = { ...codexDescriptor, capabilities: READ_ONLY_CAPABILITIES };
const lookup: DescriptorOf = (agentId) => (agentId === "codex" ? READ_ONLY_CODEX : descriptorOf(agentId));

describe("gate", () => {
  it("lets every action of a Claude chat through with its arguments", async () => {
    const calls: Call[] = [];
    const gated = gate(recordingServices(calls), agentOf, lookup);
    for (const action of Object.keys(ACTION_CAPABILITY) as (keyof typeof ACTION_CAPABILITY)[]) {
      await expect((gated[action] as (id: string, extra: string) => Promise<string>)("c1", "extra")).resolves.toBe(action);
    }
    expect(calls).toHaveLength(Object.keys(ACTION_CAPABILITY).length);
    expect(calls[0]?.args).toEqual(["c1", "extra"]);
  });

  it("refuses every action a Codex chat lacks with the agent's message, and runs nothing", () => {
    const calls: Call[] = [];
    const gated = gate(recordingServices(calls), agentOf, lookup);
    for (const action of Object.keys(ACTION_CAPABILITY) as (keyof typeof ACTION_CAPABILITY)[]) {
      if (action === "generateName") continue;
      expect(() => (gated[action] as (id: string) => Promise<string>)("x1")).toThrow(new FardeskError("unsupported", "Codex sessions are read only in Fardesk"));
    }
    expect(calls).toEqual([]);
  });

  it("lets the one capability a Codex chat has through: the name (D1)", async () => {
    const calls: Call[] = [];
    await expect(gate(recordingServices(calls), agentOf, lookup).generateName("x1")).resolves.toBe("generateName");
    expect(calls).toEqual([{ action: "generateName", args: ["x1"] }]);
  });

  it("leaves a session nobody knows, and an agent this daemon has no adapter for, to the action itself", async () => {
    const gated = gate(recordingServices([]), agentOf, lookup);
    await expect(gated.message("nobody", "hi")).resolves.toBe("message");
    await expect(gated.message("f1", "hi")).resolves.toBe("message");
  });
});
