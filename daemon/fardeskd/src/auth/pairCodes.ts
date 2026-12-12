// The pairing window: one open code at a time, valid 2 minutes, held open by `fardeskd pair` (it polls; no poll for
// 10 seconds closes the window), closed by 5 wrong codes, by the first success or when the command ends.
// The code exists only as a SHA-256 hash in memory and is compared in constant time.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { PairCodeResult } from "../contract/schema.js";
import { sha256, sha256Hex } from "./tokenCrypto.js";

export const PAIR_CODE_BYTES = 32;
export const PAIR_CODE_TTL_MS = 2 * 60 * 1000;
export const PAIR_MAX_WRONG = 5;
export const PAIR_HEARTBEAT_LEASE_MS = 10_000;

export const pairedDeviceSchema = z.strictObject({
  deviceName: z.string().min(1),
  deviceId: z.string().min(1),
  /** The caller's tailnet device name; null when the request came from this computer itself. */
  tailnetDevice: z.string().min(1).nullable(),
});
export type PairedDevice = z.infer<typeof pairedDeviceSchema>;

export const pairWindowStatusSchema = z.strictObject({
  /** `cancelled`: a newer window replaced this one; `none`: this daemon never opened it. */
  state: z.enum(["open", "paired", "locked", "expired", "abandoned", "closed", "cancelled", "none"]),
  expiresAt: z.iso.datetime().nullable(),
  paired: pairedDeviceSchema.nullable(),
});
export type PairWindowStatus = z.infer<typeof pairWindowStatusSchema>;

/** `locked`: this wrong code was the last one allowed, the window is now closed. */
export type RedeemResult = "ok" | "no_window" | "wrong" | "locked";

export type PairWindow = {
  /** Opens a window for `owner` (the id of the caller that asked) with a fresh code; the window that was open is cancelled. */
  open: (owner: string) => PairCodeResult;
  /** Who opened the window with this id (the open one or the one it replaced); null when this daemon never opened it. */
  ownerOf: (windowId: string) => string | null;
  /** Who opened the window a code can be redeemed in right now; null when no window is open. */
  openedBy: () => string | null;
  redeem: (code: string) => RedeemResult;
  /** `redeem` already closed the window on success; this records which device paired. */
  paired: (device: PairedDevice) => void;
  /** The device of a redeemed code could not be written: the same code counts again in its window (time and wrong codes as they were). */
  giveBack: (code: string) => void;
  /** Where the window stands now; asking while it is open keeps it open (the heartbeat of `fardeskd pair`). */
  status: (windowId: string) => PairWindowStatus;
  close: (windowId: string) => void;
};

type Ended = "paired" | "locked" | "closed";
type Current = { id: string; owner: string; hash: Buffer; expiresAt: number; lastBeat: number; wrong: number; ended: Ended | null; device: PairedDevice | null };

/** The id of a window: the hex SHA-256 of its code, which the command that holds the code can compute and nobody else. */
export const windowIdOf = (code: string): string => sha256Hex(code);

function stateOf(window: Current, now: number): PairWindowStatus["state"] {
  if (window.ended !== null) return window.ended;
  if (now >= window.expiresAt) return "expired";
  return now - window.lastBeat > PAIR_HEARTBEAT_LEASE_MS ? "abandoned" : "open";
}

/** Judges one code against an open window: a match ends it, the last allowed wrong code locks it. */
function judge(window: Current, code: string): RedeemResult {
  if (timingSafeEqual(window.hash, sha256(code))) {
    window.ended = "paired";
    return "ok";
  }
  window.wrong += 1;
  if (window.wrong < PAIR_MAX_WRONG) return "wrong";
  window.ended = "locked";
  return "locked";
}

/** Undoes the success of `judge` when the device of that code could not be written. */
function giveBackTo(window: Current | null, code: string): void {
  if (window?.ended === "paired" && window.device === null && timingSafeEqual(window.hash, sha256(code))) window.ended = null;
}

function newWindow(code: string, owner: string, now: number): Current {
  return { id: windowIdOf(code), owner, hash: sha256(code), expiresAt: now + PAIR_CODE_TTL_MS, lastBeat: now, wrong: 0, ended: null, device: null };
}

/** The owner of the window with this id among the open one and the one it replaced. */
const ownerAmong = (windows: (Pick<Current, "id" | "owner"> | null)[], windowId: string): string | null => windows.find((window) => window?.id === windowId)?.owner ?? null;

export function createPairWindow(now: () => number): PairWindow {
  let current: Current | null = null;
  let replaced: { id: string; owner: string } | null = null;
  return {
    open(owner): PairCodeResult {
      if (current !== null) replaced = { id: current.id, owner: current.owner };
      const code = randomBytes(PAIR_CODE_BYTES).toString("base64url");
      current = newWindow(code, owner, now());
      return { code, expiresAt: new Date(current.expiresAt).toISOString() };
    },
    ownerOf: (windowId) => ownerAmong([current, replaced], windowId),
    openedBy: () => (current !== null && stateOf(current, now()) === "open" ? current.owner : null),
    redeem(code): RedeemResult {
      if (current === null || stateOf(current, now()) !== "open") return "no_window";
      return judge(current, code);
    },
    paired(device): void {
      if (current?.ended === "paired") current.device = device;
    },
    giveBack: (code): void => { giveBackTo(current, code); },
    status(windowId): PairWindowStatus {
      if (current === null || current.id !== windowId) return { state: windowId === replaced?.id ? "cancelled" : "none", expiresAt: null, paired: null };
      const state = stateOf(current, now());
      if (state === "open") current.lastBeat = now();
      return { state, expiresAt: new Date(current.expiresAt).toISOString(), paired: current.device };
    },
    close: (windowId): void => { if (current?.id === windowId && current.ended === null) current.ended = "closed"; },
  };
}
