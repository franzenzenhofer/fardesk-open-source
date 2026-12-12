// Self-update of this machine: serve the installed release package, take a new one, install it in the background.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { UpdateStatus } from "../contract/schema.js";
import { PRIVATE_DIR_MODE, PRIVATE_FILE_MODE } from "../config/fileModes.js";
import { FardeskError } from "../core/errors.js";
import { isOlder } from "../core/semver.js";
import { releaseInstaller, startInstaller, unpackRelease } from "./installer.js";
import type { InstallerFactory } from "./installer.js";
import { sha256Hex } from "../auth/tokenCrypto.js";
import { createOwnPackage } from "./ownPackage.js";
import { removeUnpacked } from "./packageCheck.js";
import { INSTALL_DIR, RELEASE_SIGNATURE_FILE, updatePaths } from "./paths.js";
import type { UpdatePaths } from "./paths.js";
import { trustedKeysOf } from "./publisherKey.js";
import type { TrustedKey } from "./publisherKey.js";
import * as rules from "./releaseRules.mjs";
import { asFardeskError } from "./ruleErrors.js";
import { readSignature, verifyRelease } from "./signature.js";
import type { ReleaseSignature } from "./signature.js";
import { createTracker, DEFAULT_STALE_MS } from "./tracker.js";

export { MAX_UPDATE_PACKAGE_BYTES } from "./releaseFiles.mjs";

export type UpdaterOptions = {
  stateDir: string;
  machineName: string;
  /** This daemon's own version: a running update to exactly this version is done once a daemon of it runs and the installer has exited. */
  ownVersion: string;
  /** The folder this daemon is installed in (default: the parent of its dist/). */
  installDir?: string;
  installer?: InstallerFactory;
  /** The keys a package must be signed with (default: the publisher keys in the source). Empty = unsigned packages install as before. */
  trustedKeys?: readonly TrustedKey[];
  now?: () => Date;
  staleMs?: number;
};

/** What a caller sends with a package: its signature document (null: none), and force (the route allows it only for this machine's master token). */
export type UpdateRequest = { signature: string | null; force: boolean };
const PLAIN_REQUEST: UpdateRequest = { signature: null, force: false };

export type Updater = {
  status(): UpdateStatus;
  /** The installed release package; `not_found` when this install has none. */
  readPackage(): Buffer<ArrayBuffer>;
  /** The signature document of the installed package; null when it has none. */
  readSignature(): string | null;
  /** While at least one key is trusted: checks the signature of `bytes` and returns the signed statement (403 `forbidden` when it fails). Null when no key is trusted. */
  verifyPackage(bytes: Uint8Array, signature: string | null): ReleaseSignature | null;
  /** Checks the hash and the signature, unpacks, refuses a package that is not newer than this daemon unless forced, marks the update running and starts the installer. Returns at once. */
  start(bytes: Uint8Array, sha256: string, request?: UpdateRequest): Promise<void>;
};

/** The signed version must be the version inside the package (its own package.json); also used by `fardeskd release-check`. */
export const checkSignedVersion = (version: string, signed: ReleaseSignature | null): void => { asFardeskError(() => { rules.checkSignedVersion(version, signed); }); };

/** The version check after the package is unpacked (its own package.json says which version it is). */
function checkVersion(version: string, signed: ReleaseSignature | null, own: string, force: boolean): void {
  checkSignedVersion(version, signed);
  // Stops a rollback to an older, perhaps vulnerable, package; force is the owner's own way back.
  if (!force && !isOlder(own, version)) throw new FardeskError("invalid_request", `the package is version ${version}, which is not newer than the running version ${own}; only this machine's own master token can force an older or the same version`);
}

/** The installer copies the unpacked folder over the install folder: the signature goes with it, a stale one from the package never does. */
function keepSignature(paths: UpdatePaths, text: string | null): void {
  const file = join(paths.unpackedDir, RELEASE_SIGNATURE_FILE);
  rmSync(file, { force: true, recursive: true });
  if (text !== null) writeFileSync(file, text, { mode: 0o644, flag: "wx" });
}

type Staging = {
  paths: UpdatePaths;
  installDir: string;
  installer: InstallerFactory;
  options: UpdaterOptions;
  tracker: ReturnType<typeof createTracker>;
  verifyPackage: Updater["verifyPackage"];
};

/** A refused package leaves nothing behind: neither the package as received nor its unpacked tree (#353). */
function discardStaged(paths: UpdatePaths): void {
  removeUnpacked(paths.unpackedDir);
  rmSync(paths.stagedPackage, { force: true });
}

/** Writes and unpacks the package and checks what it says it is; on any refusal (also the check's) the staged files are removed again. */
async function stageChecked<T>(paths: UpdatePaths, bytes: Uint8Array, check: (version: string) => T): Promise<{ version: string; checked: T }> {
  mkdirSync(paths.dir, { recursive: true, mode: PRIVATE_DIR_MODE });
  writeFileSync(paths.stagedPackage, bytes, { mode: PRIVATE_FILE_MODE });
  try {
    const version = await unpackRelease(paths);
    return { version, checked: check(version) };
  } catch (error) {
    discardStaged(paths);
    throw error;
  }
}

async function stageAndInstall(context: Staging, bytes: Uint8Array, sha256: string, request: UpdateRequest): Promise<void> {
  const { paths, tracker, options } = context;
  // Stops a package changed on the way (or a wrong body); the signature check below covers who made it.
  if (sha256Hex(bytes) !== sha256.toLowerCase()) throw new FardeskError("invalid_request", "the package does not match its X-Fardesk-Package-Sha256 header");
  // Checked before a byte of the package is written or unpacked.
  const signed = context.verifyPackage(bytes, request.signature);
  // Kept when it was checked, or (no key trusted here) when it at least belongs to these bytes: this machine can then pass it on.
  const belongs = signed !== null || readSignature(request.signature ?? "")?.sha256 === sha256Hex(bytes);
  // The order of the refusals is what apps see (hash, signature, version, installer); each one removes the staged files.
  const { version, checked: install } = await stageChecked(paths, bytes, (unpacked) => {
    checkVersion(unpacked, signed, options.ownVersion, request.force);
    keepSignature(paths, belongs ? request.signature : null);
    return context.installer({ packagePath: paths.stagedPackage, packageDir: paths.unpackedDir, installDir: context.installDir, machineName: options.machineName });
  });
  tracker.begin(version);
  startInstaller(install, paths, (error) => { tracker.fail(`the installer could not start: ${error.message}`); });
}

export function createUpdater(options: UpdaterOptions): Updater {
  const paths = updatePaths(options.stateDir);
  const installDir = options.installDir ?? INSTALL_DIR;
  const trusted = options.trustedKeys ?? trustedKeysOf([]);
  const own = createOwnPackage(installDir);
  let staging = false;
  const tracker = createTracker({ paths, ownVersion: options.ownVersion, now: options.now ?? ((): Date => new Date()), staleMs: options.staleMs ?? DEFAULT_STALE_MS });
  // The enforcement depends only on this machine's own trusted keys, never on what a caller or a peer says it can do.
  const verifyPackage = (bytes: Uint8Array, signature: string | null): ReleaseSignature | null => (trusted.length === 0 ? null : verifyRelease(bytes, signature, trusted));
  const context: Staging = { paths, installDir, installer: options.installer ?? releaseInstaller, options, tracker, verifyPackage };
  return {
    status: () => ({ ...tracker.current(), packageSha256: own.sha256() }),
    readPackage: () => own.read(),
    readSignature: () => own.signature(),
    verifyPackage,
    async start(bytes, sha256, request = PLAIN_REQUEST): Promise<void> {
      // F12: one update at a time. The lock is taken before anything is staged and held until the update is marked running (or failed), so a second request cannot replace the verified bytes or the unpacked folder of the first.
      if (staging || tracker.current().state === "running") throw new FardeskError("conflict", "an update is already running on this machine");
      staging = true;
      try {
        await stageAndInstall(context, bytes, sha256, request);
      } finally {
        staging = false;
      }
    },
  };
}
