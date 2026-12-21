// The osascript channel and the macOS consent dialog (#157): the first AppleScript call to Ghostty raises
// '"node" wants access to control "Ghostty"' and waits until someone clicks. A scripted `run` stands in for osascript
// here, so each test decides when (and how) that dialog is answered.
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir, waitUntil } from "../../../../test/support/env.js";
import { createLogger } from "../../../core/log.js";
import { CONSENT_DIALOG, consentHint, createGhostty } from "./ghostty.js";
import type { Ghostty } from "./ghostty.js";

type Call = { args: string[]; answer(out: string): void; fail(message: string): void };

function rig(timeoutMs = 50, cacheMs = 0): { ghostty: Ghostty; calls: Call[]; inFlight: () => number; clock: { now: number } } {
  const calls: Call[] = [];
  let open = 0;
  const clock = { now: 1_000_000 };
  const run = async (_command: string, args: string[]): Promise<string> => {
    open += 1;
    try {
      return await new Promise<string>((resolve, reject) => {
        calls.push({ args, answer: resolve, fail: (message) => { reject(new Error(message)); } });
      });
    } finally {
      open -= 1;
    }
  };
  const dir = makeTempDir("fd-consent-");
  const ghostty = createGhostty({
    stateDir: dir, osascriptBinary: join(dir, "osascript"), run, log: createLogger(() => undefined, () => new Date()),
    cacheMs, timeoutMs, now: () => clock.now, machineName: "Studio", pendingBackoffMs: 60_000,
  });
  return { ghostty, calls, inFlight: () => open, clock };
}

const NO_TERMINALS = "";

describe("the consent dialog of macOS (#157)", () => {
  it("names the exact dialog and where to allow it ahead", () => {
    expect(CONSENT_DIALOG).toBe('"node" wants access to control "Ghostty"');
    expect(consentHint("Studio")).toBe(`macOS asks ${CONSENT_DIALOG}: click Allow on Studio, or allow it ahead in System Settings > Privacy & Security > Automation > node > Ghostty`);
  });

  it("a call left waiting at the dialog makes the status pending and starts no second osascript behind it", async () => {
    const { ghostty, calls, inFlight } = rig();
    await expect(ghostty.find(new Map(), 1)).rejects.toThrow(`Ghostty control is not allowed on Studio yet: macOS asks ${CONSENT_DIALOG}`);
    expect(ghostty.status()).toBe("pending");
    expect(calls).toHaveLength(1);
    // While the first osascript still hangs, a type and a find answer at once with the dialog's words, and none starts.
    const typed = ghostty.type("t1", "hello");
    calls[0]?.fail("osascript did not answer within 20 s");
    await expect(typed).rejects.toThrow("click Allow on Studio");
    await expect(ghostty.find(new Map(), 1)).rejects.toThrow("click Allow on Studio");
    expect(calls).toHaveLength(1);
    expect(inFlight()).toBe(0);
    expect(ghostty.status()).toBe("pending");
  });

  it("a probe still asks, and a click on Allow turns the status to ok", async () => {
    const { ghostty, calls } = rig();
    await expect(ghostty.find(new Map(), 1)).rejects.toThrow("click Allow");
    calls[0]?.answer(NO_TERMINALS);
    await waitUntil(() => ghostty.status() === "ok");
    const probing = ghostty.probe();
    await waitUntil(() => calls.length === 2);
    calls[1]?.answer(NO_TERMINALS);
    await expect(probing).resolves.toBe("ok");
  });

  it("Don't Allow turns the status to denied, also after the caller gave up", async () => {
    const { ghostty, calls } = rig();
    await expect(ghostty.find(new Map(), 1)).rejects.toThrow("click Allow");
    calls[0]?.fail("execution error: Not authorized to send Apple events to Ghostty. (-1743)");
    await waitUntil(() => ghostty.status() === "denied");
  });

  it("after the back-off one call asks again; meanwhile a probe runs at once", async () => {
    const { ghostty, calls, clock } = rig();
    await expect(ghostty.find(new Map(), 1)).rejects.toThrow("click Allow");
    calls[0]?.fail("osascript did not answer within 20 s");
    const probing = ghostty.probe();
    await waitUntil(() => calls.length === 2);
    calls[1]?.fail("osascript did not answer within 20 s");
    await expect(probing).resolves.toBe("pending");
    clock.now += 61_000;
    const asking = ghostty.find(new Map(), 1);
    await waitUntil(() => calls.length === 3);
    calls[2]?.answer(NO_TERMINALS);
    await expect(asking).resolves.toBeNull();
    expect(ghostty.status()).toBe("ok");
  });

  it("an osascript that keeps hanging at the dialog never hangs the calls behind it, also after the back-off (#450)", async () => {
    const { ghostty, calls, inFlight, clock } = rig();
    await expect(ghostty.find(new Map(), 1)).rejects.toThrow("click Allow on Studio");
    // calls[0] never ends here: the dialog stays open, as on the owner's laptop for minutes.
    await expect(ghostty.type("t1", "hello")).rejects.toThrow("click Allow on Studio");
    await expect(ghostty.find(new Map(), 1)).rejects.toThrow("click Allow on Studio");
    // After the back-off, a call and a probe wait at most one deadline for the slot, then answer with the dialog's words.
    clock.now += 61_000;
    await expect(ghostty.find(new Map(), 1)).rejects.toThrow("click Allow on Studio");
    await expect(ghostty.probe()).resolves.toBe("pending");
    expect(calls).toHaveLength(1);
    expect(inFlight()).toBe(1);
    // The owner clicks Allow: the hanging osascript ends, the status turns ok and the next call runs again.
    calls[0]?.answer(NO_TERMINALS);
    await waitUntil(() => ghostty.status() === "ok");
    const asking = ghostty.find(new Map(), 1);
    await waitUntil(() => calls.length === 2);
    calls[1]?.answer(NO_TERMINALS);
    await expect(asking).resolves.toBeNull();
    expect(inFlight()).toBe(0);
  });

  it("runs one osascript at a time: the next starts only when the previous process ended", async () => {
    const { ghostty, calls, inFlight } = rig(10_000);
    const first = ghostty.type("t1", "one");
    const second = ghostty.type("t1", "two");
    await waitUntil(() => calls.length === 1);
    expect(inFlight()).toBe(1);
    calls[0]?.answer("");
    await first;
    await waitUntil(() => calls.length === 2);
    expect(inFlight()).toBe(1);
    calls[1]?.answer("");
    await second;
    expect(calls.map((call) => call.args.at(-2))).toEqual(["one", "two"]);
  });
});

describe("the terminal listing cache", () => {
  it("does not keep a listing that began before a close (DCB-18)", async () => {
    const { ghostty, calls } = rig(10_000, 60_000);
    const finding = ghostty.find(new Map(), 1);
    await waitUntil(() => calls.length === 1);
    const closing = ghostty.close("t1");
    calls[0]?.answer("t1\t/dev/ttys1\t1\t/x\n");
    await finding;
    await waitUntil(() => calls.length === 2);
    calls[1]?.answer("");
    await closing;
    // The listing above still showed t1: the next find must ask Ghostty again instead of reusing it.
    const again = ghostty.find(new Map(), 1);
    await waitUntil(() => calls.length === 3, 2_000);
    calls[2]?.answer(NO_TERMINALS);
    await expect(again).resolves.toBeNull();
  });
});
