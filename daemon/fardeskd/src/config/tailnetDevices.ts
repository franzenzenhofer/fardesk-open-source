// The devices of this tailnet as Tailscale lists them (`tailscale status --json`): what `fardeskd network` shows next to
// the computers of the hub, so that an agent sees which computer could still get Fardesk.
import { z } from "zod";
import type { RunCommand } from "./bind.js";

/** "computer": fardeskd runs there (macOS, Linux). "phone or tablet": the app runs there. */
export type DeviceKind = "computer" | "phone or tablet" | "other";
export type TailnetDevice = { name: string; address: string; os: string; online: boolean; self: boolean; kind: DeviceKind };

const KINDS: Readonly<Record<string, DeviceKind>> = { macOS: "computer", linux: "computer", iOS: "phone or tablet", android: "phone or tablet" };
/** The exit nodes Tailscale sells are listed like devices, but nobody can install anything there. */
const RENTED_EXIT_NODE = "tag:mullvad-exit-node";

const nodeSchema = z.looseObject({
  HostName: z.string().default(""),
  DNSName: z.string().default(""),
  OS: z.string().default(""),
  TailscaleIPs: z.array(z.string()).nullish(),
  Online: z.boolean().default(false),
  Tags: z.array(z.string()).nullish(),
});
const statusSchema = z.looseObject({ Self: nodeSchema.nullish(), Peer: z.record(z.string(), nodeSchema).nullish() });
type Node = z.infer<typeof nodeSchema>;

/** The first part of the tailnet name: the one people see in the Tailscale admin console (a phone reports "localhost" as its host name). */
const nameOf = (node: Node): string => node.DNSName.split(".")[0] || node.HostName;

function deviceOf(node: Node, self: boolean): TailnetDevice[] {
  const address = node.TailscaleIPs?.[0];
  if (address === undefined || node.Tags?.includes(RENTED_EXIT_NODE) === true) return [];
  return [{ name: nameOf(node), address, os: node.OS, online: node.Online, self, kind: KINDS[node.OS] ?? "other" }];
}

/** This computer first, then every other device. Throws when `command` fails or answers something else than its JSON. */
export async function listTailnetDevices(command: string, run: RunCommand): Promise<TailnetDevice[]> {
  const status = statusSchema.parse(JSON.parse(await run(command, ["status", "--json"])));
  const own = status.Self === null || status.Self === undefined ? [] : deviceOf(status.Self, true);
  return [...own, ...Object.values(status.Peer ?? {}).flatMap((node) => deviceOf(node, false))];
}
