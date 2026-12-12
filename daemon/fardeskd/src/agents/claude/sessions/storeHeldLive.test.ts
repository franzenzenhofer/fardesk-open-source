// A live process that is merely missing from one registry poll keeps its tailer and its status until it is confirmed gone.
import { rmSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sleep } from "../../../../test/support/env.js";
import { closeAfterEach } from "../../../../test/support/closeAfterEach.js";
import { createClaudeHome } from "../../../../test/support/claudeHome.js";
import { LIVE_ID, quietStoreDeps } from "../../../../test/support/storeDeps.js";
import type { SessionSource } from "../../types.js";
import { createClaudeSessionSource } from "./claudeSource.js";

const HALF_WRITTEN = '{"pid":';
const closeLater = closeAfterEach();

function rig(overrides: Parameters<typeof quietStoreDeps>[1] = {}): { source: SessionSource; transcript: string; registry: string; append: (line: object) => void } {
  const home = createClaudeHome();
  const { path: transcript } = home.addTranscript({ fixture: "01-simple-session", sessionId: LIVE_ID });
  const { path: registry } = home.addRegistry({ fixture: "busy", sessionId: LIVE_ID });
  const source = createClaudeSessionSource(quietStoreDeps(home.dir, overrides), { changed: () => undefined });
  closeLater(() => { home.dispose(); source.close(); });
  source.refresh(false);
  return { source, transcript, registry, append: (line: object): void => { home.appendLine(transcript, JSON.stringify(line)); } };
}

describe("a live process missing from one poll", () => {
  it("keeps its process, its tailer and its status, and is ended only once it is confirmed gone", () => {
    const { source, registry } = rig();
    expect(source.find(LIVE_ID)?.status).toBe("working");
    const linesBefore = source.lines?.(LIVE_ID);

    writeFileSync(registry, HALF_WRITTEN);
    source.refresh(false);
    expect(source.find(LIVE_ID)?.status).toBe("working");
    expect(source.record?.(LIVE_ID)?.process).not.toBeNull();
    expect(source.lines?.(LIVE_ID)).toBe(linesBefore);

    source.refresh(false);
    expect(source.find(LIVE_ID)?.status).toBe("ended");
    expect(source.record?.(LIVE_ID)?.process).toBeNull();
  });

  it("is ended at once when its registry file is deleted (Claude Code removes it when the session ends)", () => {
    const { source, registry } = rig();
    expect(source.find(LIVE_ID)?.status).toBe("working");
    rmSync(registry);
    source.refresh(false);
    expect(source.find(LIVE_ID)?.status).toBe("ended");
  });

  it("reports a tool result written while the registry file is unreadable", async () => {
    const finished: string[] = [];
    const { source, registry, append } = rig({ onToolFinished: (_id, call) => finished.push(call.id) });
    const before = source.lines?.(LIVE_ID).length ?? 0;

    writeFileSync(registry, HALF_WRITTEN);
    const common = { isSidechain: false, cwd: "/work" };
    const content = [{ type: "tool_use", id: "held-call", name: "Bash", input: { command: "ls" } }];
    append({ ...common, type: "assistant", uuid: "u-held-1", timestamp: "2026-11-25T10:00:00.000Z", message: { role: "assistant", id: "m1", model: "claude-test", content } });
    const output = [{ type: "tool_result", tool_use_id: "held-call", content: "ok" }];
    append({ ...common, type: "user", uuid: "u-held-2", timestamp: "2026-11-25T10:00:01.000Z", message: { role: "user", content: output } });
    source.refresh(false);
    await sleep(100);
    expect(source.lines?.(LIVE_ID).length).toBeGreaterThan(before);
    expect(finished).toEqual(["held-call"]);
  });
});
