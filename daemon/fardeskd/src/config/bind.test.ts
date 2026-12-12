import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { waitUntil } from "../../test/support/env.js";
import { rejected } from "../../test/support/errors.js";
import { within } from "../agents/codex/turns.js";
import { isProcessAlive } from "../core/processes.js";
import { COMMAND_TIMEOUT_MS, ERROR_TAIL_CHARS, createRunCommand, resolveBindAddress, runCommand, spawnOwned } from "./bind.js";
import { CONFIG_DEFAULTS, type Config } from "./config.js";

const TOKEN = "t".repeat(32);

function configWith(address: string): Config {
  return { ...CONFIG_DEFAULTS, name: "mac", token: TOKEN, bind: { address, port: 4780 } };
}

async function runNodePrinting(text: string): Promise<string> {
  return runCommand(process.execPath, ["-e", `process.stdout.write(${JSON.stringify(text)})`]);
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected rejection");
}

function tailscaleWorks(): boolean {
  try {
    return /^100\./.test(execFileSync("tailscale", ["ip", "-4"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  } catch {
    return false;
  }
}

describe("runCommand", () => {
  it("returns stdout of a real process", async () => {
    expect(await runNodePrinting("hello")).toBe("hello");
  });

  it("returns output larger than execFile's default 1 MB buffer (a big tailnet's status)", async () => {
    const bytes = 3 * 1024 * 1024;
    expect((await runCommand(process.execPath, ["-e", `process.stdout.write("x".repeat(${bytes}))`])).length).toBe(bytes);
  });

  it("rejects with the stderr text on non-zero exit", async () => {
    const error = await rejection(runCommand(process.execPath, ["-e", "console.error('boom'); process.exit(3)"]));
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("boom");
  });

  it("rejects with the spawn error when the command does not exist", async () => {
    const error = await rejection(runCommand("fardesk-no-such-binary", []));
    expect((error as Error).message).toContain("ENOENT");
  });

  it("gives up on a command that hangs, on its own clock, and kills it", async () => {
    const started = Date.now();
    const error = await rejection(createRunCommand(300)("sleep", ["30"]));
    expect((error as Error).message).toBe("sleep did not answer within 0.3 s");
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("has a deadline for every external tool", () => {
    expect(COMMAND_TIMEOUT_MS).toBeGreaterThan(0);
    expect(COMMAND_TIMEOUT_MS).toBeLessThanOrEqual(30_000);
  });
});

const RUNNING = JSON.stringify({ BackendState: "Running" });

// A scripted tailscale: answers `status --json` with `status` and `ip -4` with `ip`; an Error is thrown instead.
function scripted(status: string | Error, ip: string): (command: string, args: string[]) => Promise<string> {
  return async (_command, args) => {
    const answer = args[0] === "status" ? status : ip;
    if (answer instanceof Error) throw answer;
    return runNodePrinting(answer);
  };
}

describe("an owned process's error output (#217)", () => {
  const SCRIPT = "process.stderr.write('a'.repeat(3000) + '\\nlast words\\n', () => process.exit(3))";
  const owned = (mergeStderr: boolean, lines: string[]): ReturnType<typeof spawnOwned> =>
    spawnOwned({ command: process.execPath, args: ["-e", SCRIPT], env: process.env, cwd: process.cwd(), onLine: (line) => lines.push(line), mergeStderr });

  it("keeps the last part of stderr, bounded, also when its lines go to onLine too", async () => {
    for (const merge of [false, true]) {
      const lines: string[] = [];
      const child = owned(merge, lines);
      expect(await child.exited).toBe(3);
      expect(child.errorOutput()).toHaveLength(ERROR_TAIL_CHARS);
      expect(child.errorOutput().endsWith("a\nlast words\n")).toBe(true);
      expect(lines.at(-1)).toBe(merge ? "last words" : undefined);
    }
  });
});

describe("an owned process that started a helper which keeps its stdout open", () => {
  // the launcher passes its stdout on to a helper that ignores SIGTERM, then ends on SIGTERM itself
  const HELPER = "process.on('SIGTERM', () => undefined); setInterval(() => undefined, 1000)";
  const LAUNCHER = [
    `const helper = require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(HELPER)}], { stdio: ['ignore', 'inherit', 'inherit'] });`,
    "process.stdout.write('helper ' + helper.pid + '\\n');",
    "process.on('SIGTERM', () => process.exit(143));",
    "setInterval(() => undefined, 1000);",
  ].join("\n");

  it("ends the whole group on terminate, and its end does not wait for the helper forever", async () => {
    const lines: string[] = [];
    const child = spawnOwned({ command: process.execPath, args: ["-e", LAUNCHER], env: process.env, cwd: process.cwd(), onLine: (line) => lines.push(line) });
    await waitUntil(() => lines.length > 0);
    const helper = Number(lines[0]?.split(" ")[1]);
    try {
      child.terminate(200);
      expect(await within(child.exited, 3000)).toBe(true);
      await waitUntil(() => !isProcessAlive(helper), 3000);
    } finally {
      if (isProcessAlive(helper)) process.kill(helper, "SIGKILL");
    }
  });
});

describe("resolveBindAddress", () => {
  it("returns a configured literal address without running anything", async () => {
    const run = (): Promise<string> => {
      return Promise.reject(new Error("must not run"));
    };
    expect(await resolveBindAddress(configWith("127.0.0.1"), run)).toBe("127.0.0.1");
  });

  it("takes the first line of a valid tailscale address", async () => {
    expect(await resolveBindAddress(configWith("tailscale"), scripted(RUNNING, "100.64.0.1\nfd7a::1\n"))).toBe("100.64.0.1");
  });

  it("accepts the top of the 100.64.0.0/10 range", async () => {
    expect(await resolveBindAddress(configWith("tailscale"), scripted(RUNNING, "100.127.255.254"))).toBe("100.127.255.254");
  });

  it.each(["garbage", "", "10.0.0.1", "100.63.0.1", "100.128.0.1", "100.64.0.999"])("rejects %j as not a tailscale IPv4", async (output) => {
    const error = await rejected(resolveBindAddress(configWith("tailscale"), scripted(RUNNING, output)));
    expect(error.message).toContain("no tailnet address yet");
  });

  it.each([
    [new Error("spawn tailscale ENOENT"), "Tailscale: not installed"],
    [new Error("failed to connect to local tailscaled"), "Tailscale is stopped on this computer"],
    [JSON.stringify({ BackendState: "Stopped" }), "Tailscale is stopped on this computer"],
    [JSON.stringify({ BackendState: "NeedsLogin" }), "Tailscale: logged out, run tailscale up"],
  ])("says in plain words why there is no address (%#)", async (status, sentence) => {
    const error = await rejected(resolveBindAddress(configWith("tailscale"), scripted(status, "")));
    expect(error.message).toBe(sentence);
  });

  it("tries the next command when the first one cannot reach a daemon", async () => {
    const run = async (command: string, args: string[]): Promise<string> => {
      if (command === "first") throw new Error("failed to connect to local tailscaled");
      return scripted(RUNNING, "100.64.0.7")(command, args);
    };
    expect(await resolveBindAddress(configWith("tailscale"), run, ["first", "second"])).toBe("100.64.0.7");
  });

  it.runIf(tailscaleWorks())("resolves with the real tailscale binary", async () => {
    expect(await resolveBindAddress(configWith("tailscale"), runCommand)).toMatch(/^100\.\d+\.\d+\.\d+$/);
  });
});

describe("bind guard", () => {
  const never = (): Promise<string> => Promise.reject(new Error("must not run"));

  // Only the test sandbox (set by vitest.config.ts) lets a loopback address stand in for the tailnet.
  it.each(["127.0.0.1", "127.5.5.5", "::1", "localhost"])("starts a test daemon on %s", async (address) => {
    expect(await resolveBindAddress(configWith(address), never)).toBe(address);
  });

  it.each(["0.0.0.0", "192.168.1.20", "10.0.0.5", "100.64.0.1", "100.63.0.1", "::", "203.0.113.9"])("refuses %s and says why", async (address) => {
    const error = await rejected(resolveBindAddress(configWith(address), never));
    expect(error.message).toContain("Tailscale only, no other way");
  });

});
