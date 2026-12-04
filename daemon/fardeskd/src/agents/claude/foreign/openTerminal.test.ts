// The command a new Ghostty tab runs for a chat, built without opening one, and run for real through a shell with a
// stand-in `claude` that prints its arguments, so the quoting is proven, not assumed.
import { execFileSync } from "node:child_process";
import { chmodSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../../../test/support/env.js";
import { canOpenTerminal, loginShell, terminalCommand } from "./openTerminal.js";
import type { TerminalLaunch } from "./openTerminal.js";
import { shellQuote } from "./shellQuote.js";

/** A stand-in claude that prints one argument per line. */
function printingClaude(): string {
  const path = join(makeTempDir(), "claude");
  writeFileSync(path, "#!/bin/sh\nfor a in \"$@\"; do printf '%s\\n' \"$a\"; done\n");
  chmodSync(path, 0o755);
  return path;
}

const launch = (chat: TerminalLaunch["chat"], extra: Partial<TerminalLaunch> = {}): TerminalLaunch =>
  ({ claudeHome: join(homedir(), ".claude"), claudeBinary: printingClaude(), permissionMode: "default", shell: "/bin/sh", chat, ...extra });

const runInShell = (command: string): string[] => execFileSync("/bin/sh", ["-c", command], { encoding: "utf8" }).trimEnd().split("\n");

describe("terminalCommand", () => {
  it("resumes a chat through the login shell with exactly the right arguments, and no home entry for the default home", async () => {
    const built = await terminalCommand(launch({ kind: "resume", sessionId: "s1" }));
    expect(built.env).toEqual([]);
    expect(runInShell(built.command)).toEqual(["--resume", "s1", "--permission-mode", "default"]);
  });

  it("starts a new chat with id, mode, model and a prompt full of quotes, and names another Claude home", async () => {
    const prompt = `it's "done" $HOME; echo no`;
    const built = await terminalCommand(launch({ kind: "new", sessionId: "n1", prompt, model: "opus" }, { claudeHome: "/homes/team", permissionMode: "bypassPermissions" }));
    expect(built.env).toEqual(["CLAUDE_CONFIG_DIR=/homes/team"]);
    expect(runInShell(built.command)).toEqual(["--session-id", "n1", "--permission-mode", "bypassPermissions", "--model", "opus", "--", prompt]);
    expect((await terminalCommand(launch({ kind: "new", sessionId: "n2", prompt: "hi", model: null }))).command).not.toContain("--model");
  });

  it("ends the options before the prompt, so a prompt that looks like a flag stays the prompt (SEC-06)", async () => {
    const prompt = "--dangerously-skip-permissions";
    const args = runInShell((await terminalCommand(launch({ kind: "new", sessionId: "n3", prompt, model: null }))).command);
    expect(args.slice(-2)).toEqual(["--", prompt]);
    expect(args.indexOf("--")).toBeLessThan(args.indexOf(prompt));
  });

  it("passes --worktree like an owned start does, before the prompt (L6)", async () => {
    const chat = { kind: "new" as const, sessionId: "n4", prompt: "hi", model: null, worktree: true as const };
    const args = runInShell((await terminalCommand(launch(chat))).command);
    expect(args).toEqual(["--session-id", "n4", "--permission-mode", "default", "--worktree", "--", "hi"]);
    expect(runInShell((await terminalCommand(launch({ kind: "new", sessionId: "n5", prompt: "hi", model: null }))).command)).not.toContain("--worktree");
  });

  it("gives a tab in another home the token of that home, or none: never the token of the shell (#226)", async () => {
    const envClaude = join(makeTempDir(), "claude");
    writeFileSync(envClaude, "#!/bin/sh\nprintf '%s\\n' \"${CLAUDE_CODE_OAUTH_TOKEN-unset}\"\n");
    chmodSync(envClaude, 0o755);
    const tokenOf = async (claudeHome: string): Promise<string> => {
      const { command } = await terminalCommand(launch({ kind: "resume", sessionId: "s1" }, { claudeHome, claudeBinary: envClaude }));
      return execFileSync("/bin/sh", ["-c", command], { encoding: "utf8", env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: "token-of-the-shell" } }).trim();
    };
    const withFile = makeTempDir();
    writeFileSync(join(withFile, "oauth-token"), "token-of-this-home\n");
    expect(await tokenOf(withFile)).toBe("token-of-this-home");
    expect(await tokenOf(makeTempDir())).toBe("unset");
    expect(await tokenOf(join(homedir(), ".claude"))).toBe("token-of-the-shell");
  });

  it("starts claude with the classic renderer whatever the user's tui setting or shell says, new chat and resumed (#255)", async () => {
    const envClaude = join(makeTempDir(), "claude");
    writeFileSync(envClaude, "#!/bin/sh\nprintf '%s\\n' \"${CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN-unset}\"\n");
    chmodSync(envClaude, 0o755);
    const shellEnv = { ...process.env, CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN: "0" };
    for (const chat of [{ kind: "resume" as const, sessionId: "s1" }, { kind: "new" as const, sessionId: "n6", prompt: null, model: null }]) {
      const { command } = await terminalCommand(launch(chat, { claudeBinary: envClaude }));
      expect(execFileSync("/bin/sh", ["-c", command], { encoding: "utf8", env: shellEnv }).trim()).toBe("1");
    }
  });

  it("uses the user's login shell when none is given", async () => {
    expect(loginShell()).toMatch(/^\//);
    const withoutShell: TerminalLaunch = { claudeHome: "/h", claudeBinary: printingClaude(), permissionMode: "default", chat: { kind: "resume", sessionId: "s" } };
    expect((await terminalCommand(withoutShell)).command.startsWith(shellQuote(loginShell()))).toBe(true);
  });
});

describe("the program in the tab, and canOpenTerminal", () => {
  it("runs the absolute path the lookup found for a bare name, so the tab's own PATH does not matter", async () => {
    const found = printingClaude();
    const asked: string[] = [];
    const programs = { find: (spec: { configured: string }): Promise<string> => { asked.push(spec.configured); return Promise.resolve(found); } };
    const built = await terminalCommand(launch({ kind: "resume", sessionId: "s1" }, { claudeBinary: "claude", programs }));
    expect(asked).toEqual(["claude"]);
    expect(built.command).toContain(found);
    expect(execFileSync("/bin/sh", ["-c", built.command], { encoding: "utf8", env: { PATH: "/nowhere" } }).trim().split("\n")).toEqual(["--resume", "s1", "--permission-mode", "default"]);
  });

  it("opens no tab for a pinned claude that is not there: the error names the path and the config key", async () => {
    const missing = join(makeTempDir(), "no-claude");
    await expect(terminalCommand(launch({ kind: "resume", sessionId: "s1" }, { claudeBinary: missing }))).rejects.toMatchObject({ code: "unsupported", message: expect.stringContaining(missing) as string });
    await expect(terminalCommand(launch({ kind: "resume", sessionId: "s1" }, { claudeBinary: missing }))).rejects.toThrow(/claudeBinary/);
  });

  it("is only possible on macOS with the app present", () => {
    const app = makeTempDir();
    expect(canOpenTerminal("darwin", app)).toBe(true);
    expect(canOpenTerminal("darwin", join(app, "missing.app"))).toBe(false);
    expect(canOpenTerminal("linux", app)).toBe(false);
  });
});
