import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { piConfigOf, piConfigSchema, piHomesOf, recentMsOf, rpcOf } from "./config.js";

const parse = (value: unknown): ReturnType<typeof piConfigSchema.parse> => piConfigSchema.parse(value);

describe("agents.pi", () => {
  it("is off by default, with the command pi and ten minutes of recency", () => {
    expect(piConfigOf({ agents: {} })).toEqual({ enabled: false, binary: "pi", recentMinutes: 10 });
    expect(rpcOf(parse({}))).toBe(false);
    expect(recentMsOf(parse({}))).toBe(600_000);
  });

  it("lets the switch enabled also decide rpc until rpc is written down", () => {
    expect(rpcOf(parse({ enabled: true }))).toBe(true);
    expect(rpcOf(parse({ enabled: true, rpc: false }))).toBe(false);
    expect(rpcOf(parse({ enabled: false, rpc: true }))).toBe(true);
  });

  it("reads the section of its own id and refuses a key it does not know", () => {
    expect(piConfigOf({ agents: { pi: { enabled: true, rpc: true, recentMinutes: 2 }, other: { enabled: false } } })).toMatchObject({ enabled: true, rpc: true, recentMinutes: 2 });
    expect(() => piConfigOf({ agents: { pi: { enabeld: true } } })).toThrow();
    expect(() => parse({ binary: "" })).toThrow();
  });
});

describe("the pi homes of a machine", () => {
  const config = parse({});

  it("uses the session folder named by PI_CODING_AGENT_SESSION_DIR first, then the agent folder, then ~/.pi/agent", () => {
    expect(piHomesOf(config, { PI_CODING_AGENT_SESSION_DIR: "/data/sessions", PI_CODING_AGENT_DIR: "/data/agent" })).toEqual([{ name: "pi", sessionsDir: "/data/sessions" }]);
    expect(piHomesOf(config, { PI_CODING_AGENT_DIR: "/data/agent" })).toEqual([{ name: "pi", sessionsDir: "/data/agent/sessions" }]);
    expect(piHomesOf(config, {}, "/Users/someone")).toEqual([{ name: "pi", sessionsDir: "/Users/someone/.pi/agent/sessions" }]);
    expect(piHomesOf(config, { PI_CODING_AGENT_DIR: "", PI_CODING_AGENT_SESSION_DIR: "" }, "/h")).toEqual([{ name: "pi", sessionsDir: "/h/.pi/agent/sessions" }]);
    expect(piHomesOf(config, { PI_CODING_AGENT_DIR: "~/elsewhere" })).toEqual([{ name: "pi", sessionsDir: join(homedir(), "elsewhere", "sessions") }]);
    expect(piHomesOf(config)).toHaveLength(1);
  });

  it("lists the configured homes, named after their folder, and ignores the environment", () => {
    const homes = parse({ homes: ["/a/work-pi", "~/second"] });
    expect(piHomesOf(homes, { PI_CODING_AGENT_DIR: "/ignored" })).toEqual([
      { name: "work-pi", sessionsDir: "/a/work-pi/sessions" },
      { name: "second", sessionsDir: join(homedir(), "second", "sessions") },
    ]);
  });
});
