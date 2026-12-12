import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { stubHost } from "../../test/support/agentHost.js";
import { makeTempDir } from "../../test/support/env.js";
import { runCommand } from "../config/bind.js";
import type { NewSessionRequest } from "../contract/schema.js";
import { homeByName, missingProgram, modelOverride, programVersion, requireStartable } from "./adapterKit.js";
import { createProgramFinder } from "./program.js";
import type { ProgramSpec } from "./program.js";

const spec = (configured: string): ProgramSpec => ({ displayName: "Tool", configKey: "tool.binary", configured, places: () => [] });

/** A program in a temp folder that answers `--version` like an agent's command. */
function fakeProgram(): string {
  const path = join(makeTempDir("fd-kit-"), "tool");
  writeFileSync(path, "#!/bin/sh\necho '  tool 1.2.3  '\n");
  chmodSync(path, 0o755);
  return path;
}

const finder = createProgramFinder({ path: () => "", loginPath: { fresh: async () => Promise.resolve(null), cached: () => null } });
const request = (fields: Partial<NewSessionRequest>): NewSessionRequest => ({ cwd: "/work/x", prompt: "hi", worktree: false, model: null, ...fields });

describe("programVersion", () => {
  it("gives the trimmed answer to --version, and null with a log line when the program is not there", async () => {
    const lines: string[] = [];
    const host = stubHost({ run: runCommand, programs: finder, lines });
    expect(await programVersion(host, spec(fakeProgram()), "tool_version_unknown")).toBe("tool 1.2.3");
    expect(lines).toEqual([]);
    expect(await programVersion(host, spec("/no/such/tool"), "tool_version_unknown")).toBeNull();
    expect(lines).toEqual([expect.stringContaining('"msg":"tool_version_unknown"') as string]);
  });
});

describe("missingProgram", () => {
  it("says why the program is missing only where it is wanted", () => {
    const host = stubHost({ programs: finder });
    expect(missingProgram(host, spec("/no/such/tool"), true)).toEqual({ missing: "Tool was not found at /no/such/tool" });
    expect(missingProgram(host, spec("/no/such/tool"), false)).toEqual({});
    expect(missingProgram(host, spec(fakeProgram()), true)).toEqual({});
  });
});

describe("requireStartable", () => {
  it("refuses a terminal start and a start without a first message, naming the agent", () => {
    expect(() => { requireStartable(request({ terminal: true }), "Tool"); }).toThrow("Tool chats are started by Fardesk, not in a terminal window");
    expect(() => { requireStartable(request({ prompt: "  " }), "Tool"); }).toThrow("a Tool chat starts with its first message: write one");
    expect(() => { requireStartable(request({}), "Tool"); }).not.toThrow();
  });
});

describe("homeByName", () => {
  const homes = [{ name: "main", path: "/a" }, { name: "work", path: "/b" }];

  it("gives the named home, the first without a name, and refuses an unknown name with the homes there are", () => {
    expect(homeByName(homes, "work", "Tool")).toBe(homes[1]);
    expect(homeByName(homes, undefined, "Tool")).toBe(homes[0]);
    expect(() => homeByName(homes, "gone", "Tool")).toThrow('unknown Tool home "gone": this machine has "main", "work"');
  });
});

describe("modelOverride", () => {
  it("takes null and the app's default as no model", () => {
    expect(modelOverride(null)).toBeNull();
    expect(modelOverride("default")).toBeNull();
    expect(modelOverride("sonnet")).toBe("sonnet");
  });
});
