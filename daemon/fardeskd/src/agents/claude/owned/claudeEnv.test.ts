import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../../../test/support/env.js";
import { CLAUDE_CONFIG_ENV, CLAUDE_TOKEN_ENV, claudeHomeEnv, readHomeToken } from "./claudeEnv.js";

const HOME = "/home/dev";

describe("claudeHomeEnv", () => {
  it("drops an inherited home when the session belongs to the default home", () => {
    const env = claudeHomeEnv(`${HOME}/.claude/`, { [CLAUDE_CONFIG_ENV]: `${HOME}/.claude-other`, PATH: "/bin" }, HOME);
    expect(env).toEqual({ PATH: "/bin" });
    expect(CLAUDE_CONFIG_ENV in env).toBe(false);
  });

  it("points claude at a second home, replacing the inherited one", () => {
    const env = claudeHomeEnv(`${HOME}/.claude-work`, { [CLAUDE_CONFIG_ENV]: `${HOME}/.claude-other` }, HOME);
    expect(env[CLAUDE_CONFIG_ENV]).toBe(`${HOME}/.claude-work`);
  });

  it("leaves the caller's environment untouched", () => {
    const base = { [CLAUDE_CONFIG_ENV]: `${HOME}/.claude-other` };
    claudeHomeEnv(`${HOME}/.claude`, base, HOME);
    expect(base[CLAUDE_CONFIG_ENV]).toBe(`${HOME}/.claude-other`);
  });

  it("uses the real user home by default", () => {
    expect(claudeHomeEnv("/elsewhere/claude-home", {})[CLAUDE_CONFIG_ENV]).toBe("/elsewhere/claude-home");
  });

  describe("the account follows the home (#226)", () => {
    const base = { [CLAUDE_TOKEN_ENV]: "token-of-the-default-home", PATH: "/bin" };
    const noFile = (): null => null;

    it("gives a home with a token file that token, not the inherited one", () => {
      const env = claudeHomeEnv(`${HOME}/.claude-work`, base, HOME, () => "token-of-work");
      expect(env[CLAUDE_TOKEN_ENV]).toBe("token-of-work");
    });

    it("gives another home without a token file no token: it uses its own login", () => {
      const env = claudeHomeEnv(`${HOME}/.claude-work`, base, HOME, noFile);
      expect(CLAUDE_TOKEN_ENV in env).toBe(false);
      expect(env).toEqual({ PATH: "/bin", [CLAUDE_CONFIG_ENV]: `${HOME}/.claude-work` });
    });

    it("leaves the default home as it was: it inherits the token, and a token file of its own wins", () => {
      expect(claudeHomeEnv(`${HOME}/.claude`, base, HOME, noFile)).toEqual(base);
      expect(claudeHomeEnv(`${HOME}/.claude`, base, HOME, () => "token-file")[CLAUDE_TOKEN_ENV]).toBe("token-file");
    });

    it("asks for the token of the resolved home", () => {
      const asked: string[] = [];
      claudeHomeEnv(`${HOME}/.claude-work/`, {}, HOME, (path) => { asked.push(path); return null; });
      expect(asked).toEqual([`${HOME}/.claude-work`]);
    });

    it("reads the token file trimmed; a missing or empty file is no token", () => {
      const home = makeTempDir();
      expect(readHomeToken(home)).toBeNull();
      writeFileSync(join(home, "oauth-token"), "\n");
      expect(readHomeToken(home)).toBeNull();
      writeFileSync(join(home, "oauth-token"), "token-in-file\n");
      expect(readHomeToken(home)).toBe("token-in-file");
    });

    it("throws for a token file it cannot read instead of running the chat on another account", () => {
      const home = makeTempDir();
      mkdirSync(join(home, "oauth-token"));
      expect(() => readHomeToken(home)).toThrow(/oauth-token cannot be read/);
    });
  });
});
