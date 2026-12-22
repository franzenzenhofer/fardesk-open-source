// `fardeskd network [--json]`: the computers of this Fardesk network, and the tailnet devices that are not in it.
import { loadConfig } from "../config/config.js";
import { columns, count, jsonText, oneLine } from "./columns.js";
import { networkReport } from "./networkReport.js";
import type { NetworkComputer, NetworkReport, NetworkRole } from "./networkReport.js";
import { EXIT_FAILURE, EXIT_OK } from "./types.js";
import type { CommandContext } from "./types.js";

const MAX_NAME = 40;
const MAX_NOTE = 300;
const ROLE_WORDS: Record<NetworkRole, string> = { hub: "hub", member: "member", single: "no hub" };
const UNKNOWN = "-";

const chatWords = ({ total, working, waiting }: NetworkComputer["chats"]): string => `${count(total, "chat")} (${working} working, ${waiting} waiting)`;

function computerRow(computer: NetworkComputer): string[] {
  const name = computer.displayName === null || computer.displayName === computer.name ? computer.name : `${computer.displayName} (${computer.name})`;
  const state = computer.online ? "online" : `offline: ${computer.problem ?? "no answer"}`;
  return [oneLine(name, MAX_NAME), `${ROLE_WORDS[computer.role]}${computer.thisComputer ? ", this computer" : ""}`, computer.os ?? UNKNOWN, computer.address ?? UNKNOWN, computer.online ? chatWords(computer.chats) : UNKNOWN, state];
}

/** The state follows the role: the columns after it may be unknown for a computer that is off. */
const ordered = ([name = "", role = "", os = "", address = "", chats = "", state = ""]: string[]): string[] => [name, role, state, os, address, chats];

function deviceLines({ otherDevices, complete }: NetworkReport): string[] {
  if (otherDevices.length === 0) return [];
  const computer = complete ? "computer without Fardesk here" : "computer, Fardesk not known from here";
  const rows = otherDevices.map((device) => [`  ${oneLine(device.name, MAX_NAME)}`, device.os === "" ? UNKNOWN : device.os, device.online ? "online" : "offline", device.address, device.kind === "computer" ? computer : device.kind]);
  return ["", "Other devices in this Tailscale network:", ...columns(rows)];
}

export function networkLines(report: NetworkReport): string[] {
  return [
    ...columns(report.computers.map(computerRow).map(ordered)),
    ...(report.note === null ? [] : ["", `This list is not complete: ${oneLine(report.note, MAX_NOTE)}`]),
    ...deviceLines(report),
  ];
}

/** Exit 1 when the list is not complete (the hub or this computer's daemon could not be asked). */
export async function runNetwork(context: CommandContext): Promise<number> {
  const report = await networkReport(context, loadConfig(context.configPath));
  if (context.json) context.io.stdout(jsonText(report));
  else for (const line of networkLines(report)) context.io.stdout(line);
  return report.complete ? EXIT_OK : EXIT_FAILURE;
}
