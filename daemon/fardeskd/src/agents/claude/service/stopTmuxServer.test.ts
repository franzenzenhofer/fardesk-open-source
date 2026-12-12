// #309: pane ids repeat between tmux servers. A chat whose registry names pane %0 runs on a server the daemon cannot
// find; the server the daemon reaches has a %0 of its own with another program. Stop must leave that pane alone and
// answer that the chat cannot be stopped. Real daemon, two real tmux servers on private sockets.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { startTestDaemon } from "../../../../test/support/daemon.js";
import type { TestDaemon } from "../../../../test/support/daemon.js";
import { makeTempDir, sleep, waitUntil } from "../../../../test/support/env.js";
import { createTmuxSandbox, endTmuxServer } from "../../../../test/support/terminals.js";
import type { TmuxSandbox } from "../../../../test/support/terminals.js";
import { SANDBOX_TMUX_PREFIX } from "../../../core/sandbox.js";

const SETTLE_MS = 300;

let reached: TmuxSandbox;
let hiddenSocket: string;
let daemon: TestDaemon;

beforeEach(async () => {
  reached = createTmuxSandbox();
  // Outside every folder the daemon scans for tmux sockets: the daemon cannot find this server.
  hiddenSocket = join(makeTempDir(), `${SANDBOX_TMUX_PREFIX}hidden`);
  daemon = await startTestDaemon({ tmuxBinary: reached.binary });
});

afterEach(async () => {
  await daemon.close();
  reached.dispose();
  endTmuxServer(hiddenSocket);
});

/** Starts the hidden server with one pane; resolves to its pane id and pane pid. */
function startHidden(): { pane: string; panePid: number } {
  const line = execFileSync("tmux", ["-S", hiddenSocket, "new-session", "-d", "-P", "-F", "#{pane_id} #{pane_pid}", "sh -c 'sleep 300; true'"], { encoding: "utf8" }).trim();
  const [pane = "", panePid = ""] = line.split(" ");
  return { pane, panePid: Number(panePid) };
}

it("does not press Escape in the other server's pane of the same id, and says the chat cannot be stopped", async () => {
  const other = reached.start("cat -v");
  const hidden = startHidden();
  expect(hidden.pane).toBe(other.pane);
  const { sessionId } = daemon.home.addTranscript({ fixture: "01-simple-session" });
  daemon.home.addRegistry({ fixture: "busy", sessionId, pid: hidden.panePid, overrides: { tmux: hidden.pane, messagingSocketPath: null } });
  await waitUntil(() => daemon.services.sessions().some((session) => session.id === sessionId));
  const stopped = await daemon.call("POST", `/v1/sessions/${sessionId}/stop`, {});
  await sleep(SETTLE_MS);
  const screen = execFileSync(reached.binary, ["capture-pane", "-p", "-t", other.pane], { encoding: "utf8" });
  expect(screen).not.toContain("^[");
  expect(stopped.status).toBe(501);
  expect(JSON.stringify(stopped.json)).toContain("its tmux server was not found");
});
