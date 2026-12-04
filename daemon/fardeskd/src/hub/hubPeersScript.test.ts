// SEC-18: deploy/set-hub-peers.sh gives the hub the master tokens of the other machines. The tokens must end up in the
// hub's config and nowhere else: no token file, backup or Trash copy on the hub or here, and never on a command line.
// The "hub" is this test's own home: a stand-in ssh writes down the command line it got and runs the remote command text
// in a real shell there.
import { spawnSync } from "node:child_process";
import type { SpawnSyncReturns } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";

const SCRIPT = join(import.meta.dirname, "..", "..", "..", "..", "deploy", "set-hub-peers.sh");
const MEMBER_TOKEN = "member-token-0001";
const MODE_MASK = 0o777;

type Hub = { home: string; config: string; commandLines: string; run: () => SpawnSyncReturns<string> };

function aHub(config: string): Hub {
  const dir = makeTempDir("fdhubpeers-");
  const home = join(dir, "home");
  const bin = join(dir, "bin");
  const commandLines = join(dir, "ssh-command-lines");
  mkdirSync(join(home, ".config", "fardesk"), { recursive: true });
  mkdirSync(bin);
  const configPath = join(home, ".config", "fardesk", "config.json");
  writeFileSync(configPath, config, { mode: 0o600 });
  writeFileSync(join(bin, "ssh"), ["#!/usr/bin/env bash", `printf '%s\\n' "$*" >> '${commandLines}'`, "shift", 'exec bash -c "$*"', ""].join("\n"));
  chmodSync(join(bin, "ssh"), 0o755);
  const env = { PATH: `${bin}:${process.env["PATH"] ?? ""}`, HOME: home, FARDESK_ENV_FILE: join(dir, "none.env") };
  return { home, config: configPath, commandLines, run: () => spawnSync("bash", [SCRIPT, "hub-host", "Studio=local"], { env, encoding: "utf8" }) };
}

describe("deploy/set-hub-peers.sh (SEC-18)", () => {
  it("writes coordinator.peerTokens in place and leaves no other file with a token, and no token on a command line", () => {
    const hub = aHub(JSON.stringify({ token: MEMBER_TOKEN, name: "Hub", coordinator: { peerTokens: { Old: "old-token-0002" } } }));
    const result = hub.run();
    expect(result.status, result.stderr).toBe(0);
    const config = JSON.parse(readFileSync(hub.config, "utf8")) as { coordinator: { peerTokens: Record<string, string> } };
    expect(config.coordinator.peerTokens).toEqual({ Studio: MEMBER_TOKEN });
    expect(statSync(hub.config).mode & MODE_MASK).toBe(0o600);
    expect(readdirSync(join(hub.home, ".config", "fardesk"))).toEqual(["config.json"]);
    expect(existsSync(join(hub.home, ".Trash"))).toBe(false);
    expect(`${result.stdout}${result.stderr}`).not.toContain(MEMBER_TOKEN);
    expect(readFileSync(hub.commandLines, "utf8")).not.toContain(MEMBER_TOKEN);
  });

  it("leaves the config untouched and no new file behind when jq fails", () => {
    const hub = aHub("{not json\n");
    expect(hub.run().status).not.toBe(0);
    expect(readFileSync(hub.config, "utf8")).toBe("{not json\n");
    expect(readdirSync(join(hub.home, ".config", "fardesk"))).toEqual(["config.json"]);
  });

  it("keeps no token file, backup or Trash copy in its own text", () => {
    const code = readFileSync(SCRIPT, "utf8").split("\n").filter((line) => !line.trimStart().startsWith("#"));
    expect(code.filter((line) => /scp|\.bak-|\.applied-|Trash|mktemp|peer-tokens\.json/.test(line))).toEqual([]);
  });
});
