// A member (hubAddress set, no hub of its own) opens its pairing windows ON THE HUB, so the phone that scans the code
// gets the hub's payload (`hub: true`) and with it every machine. The member calls the hub's member-pair routes
// (hub/memberPair.ts) with its own master token; the code is still redeemed on the hub.
import { z } from "zod";
import type { Config } from "../config/config.js";
import { errorResponseSchema, pairCodeResultSchema } from "../contract/schema.js";
import type { PairCodeResult } from "../contract/schema.js";
import { FardeskError } from "../core/errors.js";
import { MS_PER_SECOND } from "../core/time.js";
import { pairWindowStatusSchema, windowIdOf } from "./pairCodes.js";
import type { PairWindowStatus } from "./pairCodes.js";
import { HTTP_FORBIDDEN } from "./httpStatus.js";

export const MEMBER_PAIR_CODE_PATH = "/v1/hub/member-pair-code";
export const MEMBER_PAIR_WINDOW_PATH = "/v1/hub/member-pair-window";
const HUB_TIMEOUT_MS = 10 * MS_PER_SECOND;

export type HubPairing = {
  /** Opens a window on the hub; the link in the answer is the hub's. */
  open: () => Promise<PairCodeResult>;
  status: (windowId: string) => Promise<PairWindowStatus>;
  close: (windowId: string) => Promise<void>;
};

/** True on a member: it names a hub and has none of its own. */
export const memberUsesHub = (config: Pick<Config, "hub" | "hubAddress">): boolean => config.hubAddress !== null && !config.hub.enabled;

/** Where this member reaches its hub, without a slash at the end. */
export function hubUrlOf(config: Pick<Config, "hubAddress" | "hubUrl" | "bind">): string {
  if (config.hubUrl !== null) return config.hubUrl.replace(/\/$/, "");
  return `http://${config.hubAddress ?? ""}:${config.bind.port}`;
}

const hubDown = (url: string, reason: string): FardeskError =>
  new FardeskError("machine_offline", `The hub at ${url} does not answer (${reason}); pairing here would give the phone only this machine. Start the hub, or run \`fardeskd pair --this-machine-only\`.`);

async function failureOf(url: string, response: Response): Promise<FardeskError> {
  const body = errorResponseSchema.safeParse(await response.json().catch(() => null));
  const detail = body.success ? body.data.error.message : `HTTP ${response.status}`;
  if (response.status === HTTP_FORBIDDEN) return new FardeskError("forbidden", `The hub at ${url} refused this computer's pairing request: ${detail}`);
  return new FardeskError("conflict", `The hub at ${url} could not open the pairing window: ${detail}`);
}

/** The windows this member opened on its hub, and who asked for each (the master token or a paired device). */
export type HubWindows = {
  open: (callerId: string) => Promise<PairCodeResult>;
  ownerOf: (windowId: string) => string | null;
  status: (windowId: string) => Promise<PairWindowStatus>;
  close: (windowId: string) => Promise<void>;
};

/**
 * The hub knows only its open window and the one it replaced; each window this member opens replaces the hub's open
 * one, so an owner older than this member's last two windows names a window the hub has forgotten.
 */
const KEPT_HUB_WINDOWS = 2;

export function createHubWindows(pairing: HubPairing): HubWindows {
  const owners = new Map<string, string>();
  return {
    async open(callerId): Promise<PairCodeResult> {
      const opened = await pairing.open();
      owners.set(windowIdOf(opened.code), callerId);
      for (const windowId of [...owners.keys()].slice(0, -KEPT_HUB_WINDOWS)) owners.delete(windowId);
      return opened;
    },
    ownerOf: (windowId) => owners.get(windowId) ?? null,
    status: async (windowId) => pairing.status(windowId),
    async close(windowId): Promise<void> {
      await pairing.close(windowId);
      owners.delete(windowId);
    },
  };
}

/** `token`: this machine's master token as it is now, read at every request (a rotation replaces it while the daemon runs). */
export function createHubPairing(config: Pick<Config, "hubAddress" | "hubUrl" | "bind">, token: () => string): HubPairing {
  const url = hubUrlOf(config);
  const call = async <S extends z.ZodType>(method: "GET" | "POST", path: string, schema: S): Promise<z.infer<S>> => {
    let response: Response;
    try {
      response = await fetch(`${url}${path}`, { method, headers: { authorization: `Bearer ${token()}` }, signal: AbortSignal.timeout(HUB_TIMEOUT_MS) });
    } catch (error) {
      throw hubDown(url, (error as Error).message);
    }
    if (!response.ok) throw await failureOf(url, response);
    return schema.parse(await response.json());
  };
  return {
    open: async (): Promise<PairCodeResult> => call("POST", MEMBER_PAIR_CODE_PATH, pairCodeResultSchema),
    status: async (windowId): Promise<PairWindowStatus> => call("GET", `${MEMBER_PAIR_WINDOW_PATH}?window=${windowId}`, pairWindowStatusSchema),
    close: async (windowId): Promise<void> => {
      await call("POST", `${MEMBER_PAIR_WINDOW_PATH}/close?window=${windowId}`, z.object({ ok: z.literal(true) }));
    },
  };
}
