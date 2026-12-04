// Signed release packages (public/docs/RELEASE-SIGNING.md): the publisher signs one short statement per package (format,
// version, SHA-256 of the package bytes) with Ed25519; a daemon checks it against its trusted keys before a byte of the
// package is written to disk or unpacked. node:crypto only.
import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { z } from "zod";
import { sha256Hex } from "../auth/tokenCrypto.js";
import { FardeskError } from "../core/errors.js";
import { parsePublicKeyLine, publicKeyLineOf } from "./publisherKey.js";
import type { TrustedKey } from "./publisherKey.js";

export const SIGNATURE_FORMAT = "fardesk-release-v1";
/** A signature document is about 250 bytes; anything far larger is not one. */
export const MAX_SIGNATURE_BYTES = 4096;

// A version holds no space and no line break, so the statement cannot be read two ways.
const VERSION_PATTERN = /^[0-9A-Za-z.+-]{1,64}$/;

/** The signature document: served as JSON by GET /v1/update/signature, sent base64-encoded in X-Fardesk-Package-Signature. */
export const releaseSignatureSchema = z.object({
  format: z.literal(SIGNATURE_FORMAT),
  version: z.string().regex(VERSION_PATTERN),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  keyId: z.string().regex(/^[0-9a-f]{16}$/),
  signature: z.string().regex(/^[A-Za-z0-9+/]{86}==$/),
});
export type ReleaseSignature = z.infer<typeof releaseSignatureSchema>;

/** The exact bytes that are signed: three lines, UTF-8, each ending in a line feed. */
export const statementOf = (version: string, sha256: string): Buffer => Buffer.from(`${SIGNATURE_FORMAT}\nversion ${version}\nsha256 ${sha256}\n`, "utf8");

/** Signs a package (the release tooling and the tests). `privateKeyPem`: the publisher's Ed25519 key, PKCS#8 PEM. */
export function signRelease(bytes: Uint8Array, version: string, privateKeyPem: string): ReleaseSignature {
  if (!VERSION_PATTERN.test(version)) throw new FardeskError("invalid_request", `"${version}" cannot be signed: a version is 1 to 64 letters, digits, dots, plus and minus signs`);
  const privateKey = createPrivateKey(privateKeyPem);
  if (privateKey.asymmetricKeyType !== "ed25519") throw new FardeskError("invalid_request", "the publisher key is not an Ed25519 private key");
  const sha256 = sha256Hex(bytes);
  const keyId = parsePublicKeyLine(publicKeyLineOf(createPublicKey(privateKey))).id;
  return { format: SIGNATURE_FORMAT, version, sha256, keyId, signature: sign(null, statementOf(version, sha256), privateKey).toString("base64") };
}

/** Reads a signature document; null when it is no readable `fardesk-release-v1` document. */
export function readSignature(text: string): ReleaseSignature | null {
  if (Buffer.byteLength(text, "utf8") > MAX_SIGNATURE_BYTES) return null;
  try {
    const parsed = releaseSignatureSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const refuse = (message: string): FardeskError => new FardeskError("forbidden", message);

/**
 * Checks `signatureText` for exactly these bytes against the trusted keys and returns the signed statement; every
 * failure throws 403 `forbidden` with a sentence the app can show. Call it only when at least one key is trusted.
 */
export function verifyRelease(bytes: Uint8Array, signatureText: string | null, trusted: readonly TrustedKey[]): ReleaseSignature {
  // Stops an unsigned package: from any token holder, a compromised peer, or an older peer that knows no signatures.
  if (signatureText === null) throw refuse("this machine installs only signed release packages, and this package came without a signature: update it from a machine that has the signed release");
  // Stops a malformed or oversized document before any of it is used.
  const signed = readSignature(signatureText);
  if (signed === null) throw refuse(`the signature of the package is not a readable ${SIGNATURE_FORMAT} signature`);
  // Stops a valid signature of one package being sent with other bytes: the digest is taken over the bytes that get unpacked.
  const sha256 = sha256Hex(bytes);
  if (signed.sha256 !== sha256) throw refuse("the signature belongs to another package: its SHA-256 differs from the package that was sent");
  // Stops a package signed with a key of one's own making.
  const key = trusted.find((candidate) => candidate.id === signed.keyId);
  if (key === undefined) throw refuse(`the package is signed with key ${signed.keyId}, which this machine does not trust`);
  // Stops a forged signature, or a statement whose version was changed after signing.
  if (!verify(null, statementOf(signed.version, sha256), key.key, Buffer.from(signed.signature, "base64"))) {
    throw refuse("the signature of the package does not verify: the package or its signature was changed");
  }
  return signed;
}

