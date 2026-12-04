// Writing and reading failure records as the server does (feature "failure-records", #218).
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { FardeskError } from "../core/errors.js";
import { createLogger, recentLogLines, RECENT_LINES } from "../core/log.js";
import type { FailedRequest } from "./build.js";
import { createFailureServices, versionsOf } from "./service.js";

const machine = (): { version: string; agents: { id: string; displayName: string; capabilities: string[]; version: string | null; homes: string[] }[] } => ({
  version: "4.23.0",
  agents: [{ id: "claude", displayName: "Claude Code", capabilities: [], version: "2.1.0", homes: [] }, { id: "pi", displayName: "Pi", capabilities: [], version: null, homes: [] }],
});

const failed: FailedRequest = { method: "POST", path: "/v1/sessions/new", status: 409, code: "conflict", message: "no", error: new FardeskError("conflict", "no"), body: { agent: "pi" }, secrets: [], authenticated: true };

function services(stateDir: string): { lines: string[]; failures: ReturnType<typeof createFailureServices> } {
  const lines: string[] = [];
  const log = createLogger((line) => lines.push(line), () => new Date("2026-12-01T08:00:00.000Z"));
  return { lines, failures: createFailureServices({ stateDir, machine, log, now: () => new Date("2026-12-01T08:00:00.000Z") }) };
}

describe("failure records of this computer", () => {
  it("writes a record with the versions and the log lines before it, and reads it back by id", () => {
    const { lines, failures } = services(makeTempDir("fd-failures-"));
    const log = createLogger(() => undefined, () => new Date());
    log.info("just_before", { step: 1 });
    const id = failures.recordFailure(failed);
    expect(id).toMatch(/^f-[0-9a-f]{16}$/);
    const record = failures.failure(id ?? "");
    expect(record).toMatchObject({ id, route: "POST /v1/sessions/new", code: "conflict", choices: { agent: "pi" }, versions: { daemon: "4.23.0", agents: { claude: "2.1.0", pi: null } }, repeats: 0 });
    expect(record.log.at(-1)).toContain("just_before");
    expect(record.log.some((line) => line.includes("failure_recorded"))).toBe(false);
    expect(lines.some((line) => line.includes("failure_recorded") && line.includes(id ?? "?"))).toBe(true);
  });

  it("writes nothing for a failure that gets no record, and refuses an unknown id", () => {
    const { failures } = services(makeTempDir("fd-failures-"));
    expect(failures.recordFailure({ ...failed, method: "GET", code: "not_found" })).toBeNull();
    expect(() => failures.failure("f-0123456789abcdef")).toThrow(FardeskError);
  });

  it("answers without an id when the record cannot be written, and says so in the log", () => {
    const blocked = join(makeTempDir("fd-failures-"), "file");
    writeFileSync(blocked, "not a folder");
    const { lines, failures } = services(blocked);
    expect(failures.recordFailure(failed)).toBeNull();
    expect(lines.some((line) => line.includes("failure_record_failed"))).toBe(true);
  });

  it("still names Node and the system when the machine cannot say its versions", () => {
    expect(versionsOf(() => { throw new Error("broken"); })).toEqual({ daemon: "unknown", node: process.version, platform: `${process.platform} ${process.arch}`, agents: {} });
    expect(versionsOf(() => ({ version: "4.23.0" }))).toMatchObject({ daemon: "4.23.0", agents: {} });
  });

  it("keeps the newest log lines of every logger of the process, oldest first", () => {
    const first = createLogger(() => undefined, () => new Date());
    const second = createLogger(() => undefined, () => new Date());
    for (let index = 0; index < RECENT_LINES + 5; index += 1) (index % 2 === 0 ? first : second).info(`line_${index}`);
    const kept = recentLogLines();
    expect(kept).toHaveLength(RECENT_LINES);
    expect(kept[0]).toContain('"line_5"');
    expect(kept.at(-1)).toContain(`"line_${RECENT_LINES + 4}"`);
  });
});
