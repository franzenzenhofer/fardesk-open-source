// The check of a release package on disk before an install from the repository (scripts/setup.sh, scripts/update.sh,
// through `fardeskd release-check`): the same signature check (verifyRelease) and the same signed-version check as
// POST /v1/machine/update, plus the version the repository asks for and no silent step back to an older version.
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FardeskError } from "../core/errors.js";
import { compareVersions } from "../core/semver.js";
import { unpackRelease } from "./installer.js";
import { updatePaths } from "./paths.js";
import type { TrustedKey } from "./publisherKey.js";
import { verifyRelease } from "./signature.js";
import { checkSignedVersion, MAX_UPDATE_PACKAGE_BYTES } from "./updater.js";

export type ReleaseFiles = { packagePath: string; signaturePath: string };

export type ReleaseExpectation = {
  /** The version of the daemon that checks: a package older than it is refused unless `allowOlder`. */
  ownVersion: string;
  /** The version the repository asks for (its VERSION file at the tag or branch); null: any. */
  expectVersion: string | null;
  /** The owner named an older version on purpose (`fardeskd update <tag>`, or setup.sh from a checkout of it). */
  allowOlder: boolean;
};

export type CheckedRelease = { version: string; keyId: string };

function readPackage(path: string): Buffer {
  if (!existsSync(path)) throw new FardeskError("not_found", `there is no release package at ${path}`);
  // Stops a file far larger than any release before it is read into memory.
  if (statSync(path).size > MAX_UPDATE_PACKAGE_BYTES) throw new FardeskError("invalid_request", `${path} is larger than ${MAX_UPDATE_PACKAGE_BYTES} bytes: it is not a release package`);
  return readFileSync(path);
}

/** The version inside the package, read from a copy of the checked bytes (never from the file again, which could have changed meanwhile). */
async function versionInside(bytes: Buffer): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "fardesk-release-check-"));
  try {
    const paths = { ...updatePaths(dir), stagedPackage: join(dir, "release.tgz") };
    writeFileSync(paths.stagedPackage, bytes, { mode: 0o600 });
    return await unpackRelease(paths);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Checks a package and its signature document against the trusted keys; throws a FardeskError with a sentence the
 * scripts print on every failure. Call it only when at least one key is trusted. The signature is checked before the
 * package is unpacked, as on the update route.
 */
export async function checkReleaseFiles(files: ReleaseFiles, trusted: readonly TrustedKey[], expectation: ReleaseExpectation): Promise<CheckedRelease> {
  const bytes = readPackage(files.packagePath);
  const signatureText = existsSync(files.signaturePath) ? readFileSync(files.signaturePath, "utf8") : null;
  const signed = verifyRelease(bytes, signatureText, trusted);
  const version = await versionInside(bytes);
  checkSignedVersion(version, signed);
  // Stops a signed package of another release being served for the version the checkout is moved to.
  if (expectation.expectVersion !== null && version !== expectation.expectVersion) {
    throw new FardeskError("forbidden", `the repository asks for version ${expectation.expectVersion}, but the package is version ${version}`);
  }
  // Stops a remote that serves an older signed release as the newest one (a rollback to a version with a known hole).
  if (!expectation.allowOlder && compareVersions(version, expectation.ownVersion) < 0) {
    throw new FardeskError("invalid_request", `the package is version ${version}, older than the installed version ${expectation.ownVersion}: an older version installs only when it is named (fardeskd update <tag>)`);
  }
  return { version, keyId: signed.keyId };
}
