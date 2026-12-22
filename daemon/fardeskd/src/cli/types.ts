// What the CLI needs from the outside: output channels, environment, a stop signal and the owned-session factory.
import type { TailnetTiming } from "../config/addressWatch.js";
import type { RunCommand } from "../config/bind.js";
import type { Config } from "../config/config.js";
import type { OwnedFactory } from "../service/types.js";
import type { ServiceControl } from "./uninstallService.js";

export type CliIo = {
  stdout(line: string): void;
  stderr(line: string): void;
  env: NodeJS.ProcessEnv;
  /** Resolves when the process should stop serving (SIGINT or SIGTERM). */
  untilStop(): Promise<void>;
};

export type CliDeps = {
  createOwned: OwnedFactory;
  run?: RunCommand;
  now?: () => Date;
  /** Tailscale commands to try in order (default: the one on PATH, plus the Mac app's own on macOS). */
  tailscaleCommands?: string[];
  tailnetTiming?: TailnetTiming;
  /** `fardeskd pair`: how often it asks the daemon whether the window is still open (default 1 second). */
  pairPollMs?: number;
  /** How long a refused connection to the daemon is retried before "not running" (default 4 seconds: a restart). */
  restartWaitMs?: number;
  /** Deadline of one daemon request (default 15 seconds). */
  requestTimeoutMs?: number;
  /** `pair --show`: the platform that picks the image viewer (default: this one). */
  platform?: NodeJS.Platform;
  /** `pair`: whether stdout is a terminal someone looks at (default: `process.stdout.isTTY`). A pipe or a file never gets the code. */
  stdoutIsTty?: boolean;
  /** `update`: the folder the daemon is installed in (default: the parent of dist/). */
  installDir?: string;
  /** `update`: how long scripts/update.sh may run (default 15 minutes). */
  updateTimeoutMs?: number;
  /** `status`, `release-check`: the publisher key lines of the source (default: PUBLISHER_KEYS); tests pass their own. */
  publisherKeys?: readonly string[];
  /** `uninstall`: asks one question on the terminal and resolves the answer; null when there is no terminal to ask on. */
  ask?: (question: string) => Promise<string | null>;
  /** `uninstall`: the service manager (default: launchctl or systemctl). */
  service?: ServiceControl;
};

/** What a `fardeskd uninstall` step looks at: the home folder, the config when it loads, the state folder. */
export type UninstallScope = { home: string; config: Config | null; stateDir: string; now: () => Date };

/** One line of the `fardeskd uninstall` plan: what was found and, when there is something to do, the step that does it. */
export type UninstallItem = { verb: "remove" | "edit" | "stop" | "gone" | "left alone"; text: string; path?: string; run?: () => string | Promise<string> };

export type CommandContext = {
  configPath: string;
  name: string | null;
  target: string | null;
  all: boolean;
  /** The positional arguments after the command name (`homes add <path>`: ["add", "<path>"]). */
  args: readonly string[];
  /** `install-hooks --dry-run`: show what would change, write nothing. */
  dryRun: boolean;
  /** `pair --show`: put the pairing QR code on this computer's screen instead of printing it. */
  show: boolean;
  /** `uninstall --yes`: do not ask (for scripts). */
  yes: boolean;
  /** `uninstall --purge`: also remove the config folder with its tokens and keys. */
  purge: boolean;
  /** `pair --this-machine-only`: on a computer linked to a hub, pair the phone with this computer alone instead of through the hub. */
  thisMachineOnly: boolean;
  /** `status`, `network`, `chats`: print JSON for a program instead of lines for a person. */
  json: boolean;
  /** `chats --folder`: only the chats that work in this folder, in one inside it or in one around it. */
  folder: string | null;
  /** `notify --chat`: the id of the chat the note belongs to (default: the chat this command runs in). */
  chat: string | null;
  /** `audit --since`: an ISO time or a span like 30m, 2h, 7d. */
  since: string | null;
  /** `release-check --expect-version`: the version the repository asks for. */
  expectVersion: string | null;
  /** `release-check --allow-older`: an older version was named on purpose. */
  allowOlder: boolean;
  io: CliIo;
  deps: CliDeps;
  run: RunCommand;
  now: () => Date;
  tailscaleCommands: string[];
  tailnetTiming: TailnetTiming;
};

/** The exit codes of the commands; `EXIT_NO_KEY` (`release-check`): no publisher key is trusted, so nothing was checked. One list, in release-check.mjs. */
export { EXIT_FAILURE, EXIT_NO_KEY, EXIT_OK, EXIT_USAGE } from "../update/release-check.mjs";
