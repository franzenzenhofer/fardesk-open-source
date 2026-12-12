// The first prompt of a chat started through the daemon (with a prompt, or started empty and then sent its first
// message) is in the transcript from the moment the file is born. The phone shows the prompt as a pending bubble and
// waits for the row to arrive; the row must therefore be announced on the bus like every later row, not swallowed as
// "what the transcript already held when the tailer started". Only a restart's catch-up of older rows stays silent.
import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createClaudeHome } from "../../../../test/support/claudeHome.js";
import { closeAfterEach } from "../../../../test/support/closeAfterEach.js";
import { sleep } from "../../../../test/support/env.js";
import { LIVE_ID, quietStoreDeps } from "../../../../test/support/storeDeps.js";
import type { StreamEvent } from "../../../contract/schema.js";
import { createClaudeSessionSource } from "./claudeSource.js";

const closeLater = closeAfterEach();
const PROMPT = "Please look at the fake basket and tell me the price";
const SETTLE_MS = 100;
const OLD_ROW_TIME = "2026-11-25T10:00:00.000Z";

function promptLine(uuid: string, timestamp: string): string {
  return JSON.stringify({ isSidechain: false, cwd: "/work", type: "user", uuid, timestamp, message: { role: "user", content: PROMPT } });
}

const settle = async (ms = SETTLE_MS): Promise<void> => sleep(ms);

/** A Claude home, a session source over it (not refreshed yet) and every event its bus publishes. */
function watched(): { home: ReturnType<typeof createClaudeHome>; events: StreamEvent[]; start: () => ReturnType<typeof createClaudeSessionSource> } {
  const home = createClaudeHome();
  const deps = quietStoreDeps(home.dir);
  const events: StreamEvent[] = [];
  deps.bus.subscribe((event) => events.push(event));
  const start = (): ReturnType<typeof createClaudeSessionSource> => {
    const source = createClaudeSessionSource(deps, { changed: () => undefined });
    closeLater(() => { home.dispose(); source.close(); });
    return source;
  };
  return { home, events, start };
}

function writeTranscript(home: ReturnType<typeof createClaudeHome>, line: string): void {
  const { path } = home.addTranscript({ fixture: "01b-minimal-session", sessionId: LIVE_ID });
  writeFileSync(path, `${line}\n`);
}

const userTexts = (events: StreamEvent[]): string[] =>
  events.flatMap((event) => (event.type === "activity" && event.activity.kind === "user" ? [event.activity.text] : []));

describe("the first prompt of a chat started through the daemon, seen with its process in one poll", () => {
  it("is announced because it was written after the store started watching", async () => {
    const { home, events, start } = watched();
    const source = start();
    source.refresh(false);
    await settle(20);
    home.addRegistry({ fixture: "busy", sessionId: LIVE_ID });
    writeTranscript(home, promptLine("fresh-prompt-row", new Date().toISOString()));
    source.refresh(false);
    await settle();
    expect(userTexts(events)).toEqual([PROMPT]);
  });

  it("stays silent for a row older than the store (a restart's catch-up)", async () => {
    const { home, events, start } = watched();
    writeTranscript(home, promptLine("first-prompt-row", OLD_ROW_TIME));
    home.addRegistry({ fixture: "busy", sessionId: LIVE_ID });
    start().refresh(false);
    await settle();
    expect(events.filter((event) => event.type === "activity")).toEqual([]);
  });
});

describe("the first prompt of a chat that had no transcript yet", () => {
  it("is announced as an activity when the transcript file appears holding it", async () => {
    const { home, events, start } = watched();
    const source = start();
    home.addRegistry({ fixture: "busy", sessionId: LIVE_ID });
    source.refresh(false);
    expect(source.record?.(LIVE_ID)?.transcriptPath ?? null).toBeNull();
    writeTranscript(home, promptLine("first-prompt-row", OLD_ROW_TIME));
    source.refresh(false);
    await settle();
    expect(userTexts(events)).toEqual([PROMPT]);
  });
});
