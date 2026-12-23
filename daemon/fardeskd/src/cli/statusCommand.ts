// `fardeskd status [--json]`: the state of this computer's Fardesk, one line per fact, and under it how to fix what is wrong.
import { homedir } from "node:os";
import { z } from "zod";
import { AGENT_ADAPTERS } from "../agents/registry.js";
import type { StatusItem } from "../agents/types.js";
import { memberUsesHub } from "../auth/hubPairing.js";
import { createNodeIdentity } from "../auth/nodeIdentity.js";
import { ALLOW_LOGIN_FIX, nobodyCanPairReason, somebodyCanPair } from "../auth/tailnetCaller.js";
import { literalBindAddress } from "../config/bind.js";
import { loadConfig } from "../config/config.js";
import type { Config } from "../config/config.js";
import { createTailscaleProbe, describeState } from "../config/tailscale.js";
import { errorMessage } from "../core/errors.js";
import { MS_PER_SECOND } from "../core/time.js";
import { daemonUrl } from "../pairing/index.js";
import { readDaemonVersion } from "../service/machine.js";
import { trustedKeysOf } from "../update/publisherKey.js";
import { signingLine } from "../update/signingState.js";
import { blockedNotes } from "./agentSandbox.js";
import { jsonText } from "./columns.js";
import { noAnswerKind, requestDaemon } from "./daemonClient.js";
import { roleOf } from "./networkReport.js";
import type { NetworkRole } from "./networkReport.js";
import { restartCommand } from "./restartCommand.js";
import { skillStatusItems } from "./skillCommand.js";
import { EXIT_FAILURE, EXIT_OK } from "./types.js";
import type { CommandContext } from "./types.js";

/** `fardeskd status` asks once: it reports, it does not wait for a restart like the other commands. Long enough for a busy computer. */
const STATUS_TIMEOUT_MS = 10 * MS_PER_SECOND;
const machineSchema = z.looseObject({ version: z.string(), pushMode: z.string().optional() });

/** Whether a note reaches the phone with its words: what `fardeskd notify` and every push of this computer can show. */
function pushLine(config: Config, mode: string): string {
  if (mode === "off") return "push: off, this computer sends nothing to the phone";
  return mode === "relay" || config.push.content === "full" ? "push: on, the phone shows the words" : "push: on, the phone shows a general line instead of the words (push.content in the config)";
}
const ROLE_LINES: Record<NetworkRole, string> = {
  hub: "network: this computer is the hub (fardeskd network lists every computer)",
  member: "network: this computer is a member of a hub (fardeskd network lists every computer)",
  single: "network: no hub, this computer stands alone",
};

type DaemonReport = { items: StatusItem[]; answered: boolean; version: string | null };

const fine = (area: string, line: string): StatusItem => ({ area, line, ok: true, fix: null });
const wrong = (area: string, line: string, fix: string): StatusItem => ({ area, line, ok: false, fix });

const restartFix = (context: CommandContext): string => `restart the daemon: ${restartCommand(context)} (it ends every chat that Fardesk started, so ask the person first)`;

/** A daemon that is only slow keeps its chats: the advice to restart it comes after a second look. */
function noAnswer(context: CommandContext, error: unknown, timeoutMs: number): StatusItem {
  const kind = noAnswerKind(error);
  if (kind === "refused") return wrong("daemon", "daemon: not running (connection refused)", `start the daemon: ${restartCommand(context)}`);
  if (kind === "timeout") return wrong("daemon", `daemon: no answer within ${timeoutMs / MS_PER_SECOND} s, it is running but slow`, `run fardeskd status again in a minute: a very busy computer is the usual reason (uptime shows the load). Only when it stays like this, ${restartFix(context)}`);
  return wrong("daemon", `daemon: does not answer (${errorMessage(error)})`, restartFix(context));
}

/** Whether the daemon answered, and with which version: after an update that did not restart it, the old one still runs. */
async function askDaemon(context: CommandContext, url: string, config: Config): Promise<DaemonReport> {
  const timeoutMs = context.deps.requestTimeoutMs ?? STATUS_TIMEOUT_MS;
  try {
    const response = await requestDaemon(url, config.token, { method: "GET", path: "/v1/machine" }, timeoutMs);
    if (!response.ok) return { items: [wrong("daemon", `daemon: answered HTTP ${response.status}`, `the daemon refused the token of this config: ${restartFix(context)}`)], answered: false, version: null };
    const { version, pushMode } = machineSchema.parse(await response.json());
    const installed = readDaemonVersion();
    const line = `daemon version: ${version}`;
    const running = version === installed ? fine("version", line) : wrong("version", line, `version ${installed} is installed but not the one that runs: ${restartFix(context)}`);
    const push = pushMode === undefined ? [] : [fine("push", pushLine(config, pushMode))];
    return { items: [fine("daemon", "daemon: answers GET /v1/machine"), running, ...push], answered: true, version };
  } catch (error) {
    return { items: [noAnswer(context, error, timeoutMs)], answered: false, version: null };
  }
}

/** #584: one line when no new device can pair here, nothing otherwise. A member is not asked: new devices pair with its hub. */
async function pairingItems(context: CommandContext, config: Config): Promise<StatusItem[]> {
  if (memberUsesHub(config)) return [];
  try {
    const self = await createNodeIdentity({ run: context.run, commands: context.tailscaleCommands, now: Date.now, log: () => undefined }).self();
    return somebodyCanPair(self, config.pairing) ? [] : [wrong("pairing", `pairing: ${nobodyCanPairReason(config.name)}`, ALLOW_LOGIN_FIX)];
  } catch (error) {
    return [wrong("pairing", `pairing: not checked (${errorMessage(error)})`, "run fardeskd status again: Tailscale did not say which device this computer is")];
  }
}

/** The address to ask, or null when Tailscale has none; its state is one plain line. A config with a fixed address does not ask Tailscale. */
async function addressOf(context: CommandContext, config: Config): Promise<{ address: string | null; items: StatusItem[] }> {
  const literal = literalBindAddress(config);
  if (literal !== null) return { address: literal, items: [] };
  const state = await createTailscaleProbe(context.tailscaleCommands, context.run, () => undefined)();
  const line = describeState(state);
  if (state.kind === "running") return { address: state.address, items: [fine("tailscale", line), ...(await pairingItems(context, config))] };
  return { address: null, items: [wrong("tailscale", line, "start Tailscale and sign in: without it no other device reaches this computer (the person signs in)")] };
}

async function daemonReport(context: CommandContext, config: Config): Promise<DaemonReport> {
  try {
    const { address, items } = await addressOf(context, config);
    if (address === null) return { items, answered: false, version: null };
    const url = daemonUrl(config, address);
    const report = await askDaemon(context, url, config);
    return { ...report, items: [...items, fine("address", `bind address: ${url}`), ...report.items] };
  } catch (error) {
    const reason = errorMessage(error);
    return { items: [wrong("address", `bind address: not resolved (${reason})`, "correct bind.address in the config file")], answered: false, version: null };
  }
}

async function agentItems(context: CommandContext, config: Config): Promise<StatusItem[]> {
  const perAgent = await Promise.all(AGENT_ADAPTERS.map(async (adapter) => adapter.cli?.status?.(context, config) ?? []));
  return perAgent.flat();
}

function print(context: CommandContext, items: readonly StatusItem[]): void {
  for (const { line } of items) context.io.stdout(line);
  const fixes = new Set(items.flatMap(({ fix }) => (fix === null ? [] : [`  - ${fix}`])));
  if (fixes.size > 0) for (const line of ["", "To fix:", ...fixes]) context.io.stdout(line);
}

/** Inside a sandbox without network neither Tailscale nor the daemon can be asked: that is one fact, not two faults of this computer. */
async function reachableReport(context: CommandContext, config: Config): Promise<DaemonReport> {
  const report = await daemonReport(context, config);
  if (report.answered || blockedNotes(context.io.env).length === 0) return report;
  return { ...report, items: [wrong("daemon", "daemon and Tailscale: not checked, this command has no network access", "run fardeskd status again outside the sandbox")] };
}

/** Exits 1 when the daemon did not answer OK (no address, refused, HTTP error), so `fardeskd status && ...` means up. */
export async function runStatus(context: CommandContext): Promise<number> {
  const config = loadConfig(context.configPath);
  const daemon = await reachableReport(context, config);
  const items = [
    fine("config", `config: ${context.configPath}`),
    fine("signing", signingLine(trustedKeysOf(config.update.trustedKeys, context.deps.publisherKeys))),
    ...daemon.items,
    fine("network", ROLE_LINES[roleOf(config)]),
    ...(await agentItems(context, config)),
    ...skillStatusItems(config, context.io.env["HOME"] ?? homedir()),
  ];
  if (context.json) {
    const report = { ok: items.every((item) => item.ok), thisComputer: config.name, role: roleOf(config), installedVersion: readDaemonVersion(), daemonVersion: daemon.version, items };
    context.io.stdout(jsonText(report));
  } else print(context, items);
  return daemon.answered ? EXIT_OK : EXIT_FAILURE;
}
