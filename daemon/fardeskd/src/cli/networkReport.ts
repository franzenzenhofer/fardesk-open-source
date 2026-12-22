// What `fardeskd network` knows: the computers of this Fardesk network and the tailnet devices that are not among them.
// A hub answers from its own state, a member asks its hub (hub/memberNetwork.ts), a computer without a hub is alone.
// When the hub cannot be asked, the report says why and still holds this computer and the Tailscale list.
import { z } from "zod";
import { hubUrlOf } from "../auth/hubPairing.js";
import { HTTP_FORBIDDEN } from "../auth/httpStatus.js";
import type { Config } from "../config/config.js";
import { listTailnetDevices } from "../config/tailnetDevices.js";
import type { TailnetDevice } from "../config/tailnetDevices.js";
import { createTailscaleProbe } from "../config/tailscale.js";
import { errorMessage } from "../core/errors.js";
import { MS_PER_SECOND } from "../core/time.js";
import { hubNetworkSchema, MEMBER_NETWORK_PATH, networkOf } from "../hub/networkShape.js";
import type { HubNetwork, NetworkMachine } from "../hub/networkShape.js";
import { callDaemon, requestDaemon } from "./daemonClient.js";
import type { CommandContext } from "./types.js";

const HUB_TIMEOUT_MS = 10 * MS_PER_SECOND;
/** An older hub does not know the route: its bearer check answers 401 for the member's token, a computer that is no hub 404. */
const NOT_KNOWN_THERE = new Set([401, 404]);

export type NetworkRole = "hub" | "member" | "single";
export type NetworkComputer = {
  name: string;
  displayName: string | null;
  role: NetworkRole;
  thisComputer: boolean;
  online: boolean;
  /** Why it is offline, in a plain sentence; null while it is online. */
  problem: string | null;
  lastSeen: string | null;
  os: string | null;
  address: string | null;
  chats: { total: number; working: number; waiting: number };
};
export type NetworkReport = {
  /** The configured name of this computer. */
  thisComputer: string;
  role: NetworkRole;
  /** The hub's name; null without a hub, and while a member cannot ask it. */
  hub: string | null;
  /** False when the hub could not be asked: then `computers` holds only this one and `note` says why. */
  complete: boolean;
  note: string | null;
  checkedAt: string;
  computers: NetworkComputer[];
  /** Devices of this tailnet that are not in `computers`. */
  otherDevices: Omit<TailnetDevice, "self">[];
};

const machineSchema = z.object({ displayName: z.string().optional(), os: z.string(), distro: z.string().optional() });
const chatsSchema = z.array(z.object({ status: z.string() }));
type Asked = { network: HubNetwork | null; note: string | null };

export function roleOf(config: Pick<Config, "hub" | "hubAddress">): NetworkRole {
  if (config.hub.enabled) return "hub";
  return config.hubAddress === null ? "single" : "member";
}

/** The tailnet as Tailscale lists it; empty when it cannot be asked (the daemon line then says what is wrong). */
async function tailnetOf(context: CommandContext): Promise<TailnetDevice[]> {
  const probe = createTailscaleProbe(context.tailscaleCommands, context.run, () => undefined);
  await probe();
  const command = probe.command();
  return command === null ? [] : listTailnetDevices(command, context.run).catch(() => []);
}

async function askOwnHub(context: CommandContext, config: Config, ownAddress: string): Promise<Asked> {
  const answer = await callDaemon(context, { method: "GET", path: "/v1/hub" }, z.unknown());
  return answer.kind === "offline" ? { network: null, note: answer.reason } : { network: networkOf(answer.value, config.peers, ownAddress), note: null };
}

async function askHub(config: Config): Promise<Asked> {
  try {
    const response = await requestDaemon(hubUrlOf(config), config.token, { method: "GET", path: MEMBER_NETWORK_PATH }, HUB_TIMEOUT_MS);
    if (response.ok) return { network: hubNetworkSchema.parse(await response.json()), note: null };
    if (NOT_KNOWN_THERE.has(response.status)) return { network: null, note: "the hub runs an older Fardesk that cannot list its computers: update the hub (fardeskd update there)" };
    if (response.status === HTTP_FORBIDDEN) return { network: null, note: "the hub refused this computer: link it to the hub again (scripts/setup/20-link-hub.sh)" };
    return { network: null, note: `the hub answered HTTP ${response.status}` };
  } catch (error) {
    return { network: null, note: `the hub does not answer (${errorMessage(error)}): is it on, and is Tailscale running there?` };
  }
}

/** This computer from its own daemon: the whole list without a hub, and what is left when the hub cannot be asked. */
async function ownMachine(context: CommandContext, config: Config, address: string | null): Promise<NetworkMachine> {
  const base = { name: config.name, hub: roleOf(config) === "hub", lastSeen: null, address };
  const machine = await callDaemon(context, { method: "GET", path: "/v1/machine" }, machineSchema);
  if (machine.kind === "offline") return { ...base, online: false, problem: machine.reason, sessions: 0, waiting: 0, working: 0 };
  const chats = await callDaemon(context, { method: "GET", path: "/v1/sessions" }, chatsSchema);
  const list = chats.kind === "answered" ? chats.value : [];
  const count = (status: string): number => list.filter((chat) => chat.status === status).length;
  return { ...base, ...machine.value, online: true, problem: null, sessions: list.length, waiting: count("waiting"), working: count("working") };
}

function computerOf(machine: NetworkMachine, config: Config, ownAddress: string | null): NetworkComputer {
  const own = machine.name === config.name || (ownAddress !== null && machine.address === ownAddress);
  const role = machine.hub ? "hub" : roleOf(config) === "single" ? "single" : "member";
  return {
    name: machine.name, displayName: machine.displayName ?? null, role, thisComputer: own, online: machine.online, problem: machine.problem, lastSeen: machine.lastSeen,
    os: machine.distro ?? machine.os ?? null, address: machine.address, chats: { total: machine.sessions, working: machine.working, waiting: machine.waiting },
  };
}

async function ask(context: CommandContext, config: Config, ownAddress: string | null): Promise<Asked> {
  const role = roleOf(config);
  if (role === "single") return { network: null, note: null };
  return role === "hub" ? askOwnHub(context, config, ownAddress ?? "") : askHub(config);
}

export async function networkReport(context: CommandContext, config: Config): Promise<NetworkReport> {
  const tailnet = await tailnetOf(context);
  const ownAddress = tailnet.find((device) => device.self)?.address ?? null;
  const { network, note } = await ask(context, config, ownAddress);
  const machines = network?.machines ?? [await ownMachine(context, config, ownAddress)];
  const computers = machines.map((machine) => computerOf(machine, config, ownAddress));
  const listed = new Set(computers.map((computer) => computer.address));
  return {
    thisComputer: config.name,
    role: roleOf(config),
    hub: network?.hub ?? null,
    complete: note === null && computers.every((computer) => computer.online || !computer.thisComputer),
    note,
    checkedAt: network?.checkedAt ?? context.now().toISOString(),
    computers,
    otherDevices: tailnet.filter((device) => !device.self && !listed.has(device.address)).map(({ name, address, os, online, kind }) => ({ name, address, os, online, kind })),
  };
}
