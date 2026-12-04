// Requests to one peer over plain HTTP on the tailnet: the authorised call and the GET /v1/machine health probe.
import { ZodError } from "zod";
import { peerMachineSchema } from "./tolerantPeer.js";
import type { PeerMachine } from "./tolerantPeer.js";
import type { HubReason } from "../contract/schema.js";
import { PEER_JSON_BYTES, readPeerJson } from "../core/boundedRead.js";
import { FardeskError } from "../core/errors.js";
import { MS_PER_SECOND } from "../core/time.js";
import { answeredWithError, describeFailure, NO_ANSWER_IN_TIME, REFUSED_TOKEN, UNREADABLE_MACHINE } from "./failure.js";
import type { Failure } from "./failure.js";

export const PROBE_TIMEOUT_MS = 10 * MS_PER_SECOND;
/**
 * The fresh look the hub takes before it refuses an owner action for a peer its last probe counted away. Over DERP from a
 * phone hotspot the probe took 0.24 to 0.81 s (15 probes, 2026-12-04) and a busy Mac answered in up to 4.6 s (audit
 * 2026-11-16); the app waits 15 s for the hub, so the look and the action itself fit inside that.
 */
export const RECHECK_TIMEOUT_MS = 8 * MS_PER_SECOND;

export type PeerLink = { name: string; baseUrl: string; token: string };
export type PeerCall = { method: string; path: string; headers?: Record<string, string>; body?: ArrayBuffer | Uint8Array<ArrayBuffer> | undefined; timeoutMs: number };
/** `timedOut`: the peer did not answer in time (it may only be busy), unlike a refused connection. */
export type ProbeResult = { online: boolean; timedOut: boolean; latencyMs: number | null; problem: string | null; detail: string | null; reason: HubReason | null; machine: PeerMachine | null };

async function send(link: PeerLink, call: PeerCall): Promise<Response> {
  const headers = { ...call.headers, authorization: `Bearer ${link.token}` };
  const init: RequestInit = { redirect: "error", method: call.method, headers, signal: AbortSignal.timeout(call.timeoutMs), ...(call.body === undefined ? {} : { body: call.body }) };
  return fetch(`${link.baseUrl}${call.path}`, init);
}

/** One request to the peer; a peer that does not answer becomes `machine_offline`. */
export async function callPeer(link: PeerLink, call: PeerCall): Promise<Response> {
  try {
    return await send(link, call);
  } catch (error) {
    throw new FardeskError("machine_offline", `${link.name} did not answer: ${describeFailure(error, call.timeoutMs).problem} (${describeFailure(error, call.timeoutMs).detail})`);
  }
}

const down = ({ problem, detail, reason }: Failure): ProbeResult => ({ online: false, timedOut: false, latencyMs: null, problem, detail, reason, machine: null });
const slow = (failure: Failure): ProbeResult => ({ ...down(failure), timedOut: true });
const isTimeout = (error: unknown): boolean => error instanceof Error && error.name === "TimeoutError";
/** The answer started and broke off (`readBoundedAnswer`): the link failed mid-way, a late answer rather than no computer. */
const brokeOff = (error: unknown): error is FardeskError => error instanceof FardeskError && error.code === "machine_offline";

export async function probePeer(link: PeerLink, timeoutMs = PROBE_TIMEOUT_MS): Promise<ProbeResult> {
  const started = Date.now();
  try {
    const response = await send(link, { method: "GET", path: "/v1/machine", timeoutMs });
    if (response.status === 401) return down(REFUSED_TOKEN);
    if (!response.ok) return down(answeredWithError(response.status));
    const machine = peerMachineSchema.parse(await readPeerJson(response, PEER_JSON_BYTES, link.name));
    return { online: true, timedOut: false, latencyMs: Date.now() - started, problem: null, detail: null, reason: null, machine };
  } catch (error) {
    if (error instanceof ZodError) return down(UNREADABLE_MACHINE);
    if (error instanceof FardeskError && error.code === "internal") return down({ ...UNREADABLE_MACHINE, detail: error.message });
    if (brokeOff(error)) return slow({ problem: NO_ANSWER_IN_TIME, detail: error.message, reason: "not-reachable" });
    const failure = describeFailure(error, timeoutMs);
    return isTimeout(error) ? slow(failure) : down(failure);
  }
}
