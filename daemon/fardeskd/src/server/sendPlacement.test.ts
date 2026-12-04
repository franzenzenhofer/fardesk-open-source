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

beforeEach(async () => {
  commands = [];
  sandbox = createTmuxSandbox();
  inbox = await startInbox(true, null);
  const run = async (command: string, args: string[]): Promise<string> => {
    commands.push(command);
    return runCommand(command, args);
  };
  // The poll never fires: the only typable refresh is the one the SessionStart hook asks for.
  daemon = await startTestDaemon({ tmuxBinary: sandbox.binary, intervals: { typablePollMs: NO_POLL_MS } }, { run });
});

afterEach(async () => {
  await daemon.close();
  await inbox.close();
  sandbox.dispose();
});

const psCalls = (): number => commands.filter((command) => command === "ps").length;

async function seedPane(): Promise<{ session: Seeded; typed: string }> {
  const typed = join(daemon.config.stateDir, "typed.txt");
  const { panePid } = sandbox.start(`sh -c 'while IFS= read -r line; do printf "%s\\n" "$line" >> ${typed}; done; true'`);
  return { session: await seedSession(daemon, inbox, {}, panePid), typed };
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
    const { session, typed } = await seedPane();
    await fireHook(daemon, "SessionStart.json");
    await waitUntil(() => daemon.services.sessions().find((entry) => entry.id === session.id)?.replyMode === "composer");
    const before = psCalls();
    expect(await sendAndConfirm(session, typed)).toBe(200);
    expect(inbox.received).toEqual([]);
    expect(psCalls()).toBe(before);
  });

  it("looks the terminal up itself when the watch has not found it yet", async () => {
    const { session, typed } = await seedPane();
    const before = psCalls();
    expect(await sendAndConfirm(session, typed)).toBe(200);
    expect(psCalls()).toBeGreaterThan(before);
  });
});
