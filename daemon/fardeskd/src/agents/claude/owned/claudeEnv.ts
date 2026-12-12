import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { FardeskError, errorMessage } from "../../../core/errors.js";
import { errorCode } from "../../../core/processes.js";

/** Claude Code reads its home (sessions, transcripts, login) from this variable; unset means `~/.claude`. */
export const CLAUDE_CONFIG_ENV = "CLAUDE_CONFIG_DIR";

/** A login token in the environment. Claude Code prefers it over the login of the home it runs in. */
export const CLAUDE_TOKEN_ENV = "CLAUDE_CODE_OAUTH_TOKEN";

/** The token file of a home: `<home>/oauth-token`, one line, readable by the user only. */
export const HOME_TOKEN_FILE = "oauth-token";

type Env = Readonly<Record<string, string | undefined>>;

/** Reads the token file of a home; null when there is none or it is empty. */
export type TokenReader = (claudeHome: string) => string | null;

/** A token file that is there and cannot be read throws: taking it for "no token" would run the chat on another account. */
export const readHomeToken: TokenReader = (claudeHome) => {
  const path = join(claudeHome, HOME_TOKEN_FILE);
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (errorCode(error) === "ENOENT" || errorCode(error) === "ENOTDIR") return null;
    throw new FardeskError("internal", `the token file ${path} cannot be read (${errorMessage(error)}): fix its permissions or move it away, then try again`);
  }
  const token = text.trim();
  return token === "" ? null : token;
};

/**
 * The environment for a `claude` process that must write into `claudeHome`.
 * The daemon reads transcripts and the process registry from `claudeHome`, so the child must not inherit
 * another home from the daemon's own environment. The default home is selected by leaving the variable
 * unset: setting it, even to `~/.claude`, makes Claude Code use a different login keychain entry.
 *
 * The account follows the home (#226): a token in the daemon's environment belongs to the default home, and
 * Claude Code prefers it over the login of the home. So a home with its own token file gets that token, and
 * any other home that is not the default one gets no token and uses its own login.
 */
export function claudeHomeEnv(claudeHome: string, base: Env, home: string = homedir(), readToken: TokenReader = readHomeToken): Record<string, string | undefined> {
  const target = resolve(claudeHome);
  const isDefault = target === join(home, ".claude");
  const ownToken = readToken(target);
  const dropped = new Set(isDefault && ownToken === null ? [CLAUDE_CONFIG_ENV] : [CLAUDE_CONFIG_ENV, CLAUDE_TOKEN_ENV]);
  const inherited = Object.fromEntries(Object.entries(base).filter(([key]) => !dropped.has(key)));
  return {
    ...inherited,
    ...(isDefault ? {} : { [CLAUDE_CONFIG_ENV]: target }),
    ...(ownToken === null ? {} : { [CLAUDE_TOKEN_ENV]: ownToken }),
  };
}
