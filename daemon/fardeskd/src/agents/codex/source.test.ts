// The Codex session source on its own, without the store.
import { describe, expect, it } from "vitest";
import { codexLine, createCodexHome } from "../../../test/support/codexHome.js";
import { quietStoreDeps } from "../../../test/support/storeDeps.js";
import { createCodexSessionSource } from "./source.js";

const CODEX_ID = "019e0000-0000-7000-8000-000000000001";
const ROLLOUT = [codexLine.meta(CODEX_ID, "/work/codex-project", "2026-11-24T09:59:01.000Z"), codexLine.item({ type: "UserMessage", content: [{ text: "go" }] }, "2026-11-24T09:59:03.000Z")];

function rig(): NonNullable<ReturnType<typeof createCodexSessionSource>> {
  const codex = createCodexHome();
  codex.addThread({ id: CODEX_ID, rollout: ROLLOUT, cwd: "/work/codex-project", updatedAtMs: Date.now() - 3_600_000 });
  const source = createCodexSessionSource(quietStoreDeps("/no/such/home", { codexHomes: [{ path: codex.dir, name: "codex-test" }] }));
  if (source === null) throw new Error("the source must exist with a home");
  source.refresh(true);
  return source;
}

describe("the Codex session source", () => {
  it("is absent without Codex homes", () => {
    expect(createCodexSessionSource(quietStoreDeps("/no/such/home"))).toBeNull();
  });

  it("lists, finds, reads and records a chat, and knows nothing of an unknown id", () => {
    const source = rig();
    expect(source.list().map((facts) => facts.id)).toEqual([CODEX_ID]);
    expect(source.find(CODEX_ID)).toMatchObject({ id: CODEX_ID, home: "codex-test" });
    expect(source.find(CODEX_ID)).not.toHaveProperty("agent");
    expect(source.activities(CODEX_ID).map((row) => row.kind)).toEqual(["user"]);
    expect(source.record?.(CODEX_ID)?.transcriptPath).toContain(CODEX_ID);
    expect(source.present?.()).toEqual([CODEX_ID]);
    expect(source.unreadable()).toBe(0);
    expect(source.find("nope")).toBeUndefined();
    expect(source.activities("nope")).toEqual([]);
    expect(source.record?.("nope")).toBeUndefined();
    expect(() => { source.recompute?.(CODEX_ID); source.recompute?.("nope"); source.close(); }).not.toThrow();
  });

  it("announces the rows written while a chat slept when it wakes up again, and not what it held before", () => {
    const codex = createCodexHome();
    const startMs = Date.now();
    codex.addThread({ id: CODEX_ID, rollout: ROLLOUT, cwd: "/work/codex-project", updatedAtMs: startMs });
    const clock = { now: startMs + 1000 };
    const deps = quietStoreDeps("/no/such/home", { codexHomes: [{ path: codex.dir, name: "codex-test" }], now: () => clock.now });
    const told: string[] = [];
    deps.bus.subscribe((event) => { if (event.type === "activity" && event.activity.kind === "assistant") told.push(event.activity.text); });
    const source = createCodexSessionSource(deps);
    if (source === null) throw new Error("the source must exist with a home");
    source.refresh(true);
    clock.now = startMs + 3_600_000;
    source.refresh(true);
    codex.append(CODEX_ID, [codexLine.item({ type: "AgentMessage", content: [{ text: "written while asleep" }] }, "2026-11-24T09:59:05.000Z")]);
    codex.lock(CODEX_ID);
    source.refresh(true);
    expect(told).toEqual(["written while asleep"]);
    source.refresh(true);
    expect(told).toEqual(["written while asleep"]);
  });
});
