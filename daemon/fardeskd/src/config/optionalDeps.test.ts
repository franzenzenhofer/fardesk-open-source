// An install leaves out optional dependencies (deploy/install-local.sh: npm ci --omit=dev --omit=optional). That is
// safe only while the optional packages the daemon itself pulls in are the Agent SDK's bundled Claude Code binaries,
// which the daemon never uses: it always hands the SDK the Claude Code it found (pathToClaudeCodeExecutable).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

type LockEntry = { optional?: boolean; dev?: boolean };

const lock = JSON.parse(readFileSync(new URL("../../package-lock.json", import.meta.url), "utf8")) as { packages: Record<string, LockEntry> };
const SDK_BINARY = /^node_modules\/@anthropic-ai\/claude-agent-sdk-(darwin|linux|win32)-(arm64|x64)(-musl)?$/;

describe("optional dependencies of an install", () => {
  it("are only the Agent SDK's bundled Claude Code binaries", () => {
    const optional = Object.entries(lock.packages)
      .filter(([path, entry]) => path !== "" && entry.optional === true && entry.dev !== true)
      .map(([path]) => path);
    expect(optional.length).toBeGreaterThan(0);
    expect(optional.filter((path) => !SDK_BINARY.test(path))).toEqual([]);
  });
});
