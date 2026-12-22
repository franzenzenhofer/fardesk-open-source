import { describe, expect, it } from "vitest";
import { createLogger } from "../../../core/log.js";
import { mayBypass } from "./mayBypass.js";

const answer = async (command: string | Error, pid: number | null = 7): Promise<{ may: boolean; logs: string[] }> => {
  const logs: string[] = [];
  const log = createLogger((line) => logs.push(line), () => new Date());
  const run = async (): Promise<string> => (command instanceof Error ? Promise.reject(command) : Promise.resolve(command));
  return { may: await mayBypass({ pidOf: () => pid, run, log }, "s1"), logs };
};

describe("mayBypass", () => {
  it.each(["claude --dangerously-skip-permissions", "claude --allow-dangerously-skip-permissions --permission-mode plan", "claude --permission-mode bypassPermissions", "claude --permission-mode=bypassPermissions -c"])(
    "is true for a session started with %s", async (command) => { expect((await answer(command)).may).toBe(true); });

  it.each(["claude", "claude --permission-mode plan", "claude --dangerously-skip-permissions-not"])("is false for %s", async (command) => {
    expect((await answer(command)).may).toBe(false);
  });

  it("is false without a known process, and says so when the process cannot be read", async () => {
    expect((await answer("claude --dangerously-skip-permissions", null)).may).toBe(false);
    const failed = await answer(new Error("ps failed"));
    expect(failed.may).toBe(false);
    expect(failed.logs.join()).toContain("may_bypass_unknown");
  });
});
