// Whether this computer's release signing enforces anything (N-1 of the security review of 2026-12-01). Signing is built,
// but with no trusted key it is off and unsigned packages install: that must never be silent, so the daemon says it once
// at start and `fardeskd status` says it every time.
import type { Logger } from "../core/log.js";
import { PUBLISHER_KEYS, trustedKeysOf } from "./publisherKey.js";
import type { TrustedKey } from "./publisherKey.js";

export const SIGNING_OFF_LINE = "update signing: off, no publisher key is trusted on this computer, so it installs unsigned release packages";

/** The one status line: off, or on with the ids of the trusted keys. */
export const signingLine = (trusted: readonly TrustedKey[]): string =>
  trusted.length === 0 ? SIGNING_OFF_LINE : `update signing: on, trusted publisher keys: ${trusted.map((key) => key.id).join(", ")}`;

/**
 * The keys the daemon starts with (trustedKeysOf: `publisher`, by default the source's PUBLISHER_KEYS, plus the config's),
 * and one warning while there is none; nothing once one is trusted.
 */
export function trustedKeysAtStart(configured: readonly string[], log: Logger, publisher: readonly string[] = PUBLISHER_KEYS): TrustedKey[] {
  const trusted = trustedKeysOf(configured, publisher);
  if (trusted.length === 0) log.warn("update_signing_off", { detail: `${SIGNING_OFF_LINE} (public/docs/RELEASE-SIGNING.md)` });
  return trusted;
}
