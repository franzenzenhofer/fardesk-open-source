// Real terminals for tests: a private tmux server (own socket, sessions named fardesk-test-*) and a fake terminal-app -> shell -> process tab.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeTempDir, waitUntil } from "./env.js";

const SHELL_BINARY = "/bin/sh";
const LONG_SLEEP_SECONDS = 300;

export type TmuxSandbox = {
  /** A tmux binary that only talks to this sandbox's private server. Pass it as `tmuxBinary`. */
  binary: string;
  /** Starts a detached session running `command` (80 x 24, or `size`); resolves to its first pane id and pane pid. */
  start(command: string, size?: { width: number; height: number }): { pane: string; panePid: number };
  paneIds(): string[];
  /** The child of `pid` that runs `program`. Not just any child: a login shell runs short-lived programs of its own while it starts. */
  childOf(pid: number, program: string): Promise<number>;
  dispose(): void;
};

/** A tmux binary that does not pick a server itself, so the daemon must find servers by socket (-S). Guarded: input only goes to fardesk-test-* sockets. */
export function writePlainWrapper(): string {
  const binary = join(makeTempDir("fdt-"), "tmux-plain");
  writeFileSync(binary, `#!/bin/sh\nexec tmux "$@"\n`);
  chmodSync(binary, 0o755);
  return binary;
}

/** The socket file of the private server `tmux -L <name>` (`<TMUX_TMPDIR or /tmp>/tmux-<uid>/<name>`). */
export function tmuxSocketPath(name: string): string {
  return join(process.env["TMUX_TMPDIR"] ?? "/tmp", `tmux-${process.getuid?.() ?? 0}`, name);
}

/**
 * Ends the private server on `socket` and removes its socket file. tmux leaves the file behind when its server ends
 * (tmux 3.7), and every daemon scan probes each file in the folder: 5,300 files of old test runs made the scans
 * hold more than 10,240 descriptors on 2026-12-02, and every process start of the test daemon failed with EBADF.
 */
export function endTmuxServer(socket: string): void {
  if (!existsSync(socket)) return;
  try {
    execFileSync("tmux", ["-S", socket, "kill-server"], { stdio: "ignore" });
  } catch {
    // no server left
  }
  try {
    unlinkSync(socket);
  } catch {
    // removed already
  }
}

/** Every private server a wrapper of this test process may have started; whatever is left ends with the process. */
const wrapperSockets = new Set<string>();
let endAtExit = false;

export function writeWrapper(): { binary: string; socket: string } {
  const dir = makeTempDir("fdt-");
  const name = `fardesk-test-${Math.random().toString(36).slice(2, 10)}`;
  const binary = join(dir, "tmux-sandbox");
  writeFileSync(binary, `#!/bin/sh\nexec tmux -L ${name} "$@"\n`);
  chmodSync(binary, 0o755);
  const socket = tmuxSocketPath(name);
  wrapperSockets.add(socket);
  if (!endAtExit) {
    endAtExit = true;
    process.once("exit", () => {
      for (const path of wrapperSockets) endTmuxServer(path);
    });
  }
  return { binary, socket };
}

export function createTmuxSandbox(): TmuxSandbox {
  const { binary, socket } = writeWrapper();
  const tmux = (...args: string[]): string => execFileSync(binary, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  let count = 0;
  return {
    binary,
    start(command, size): { pane: string; panePid: number } {
      count += 1;
      const sized = size === undefined ? [] : ["-x", String(size.width), "-y", String(size.height)];
      const [line = ""] = tmux("new-session", "-d", "-P", "-F", "#{pane_id} #{pane_pid}", ...sized, "-s", `fardesk-test-${count}`, command).trim().split("\n");
      const [pane = "", panePid = ""] = line.split(" ");
      return { pane, panePid: Number(panePid) };
    },
    paneIds: () => listPanes(tmux),
    async childOf(pid, program): Promise<number> {
      let found = 0;
      await waitUntil(() => {
        found = Number(spawnPgrep(pid, program));
        return found > 0;
      });
      return found;
    },
    dispose(): void {
      endTmuxServer(socket);
    },
  };
}

function listPanes(tmux: (...args: string[]) => string): string[] {
  try {
    return tmux("list-panes", "-a", "-F", "#{pane_id}").trim().split("\n").filter((id) => id.length > 0);
  } catch {
    return [];
  }
}

function killMatching(pattern: string): void {
  try {
    execFileSync("pkill", ["-f", pattern]);
  } catch {
    // none left
  }
}

function killAll(pids: number[]): void {
  for (const pid of pids) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // already gone
    }
  }
}

function spawnPgrep(parent: number, program?: string): string {
  try {
    return execFileSync("pgrep", ["-P", String(parent), ...(program === undefined ? [] : ["-x", program])], { encoding: "utf8" }).split("\n")[0] ?? "";
  } catch {
    return "";
  }
}

export type FakeTab = { terminalPid: number; shellPid: number; claudePid: number; child: ChildProcess; dispose(): void };

/** `<terminalName> -> zsh -> sleep`, as a real process tree: the link names make `ps` show a terminal app and a login shell. */
const uniqueSleepSeconds = (): number => 1000 + Math.floor(Math.random() * 1_000_000);

export async function startFakeTab(terminalName: string): Promise<FakeTab> {
  const dir = makeTempDir("fdtab-");
  const secondSleep = uniqueSleepSeconds();
  const terminal = join(dir, terminalName);
  const shell = join(dir, "zsh");
  symlinkSync(SHELL_BINARY, terminal);
  symlinkSync(SHELL_BINARY, shell);
  const inner = `${shell} -c "sleep ${LONG_SLEEP_SECONDS}; sleep ${secondSleep}; true"; true`;
  const child = spawn(terminal, ["-c", inner], { stdio: "ignore" });
  const terminalPid = child.pid ?? 0;
  let shellPid = 0;
  let claudePid = 0;
  await waitUntil(() => {
    shellPid = Number(spawnPgrep(terminalPid));
    claudePid = shellPid > 0 ? Number(spawnPgrep(shellPid)) : 0;
    return claudePid > 0;
  });
  return {
    terminalPid,
    shellPid,
    claudePid,
    child,
    dispose(): void {
      killMatching(`^sleep ${secondSleep}$`);
      killAll([claudePid, shellPid, terminalPid]);
    },
  };
}
