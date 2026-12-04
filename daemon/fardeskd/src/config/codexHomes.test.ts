import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { codexHomesOf } from "./codexHomes.js";
import { loadConfig } from "./config.js";

const TOKEN = "t".repeat(40);
const ENABLED = { codex: { enabled: true } };

function configFile(extra: Record<string, unknown>): string {
  const path = join(makeTempDir("fd-config-"), "config.json");
  writeFileSync(path, JSON.stringify({ name: "mac", token: TOKEN, bind: { address: "127.0.0.1", port: 4780 }, ...extra }));
  return path;
}

describe("codex homes", () => {
  it("uses CODEX_HOME when it names a folder that exists", () => {
    const dir = makeTempDir("fd-codex-");
    expect(codexHomesOf(ENABLED, { CODEX_HOME: dir })).toEqual([{ path: dir, name: dir.split("/").pop() }]);
    expect(codexHomesOf(ENABLED, { CODEX_HOME: join(dir, "missing") })).toEqual([]);
  });

  it("expands a ~ in CODEX_HOME", () => {
    expect(codexHomesOf(ENABLED, { CODEX_HOME: "~/.codex-x" }, () => true)).toEqual([{ path: join(homedir(), ".codex-x"), name: ".codex-x" }]);
  });

  it("falls back to ~/.codex only when that folder exists, also for an empty CODEX_HOME", () => {
    expect(codexHomesOf(ENABLED, {}, () => true)).toEqual([{ path: join(homedir(), ".codex"), name: ".codex" }]);
    expect(codexHomesOf(ENABLED, { CODEX_HOME: "" }, () => true)).toEqual([{ path: join(homedir(), ".codex"), name: ".codex" }]);
    expect(codexHomesOf(ENABLED, {}, () => false)).toEqual([]);
  });

  it("lets the configured list win as written, and the off switch win over everything", () => {
    const homes = [{ path: "/a/.codex", name: "a" }];
    expect(codexHomesOf({ codex: { enabled: true }, codexHomes: homes }, { CODEX_HOME: "/x" }, () => false)).toEqual(homes);
    expect(codexHomesOf({ codex: { enabled: false }, codexHomes: homes })).toEqual([]);
  });
});

describe("codex config", () => {
  it("defaults to enabled without a list, and reads a list of paths and named homes with ~ expanded", () => {
    expect(loadConfig(configFile({})).codex).toEqual({ enabled: true, start: true, binary: "codex", sandbox: "workspace-write", appServer: false });
    expect(loadConfig(configFile({})).codexHomes).toBeUndefined();
    const config = loadConfig(configFile({ codexHomes: ["~/c1", { path: "/c2", name: "work" }], codex: { enabled: false } }));
    expect(config.codexHomes).toEqual([{ path: join(homedir(), "c1"), name: "c1" }, { path: "/c2", name: "work" }]);
    expect(config.codex.enabled).toBe(false);
  });

  it("refuses an unknown key under codex", () => {
    expect(() => loadConfig(configFile({ codex: { enabled: true, writable: true } }))).toThrow("codex");
  });
});
