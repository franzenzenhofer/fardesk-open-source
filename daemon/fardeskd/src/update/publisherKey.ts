// The keys whose signature makes a release package installable (public/docs/RELEASE-SIGNING.md). Only public keys live
// here; the publisher's private key never enters a tracked file.
import { createHash, createPublicKey, generateKeyPairSync } from "node:crypto";
import type { KeyObject } from "node:crypto";
import { FardeskError } from "../core/errors.js";

/**
 * The publisher's public keys, one line each: "ed25519:" and the 32-byte raw public key in base64 (44 characters).
 *
 * The publisher key was made on 2026-12-04 for the public store release. A daemon that trusts a key (this list or the
 * config's `update.trustedKeys`) installs only packages signed by a trusted key; with both empty (a self-builder who
 * removes this line) it installs unsigned packages as before.
 *
 * A key pair is made with one command in daemon/fardeskd. The private key (PKCS#8 PEM) goes to stdout, straight into
 * the secret store, and never touches the disk; the public line to paste here goes to stderr:
 *
 *   npx tsx scripts/release-key.ts make | pass insert --multiline <secret store entry>
 *
 * Then set FARDESK_PUBLISHER_KEY_COMMAND in fardesk.env to the command that prints it again (for example
 * `pass show <secret store entry>`): the release signs its package with it.
 */
export const PUBLISHER_KEYS: readonly string[] = ["ed25519:Y6OLhaDXNBlIhFqQmbVviU8x5M4nAUI5KSKbVm78vAs="];

export type TrustedKey = { id: string; key: KeyObject };

const KEY_PREFIX = "ed25519:";
const RAW_KEY_BYTES = 32;
const KEY_LINE = /^ed25519:([A-Za-z0-9+/]{43}=)$/;
const KEY_ID_HEX = 16;

/** A short name for a key: the first 16 hex characters of the SHA-256 of its raw bytes. Public, safe to show. */
export const keyIdOf = (raw: Uint8Array): string => createHash("sha256").update(raw).digest("hex").slice(0, KEY_ID_HEX);

/** The line for PUBLISHER_KEYS or `update.trustedKeys` of an Ed25519 public key. */
export function publicKeyLineOf(key: KeyObject): string {
  const { x } = key.export({ format: "jwk" });
  if (key.asymmetricKeyType !== "ed25519" || x === undefined) throw new FardeskError("invalid_request", "not an Ed25519 key");
  return `${KEY_PREFIX}${Buffer.from(x, "base64url").toString("base64")}`;
}

/** A new publisher key pair: the private key as PKCS#8 PEM (for the secret store) and the public line (for the source). */
export function makePublisherKeyPair(): { privatePem: string; publicLine: string } {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return { privatePem: privateKey.export({ type: "pkcs8", format: "pem" }), publicLine: publicKeyLineOf(publicKey) };
}

/** Parses one key line; a malformed line throws (`where` names it in the message, the line itself is not repeated). */
export function parsePublicKeyLine(line: string, where = "a publisher key"): TrustedKey {
  const encoded = KEY_LINE.exec(line)?.[1];
  const raw = encoded === undefined ? Buffer.alloc(0) : Buffer.from(encoded, "base64");
  if (raw.length !== RAW_KEY_BYTES) throw new FardeskError("invalid_request", `${where} is not a key line: expected "${KEY_PREFIX}" and the 32-byte public key in base64`);
  const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: raw.toString("base64url") }, format: "jwk" });
  return { id: keyIdOf(raw), key };
}

/**
 * The keys a daemon trusts: the publisher's from the source plus the self-builder's from the config. Every line must
 * parse: a malformed line fails here instead of being skipped, because a skipped key could leave the set empty and so
 * turn the signature check off without anybody noticing.
 */
export function trustedKeysOf(configured: readonly string[], publisher: readonly string[] = PUBLISHER_KEYS): TrustedKey[] {
  const parsed = [
    ...publisher.map((line, index) => parsePublicKeyLine(line, `publisher key ${index + 1} in the source`)),
    ...configured.map((line, index) => parsePublicKeyLine(line, `update.trustedKeys entry ${index + 1}`)),
  ];
  return parsed.filter((entry, index) => parsed.findIndex((other) => other.id === entry.id) === index);
}
