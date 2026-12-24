// A peer that sleeps is logged once when it goes away and once when it is back, at info level; a peer that answers
// badly stays a warning.
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it } from "vitest";
import { closeAfterEach } from "../../test/support/closeAfterEach.js";
import { sleep, waitUntil } from "../../test/support/env.js";
import { freePort } from "../../test/support/ports.js";
import { macosMachine } from "../contract/fixturesSessions.js";
import { createLogger } from "../core/log.js";
import { createPeerMonitor } from "./monitor.js";
import type { PeerMonitor } from "./monitor.js";
import { probePeer } from "./probe.js";
import { createPresence, PEER_AWAY, PEER_BACK } from "./presence.js";

type Line = { level: string; msg: string; [field: string]: unknown };

function recorder(): { lines: Line[]; log: ReturnType<typeof createLogger> } {
  const lines: Line[] = [];
  return { lines, log: createLogger((raw) => { lines.push(JSON.parse(raw) as Line); }, (): Date => new Date()) };
}

describe("presence", () => {
  it("logs one info line when a peer stops answering and one with the time away when it answers again", () => {
    const { lines, log } = recorder();
    let clock = 1_000;
    const presence = createPresence("Laptop", log, () => clock);
    presence.answered();
    for (let cycle = 0; cycle < 50; cycle += 1) presence.away({ reason: "not-reachable", detail: "no answer within 10 s" });
    clock = 61_000;
    presence.answered();
    presence.answered();
    expect(lines).toEqual([
      expect.objectContaining({ level: "info", msg: PEER_AWAY, peer: "Laptop", reason: "not-reachable" }),
      expect.objectContaining({ level: "info", msg: PEER_BACK, peer: "Laptop", awayMs: 60_000 }),
    ]);
  });

  it("warns, once, for a peer that is away for another reason than no answer", () => {
    const { lines, log } = recorder();
    const presence = createPresence("Studio", log);
    presence.away({ reason: "refused", detail: "refused the hub's token (HTTP 401)" });
    presence.away({ reason: "refused", detail: "refused the hub's token (HTTP 401)" });
    expect(lines).toEqual([expect.objectContaining({ level: "warn", msg: PEER_AWAY, reason: "refused" })]);
  });
});

type Mode = "answer" | "drop" | "bad";
const closeLater = closeAfterEach();
const MACHINE = JSON.stringify(macosMachine);
/** `breaks`: how many of the next GET /v1/machine answers send half the body and drop the connection; `served`: all of them. */
type MachineAnswers = { breaks: number; served: number };
type Peer = { url: string; mode: { now: Mode }; machine: MachineAnswers };

function answerMachine(machine: MachineAnswers, request: IncomingMessage, response: ServerResponse): void {
  machine.served += 1;
  if (machine.breaks === 0) {
    response.end(MACHINE);
    return;
  }
  machine.breaks -= 1;
  response.setHeader("content-length", String(MACHINE.length));
  response.write(MACHINE.slice(0, MACHINE.length / 2));
  setTimeout(() => { request.socket.destroy(); }, 20);
}

/** A peer whose probe answers (or breaks off, see `MachineAnswers`); its session list answers, drops the connection, or sends no list. */
async function peer(sessions: Mode = "drop"): Promise<Peer> {
  const port = await freePort();
  const mode: { now: Mode } = { now: sessions };
  const machine: MachineAnswers = { breaks: 0, served: 0 };
  const server = createServer((request, response) => {
    if (request.url === "/v1/sessions" && mode.now === "drop") {
      request.socket.destroy();
      return;
    }
    response.setHeader("content-type", "application/json");
    if (request.url === "/v1/machine") answerMachine(machine, request, response);
    else response.end(mode.now === "bad" ? "{}" : "[]");
  });
  closeLater(() => {
    server.closeAllConnections();
    server.close();
  });
  await new Promise<void>((resolve) => { server.listen(port, "127.0.0.1", resolve); });
  return { url: `http://127.0.0.1:${port}`, mode, machine };
}

describe("the monitor's log for a peer", () => {
  it("logs a session list that gets no answer as info and one it cannot read as a warning, never as away while the probe answers", async () => {
    const { lines, log } = recorder();
    const target = await peer();
    const monitor: PeerMonitor = createPeerMonitor({ name: "Laptop", url: target.url, token: "t", probeMs: 30, log });
    closeLater(() => { monitor.close(); });
    await waitUntil(() => lines.some((line) => line.msg === "hub_reconcile_failed"));
    expect(lines.find((line) => line.msg === "hub_reconcile_failed")).toMatchObject({ level: "info", peer: "Laptop" });
    target.mode.now = "bad";
    await waitUntil(() => lines.some((line) => line.msg === "hub_reconcile_failed" && line.level === "warn"));
    expect(monitor.status().online).toBe(true);
    expect(lines.filter((line) => line.msg === PEER_AWAY || line.msg === PEER_BACK)).toEqual([]);
  });

  it("logs a peer that refuses the connection away once, not once per probe", async () => {
    const { lines, log } = recorder();
    const port = await freePort();
    const monitor: PeerMonitor = createPeerMonitor({ name: "Laptop", url: `http://127.0.0.1:${port}`, token: "t", probeMs: 30, log });
    closeLater(() => { monitor.close(); });
    await waitUntil(() => lines.some((line) => line.msg === PEER_AWAY));
    await sleep(150);
    expect(lines.filter((line) => line.msg === PEER_AWAY)).toEqual([expect.objectContaining({ level: "warn", reason: "daemon-not-running" })]);
  });
});

// A probe answer that breaks off half way (a weak link: DERP over a phone hotspot) is a late answer, not a computer that is
// gone: it counts like a probe that timed out, so one of them never turns an online peer away.
describe("a probe answer that breaks off", () => {
  it("counts as a late answer, not as a computer that is gone", async () => {
    const target = await peer("answer");
    target.machine.breaks = 1;
    const result = await probePeer({ name: "Laptop", baseUrl: target.url, token: "t" });
    expect(result).toMatchObject({ online: false, timedOut: true, reason: "not-reachable" });
    expect(result.detail).toContain("broke off");
  });

  it("keeps an online peer online and logs no absence for one such answer", async () => {
    const { lines, log } = recorder();
    const target = await peer("answer");
    const monitor = createPeerMonitor({ name: "Laptop", url: target.url, token: "t", probeMs: 20, log });
    closeLater(() => { monitor.close(); });
    await waitUntil(() => monitor.status().online);
    target.machine.breaks = 1;
    await waitUntil(() => target.machine.breaks === 0);
    // The probe after the next one has started: the broken answer is counted.
    const brokenAt = target.machine.served;
    await waitUntil(() => target.machine.served >= brokenAt + 2);
    expect(monitor.status().online).toBe(true);
    expect(lines.filter((line) => line.msg === PEER_AWAY)).toEqual([]);
  });
});
