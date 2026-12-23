import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { waitUntil } from "../../test/support/env.js";
import { fireHook } from "../../test/support/hookSession.js";
import { startInbox } from "../../test/support/inboxServer.js";
import type { InboxServer } from "../../test/support/inboxServer.js";
import { appendUserLine, seedSession } from "../../test/support/terminalRig.js";
import type { Seeded } from "../../test/support/terminalRig.js";
import { createTmuxSandbox } from "../../test/support/terminals.js";
import type { TmuxSandbox } from "../../test/support/terminals.js";
import { runCommand } from "../config/bind.js";

const NO_POLL_MS = 600_000;
const TEXT = "hello pane";

let sandbox: TmuxSandbox;
let inbox: InboxServer;
let daemon: TestDaemon;
let commands: string[];
/** While set, every Enter tmux is asked to press fails (a busy tmux server). */
let enterFails: boolean;
/** Commands still running. */
let running: number;

beforeEach(async () => {
  commands = [];
  enterFails = false;
  running = 0;
  sandbox = createTmuxSandbox();
  inbox = await startInbox(true, null);
  const run = async (command: string, args: string[]): Promise<string> => {
    commands.push([command, ...args].join(" "));
    if (enterFails && args.at(-1) === "Enter") throw new Error("server busy");
    running += 1;
    try {
      return await runCommand(command, args);
    } finally {
      running -= 1;
    }
  };
  // The poll never fires: the only typable refresh is the one the SessionStart hook asks for.
  daemon = await startTestDaemon({ tmuxBinary: sandbox.binary, intervals: { typablePollMs: NO_POLL_MS } }, { run });
});

afterEach(async () => {
  await daemon.close();
  await inbox.close();
  sandbox.dispose();
});

/** A scan of the whole process table (core/processTree.ts). The search for Claude homes calls `ps` too, with other arguments, at any moment. */
const isScan = (command: string): boolean => command.startsWith("ps -A ");
const tableScans = (): number => commands.filter(isScan).length;
/** A look of the typable watch scans the table, probes the tmux sockets (no command runs meanwhile) and lists their panes. */
const hasListedSinceScan = (): boolean => commands.findLastIndex((command) => command.includes(" list-panes ")) > commands.findLastIndex(isScan);

async function seedPane(): Promise<{ session: Seeded; typed: string; pane: string }> {
  const typed = join(daemon.config.stateDir, "typed.txt");
  const { pane, panePid } = sandbox.start(`sh -c 'while IFS= read -r line; do printf "%s\\n" "$line" >> ${typed}; done; true'`);
  return { session: await seedSession(daemon, inbox, {}, panePid), typed, pane };
}

/** The pane the typable watch remembered for the session, found through the SessionStart hook. */
async function rememberedPane(): Promise<{ session: Seeded; typed: string; pane: string }> {
  const seeded = await seedPane();
  const before = tableScans();
  await fireHook(daemon, "SessionStart.json");
  await waitUntil(() => daemon.services.sessions().find((entry) => entry.id === seeded.session.id)?.replyMode === "composer");
  // The inbox alone makes the chat a composer, and the daemon's first look may still run: the hook's own look has to end.
  await waitUntil(() => tableScans() > before && hasListedSinceScan() && running === 0);
  return seeded;
}

// Sends TEXT and, once the pane has it, writes it to the transcript like Claude Code does.
async function sendAndConfirm(session: Seeded, typed: string): Promise<number> {
  const delivery = daemon.call("POST", `/v1/sessions/${session.id}/message`, { text: TEXT });
  await waitUntil(() => readFileSync(typed, { encoding: "utf8", flag: "a+" }).includes(TEXT));
  appendUserLine(session.transcript, TEXT);
  return (await delivery).status;
}

describe("a message to a session in a tmux pane", () => {
  it("types into the pane the typable watch remembered, without scanning the process table again", async () => {
    const { session, typed } = await rememberedPane();
    const before = tableScans();
    expect(await sendAndConfirm(session, typed)).toBe(200);
    expect(inbox.received).toEqual([]);
    expect(tableScans()).toBe(before);
  });

  it("does not type the text again when Enter fails in the remembered pane, and says so (#308)", async () => {
    const { session, pane } = await rememberedPane();
    enterFails = true;
    const response = await daemon.call("POST", `/v1/sessions/${session.id}/message`, { text: TEXT });
    expect(response.status).toBe(501);
    expect(JSON.stringify(response.json)).toContain("Enter could not be pressed");
    const screen = await runCommand(sandbox.binary, ["capture-pane", "-p", "-t", pane]);    expect(screen.split(TEXT)).toHaveLength(2);
    expect(inbox.received).toEqual([]);
  });

  it("looks the terminal up itself when the watch has not found it yet", async () => {
    const { session, typed } = await seedPane();
    const before = tableScans();
    expect(await sendAndConfirm(session, typed)).toBe(200);
    expect(tableScans()).toBeGreaterThan(before);
  });
});
