import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../../../test/support/env.js";
import { readTaskFiles } from "./taskFiles.js";

const SESSION = "4e431768-aaaa-4bbb-8ccc-123456789abc";

function homeWithTasks(files: Record<string, string>): string {
  const home = makeTempDir();
  const dir = join(home, "tasks", SESSION);
  mkdirSync(dir, { recursive: true });
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
  return home;
}

const task = (id: string, status: string, extra: Record<string, unknown> = {}): string => JSON.stringify({ id, subject: `Task ${id}`, description: "d", status, blocks: [], blockedBy: [], ...extra });

describe("readTaskFiles", () => {
  it("reads the numbered task files in id order and ignores lock and watermark files", () => {
    const home = homeWithTasks({ "10.json": task("10", "pending"), "2.json": task("2", "in_progress", { activeForm: "Doing 2" }), "1.json": task("1", "completed"), ".lock": "", ".highwatermark": "11" });
    expect(readTaskFiles(home, SESSION)).toEqual([
      { id: "1", subject: "Task 1", status: "completed" },
      { id: "2", subject: "Task 2", status: "in_progress", activeForm: "Doing 2" },
      { id: "10", subject: "Task 10", status: "pending" },
    ]);
  });

  it("skips a file that is half written or not a task", () => {
    const home = homeWithTasks({ "1.json": '{"id":"1","subj', "2.json": task("2", "pending"), "3.json": JSON.stringify({ id: "3" }) });
    expect(readTaskFiles(home, SESSION)).toEqual([{ id: "2", subject: "Task 2", status: "pending" }]);
  });

  it("is null without a task folder, with an empty one, or with only unreadable files", () => {
    expect(readTaskFiles(makeTempDir(), SESSION)).toBeNull();
    expect(readTaskFiles(homeWithTasks({}), SESSION)).toBeNull();
    expect(readTaskFiles(homeWithTasks({ "1.json": "{" }), SESSION)).toBeNull();
  });

  it("refuses a session id that could leave the tasks folder", () => {
    const home = homeWithTasks({ "1.json": task("1", "pending") });
    expect(readTaskFiles(home, "../tasks/" + SESSION)).toBeNull();
    expect(readTaskFiles(home, "")).toBeNull();
  });

  it("fails loudly on a problem that is not 'nothing there yet'", () => {
    const home = makeTempDir();
    mkdirSync(join(home, "tasks"));
    writeFileSync(join(home, "tasks", SESSION), "a file where the folder should be");
    expect(() => readTaskFiles(home, SESSION)).toThrow();
    const odd = homeWithTasks({});
    mkdirSync(join(odd, "tasks", SESSION, "1.json"));
    expect(() => readTaskFiles(odd, SESSION)).toThrow();
  });
});
