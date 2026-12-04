// A chat in a Ghostty terminal whose request waits at the computer: a real test daemon (1 s permission window), the
// hook fixture's session on a fake `ghostty -> zsh -> claude` process tree, and a stand-in osascript that records every
// key. No key ever reaches a real terminal.
import { expect } from "vitest";
import { buildHookCommand } from "../../src/agents/claude/hooks/command.js";
import type { Activity } from "../../src/contract/schema.js";
import { hookSocket, restartTestDaemon, startTestDaemon } from "./daemon.js";
import type { TestDaemon } from "./daemon.js";
import { waitUntil } from "./env.js";
import { createFakeOsascript } from "./fakeOsascript.js";
import type { FakeOsascript } from "./fakeOsascript.js";
import { HOOK_SESSION_ID, hookFixtureText, seedHookTranscript } from "./hookSession.js";
import { runHook } from "./hookRun.js";
import { FAST_INTERVALS } from "./terminalRig.js";
import { startFakeTab } from "./terminals.js";
import type { FakeTab } from "./terminals.js";

/** The rule across the terminal that Claude Code 2.1.333 draws as the top of a permission dialog. */
export const DIALOG_TOP = "─".repeat(80);

/** The permission dialog Claude Code draws for the Bash hook fixture (`touch a1.txt`), as a screen shows it. */
export const BASH_DIALOG = [DIALOG_TOP, " Bash command", "", "   touch a1.txt", "   Create empty file a1.txt", "", " Do you want to proceed?", " ❯ 1. Yes", "   2. No, and tell Claude what to do differently (esc)"].join("\n");

export type HandedOffRequest = Extract<Activity, { kind: "permission" | "question" }>;

export type GhosttyHandOff = {
  daemon: TestDaemon;
  osascript: FakeOsascript;
  tab: FakeTab;
  terminalId: string;
  /** The registry status of the session's Claude process ("waiting" while its dialog is open). */
  setRegistry(status: string): void;
  /**
   * Runs the real hook command with a fixture and waits until its request waits at the computer, its reach known.
   * `edit` changes the fixture's payload first (another tool, another input).
   */
  handOff(fixture: string, edit?: (payload: Record<string, unknown>) => void): Promise<HandedOffRequest>;
  /** The session's requests that wait at the computer now. */
  atComputer(): HandedOffRequest[];
  /** Stops the daemon and starts a new one on the same state folder and Claude home. */
  restart(): Promise<void>;
  close(): Promise<void>;
};

const atComputerIn = (daemon: TestDaemon): HandedOffRequest[] =>
  daemon.services.activity(HOOK_SESSION_ID, {}).items.filter((item): item is HandedOffRequest => (item.kind === "permission" || item.kind === "question") && item.state === "terminal");

/** The hook fixture's payload, changed by `edit` when there is one. */
function payloadOf(fixture: string, edit: ((payload: Record<string, unknown>) => void) | undefined): string {
  const payload = JSON.parse(hookFixtureText(fixture)) as Record<string, unknown>;
  edit?.(payload);
  return JSON.stringify(payload);
}

/** `windowSeconds`: how long a request waits for the phone before it is handed off (1 s: at once). */
export async function startGhosttyHandOff(terminalId: string, windowSeconds = 1): Promise<GhosttyHandOff> {
  const osascript = createFakeOsascript();
  const config = { osascriptBinary: osascript.binary, permissionTimeoutSeconds: windowSeconds, intervals: FAST_INTERVALS };
  const tab = await startFakeTab("ghostty");
  osascript.setTerminals([{ id: terminalId, tty: "/dev/ttys779", pid: tab.claudePid, cwd: "/ours" }]);
  const rig: GhosttyHandOff = {
    daemon: await startTestDaemon(config),
    osascript,
    tab,
    terminalId,
    setRegistry(status): void {
      rig.daemon.home.addRegistry({ fixture: "busy", sessionId: HOOK_SESSION_ID, pid: tab.claudePid, overrides: { status, messagingSocketPath: null } });
    },
    atComputer: () => atComputerIn(rig.daemon),
    async handOff(fixture, edit): Promise<HandedOffRequest> {
      const run = await runHook(buildHookCommand(hookSocket(rig.daemon), 20), payloadOf(fixture, edit));
      expect(run).toMatchObject({ code: 0, stdout: "" });
      await waitUntil(() => rig.atComputer().some((request) => request.typable !== undefined));
      return rig.atComputer()[0] as HandedOffRequest;
    },
    restart: async (): Promise<void> => { rig.daemon = await restartTestDaemon(rig.daemon, config); },
    async close(): Promise<void> {
      await rig.daemon.close();
      tab.dispose();
    },
  };
  await seedHookTranscript(rig.daemon, () => { rig.setRegistry("waiting"); });
  return rig;
}
