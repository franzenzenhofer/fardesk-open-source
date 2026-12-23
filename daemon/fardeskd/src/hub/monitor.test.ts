import { describe, expect, it } from "vitest";
import { waitUntil } from "../../test/support/env.js";
import { fakeMember, watchMember } from "../../test/support/fakeMember.js";
import { NO_ANSWER_IN_TIME, SERVICE_NOT_RUNNING, SLOW_ANSWER } from "./failure.js";
import { createLogger } from "../core/log.js";
import { createPeerCache } from "./cache.js";
import { SLOW_PROBES_TOLERATED, ingest, nextStatus } from "./monitor.js";
import type { PeerStatus } from "./monitor.js";
import type { ProbeResult } from "./probe.js";

const online: PeerStatus = { online: true, lastSeen: "2026-11-16T12:00:00.000Z", latencyMs: 20, problem: null, detail: null, reason: null };
const timeout: ProbeResult = { online: false, timedOut: true, latencyMs: null, problem: NO_ANSWER_IN_TIME, detail: "no answer within 10 s", reason: "not-reachable", machine: null };
const refused: ProbeResult = { online: false, timedOut: false, latencyMs: null, problem: SERVICE_NOT_RUNNING, detail: "connection refused (ECONNREFUSED)", reason: "daemon-not-running", machine: null };

describe("nextStatus", () => {
  it("keeps a busy peer online through two slow probes in a row, and says so", () => {
    for (const slowInARow of [1, 2]) expect(nextStatus(online, timeout, slowInARow).online).toBe(true);
    const status = nextStatus(online, timeout, SLOW_PROBES_TOLERATED);
    expect(status.online).toBe(true);
    expect(status.lastSeen).toBe(online.lastSeen);
    expect(status).toMatchObject({ problem: SLOW_ANSWER, detail: "no answer within 10 s", reason: "slow" });
  });

  it("marks it offline on the third slow probe in a row", () => {
    expect(nextStatus(online, timeout, SLOW_PROBES_TOLERATED + 1)).toEqual({ online: false, lastSeen: online.lastSeen, latencyMs: null, problem: NO_ANSWER_IN_TIME, detail: "no answer within 10 s", reason: "not-reachable" });
  });

  it("marks a refused connection offline at once, and never revives an offline peer on a timeout", () => {
    expect(nextStatus(online, refused, 0)).toMatchObject({ online: false, reason: "daemon-not-running" });
    expect(nextStatus({ ...online, online: false }, timeout, 1).online).toBe(false);
  });
});

describe("the probe loop", () => {
  it("goes on with the next round after one round threw, and says why in the log", async () => {
    const target = await fakeMember({ status: 200 });
    const lines: string[] = [];
    const log = createLogger((line) => { lines.push(line); }, (): Date => new Date());
    const failure = { thrown: false };
    const monitor = watchMember("Member", target.url, log, () => {
      if (failure.thrown) return;
      failure.thrown = true;
      throw new Error("a listener failed");
    });
    await waitUntil(() => failure.thrown);
    const first = monitor.status().lastSeen;
    await waitUntil(() => monitor.status().lastSeen !== first);
    expect(lines.join("")).toContain("a listener failed");
  });

  it("tells once that a computer is back when only its stream broke: a daemon starts again faster than the probe looks", async () => {
    const member = await fakeMember({ status: 200 });
    const streams = member.streams();
    const told: string[] = [];
    const monitor = watchMember("Member", member.url, undefined, () => { told.push("back"); });
    await waitUntil(() => told.length === 1 && monitor.streamLive());
    for (const client of streams.clients) client.terminate();
    await waitUntil(() => told.length === 2);
    expect(monitor.status().online).toBe(true);
    const looks = new Set<string | null>();
    await waitUntil(() => looks.add(monitor.status().lastSeen).size > 3);
    expect(told).toHaveLength(2);
  });
});

describe("ingest", () => {
  it("passes an event the hub cannot read on to the app, which reads tolerantly, and keeps it out of the cache", () => {
    const cache = createPeerCache();
    const seen: string[] = [];
    const warnings: string[] = [];
    const log = createLogger((line) => { warnings.push(line); }, (): Date => new Date());
    const raw = JSON.stringify({ type: "an_event_of_a_newer_peer", payload: 1 });
    ingest(cache, new Set([(event: string): void => { seen.push(event); }]), log, "peer")(raw);
    expect(seen).toEqual([raw]);
    expect(cache.machine()).toBeNull();
    expect(warnings.join("")).toContain("hub_unreadable_event");
  });
});
