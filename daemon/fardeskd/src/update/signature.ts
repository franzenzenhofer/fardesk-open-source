// Signed release packages (public/docs/RELEASE-SIGNING.md): the publisher signs one short statement per package (format,
// version, SHA-256 of the package bytes) with Ed25519; a daemon checks it against its trusted keys before a byte of the
// package is written to disk or unpacked. The rules live once, in the plain Node module releaseRules.mjs; this file is
// its typed face for the daemon.
import * as rules from "./releaseRules.mjs";
import type { ReleaseSignature } from "./releaseRules.mjs";
import type { TrustedKey } from "./publisherKey.js";
import { asFardeskError } from "./ruleErrors.js";

export type { ReleaseSignature };

export const SIGNATURE_FORMAT = rules.SIGNATURE_FORMAT;
/** A signature document is about 250 bytes; anything far larger is not one. */
export const MAX_SIGNATURE_BYTES = rules.MAX_SIGNATURE_BYTES;

/** The exact bytes that are signed: three lines, UTF-8, each ending in a line feed. */
export const statementOf = (version: string, sha256: string): Buffer => rules.statementOf(version, sha256);

/** Signs a package (the release tooling and the tests). `privateKeyPem`: the publisher's Ed25519 key, PKCS#8 PEM. */
export const signRelease = (bytes: Uint8Array, version: string, privateKeyPem: string): ReleaseSignature => asFardeskError(() => rules.signRelease(bytes, version, privateKeyPem));

/** Reads a signature document; null when it is no readable `fardesk-release-v1` document. */
export const readSignature = (text: string): ReleaseSignature | null => rules.readSignature(text);

/**
 * Checks `signatureText` for exactly these bytes against the trusted keys and returns the signed statement; every
 * failure throws 403 `forbidden` with a sentence the app can show. Call it only when at least one key is trusted.
 */
export const verifyRelease = (bytes: Uint8Array, signatureText: string | null, trusted: readonly TrustedKey[]): ReleaseSignature => asFardeskError(() => rules.verifyRelease(bytes, signatureText, trusted));
