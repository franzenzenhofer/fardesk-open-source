// runCli: parse the arguments, run one command, turn errors into exit codes.
import { parseArgs } from "node:util";
import { existsSync } from "node:fs";
import { DEFAULT_TAILNET_TIMING } from "../config/addressWatch.js";
import { runCommand } from "../config/bind.js";
import { MAC_APP_CLI, tailscaleCommandsFor } from "../config/tailscale.js";
import { defaultConfigPath } from "../config/config.js";
import { AGENT_ADAPTERS } from "../agents/registry.js";
import { runAudit } from "./auditCommand.js";
import { runChats } from "./chatsCommand.js";
import { runNetwork } from "./networkCommand.js";
import { runNotify } from "./notifyCommand.js";
import { runInstallSkill, runUninstallSkill } from "./skillCommand.js";
import { runDevices, runRevoke, runRotateToken } from "./authCommands.js";
import { blockedNotes } from "./agentSandbox.js";
import { runInit, runServe } from "./commands.js";
import { runStatus } from "./statusCommand.js";
import { runPair } from "./pairCommand.js";
import { runReleaseCheck } from "./releaseCheckCommand.js";
import { runUninstall } from "./uninstallCommand.js";
import { runUpdate } from "./updateCommand.js";
import { readDaemonVersion } from "../service/machine.js";
import { EXIT_FAILURE, EXIT_OK, EXIT_USAGE } from "./types.js";
import type { CliDeps, CliIo, CommandContext } from "./types.js";

export const USAGE = [
  "usage: fardeskd <command> [--config <path>]",
  "",
  "commands:",
  "  serve                  run the daemon",
  "  init --name <name>     write the initial config (name and token)",
  ...AGENT_ADAPTERS.flatMap((adapter) => adapter.cli?.usage ?? []),
  "  pair                   open a 2 minute pairing window: link + QR code, one device; stays open only while this command runs",
  "  pair --show            same, but the QR code opens as an image on this computer's screen and nothing is printed (for runs by an agent)",
  "  pair --this-machine-only  on a computer linked to a hub: pair the phone with this computer alone (without it, the window opens on the hub and one scan gives every machine)",
  "  rotate-token           replace the master token; device tokens stay valid",
  "  audit [--since <time>] print the audit log (ISO time or 30m, 2h, 7d)",
  "  status [--json]        show version, config, bind address, daemon, hooks and skill, and how to fix what is wrong",
  "  network [--json]       list the computers of this Fardesk network (hub, members, online or why not) and the other devices in this Tailscale network",
  "  chats [--folder <path>] [--all] [--json]  list the chats of this computer (on a hub: of every computer); --folder: only those that work in that folder, --all: ended ones too",
  "  notify <title> <text> [--chat <id>]  send a short note to the paired phones; tapping it opens the chat it was sent from",
  "  install-skill [--dry-run]  put the Fardesk skill into the skills folder of every coding agent on this computer (an install and an update do it too)",
  "  uninstall-skill        remove it again; a skill of the same name that is not from Fardesk stays",
  "  version, --version     print the installed version",
  "  devices                list the logged-in devices",
  "  revoke <device|--all>  revoke one device (id or name) or all of them",
  "  update [branch-or-tag] update this machine from the GitHub repository it was installed from (default: main); with a trusted publisher key only the signed package of that version installs",
  "  release-check          list the publisher keys this computer trusts (exit 3: none, so nothing is checked)",
  "  release-check <release.tgz> <release-signature.json> [--expect-version <v>] [--allow-older]",
  "                         check a release package and its signature with the trusted keys, as an update does (exit 0: verified, 1: refused, 3: no key)",
  "  uninstall [--dry-run] [--yes] [--purge]  remove Fardesk from this computer: says what it removes, asks once; config and pairing stay without --purge",
  "  --help                 this text",
].join("\n");

type Command = (context: CommandContext) => number | Promise<number>;

/** The commands of every agent adapter (its hooks, its homes), next to the daemon's own. */
const AGENT_COMMANDS = AGENT_ADAPTERS.reduce<Record<string, Command>>((all, adapter) => ({ ...all, ...adapter.cli?.commands }), {});

const COMMANDS: Record<string, Command> = {
  ...AGENT_COMMANDS,
  serve: runServe,
  init: runInit,
  pair: runPair,
  "rotate-token": runRotateToken,
  audit: runAudit,
  network: runNetwork,
  chats: runChats,
  notify: runNotify,
  "install-skill": runInstallSkill,
  "uninstall-skill": runUninstallSkill,
  status: runStatus,
  version: ({ io }) => { io.stdout(readDaemonVersion()); return EXIT_OK; },
  devices: runDevices,
  revoke: runRevoke,
  update: runUpdate,
  "release-check": runReleaseCheck,
  uninstall: runUninstall,
};

type Parsed = {
  command: string | undefined;
  target: string | undefined;
  args: string[];
  config: string | undefined;
  name: string | undefined;
  since: string | undefined;
  expectVersion: string | undefined;
  folder: string | undefined;
  chat: string | undefined;
  json: boolean;
  allowOlder: boolean;
  all: boolean;
  dryRun: boolean;
  show: boolean;
  yes: boolean;
  purge: boolean;
  thisMachineOnly: boolean;
  help: boolean;
};

const OPTIONS = {
  config: { type: "string" },
  name: { type: "string" },
  since: { type: "string" },
  "expect-version": { type: "string" },
  folder: { type: "string" },
  chat: { type: "string" },
  json: { type: "boolean" },
  "allow-older": { type: "boolean" },
  all: { type: "boolean" },
  "dry-run": { type: "boolean" },
  show: { type: "boolean" },
  yes: { type: "boolean" },
  purge: { type: "boolean" },
  "this-machine-only": { type: "boolean" },
  help: { type: "boolean" },
  version: { type: "boolean" },
} as const;

function parse(argv: string[]): Parsed {
  const { values, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  return {
    command: values.version === true ? "version" : positionals[0],
    target: positionals[1],
    args: positionals.slice(1),
    config: values.config,
    name: values.name,
    since: values.since,
    expectVersion: values["expect-version"],
    folder: values.folder,
    chat: values.chat,
    json: values.json === true,
    allowOlder: values["allow-older"] === true,
    all: values.all === true,
    dryRun: values["dry-run"] === true,
    show: values.show === true,
    yes: values.yes === true,
    purge: values.purge === true,
    thisMachineOnly: values["this-machine-only"] === true,
    help: values.help === true,
  };
}

function usageError(io: CliIo, message: string): number {
  io.stderr(message);
  io.stderr(USAGE);
  return EXIT_USAGE;
}

function contextOf(parsed: Parsed, io: CliIo, deps: CliDeps): CommandContext {
  return {
    configPath: parsed.config ?? io.env["FARDESK_CONFIG"] ?? defaultConfigPath(),
    name: parsed.name ?? null,
    target: parsed.target ?? null,
    args: parsed.args,
    all: parsed.all,
    dryRun: parsed.dryRun,
    show: parsed.show,
    yes: parsed.yes,
    purge: parsed.purge,
    thisMachineOnly: parsed.thisMachineOnly,
    since: parsed.since ?? null,
    expectVersion: parsed.expectVersion ?? null,
    folder: parsed.folder ?? null,
    chat: parsed.chat ?? null,
    json: parsed.json,
    allowOlder: parsed.allowOlder,
    io,
    deps,
    run: deps.run ?? runCommand,
    now: deps.now ?? ((): Date => new Date()),
    tailscaleCommands: deps.tailscaleCommands ?? tailscaleCommandsFor(process.platform, existsSync(MAC_APP_CLI)),
    tailnetTiming: deps.tailnetTiming ?? DEFAULT_TAILNET_TIMING,
  };
}

async function runHandler(handler: Command, context: CommandContext): Promise<number> {
  try {
    return await handler(context);
  } catch (error) {
    context.io.stderr(`error: ${(error as Error).message}`);
    return EXIT_FAILURE;
  }
}

export async function runCli(argv: string[], io: CliIo, deps: CliDeps): Promise<number> {
  let parsed: Parsed;
  try {
    parsed = parse(argv);
  } catch (error) {
    return usageError(io, (error as Error).message);
  }
  if (parsed.help) {
    io.stdout(USAGE);
    return EXIT_OK;
  }
  const handler = parsed.command === undefined ? undefined : COMMANDS[parsed.command];
  if (handler === undefined) return usageError(io, `unknown command: ${parsed.command ?? "(none)"}`);
  const code = await runHandler(handler, contextOf(parsed, io, deps));
  // the agent must not report a healthy Fardesk as broken
  if (code === EXIT_FAILURE) for (const note of blockedNotes(io.env)) io.stderr(note);
  return code;
}
