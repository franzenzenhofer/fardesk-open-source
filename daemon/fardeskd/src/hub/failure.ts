// Why a peer request failed: a sentence for a person who is not a specialist, the technical detail for support, and the kind (STATES.md M2-M7).
import type { HubReason } from "../contract/schema.js";
import { MS_PER_SECOND } from "../core/time.js";

export type Failure = { problem: string; detail: string; reason: HubReason };

export const REFUSED_TOKEN: Failure = {
  problem: "This computer no longer accepts the hub. Link it again.",
  detail: "refused the hub's token (HTTP 401)",
  reason: "refused",
};
export const NOT_LINKED: Failure = {
  problem: "This computer is not linked to the hub yet.",
  detail: "not linked: no token for it in coordinator.peerTokens",
  reason: "refused",
};
export const SERVICE_NOT_RUNNING = "Fardesk is not running on this computer.";
export const NOT_REACHABLE = "This computer is not reachable. It may be asleep, offline or without Tailscale.";
export const NOT_ON_TAILSCALE = "This computer is not on Tailscale or is asleep.";
export const NO_ANSWER_IN_TIME = "This computer did not answer in time. It may be asleep or without Tailscale.";
export const SLOW_ANSWER = "This computer is slow to answer, still trying.";
export const UNREADABLE_MACHINE: Failure = {
  problem: "Fardesk on this computer is a different version. The hub cannot read it.",
  detail: "sent a machine description the hub cannot read",
  reason: "unknown",
};

export const answeredWithError = (status: number): Failure => ({
  problem: "Fardesk on this computer answered with an error.",
  detail: `answered HTTP ${status}`,
  reason: "unknown",
});

function causeCode(error: unknown): string | null {
  const cause = error instanceof Error ? error.cause : undefined;
  const code = typeof cause === "object" && cause !== null ? (cause as { code?: unknown }).code : undefined;
  return typeof code === "string" ? code : null;
}

export function describeFailure(error: unknown, timeoutMs: number): Failure {
  if (error instanceof Error && error.name === "TimeoutError") return { problem: NO_ANSWER_IN_TIME, detail: `no answer within ${timeoutMs / MS_PER_SECOND} s`, reason: "not-reachable" };
  const code = causeCode(error);
  if (code === "ECONNREFUSED") return { problem: SERVICE_NOT_RUNNING, detail: "connection refused (ECONNREFUSED)", reason: "daemon-not-running" };
  if (code !== null) return { problem: NOT_REACHABLE, detail: `cannot connect (${code})`, reason: "not-reachable" };
  return { problem: NOT_REACHABLE, detail: error instanceof Error ? error.message : "request failed", reason: "not-reachable" };
}
