import { describe, expect, it } from "vitest";
import { createFakeTailscale } from "../../test/support/fakeTailscale.js";
import { runCommand } from "../config/bind.js";
import type { RunCommand } from "../config/bind.js";
import { createLogger } from "../core/log.js";
import type { ProbeResult } from "./probe.js";
import { withTailnetView } from "./monitor.js";
import { NO_ANSWER_IN_TIME, NOT_ON_TAILSCALE, SERVICE_NOT_RUNNING } from "./failure.js";
import { createTailnetPeers } from "./tailnetPeers.js";

const STATUS = JSON.stringify({
  BackendState: "Running",
  Self: { TailscaleIPs: ["100.64.0.1"], Online: true },
  Peer: {
    "nodekey:a": { TailscaleIPs: ["100.64.0.2", "fd7a::2"], Online: false },
    "nodekey:b": { TailscaleIPs: ["100.64.0.3"], Online: true },
    "nodekey:c": { TailscaleIPs: ["100.64.0.4"] },
  },
});

function rig(): { fake: ReturnType<typeof createFakeTailscale>; calls: () => number; warnings: string[]; clock: { now: number }; peers: ReturnType<typeof createTailnetPeers> } {
  const fake = createFakeTailscale("100.64.0.1");
  fake.setStatus(STATUS);
  let calls = 0;
  const counting: RunCommand = async (command, args) => {
    calls += 1;
    return runCommand(command, args);
  };
  const warnings: string[] = [];
  const clock = { now: 1_000 };
  const log = createLogger((line) => { warnings.push(line); }, () => new Date(0));
  const peers = createTailnetPeers({ commands: ["/nonexistent/tailscale", fake.binary], run: counting, log, now: () => clock.now, cacheMs: 10_000 });
  return { fake, calls: () => calls, warnings, clock, peers };
}

describe("createTailnetPeers", () => {
  it("says offline only for a node that Tailscale shows with Online=false, by any of its addresses", async () => {
    const { peers } = rig();
    expect(await peers.isOffline("100.64.0.2")).toBe(true);
    expect(await peers.isOffline("fd7a::2")).toBe(true);
    expect(await peers.isOffline("100.64.0.3")).toBe(false);
    expect(await peers.isOffline("100.64.0.4")).toBe(false);
    expect(await peers.isOffline("100.64.0.99")).toBe(false);
  });

  it("asks Tailscale once for all peers within the cache window, and again after it, on the command that worked", async () => {
    const { peers, calls, clock, fake } = rig();
    await Promise.all([peers.isOffline("100.64.0.2"), peers.isOffline("100.64.0.3")]);
    expect(calls()).toBe(2);
    clock.now += 9_999;
    await peers.isOffline("100.64.0.2");
    expect(calls()).toBe(2);
    fake.setStatus(JSON.stringify({ BackendState: "Running", Peer: { "nodekey:a": { TailscaleIPs: ["100.64.0.2"], Online: true } } }));
    clock.now += 1;
    expect(await peers.isOffline("100.64.0.2")).toBe(false);
    expect(calls()).toBe(3);
  });

  it("treats a status without peers as nobody offline", async () => {
    const { peers, fake, clock } = rig();
    fake.setStatus(JSON.stringify({ BackendState: "Running", Peer: null }));
    expect(await peers.isOffline("100.64.0.2")).toBe(false);
    clock.now += 10_000;
    fake.setStatus(JSON.stringify({ BackendState: "Running", Peer: { "nodekey:z": { Online: false } } }));
    expect(await peers.isOffline("100.64.0.2")).toBe(false);
  });

  it("logs when no command gives a readable status, and reports nobody offline", async () => {
    const { peers, fake, warnings, clock } = rig();
    fake.setStatus("this is not json");
    expect(await peers.isOffline("100.64.0.2")).toBe(false);
    expect(warnings.join("\n")).toContain("hub_tailscale_view_failed");
    fake.failNext(1);
    fake.setStatus(null);
    clock.now += 10_000;
    expect(await peers.isOffline("100.64.0.2")).toBe(false);
  });

  it("with no command at all, logs and reports nobody offline", async () => {
    const log = createLogger(() => undefined, () => new Date(0));
    const peers = createTailnetPeers({ commands: [], run: runCommand, log });
    expect(await peers.isOffline("100.64.0.2")).toBe(false);
  });
});

const timeout: ProbeResult = { online: false, timedOut: true, latencyMs: null, problem: NO_ANSWER_IN_TIME, detail: "no answer within 5 s", reason: "not-reachable", machine: null };

describe("withTailnetView", () => {
  it("turns a no-answer into not-on-tailscale, definitive, when Tailscale shows the node offline", async () => {
    const { peers } = rig();
    expect(await withTailnetView(timeout, "100.64.0.2", peers)).toEqual({ ...timeout, timedOut: false, problem: NOT_ON_TAILSCALE, detail: "tailscale status: peer Online=false", reason: "not-on-tailscale" });
  });

  it("leaves everything else alone: node online or unknown, refused connection, an online result, no view", async () => {
    const { peers } = rig();
    expect(await withTailnetView(timeout, "100.64.0.3", peers)).toBe(timeout);
    expect(await withTailnetView(timeout, "100.64.0.99", peers)).toBe(timeout);
    const refused: ProbeResult = { ...timeout, timedOut: false, problem: SERVICE_NOT_RUNNING, reason: "daemon-not-running" };
    expect(await withTailnetView(refused, "100.64.0.2", peers)).toBe(refused);
    const alive: ProbeResult = { ...timeout, online: true, reason: null };
    expect(await withTailnetView(alive, "100.64.0.2", peers)).toBe(alive);
    expect(await withTailnetView(timeout, "100.64.0.2", undefined)).toBe(timeout);
  });
});
