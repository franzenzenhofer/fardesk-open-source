import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir, waitUntil } from "../../test/support/env.js";
import type { Config } from "../config/config.js";
import { runCommand } from "../config/bind.js";
import { FardeskError } from "../core/errors.js";
import { createLogger } from "../core/log.js";
import { readClaudeVersion, watchClaudeVersion } from "../agents/claude/service/claudeVersion.js";
import { readDaemonVersion, resolveOs } from "./machine.js";

function script(body: string): string {
  const path = join(makeTempDir(), "claude");
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

function logger(): { lines: string[]; log: ReturnType<typeof createLogger> } {
  const lines: string[] = [];
  return { lines, log: createLogger((line) => lines.push(line), () => new Date()) };
}

describe("resolveOs", () => {
  it("maps darwin and linux and refuses everything else", () => {
    expect(resolveOs("darwin")).toBe("macos");
    expect(resolveOs("linux")).toBe("linux");
    expect(() => resolveOs("win32")).toThrow(FardeskError);
    expect(() => resolveOs("win32")).toThrow(/win32/);
  });
});

describe("readDaemonVersion", () => {
  it("is the version in package.json", () => {
    const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string };
    expect(readDaemonVersion()).toBe(pkg.version);
  });
});

describe("watchClaudeVersion", () => {
  it("returns at once with null and fills the version when claude has answered", async () => {
    const { log } = logger();
    const config = { claudeBinary: script("sleep 0.3; echo '9.9.9 (Claude Code)'") } as Config;
    const watch = watchClaudeVersion(config, runCommand, log);
    expect(watch.current()).toBeNull();
    await waitUntil(() => watch.current() !== null);
    expect(watch.current()).toBe("9.9.9");
    watch.close();
  });

  it("asks again after a failed try until claude answers (a busy machine right after boot)", async () => {
    const { log, lines } = logger();
    const marker = join(makeTempDir(), "answered-once");
    const body = `if [ -f '${marker}' ]; then echo '9.9.9 (Claude Code)'; else touch '${marker}'; exit 1; fi`;
    const watch = watchClaudeVersion({ claudeBinary: script(body) } as Config, runCommand, log, 50);
    await waitUntil(() => watch.current() !== null);
    expect(watch.current()).toBe("9.9.9");
    expect(lines.filter((line) => line.includes("claude_version_unavailable"))).toHaveLength(1);
    watch.close();
  });

  it("stops asking once closed", async () => {
    const { log, lines } = logger();
    const watch = watchClaudeVersion({ claudeBinary: "/nonexistent/claude" } as Config, runCommand, log, 200);
    await waitUntil(() => lines.length === 1);
    watch.close();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(lines).toHaveLength(1);
    expect(watch.current()).toBeNull();
  });
});

describe("readClaudeVersion", () => {
  it("keeps the first word of the --version output", async () => {
    const { log } = logger();
    expect(await readClaudeVersion(script('echo "9.9.9 (Claude Code)"'), runCommand, log)).toBe("9.9.9");
  });

  it("is null for empty output, and for a binary that fails or does not exist, with a warning", async () => {
    const { log, lines } = logger();
    expect(await readClaudeVersion(script("true"), runCommand, log)).toBeNull();
    expect(lines).toEqual([]);
    expect(await readClaudeVersion(script("echo broken >&2; exit 3"), runCommand, log)).toBeNull();
    expect(await readClaudeVersion("/nonexistent/claude", runCommand, log)).toBeNull();
    expect(lines.filter((line) => line.includes("claude_version_unavailable"))).toHaveLength(2);
  });
});
