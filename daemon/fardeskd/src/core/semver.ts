// Version comparison for release numbers like 4.2.0 or 4.3.0-beta.1 (a pre-release is older than its release). The
// comparison lives once, in the plain Node module update/releaseVersion.mjs (the install scripts run it without `npm ci`).
import { compareVersions as compare } from "../update/releaseVersion.mjs";
import { asFardeskError } from "../update/ruleErrors.js";

/** -1 when `a` is older than `b`, 0 when equal, 1 when newer. Throws `invalid_request` for a text that is no version. */
export const compareVersions = (a: string, b: string): number => asFardeskError(() => compare(a, b));

export const isOlder = (version: string, than: string): boolean => compareVersions(version, than) < 0;
