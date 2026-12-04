import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ENDED_ID, LIVE_ID, quietStoreDeps, storeRig } from "../../test/support/storeDeps.js";
import { createSessionStore } from "./store.js";
import type { SessionStore } from "./store.js";

const { tracker, open } = storeRig();

const createdLines = (call: string, id: string, subject: string): string[] => [
  JSON.stringify({ type: "assistant", uuid: `a-${call}`, timestamp: "2026-01-01T10:00:01.000Z", cwd: "/work/project", message: { role: "assistant", id: `m-${call}`, model: "claude-test", content: [{ type: "tool_use", id: call, name: "TaskCreate", input: { subject } }] } }),
  JSON.stringify({ type: "user", uuid: `u-${call}`, timestamp: "2026-01-01T10:00:02.000Z", cwd: "/work/project", message: { role: "user", content: [{ type: "tool_result", tool_use_id: call, content: `Task #${id} created` }] }, toolUseResult: { task: { id, subject } } }),
];

function writeTaskFile(home: string, sessionId: string, id: string, status: string): void {
  const dir = join(home, "tasks", sessionId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${id}.json`), JSON.stringify({ id, subject: `From disk ${id}`, status, blocks: [], blockedBy: [] }));
}

const tasksOf = (store: SessionStore, id: string): unknown => store.list().find((session) => session.id === id)?.tasks;

describe("the tasklist of a session (#148)", () => {
  it("shows the transcript's tasks for an ended session and no tasks key for a chat without any", () => {
    const home = tracker.newHome();
    const withTasks = home.addTranscript({ fixture: "01-simple-session", sessionId: ENDED_ID });
    for (const raw of createdLines("c1", "1", "Write the parser")) home.appendLine(withTasks.path, raw);
    home.addTranscript({ fixture: "01-simple-session", sessionId: LIVE_ID });
    const store = createSessionStore(quietStoreDeps(home.dir));
    open.push(store);
    expect(tasksOf(store, ENDED_ID)).toEqual([{ id: "1", subject: "Write the parser", status: "pending" }]);
    expect(tasksOf(store, LIVE_ID)).toBeUndefined();
  });

  it("lets the task files on disk win over the transcript for a live session, and ignores them for an ended one", () => {
    const home = tracker.newHome();
    const live = home.addTranscript({ fixture: "01-simple-session", sessionId: LIVE_ID });
    home.addRegistry({ fixture: "idle", sessionId: LIVE_ID });
    for (const raw of createdLines("c1", "1", "From the transcript")) home.appendLine(live.path, raw);
    const ended = home.addTranscript({ fixture: "01-simple-session", sessionId: ENDED_ID });
    for (const raw of createdLines("c2", "1", "Ended transcript")) home.appendLine(ended.path, raw);
    writeTaskFile(home.dir, LIVE_ID, "1", "completed");
    writeTaskFile(home.dir, LIVE_ID, "2", "in_progress");
    writeTaskFile(home.dir, ENDED_ID, "1", "completed");
    const store = createSessionStore(quietStoreDeps(home.dir));
    open.push(store);
    expect(tasksOf(store, LIVE_ID)).toEqual([
      { id: "1", subject: "From disk 1", status: "completed" },
      { id: "2", subject: "From disk 2", status: "in_progress" },
    ]);
    expect(tasksOf(store, ENDED_ID)).toEqual([{ id: "1", subject: "Ended transcript", status: "pending" }]);
  });
});
