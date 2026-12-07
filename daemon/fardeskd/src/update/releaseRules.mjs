// @ts-check
// Signed release packages (public/docs/RELEASE-SIGNING.md): the publisher signs one short statement per package (format,
// version, SHA-256 of the package bytes) with Ed25519; a daemon checks it against its trusted keys before a byte of the
// package is written to disk or unpacked. These are the rules that decide whether a package is accepted, written once as
// a plain Node module (node: imports only), so the daemon, the release signer and scripts/setup.sh all run the same code.
import { createHash, createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { ReleaseRuleError, keyIdOf, publicKeyLineOf } from "./releaseKeys.mjs";

export const SIGNATURE_FORMAT = "fardesk-release-v1";
/** A signature document is about 250 bytes; anything far larger is not one. */
export const MAX_SIGNATURE_BYTES = 4096;

// A version holds no space and no line break, so the statement cannot be read two ways.
const VERSION_PATTERN = /^[0-9A-Za-z.+-]{1,64}$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const KEY_ID_PATTERN = /^[0-9a-f]{16}$/;
const SIGNATURE_PATTERN = /^[A-Za-z0-9+/]{86}==$/;

/**
 * The signature document: served as JSON by GET /v1/update/signature, sent base64-encoded in X-Fardesk-Package-Signature.
 * @typedef {{ format: "fardesk-release-v1"; version: string; sha256: string; keyId: string; signature: string }} ReleaseSignature
 */

/**
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export const sha256Hex = (bytes) => createHash("sha256").update(bytes).digest("hex");

/**
 * The exact bytes that are signed: three lines, UTF-8, each ending in a line feed.
 * @param {string} version
 * @param {string} sha256
 * @returns {Buffer}
 */
export const statementOf = (version, sha256) => Buffer.from(`${SIGNATURE_FORMAT}\nversion ${version}\nsha256 ${sha256}\n`, "utf8");

/**
 * Signs a package (the release tooling and the tests). `privateKeyPem`: the publisher's Ed25519 key, PKCS#8 PEM.
 * @param {Uint8Array} bytes
 * @param {string} version
 * @param {string} privateKeyPem
 * @returns {ReleaseSignature}
 */
export function signRelease(bytes, version, privateKeyPem) {
  if (!VERSION_PATTERN.test(version)) throw new ReleaseRuleError("invalid_request", `"${version}" cannot be signed: a version is 1 to 64 letters, digits, dots, plus and minus signs`);
  const privateKey = createPrivateKey(privateKeyPem);
  if (privateKey.asymmetricKeyType !== "ed25519") throw new ReleaseRuleError("invalid_request", "the publisher key is not an Ed25519 private key");
  const sha256 = sha256Hex(bytes);
  const publicKey = createPublicKey(privateKey);
  const keyId = keyIdOf(Buffer.from(publicKeyLineOf(publicKey).slice("ed25519:".length), "base64"));
  return { format: SIGNATURE_FORMAT, version, sha256, keyId, signature: sign(null, statementOf(version, sha256), privateKey).toString("base64") };
}

/**
 * @param {unknown} value
 * @param {RegExp} pattern
 * @returns {value is string}
 */
const matches = (value, pattern) => typeof value === "string" && pattern.test(value);

/**
 * Reads a signature document; null when it is no readable `fardesk-release-v1` document.
 * @param {string} text
 * @returns {ReleaseSignature | null}
 */
export function readSignature(text) {
  if (Buffer.byteLength(text, "utf8") > MAX_SIGNATURE_BYTES) return null;
  /** @type {Record<string, unknown>} */
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const { format, version, sha256, keyId, signature } = parsed;
  if (format !== SIGNATURE_FORMAT || !matches(version, VERSION_PATTERN) || !matches(sha256, SHA256_PATTERN)) return null;
  if (!matches(keyId, KEY_ID_PATTERN) || !matches(signature, SIGNATURE_PATTERN)) return null;
  return { format, version, sha256, keyId, signature };
}

/**
 * @param {string} message
 * @returns {ReleaseRuleError}
 */
const refuse = (message) => new ReleaseRuleError("forbidden", message);

/**
 * Checks `signatureText` for exactly these bytes against the trusted keys and returns the signed statement; every
 * failure throws `forbidden` with a sentence the app can show. Call it only when at least one key is trusted.
 * @param {Uint8Array} bytes
 * @param {string | null} signatureText
 * @param {readonly import("./releaseKeys.mjs").TrustedKey[]} trusted
 * @returns {ReleaseSignature}
 */
export function verifyRelease(bytes, signatureText, trusted) {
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

/**
 * The signed version must be the version inside the package (its own package.json).
 * @param {string} version
 * @param {ReleaseSignature | null} signed
 */
export function checkSignedVersion(version, signed) {
  // Stops a signed statement that travels with a package of another version (a build mix-up or an edited package.json).
  if (signed !== null && signed.version !== version) throw refuse(`the package is version ${version}, but its signature is for version ${signed.version}`);
}
