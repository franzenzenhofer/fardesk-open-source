import { describe, expect, it } from "vitest";
import { agentInfoSchema } from "../contract/agent.js";
import { READ_ONLY_CAPABILITIES } from "./chatFacts.js";
import { claudeDescriptor } from "./claude/descriptor.js";
import { codexDescriptor } from "./codex/descriptor.js";
import { PROGRAM_CAPABILITIES, machineAgentFacts } from "./machineAgents.js";
import { agentForStart } from "./registry.js";
import type { StartedAgent } from "./runtime.js";
import type { AgentMachineInfo, SessionSource } from "./types.js";

const SOURCE = {} as SessionSource;
const started = (descriptor: StartedAgent["descriptor"], info?: AgentMachineInfo): StartedAgent => ({ descriptor, runtime: { source: SOURCE, actions: {}, close: () => Promise.resolve(), ...(info === undefined ? {} : { machine: () => info }) } });

describe("machineAgentFacts", () => {
  it("reports the first agent's version, homes and features as the older fields, and every agent as data", () => {
    const facts = machineAgentFacts([
      started(claudeDescriptor, { version: "2.4.1", homes: [".claude", "team"], features: ["open-terminal"], ghosttyAutomation: "denied", health: { homesWithoutHooks: [] } }),
      started(codexDescriptor, { version: null, homes: [".codex"] }),
    ]);
    expect(facts).toMatchObject({ claudeVersion: "2.4.1", homes: [".claude", "team"], ghosttyAutomation: "denied", features: ["open-terminal"] });
    expect(facts.agents.map((agent) => agent.id)).toEqual(["claude", "codex"]);
    expect(facts.agents[0]).toMatchObject({ displayName: "Claude", version: "2.4.1", homes: [".claude", "team"], resumeCommand: "claude --resume {id}" });
    expect(facts.agents[1]).toEqual({ id: "codex", displayName: "Codex", capabilities: [...codexDescriptor.capabilities], version: null, homes: [".codex"], resumeCommand: "codex resume {id}" });
    for (const agent of facts.agents) expect(agentInfoSchema.safeParse(agent).success).toBe(true);
  });

  it("falls back to nothing known for an agent that reports nothing, and carries a symbol when the descriptor has one", () => {
    const bare = { id: "bare", displayName: "Bare", capabilities: ["list"], readOnlyMessage: "read only" } as const;
    expect(machineAgentFacts([started(bare)]).agents[0]).toEqual({ id: "bare", displayName: "Bare", capabilities: ["list"], version: null, homes: [] });
    const facts = machineAgentFacts([started({ ...codexDescriptor, id: "pi", symbol: "terminal" })]);
    expect(facts).toMatchObject({ claudeVersion: null, homes: [], ghosttyAutomation: "unknown", features: [] });
    expect(facts.agents[0]).toMatchObject({ id: "pi", version: null, homes: [], symbol: "terminal" });
    expect(machineAgentFacts([])).toMatchObject({ claudeVersion: null, homes: [], agents: [] });
  });

  it("lists an agent whose program is missing as not available, with the reason and without anything that starts it", () => {
    const missing = "Claude Code was not found on this computer";
    const facts = machineAgentFacts([started(claudeDescriptor, { version: null, homes: [".claude"], missing }), started(codexDescriptor, { version: "codex-cli 1.0.0", homes: [] })]);
    const [claude, codex] = facts.agents;
    expect(claude?.unavailable).toBe(missing);
    expect(claude?.capabilities).not.toContain("start");
    for (const capability of PROGRAM_CAPABILITIES) expect(claude?.capabilities).not.toContain(capability);
    // what does not start the program stays: the chats in terminals still reach the phone
    expect(claude?.capabilities).toEqual(expect.arrayContaining(["list", "read", "approve", "answer", "message"]));
    expect(codex).not.toHaveProperty("unavailable");
    expect(codex?.capabilities).toContain("start");
    expect(agentInfoSchema.safeParse(claude).success).toBe(true);
    // an older reader that does not know the field still reads the rest
    expect(agentInfoSchema.omit({ unavailable: true }).safeParse(claude).success).toBe(true);
  });

  it("takes the terminal consent of the first agent that has one, and each feature once", () => {
    const facts = machineAgentFacts([started(codexDescriptor, { version: null, homes: [], features: ["a"] }), started({ ...codexDescriptor, id: "b" }, { version: null, homes: [], features: ["a", "b"], ghosttyAutomation: "ok" })]);
    expect(facts).toMatchObject({ ghosttyAutomation: "ok", features: ["a", "b"] });
  });
});

describe("agentForStart", () => {
  it("defaults to Claude and accepts it by name", () => {
    expect(agentForStart(undefined).id).toBe("claude");
    expect(agentForStart("claude").id).toBe("claude");
  });

  it("offers a Codex that this machine can run, and refuses one that it cannot with its read only message, and an unknown one as a bad request", () => {
    expect(agentForStart("codex").id).toBe("codex");
    expect(() => agentForStart("codex", [{ ...codexDescriptor, capabilities: READ_ONLY_CAPABILITIES }])).toThrow("Codex sessions are read only in Fardesk");
    expect(() => agentForStart("future")).toThrow('unknown agent "future"');
    expect(() => agentForStart(undefined, [{ ...codexDescriptor, capabilities: READ_ONLY_CAPABILITIES }])).toThrow("no agent on this machine can start a session");
  });
});
