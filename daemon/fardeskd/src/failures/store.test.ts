// The failure records file (feature "failure-records", #218): the newest 50, owner only, repeats counted, an unknown id refused.
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { z } from "zod";
import { FAILURES_FILE, MAX_FAILURES, failureFileSchema, failureRecordSchema } from "./record.js";
import type { FailureDraft } from "./record.js";
import { REPEAT_WINDOW_MS, createFailureStore, newFailureId } from "./store.js";

const OWNER_ONLY = 0o600;
const PERMISSION_BITS = 0o777;

function draft(message: string): FailureDraft {
  return {
    route: "POST /v1/sessions/new",
    status: 409,
    code: "conflict",
    message,
    error: { name: "FardeskError", message, code: "conflict", cause: null },
    choices: { agent: "pi" },
    versions: { daemon: "4.23.0", node: "v24.0.0", platform: "darwin arm64", agents: {} },
    log: [],
  };
}

function rig(): { path: string; warnings: string[]; clock: { ms: number }; store: ReturnType<typeof createFailureStore> } {
  const path = join(makeTempDir("fd-failures-"), "state", FAILURES_FILE);
  const warnings: string[] = [];
  const clock = { ms: Date.parse("2026-12-01T08:00:00.000Z") };
  let counter = 0;
  const newId = (): string => {
    counter += 1;
    return `f-${counter.toString(16).padStart(16, "0")}`;
  };
  const store = createFailureStore({ path, now: () => new Date(clock.ms), log: { warn: (msg) => { warnings.push(msg); } }, newId });
  return { path, warnings, clock, store };
}

describe("the failure records file", () => {
  it("keeps the newest 50, readable by the owner only, and refuses an id it no longer keeps", () => {
    const { path, clock, store } = rig();
    const ids: string[] = [];
    for (let index = 0; index < MAX_FAILURES + 10; index += 1) {
      clock.ms += 1000;
      ids.push(store.add(draft(`failure ${index}`)));
    }
    expect(statSync(path).mode & PERMISSION_BITS).toBe(OWNER_ONLY);
    const kept = (JSON.parse(readFileSync(path, "utf8")) as { records: { id: string }[] }).records.map((record) => record.id);
    expect(kept).toEqual(ids.slice(-MAX_FAILURES));
    expect(store.get(ids.at(-1) ?? "").message).toBe(`failure ${MAX_FAILURES + 9}`);
    expect(() => store.get(ids[0] ?? "")).toThrow(/no failure record f-0+1 on this computer: it keeps the newest 50/);
  });

  it("counts the same failure within a minute as a repeat of its record", () => {
    const { clock, store } = rig();
    const first = store.add(draft("same"));
    clock.ms += 5000;
    expect(store.add(draft("same"))).toBe(first);
    expect(store.get(first)).toMatchObject({ repeats: 1, at: "2026-12-01T08:00:00.000Z", lastAt: "2026-12-01T08:00:05.000Z" });
    clock.ms += REPEAT_WINDOW_MS + 1;
    expect(store.add(draft("same"))).not.toBe(first);
    expect(store.add(draft("other"))).not.toBe(first);
  });

  it("starts again over a broken file and says so in the log", () => {
    const { path, warnings, store } = rig();
    store.add(draft("before"));
    writeFileSync(path, "{ not json");
    expect(() => store.get("f-1")).toThrow(/corrupt/);
    const id = store.add(draft("after"));
    expect(store.get(id).message).toBe("after");
    expect(warnings).toEqual(["failure_records_reset"]);
  });

  it("notes the issue a record was reported in, keeps it through repeats, and refuses an id it does not keep", () => {
    const { store } = rig();
    const first = store.add(draft("reported"));
    const other = store.add(draft("other"));
    expect(store.get(first).issue).toBeUndefined();
    store.noteIssue(first, "https://github.com/example-owner/example-repo/issues/7");
    expect(store.get(first).issue).toBe("https://github.com/example-owner/example-repo/issues/7");
    expect(store.get(other).issue).toBeUndefined();
    expect(store.add(draft("other"))).toBe(other);
    expect(store.get(first).issue).toBe("https://github.com/example-owner/example-repo/issues/7");
    expect(() => { store.noteIssue("f-0123456789abcdef", "https://github.com/example-owner/example-repo/issues/7"); }).toThrow(/no failure record f-0123456789abcdef/);
  });

  it("stores the issue as an optional field: a record without it reads, and a reader of the older shape ignores it", () => {
    const { path, store } = rig();
    const id = store.add(draft("reported"));
    store.noteIssue(id, "https://github.com/example-owner/example-repo/issues/7");
    const file: unknown = JSON.parse(readFileSync(path, "utf8"));
    const olderShape = z.object({ records: z.array(failureRecordSchema.omit({ issue: true })) });
    expect(olderShape.parse(file).records[0]).not.toHaveProperty("issue");
    expect(failureFileSchema.parse(file).records[0]?.issue).toBe("https://github.com/example-owner/example-repo/issues/7");
  });

  it("refuses any id on a computer without records, and draws ids that are hard to guess", () => {
    const { store } = rig();
    expect(() => store.get("f-0123456789abcdef")).toThrow(/no failure record/);
    expect(() => store.get("x".repeat(200))).toThrow(new RegExp(`no failure record ${"x".repeat(40)} on`));
    expect(newFailureId()).toMatch(/^f-[0-9a-f]{16}$/);
    expect(newFailureId()).not.toBe(newFailureId());
  });
});
