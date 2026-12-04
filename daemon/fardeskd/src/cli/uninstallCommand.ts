// `fardeskd uninstall [--dry-run] [--yes] [--purge]`: removes Fardesk from this computer after saying exactly what it
// removes and asking once. The config folder (master token, keys) and the state folder (paired devices) stay unless
// --purge or a second yes: a new install uses them again. A second run finds only those and changes nothing.
// Started from a session that the daemon runs, it refuses: stopping the daemon would end that session and this command
// with it, half way. An uninstall is a one-time step a person runs in a terminal of their own, where it can report to
// the end; running it detached instead would leave nobody to read that report.
import { homedir } from "node:os";
import { resolve, sep } from "node:path";
import { createInterface } from "node:readline/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { loadConfig } from "../config/config.js";
import type { Config } from "../config/config.js";
import { EXIT_FAILURE, EXIT_OK, EXIT_USAGE } from "./types.js";
import type { CliIo, CommandContext, UninstallItem } from "./types.js";
import { buildPlan } from "./uninstallPlan.js";
import type { UninstallPlan } from "./uninstallPlan.js";
import { createServiceControl } from "./uninstallService.js";

const YES = /^\s*y(es)?\s*$/i;

/** The default question: on the terminal only; null when stdin is no terminal (a pipe, a script). */
export async function askOnTerminal(question: string): Promise<string | null> {
  if (!process.stdin.isTTY) return null;
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await terminal.question(question);
  } finally {
    terminal.close();
  }
}

function configOrNull(io: CliIo, path: string): Config | null {
  try {
    return loadConfig(path);
  } catch (error) {
    io.stdout(`config: not read (${(error as Error).message}); the default folders are used`);
    return null;
  }
}

const line = (item: UninstallItem): string => `  ${item.verb.padEnd(10)} ${item.text}`;

const present = (items: UninstallItem[]): UninstallItem[] => items.filter((item) => item.run !== undefined);
const pathOf = (item: UninstallItem): string => item.path ?? item.text;

function listed(words: string[]): string {
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1) ?? ""}`;
}

function printPlan(io: CliIo, plan: UninstallPlan, purge: boolean): void {
  io.stdout("fardeskd uninstall: what it finds on this computer and what it does");
  for (const item of plan.items) io.stdout(line(item));
  for (const item of plan.kept) io.stdout(purge || item.run === undefined ? line(item) : `  ${"keep".padEnd(10)} ${item.text} (--purge removes it too)`);
  io.stdout("it does not touch:");
  for (const stay of plan.stays) io.stdout(`  ${stay}`);
}

async function confirm(context: CommandContext, question: string): Promise<boolean | null> {
  const answer = await (context.deps.ask ?? askOnTerminal)(question);
  return answer === null ? null : YES.test(answer);
}

/** Runs the steps in order; the first failure stops the rest, so nothing is removed under a daemon that still runs. */
async function execute(io: CliIo, steps: UninstallItem[]): Promise<boolean> {
  for (const step of steps) {
    try {
      io.stdout(`${step.verb} ${step.text}: ${await step.run?.()}`);
    } catch (error) {
      io.stderr(`failed: ${step.verb} ${step.text}: ${(error as Error).message}`);
      io.stderr("the steps after this one were not done; fix the cause and run `fardeskd uninstall` again");
      return false;
    }
  }
  return true;
}

/** Says what stays, and the line that removes it later. */
function printKept(io: CliIo, kept: UninstallItem[]): void {
  if (kept.length === 0) return;
  for (const item of kept) io.stdout(`kept: ${item.text}`);
  io.stdout(`a new install uses them again; remove them with: rm -r ${kept.map((item) => `"${pathOf(item)}"`).join(" ")} (or run the uninstall again with --purge)`);
}

/** Whether the kept folders go too: --purge, or a second yes when the command asks. */
async function purgeChosen(context: CommandContext, plan: UninstallPlan): Promise<boolean> {
  const kept = present(plan.kept);
  if (context.purge || kept.length === 0 || context.yes) return context.purge;
  const question = `Also remove what is kept (${listed(kept.map(pathOf))}: master token, keys and paired devices; the phone must pair again after a new install)? [y/N] `;
  return (await confirm(context, question)) === true;
}

/** The first question (skipped with --yes): null to go on, else the exit code to end with. */
async function firstAnswer(context: CommandContext): Promise<number | null> {
  if (context.yes) return null;
  const yes = await confirm(context, "Remove Fardesk as listed above? [y/N] ");
  if (yes === null) {
    context.io.stderr("uninstall: there is no terminal to ask on; run `fardeskd uninstall --yes` to remove without the question");
    return EXIT_USAGE;
  }
  if (yes) return null;
  context.io.stdout("nothing was changed");
  return EXIT_OK;
}

/** Everything that ends the command before a step runs: a dry run, a session of the daemon, nothing installed, a no. */
async function stopEarly(context: CommandContext, plan: UninstallPlan): Promise<number | null> {
  const { io } = context;
  if (plan.insideDaemon !== null) {
    io.stderr(`uninstall: this command runs inside a session that the Fardesk daemon (${plan.insideDaemon}) started. Stopping the daemon would end that session and this command half way. Run \`fardeskd uninstall\` in a terminal of your own.`);
  }
  if (context.dryRun) return EXIT_OK;
  if (plan.insideDaemon !== null) return EXIT_FAILURE;
  const removable = present(plan.items).length > 0;
  if (!removable && present(plan.kept).length === 0) {
    io.stdout("nothing of Fardesk is installed here");
    return EXIT_OK;
  }
  if (!removable && !context.purge) {
    io.stdout("nothing else of Fardesk is installed here");
    printKept(io, present(plan.kept));
    return EXIT_OK;
  }
  return firstAnswer(context);
}

async function planOf(context: CommandContext, home: string): Promise<UninstallPlan> {
  const { deps } = context;
  const control = deps.service ?? createServiceControl({ run: context.run, uid: process.getuid?.() ?? 0, pid: process.pid, sleep });
  const config = configOrNull(context.io, context.configPath);
  return buildPlan({ home, platform: deps.platform ?? process.platform, configPath: context.configPath, config, control, now: context.now });
}

export async function runUninstall(context: CommandContext): Promise<number> {
  const { io } = context;
  const home = resolve(io.env["HOME"] ?? homedir());
  if (home === sep) {
    io.stderr("uninstall: the home folder is /, refusing to remove anything");
    return EXIT_FAILURE;
  }
  const plan = await planOf(context, home);
  printPlan(io, plan, context.purge);
  const early = await stopEarly(context, plan);
  if (early !== null) return early;
  const purge = await purgeChosen(context, plan);
  const steps = present([...plan.items, ...(purge ? plan.kept : [])]);
  if (!(await execute(io, steps))) return EXIT_FAILURE;
  if (!purge) printKept(io, present(plan.kept));
  io.stdout("Fardesk is removed from this computer.");
  return EXIT_OK;
}
