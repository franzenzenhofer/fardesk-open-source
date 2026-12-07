// The check of a release package on disk before an install from the repository (scripts/setup.sh, scripts/update.sh,
// through `fardeskd release-check`): the same signature check (verifyRelease) and the same signed-version check as
// POST /v1/machine/update, plus the version the repository asks for and no silent step back to an older version. The
// rules live once, in the plain Node module releaseFiles.mjs (setup.sh runs it without `npm ci`); this is its typed face.
import { checkReleaseFiles as check } from "./releaseFiles.mjs";
import type { CheckedRelease, ReleaseExpectation, ReleaseFiles } from "./releaseFiles.mjs";
import type { TrustedKey } from "./publisherKey.js";
import { asFardeskErrorAsync } from "./ruleErrors.js";

export type { CheckedRelease, ReleaseExpectation, ReleaseFiles };

/**
 * Checks a package and its signature document against the trusted keys; throws a FardeskError with a sentence the
 * scripts print on every failure. Call it only when at least one key is trusted.
 */
export const checkReleaseFiles = (files: ReleaseFiles, trusted: readonly TrustedKey[], expectation: ReleaseExpectation): Promise<CheckedRelease> =>
  asFardeskErrorAsync(() => check(files, trusted, expectation));
