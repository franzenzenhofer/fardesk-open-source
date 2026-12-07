// The keys whose signature makes a release package installable (public/docs/RELEASE-SIGNING.md). The list and every rule
// about key lines live once, in the plain Node module releaseKeys.mjs (so scripts/setup.sh can check a package from a fresh
// checkout without `npm ci`); this file is its typed face for the daemon.
import type { KeyObject } from "node:crypto";
import * as rules from "./releaseKeys.mjs";
import type { TrustedKey } from "./releaseKeys.mjs";
import { asFardeskError } from "./ruleErrors.js";

export type { TrustedKey };

/** The publisher's public keys, one line each (`ed25519:` and the raw key in base64); see releaseKeys.mjs. */
export const PUBLISHER_KEYS: readonly string[] = rules.PUBLISHER_KEYS;

/** A short name for a key: the first 16 hex characters of the SHA-256 of its raw bytes. Public, safe to show. */
export const keyIdOf = (raw: Uint8Array): string => rules.keyIdOf(raw);

/** The line for PUBLISHER_KEYS or `update.trustedKeys` of an Ed25519 public key. */
export const publicKeyLineOf = (key: KeyObject): string => asFardeskError(() => rules.publicKeyLineOf(key));

/** A new publisher key pair: the private key as PKCS#8 PEM (for the secret store) and the public line (for the source). */
export const makePublisherKeyPair = (): { privatePem: string; publicLine: string } => rules.makePublisherKeyPair();

/** Parses one key line; a malformed line throws (`where` names it in the message, the line itself is not repeated). */
export const parsePublicKeyLine = (line: string, where?: string): TrustedKey => asFardeskError(() => rules.parsePublicKeyLine(line, where));

/** The keys a daemon trusts: the publisher's from the source plus the self-builder's from the config; a malformed line fails. */
export const trustedKeysOf = (configured: readonly string[], publisher: readonly string[] = PUBLISHER_KEYS): TrustedKey[] => asFardeskError(() => rules.trustedKeysOf(configured, publisher));
