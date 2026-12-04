import { describe, expect, it } from "vitest";
import { ACTION_CAPABILITY, CORE_CAPABILITIES, METHOD_CAPABILITY } from "./capabilities.js";
import { AGENT_DESCRIPTORS, descriptorOf } from "./registry.js";
import { CAPABILITIES } from "./types.js";

describe("agent registry", () => {
  it("has unique ids, a read only message and only known capabilities for every agent", () => {
    const ids = AGENT_DESCRIPTORS.map((descriptor) => descriptor.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const descriptor of AGENT_DESCRIPTORS) {
      expect(descriptor.readOnlyMessage).not.toBe("");
      expect(descriptor.displayName).not.toBe("");
      expect(new Set(descriptor.capabilities).size).toBe(descriptor.capabilities.length);
      for (const capability of descriptor.capabilities) expect(CAPABILITIES).toContain(capability);
    }
  });

  it("keeps Claude as the default agent for start, and every agent able to list and read", () => {
    expect(AGENT_DESCRIPTORS[0]?.id).toBe("claude");
    expect(AGENT_DESCRIPTORS.find((descriptor) => descriptor.capabilities.includes("start"))?.id).toBe("claude");
    for (const descriptor of AGENT_DESCRIPTORS) expect(descriptor.capabilities).toEqual(expect.arrayContaining(["list", "read"]));
  });

  it("keeps Codex read only unless a machine can run it, with the same refusal and the name (D1); the write capabilities are the ones a runtime hands out", () => {
    expect(descriptorOf("codex")).toMatchObject({ capabilities: ["list", "read", "live", "name", "start", "message", "interrupt", "end", "resume", "approve", "answer"], readOnlyMessage: "Codex sessions are read only in Fardesk", resumeCommand: "codex resume {id}" });
    expect(descriptorOf("claude")?.capabilities).toEqual(CAPABILITIES);
    expect(descriptorOf("future")).toBeUndefined();
  });
});

describe("capability tables", () => {
  it("map every guarded action and every adapter method to a known capability", () => {
    for (const capability of [...Object.values(ACTION_CAPABILITY), ...Object.values(METHOD_CAPABILITY)]) expect(CAPABILITIES).toContain(capability);
  });

  it("leave no capability without an owner: a guarded action, an adapter method or the core", () => {
    const owned = new Set<string>([...Object.values(ACTION_CAPABILITY), ...Object.values(METHOD_CAPABILITY), ...CORE_CAPABILITIES]);
    expect(CAPABILITIES.filter((capability) => !owned.has(capability))).toEqual([]);
  });
});
