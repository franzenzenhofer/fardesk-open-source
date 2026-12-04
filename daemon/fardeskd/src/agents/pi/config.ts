// `agents.pi` in config.json, and where pi keeps its sessions on this machine.
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { z } from "zod";
import { expandHome } from "../../config/config.js";
import type { Config } from "../../config/config.js";

export const PI_AGENT_ID = "pi";
const DEFAULT_RECENT_MINUTES = 10;
const MS_PER_MINUTE = 60_000;

/**
 * enabled: pi chats are listed (off by default: a hub older than 4.11.0 rejects an agent id it does not know, so the machine's owner turns it on once every hub is current).
 * rpc: Fardesk may start pi chats itself (`pi --mode rpc`) and write to them; false: every pi chat is read only. Absent: follows `enabled` (one switch turns on listing and starting), and either way only where the pi command answers `--version` (`rpcOf`).
 * homes: pi agent folders, each holding a `sessions` folder; absent: `$PI_CODING_AGENT_SESSION_DIR`, else `$PI_CODING_AGENT_DIR/sessions`, else `~/.pi/agent/sessions`.
 * binary: the pi command. recentMinutes: how long after its last write a terminal chat with a pi process in its folder still counts as live.
 */
export const piConfigSchema = z.strictObject({
  enabled: z.boolean().default(false),
  rpc: z.boolean().optional(),
  homes: z.array(z.string().min(1)).optional(),
  binary: z.string().min(1).default("pi"),
  recentMinutes: z.number().positive().default(DEFAULT_RECENT_MINUTES),
});

export type PiConfig = z.infer<typeof piConfigSchema>;

/** A folder holding pi session folders (`<dir>/--<cwd>--/<time>_<id>.jsonl`). */
export type PiHome = { name: string; sessionsDir: string };

export const piConfigOf = (config: Pick<Config, "agents">): PiConfig => piConfigSchema.parse(config.agents[PI_AGENT_ID] ?? {});

/** Whether Fardesk may run pi chats itself: what `rpc` says, else what `enabled` says. */
export const rpcOf = (config: PiConfig): boolean => config.rpc ?? config.enabled;

export const recentMsOf =(config: PiConfig): number => config.recentMinutes * MS_PER_MINUTE;

function nonEmpty(value: string | undefined): string | null {
  return value === undefined || value === "" ? null : value;
}

/** The session folders of this machine: the configured homes, else pi's own rules (environment, then ~/.pi/agent). */
export function piHomesOf(config: PiConfig, env: NodeJS.ProcessEnv = process.env, home: string = homedir()): PiHome[] {
  if (config.homes !== undefined) {
    return config.homes.map((path) => ({ name: basename(expandHome(path)), sessionsDir: join(expandHome(path), "sessions") }));
  }
  const sessionDir = nonEmpty(env["PI_CODING_AGENT_SESSION_DIR"]);
  const agentDir = nonEmpty(env["PI_CODING_AGENT_DIR"]) ?? join(home, ".pi", "agent");
  return [{ name: "pi", sessionsDir: sessionDir === null ? join(expandHome(agentDir), "sessions") : expandHome(sessionDir) }];
}
