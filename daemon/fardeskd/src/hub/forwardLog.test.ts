// The hub's log line for a failed forward, and the error fields every such line carries (#231).
import { describe, expect, it } from "vitest";
import { errorFields } from "../core/errorFields.js";
import { FardeskError } from "../core/errors.js";
import type { Logger } from "../core/log.js";
import { watchForward } from "./forwardLog.js";

type Line = { msg: string; fields: Record<string, unknown> | undefined };

function recorder(): { log: Logger; lines: Line[] } {
  const lines: Line[] = [];
  const keep = (msg: string, fields?: Record<string, unknown>): void => { lines.push({ msg, fields }); };
  return { log: { info: keep, warn: keep, error: keep }, lines };
}

function watched(bytes: number | null): { lines: Line[]; watch: ReturnType<typeof watchForward> } {
  const { log, lines } = recorder();
  let clock = 1_000;
  const watch = watchForward(log, { peer: "Studio", method: "POST", path: "/v1/sessions/s/attachments", bytes, startedAt: 1_000 }, () => (clock += 250));
  return { lines, watch };
}

describe("watchForward", () => {
  it("says nothing about an answer below 500", () => {
    const { lines, watch } = watched(10);
    watch.answered(200);
    watch.answered(404);
    expect(lines).toEqual([]);
  });

  it("logs a 5xx answer of the other computer with the body size and the time", () => {
    const { lines, watch } = watched(2_654_000);
    watch.answered(500);
    expect(lines).toEqual([{ msg: "hub_forward_failed", fields: { peer: "Studio", method: "POST", path: "/v1/sessions/s/attachments", bytes: 2_654_000, ms: 250, status: 500, error: null, message: "Studio answered with status 500", code: null, cause: null } }]);
  });

  it("logs a thrown error with the status the hub answers for it", () => {
    const { lines, watch } = watched(null);
    watch.failed(new FardeskError("machine_offline", "Studio did not answer"));
    watch.failed(new Error("socket hang up", { cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }) }));
    expect(lines.map((line) => line.fields)).toEqual([
      { peer: "Studio", method: "POST", path: "/v1/sessions/s/attachments", bytes: null, ms: 250, status: 503, error: "FardeskError", message: "Studio did not answer", code: "machine_offline", cause: null },
      { peer: "Studio", method: "POST", path: "/v1/sessions/s/attachments", bytes: null, ms: 500, status: 500, error: "Error", message: "socket hang up", code: null, cause: "Error: ECONNRESET: read ECONNRESET" },
    ]);
  });
});

describe("errorFields", () => {
  it("reads a thrown value that is not an Error", () => {
    expect(errorFields("gone")).toEqual({ error: "string", message: "gone", code: null, cause: null });
  });

  it("names a cause that is a code or a plain value", () => {
    expect(errorFields(new Error("x", { cause: { code: "EPIPE" } })).cause).toBe("EPIPE");
    expect(errorFields(new Error("x", { cause: 42 })).cause).toBe("42");
  });

  it("cuts a long message", () => {
    expect(String(errorFields(new Error("y".repeat(1000))).message)).toHaveLength(300);
  });
});
