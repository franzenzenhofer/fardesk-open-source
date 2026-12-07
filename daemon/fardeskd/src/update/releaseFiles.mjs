// @ts-check
// The check of a release package on disk before an install from the repository (scripts/setup.sh, scripts/update.sh,
// through `fardeskd release-check` or `node release-check.mjs`): the same signature check (verifyRelease) and the same
// signed-version check as POST /v1/machine/update, plus the version the repository asks for and no silent step back to
// an older version. A plain Node module (node: imports only): the package is judged and its version read from the
// gzipped bytes themselves, so nothing is unpacked and no dependency is installed to check a signature.
import { existsSync, readFileSync, statSync } from "node:fs";
import { RELEASE_PACKAGE_LIMITS, inspectPackage, releaseVersionOf } from "./packageRules.mjs";
import { ReleaseRuleError } from "./releaseKeys.mjs";
import { checkSignedVersion, verifyRelease } from "./releaseRules.mjs";
import { compareVersions } from "./releaseVersion.mjs";

/** The biggest release package an update takes (a package is about 1 MB). */
export const MAX_UPDATE_PACKAGE_BYTES = 20_000_000;

/** @typedef {{ packagePath: string; signaturePath: string }} ReleaseFiles */

/**
 * @typedef {object} ReleaseExpectation
 * @property {string} ownVersion The version of the daemon that checks: a package older than it is refused unless `allowOlder`.
 * @property {string | null} expectVersion The version the repository asks for (its VERSION file at the tag or branch); null: any.
 * @property {boolean} allowOlder The owner named an older version on purpose (`fardeskd update <tag>`, or setup.sh from a checkout of it).
 */

/** @typedef {{ version: string; keyId: string }} CheckedRelease */

/**
 * @param {string} path
 * @returns {Buffer}
 */
function readPackage(path) {
  if (!existsSync(path)) throw new ReleaseRuleError("not_found", `there is no release package at ${path}`);
  // Stops a file far larger than any release before it is read into memory.
  if (statSync(path).size > MAX_UPDATE_PACKAGE_BYTES) throw new ReleaseRuleError("invalid_request", `${path} is larger than ${MAX_UPDATE_PACKAGE_BYTES} bytes: it is not a release package`);
  return readFileSync(path);
}

/**
 * Checks a package and its signature document against the trusted keys; throws a ReleaseRuleError with a sentence the
 * scripts print on every failure. Call it only when at least one key is trusted. The signature is checked before the
 * package is read, as on the update route.
 * @param {ReleaseFiles} files
 * @param {readonly import("./releaseKeys.mjs").TrustedKey[]} trusted
 * @param {ReleaseExpectation} expectation
 * @returns {Promise<CheckedRelease>}
 */
export async function checkReleaseFiles(files, trusted, expectation) {
  const bytes = readPackage(files.packagePath);
  const signatureText = existsSync(files.signaturePath) ? readFileSync(files.signaturePath, "utf8") : null;
  const signed = verifyRelease(bytes, signatureText, trusted);
  const facts = await inspectPackage(bytes, RELEASE_PACKAGE_LIMITS);
  const version = releaseVersionOf(facts.manifest, facts.hasInstallScript);
  checkSignedVersion(version, signed);
  // Stops a signed package of another release being served for the version the checkout is moved to.
  if (expectation.expectVersion !== null && version !== expectation.expectVersion) {
    throw new ReleaseRuleError("forbidden", `the repository asks for version ${expectation.expectVersion}, but the package is version ${version}`);
  }
  // Stops a remote that serves an older signed release as the newest one (a rollback to a version with a known hole).
  if (!expectation.allowOlder && compareVersions(version, expectation.ownVersion) < 0) {
    throw new ReleaseRuleError("invalid_request", `the package is version ${version}, older than the installed version ${expectation.ownVersion}: an older version installs only when it is named (fardeskd update <tag>)`);
  }
  return { version, keyId: signed.keyId };
}
