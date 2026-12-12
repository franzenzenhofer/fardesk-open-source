// A Ghostty typing that ran out of time while its osascript still runs (DCB-2): the osascript may type the text yet,
// once the consent dialog is answered, so the inbox must not deliver it a second time. Real daemon, a fake
// `ghostty -> zsh -> claude` tab, a real inbox socket and a stand-in osascript whose type script finishes late.
import { afterEach, beforeEach, expect, it } from "vitest";
import { expectApiError } from "../../../../test/support/apiAssert.js";
import { startTestDaemon } from "../../../../test/support/daemon.js";
import type { TestDaemon } from "../../../../test/support/daemon.js";
import { waitUntil } from "../../../../test/support/env.js";
import { createFakeOsascript } from "../../../../test/support/fakeOsascript.js";
import type { FakeOsascript } from "../../../../test/support/fakeOsascript.js";
import { startInbox } from "../../../../test/support/inboxServer.js";
import type { InboxServer } from "../../../../test/support/inboxServer.js";
import { slowTypingOsascript } from "../../../../test/support/slowOsascript.js";
import { FAST_INTERVALS, seedSession } from "../../../../test/support/terminalRig.js";
import { startFakeTab } from "../../../../test/support/terminals.js";
import type { FakeTab } from "../../../../test/support/terminals.js";

const TERMINAL_ID = "7C1F0E2A-4444-4000-8000-0000000000EE";
// Longer than the daemon's 15 s Ghostty deadline: the call gives up first, the typing happens afterwards.
const TYPE_DELAY_SECONDS = 17;

let daemon: TestDaemon;
let osascript: FakeOsascript;
let inbox: InboxServer;
let tab: FakeTab;

beforeEach(async () => {
  osascript = createFakeOsascript();
  inbox = await startInbox(true, null);
  daemon = await startTestDaemon({ osascriptBinary: slowTypingOsascript(osascript.binary, TYPE_DELAY_SECONDS), intervals: FAST_INTERVALS });
  tab = await startFakeTab("ghostty");
  osascript.setTerminals([{ id: TERMINAL_ID, tty: "/dev/ttys780", pid: tab.claudePid, cwd: "/ours" }]);
});

afterEach(async () => {
  await daemon.close();
  await inbox.close();
  tab.dispose();
});

it("does not post to the inbox while the timed-out Ghostty typing may still happen", async () => {
  const { id } = await seedSession(daemon, inbox, {}, tab.claudePid);
  await waitUntil(() => daemon.services.sessions().find((session) => session.id === id)?.replyMode === "composer");
  const message = await expectApiError(daemon, "POST", `/v1/sessions/${id}/message`, 501, "unsupported", { text: "only once" });
  expect(message).toContain("click Allow");
  await waitUntil(() => osascript.typed().length === 1, 10_000);
  expect(osascript.typed()).toEqual([["only once", TERMINAL_ID]]);
  expect(inbox.received).toEqual([]);
});
