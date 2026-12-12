// Pushes through the relay: encrypt the notification for each relay-registered phone and post it. A registration the relay
// says is gone for good (410: dead phone address, unregistered, expired) is dropped here, like a dead APNs token is dropped for direct
// pushes. A 403 alone never drops one (a key rotation or a WAF blip would wipe every registration): only a long run of them does (M22).
import type { NotificationType } from "../contract/schema.js";
import type { Logger } from "../core/log.js";
import { MS_PER_MINUTE, MS_PER_SECOND } from "../core/time.js";
import type { ApnsCategory, ApnsNotification } from "./apns.js";
import { encryptForRelay, relayPlaintext } from "./relayCrypto.js";
import { isRelayForbidden, isRelayRateLimited, isRelayRegistrationGone } from "./relayClient.js";
import type { RelayClient } from "./relayClient.js";
import type { RelayDevice, RelayDeviceStore } from "./relayStore.js";

export type RelayChannel = { devices: RelayDeviceStore; client: RelayClient };

/** One push to one phone; resolves true when the relay accepted it. */
export type Delivery = () => Promise<boolean>;

/** A registration is dropped after this many 403s in a row ... */
export const FORBIDDEN_STREAK_LIMIT = 5;
/** ... when the first of them is older than this (a wrong secret still ends, a short outage does not). */
export const FORBIDDEN_STREAK_MIN_MS = 60 * MS_PER_MINUTE;
/** A 429 for a request push is retried once when the relay asks for at most this long a wait (M23). */
export const RELAY_RETRY_MAX_WAIT_MS = 30 * MS_PER_SECOND;
const RETRIED_CATEGORIES: readonly ApnsCategory[] = ["PERMISSION", "QUESTION", "TERMINAL"];

export type ForbiddenStreaks = {
  /** Counts one 403 for the registration and says whether it has now lasted long enough to be dropped. */
  record(relayId: string, nowMs: number): boolean;
  /** Ends the streak (the relay accepted a push, or the registration is gone). */
  clear(relayId: string): void;
  /** Ends the streaks of every registration not in `relayIds` (the ones still registered). */
  retain(relayIds: readonly string[]): void;
};

export function createForbiddenStreaks(): ForbiddenStreaks {
  const streaks = new Map<string, { count: number; firstAtMs: number }>();
  return {
    record(relayId, nowMs): boolean {
      const streak = streaks.get(relayId) ?? { count: 0, firstAtMs: nowMs };
      streaks.set(relayId, { count: streak.count + 1, firstAtMs: streak.firstAtMs });
      return streak.count + 1 >= FORBIDDEN_STREAK_LIMIT && nowMs - streak.firstAtMs > FORBIDDEN_STREAK_MIN_MS;
    },
    clear: (relayId): void => { streaks.delete(relayId); },
    retain(relayIds): void {
      for (const relayId of streaks.keys()) if (!relayIds.includes(relayId)) streaks.delete(relayId);
    },
  };
}

const streaksOfChannel = new WeakMap<RelayChannel, ForbiddenStreaks>();

function streaksFor(channel: RelayChannel): ForbiddenStreaks {
  const known = streaksOfChannel.get(channel);
  if (known !== undefined) return known;
  const created = createForbiddenStreaks();
  streaksOfChannel.set(channel, created);
  return created;
}

const wait = async (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

async function sealAndSend(channel: RelayChannel, device: RelayDevice, notification: ApnsNotification): Promise<void> {
  const sealed = encryptForRelay(device.key, device.relayId, relayPlaintext(notification));
  await channel.client.send(device, { ...sealed, kind: notification.category, collapseId: notification.collapseId });
}

/** One send, and one more after a short `retry-after` when the relay rate-limited a request push. */
async function sendWithRetry(channel: RelayChannel, device: RelayDevice, notification: ApnsNotification): Promise<void> {
  try {
    await sealAndSend(channel, device, notification);
  } catch (error) {
    const waitMs = isRelayRateLimited(error) ? error.retryAfterMs : null;
    if (waitMs === null || waitMs > RELAY_RETRY_MAX_WAIT_MS || !RETRIED_CATEGORIES.includes(notification.category)) throw error;
    await wait(waitMs);
    await sealAndSend(channel, device, notification);
  }
}

function onRefused(channel: RelayChannel, log: Logger, device: RelayDevice, error: unknown): void {
  const streaks = streaksFor(channel);
  const drop = isRelayRegistrationGone(error) || (isRelayForbidden(error) && streaks.record(device.relayId, Date.now()));
  if (!drop) {
    log.warn("push_failed", { via: "relay", error: String(error) });
    return;
  }
  streaks.clear(device.relayId);
  channel.devices.removeWhere((entry) => entry.relayId === device.relayId);
  log.info("push_device_removed", { via: "relay", reason: String(error) });
}

async function deliverToRelay(channel: RelayChannel, log: Logger, device: RelayDevice, notification: ApnsNotification): Promise<boolean> {
  try {
    await sendWithRetry(channel, device, notification);
    streaksFor(channel).clear(device.relayId);
    return true;
  } catch (error) {
    onRefused(channel, log, device, error);
    return false;
  }
}

/** The one rule of who gets a push, direct or through the relay: a device that wants its type; every device when `type` is null. */
export const wantsType = (device: { notifications: readonly NotificationType[] }, type: NotificationType | null): boolean =>
  type === null || device.notifications.includes(type);

/** The deliveries of one notification to the relay phones that want its type (every phone when `type` is null). */
export function relayDeliveries(channel: RelayChannel, log: Logger, type: NotificationType | null, notification: ApnsNotification): Delivery[] {
  const devices = channel.devices.list();
  // A registration removed anywhere (a revoke, a 410) takes its 403 streak with it.
  streaksFor(channel).retain(devices.map((device) => device.relayId));
  return devices
    .filter((device) => wantsType(device, type))
    .map((device) => async (): Promise<boolean> => deliverToRelay(channel, log, device, notification));
}
