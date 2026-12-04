// Who is at the other end? The Tailscale node the connection comes from, asked of the local Tailscale daemon with
// `tailscale whois --json <source address>` (through the deadline-bound command runner). Identity in Fardesk is the
// Tailscale node (#108). Fails closed: Tailscale not answering is 503 `tailscale_unavailable`, an address that is not a
// node of the tailnet is 401.
import { z } from "zod";
import type { RunCommand } from "../config/bind.js";
import { isNodeAddress } from "../config/tailnetOnly.js";
import { createTailscaleProbe } from "../config/tailscale.js";
import type { TailscaleProbe, TailscaleState } from "../config/tailscale.js";
import { FardeskError } from "../core/errors.js";

export const WHOIS_CACHE_MS = 60_000;
/** How long "Tailscale runs, at this address" is taken as known. Short: a stopped Tailscale is noticed within this time. */
export const PROBE_CACHE_MS = 5000;
export const TAILSCALE_UNAVAILABLE_MESSAGE = "Tailscale on this computer is not running";
export const NOT_IN_TAILNET_MESSAGE = "this address is not a device of the tailnet";
const IPV4_MAPPED_PREFIX = "::ffff:";
const PREFIX_LENGTH_SUFFIX = /\/\d+$/;
const UNKNOWN_DEVICE = "unknown";
/** How `tailscale whois` words an address that is no node of the tailnet (checked against the CLI, 1.104). */
const PEER_NOT_FOUND_TEXTS = ["peer not found"];

const whoisSchema = z.object({
  Node: z.object({
    StableID: z.string().min(1),
    Name: z.string().optional(),
    Addresses: z.array(z.string()).nullish(),
    Tags: z.array(z.string()).nullish(),
  }),
  UserProfile: z.object({ ID: z.union([z.number(), z.string()]).optional(), LoginName: z.string().optional() }).nullish(),
});

/** What Tailscale says about one node. `userId` is shared by all tagged nodes, so it never identifies a device on its own. */
export type NodeInfo = {
  stableId: string;
  userId: string | null;
  tags: string[];
  addresses: string[];
  /** The device name (`host` of `host.tailnet.ts.net.`). */
  device: string;
  tailnet: string;
  /** Login of the owning user; null for a tagged node. */
  login: string | null;
};

export type NodeIdentity = {
  /** The node behind a source address; cached per address for `WHOIS_CACHE_MS`, `fresh` asks Tailscale again. */
  resolve: (address: string, fresh?: boolean) => Promise<NodeInfo>;
  /** The node of this computer itself (whois of its own tailnet address). */
  self: (fresh?: boolean) => Promise<NodeInfo>;
};

export type NodeIdentityDeps = { run: RunCommand; commands: string[]; now: () => number; cacheMs?: number | undefined; log: (line: string) => void };

/** `::ffff:100.64.0.7` (a dual-stack listener) -> `100.64.0.7`. */
export const plainAddress = (ip: string): string => (ip.startsWith(IPV4_MAPPED_PREFIX) ? ip.slice(IPV4_MAPPED_PREFIX.length) : ip);

/** `host.tailnet.ts.net.` -> device `host`, tailnet `tailnet.ts.net`. */
function splitName(name: string): { device: string; tailnet: string } {
  const [first = "", ...rest] = name.replace(/\.$/, "").toLowerCase().split(".");
  return { device: first === "" ? UNKNOWN_DEVICE : first, tailnet: rest.join(".") };
}

export function parseWhois(raw: string): NodeInfo {
  const parsed = whoisSchema.parse(JSON.parse(raw));
  const tags = parsed.Node.Tags ?? [];
  const user = parsed.UserProfile;
  return {
    ...splitName(parsed.Node.Name ?? ""),
    stableId: parsed.Node.StableID,
    userId: user?.ID === undefined ? null : String(user.ID),
    tags,
    addresses: (parsed.Node.Addresses ?? []).map((address) => address.replace(PREFIX_LENGTH_SUFFIX, "")),
    login: tags.length > 0 ? null : (user?.LoginName?.toLowerCase() ?? null),
  };
}

const unavailable = (): FardeskError => new FardeskError("tailscale_unavailable", TAILSCALE_UNAVAILABLE_MESSAGE);
const notInTailnet = (): FardeskError => new FardeskError("unauthorized", NOT_IN_TAILNET_MESSAGE);

/** Whois of one tailnet address through the probed Tailscale command; throws the refusal to give when it cannot say who it is. */
async function askTailscale(probe: TailscaleProbe, state: TailscaleState, run: RunCommand, address: string): Promise<NodeInfo> {
  const command = probe.command();
  if (state.kind !== "running" || command === null) throw unavailable();
  let raw: string;
  try {
    raw = await run(command, ["whois", "--json", address]);
  } catch (error) {
    // Only a running Tailscale that answers "peer not found" means "not in the tailnet"; a hung, restarting or
    // otherwise failing one (deadline, exec error, permission, buffer) says nothing about the address.
    throw PEER_NOT_FOUND_TEXTS.some((text) => (error as Error).message.includes(text)) ? notInTailnet() : unavailable();
  }
  let node: NodeInfo;
  try {
    node = parseWhois(raw);
  } catch {
    throw unavailable();
  }
  if (!node.addresses.includes(address)) throw notInTailnet();
  return node;
}

/**
 * Whether Tailscale runs, asked at most once per `PROBE_CACHE_MS` (two child processes each time): every request
 * with the master token and every whois asks this, and concurrent callers share one answer. `fresh` always asks.
 */
function createStateCache(probe: TailscaleProbe, now: () => number, lifetimeMs: number): (fresh: boolean) => Promise<TailscaleState> {
  let probed: { at: number; state: Promise<TailscaleState> } | null = null;
  return async (fresh) => {
    if (!fresh && probed !== null && now() - probed.at < lifetimeMs) return probed.state;
    const entry = { at: now(), state: probe() };
    probed = entry;
    // Only "it runs" is remembered: a Tailscale that is down or failed is asked again on the very next request.
    const forget = (): void => { if (probed === entry) probed = null; };
    entry.state.then((state) => { if (state.kind !== "running") forget(); }, forget);
    return entry.state;
  };
}

type Answer = { at: number; node: Promise<NodeInfo> };
type Lookup = { probe: TailscaleProbe; run: RunCommand; now: () => number; cacheMs: number; cache: Map<string, Answer>; tailscaleState: (fresh: boolean) => Promise<TailscaleState> };

/**
 * F14: when Tailscale is down, or this computer's own tailnet address changed (a new login, a new node), every answer it
 * gave before is void.
 */
function dropWhenTailscaleChanged(cache: Map<string, Answer>): (state: TailscaleState) => void {
  let lastAddress: string | null | undefined;
  return (state) => {
    const address = state.kind === "running" ? state.address : null;
    if (lastAddress !== undefined && address !== lastAddress) cache.clear();
    lastAddress = address;
  };
}

/** `known`: the state the caller has just asked for, so one lookup never asks Tailscale for it twice. */
function createLookup({ probe, run, now, cacheMs, cache, tailscaleState }: Lookup): (rawAddress: string, fresh: boolean, known?: TailscaleState) => Promise<NodeInfo> {
  const drop = dropWhenTailscaleChanged(cache);
  return async (rawAddress, fresh, known) => {
    const address = plainAddress(rawAddress);
    if (!isNodeAddress(address)) throw notInTailnet();
    const state = known === undefined ? tailscaleState(fresh) : Promise.resolve(known);
    const hit = cache.get(address);
    if (!fresh && hit !== undefined && now() - hit.at < cacheMs) {
      // F14: a cached answer is used only while Tailscale (asked at most every 5 s) still runs on the same address.
      const current = await state;
      drop(current);
      if (current.kind !== "running") throw unavailable();
      const kept = cache.get(address);
      if (kept !== undefined) return kept.node;
    }
    const node = state.then(async (current) => {
      drop(current);
      return askTailscale(probe, current, run, address);
    });
    const entry = { at: now(), node };
    cache.set(address, entry);
    node.catch(() => { if (cache.get(address) === entry) cache.delete(address); });
    return node;
  };
}

export function createNodeIdentity({ run, commands, now, cacheMs: requestedCacheMs = WHOIS_CACHE_MS, log }: NodeIdentityDeps): NodeIdentity {
  // F14: a whois answer is never trusted for longer than 60 s, whatever is configured.
  const cacheMs = Math.min(requestedCacheMs, WHOIS_CACHE_MS);
  const probe = createTailscaleProbe(commands, run, log);
  // Never longer than a whois answer is trusted: the state is part of that answer.
  const tailscaleState = createStateCache(probe, now, Math.min(PROBE_CACHE_MS, cacheMs));
  const lookup = createLookup({ probe, run, now, cacheMs, cache: new Map(), tailscaleState });
  return {
    resolve: async (rawAddress, fresh = false) => lookup(rawAddress, fresh),
    async self(fresh = false): Promise<NodeInfo> {
      const state = await tailscaleState(fresh);
      if (state.kind !== "running") throw unavailable();
      return lookup(state.address, fresh, state);
    },
  };
}
