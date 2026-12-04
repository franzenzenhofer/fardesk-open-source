// Stop on a chat that runs in a Ghostty tab (L7): Escape goes to that terminal through Ghostty's AppleScript. Real
// daemon, a fake `ghostty -> zsh -> claude` process tree and a stand-in osascript, as in the hand-off test.
import { afterEach, beforeEach, expect, it } from "vitest";
import { startTestDaemon } from "../../../../test/support/daemon.js";
import type { TestDaemon } from "../../../../test/support/daemon.js";
import { waitUntil } from "../../../../test/support/env.js";
import { createFakeOsascript } from "../../../../test/support/fakeOsascript.js";
import type { FakeOsascript } from "../../../../test/support/fakeOsascript.js";
import { HOOK_SESSION_ID, seedHookTranscript } from "../../../../test/support/hookSession.js";
import { FAST_INTERVALS } from "../../../../test/support/terminalRig.js";
import { startFakeTab } from "../../../../test/support/terminals.js";
import type { FakeTab } from "../../../../test/support/terminals.js";

const TERMINAL_ID = "7C1F0E2A-3333-4000-8000-0000000000DD";

let daemon: TestDaemon;
let osascript: FakeOsascript;
let tab: FakeTab;

beforeEach(async () => {
  osascript = createFakeOsascript();
  daemon = await startTestDaemon({ osascriptBinary: osascript.binary, intervals: FAST_INTERVALS });
  tab = await startFakeTab("ghostty");
  osascript.setTerminals([{ id: TERMINAL_ID, tty: "/dev/ttys779", pid: tab.claudePid, cwd: "/ours" }]);
  await seedHookTranscript(daemon, () => {
    daemon.home.addRegistry({ fixture: "busy", sessionId: HOOK_SESSION_ID, pid: tab.claudePid, overrides: { messagingSocketPath: null } });
  });
});

afterEach(async () => {
  await daemon.close();
  tab.dispose();
});

it("presses Escape in the Ghostty terminal of the chat", async () => {
  const stopped = await daemon.call("POST", `/v1/sessions/${HOOK_SESSION_ID}/stop`, {});
  expect(stopped.status).toBe(200);
  await waitUntil(() => osascript.escaped().length === 1);
  expect(osascript.escaped()).toEqual([TERMINAL_ID]);
});
