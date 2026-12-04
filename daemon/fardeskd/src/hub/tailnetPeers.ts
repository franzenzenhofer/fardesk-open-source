// The hub's own Tailscale view of its peers (STATES.md M4): `tailscale status --json` says whether a peer's node is
// online. Read at most once per `cacheMs` for all peers together, through the daemon's own command runner and the
// same command candidates as the address watch, so a probe that fails never starts a process of its own.
import { z } from "zod";
import type { RunCommand } from "../config/bind.js";
import type { Logger } from "../core/log.js";

export const TAILNET_VIEW_CACHE_MS = 10_000;

export type TailnetPeers = {
  /** True only when Tailscale knows the node behind this tailnet address and shows it offline; unknown nodes are not offline. */
  isOffline(address: string): Promise<boolean>;
};

export type TailnetPeersOptions = { commands: string[]; run: RunCommand; log: Logger; now?: () => number; cacheMs?: number };

const statusSchema = z.looseObject({
  Peer: z.record(z.string(), z.looseObject({ TailscaleIPs: z.array(z.string()).optional(), Online: z.boolean().optional() })).nullish(),
});

/** The tailnet addresses of every peer that Tailscale shows offline. */
function offlineAddresses(raw: string): Set<string> {
  const offline = new Set<string>();
  for (const peer of Object.values(statusSchema.parse(JSON.parse(raw)).Peer ?? {})) {
    if (peer.Online === false) for (const address of peer.TailscaleIPs ?? []) offline.add(address);
  }
  return offline;
}

export function createTailnetPeers({ commands, run, log, now = Date.now, cacheMs = TAILNET_VIEW_CACHE_MS }: TailnetPeersOptions): TailnetPeers {
  let chosen: string | null = null;
  let cached: { at: number; offline: Promise<Set<string>> } | null = null;

  async function read(): Promise<Set<string>> {
    let lastError: unknown = new Error("no tailscale command");
    for (const command of chosen === null ? commands : [chosen]) {
      try {
        const offline = offlineAddresses(await run(command, ["status", "--json"]));
        chosen = command;
        return offline;
      } catch (error) {
        lastError = error;
      }
    }
    log.warn("hub_tailscale_view_failed", { error: String(lastError) });
    return new Set();
  }

  return {
    async isOffline(address): Promise<boolean> {
      if (cached === null || now() - cached.at >= cacheMs) cached = { at: now(), offline: read() };
      return (await cached.offline).has(address);
    },
  };
}
