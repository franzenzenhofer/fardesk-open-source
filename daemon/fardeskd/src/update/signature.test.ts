// The signature of a release package: the exact statement that is signed, and every refusal of the check.
import { generateKeyPairSync, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { sha256Hex } from "../auth/tokenCrypto.js";
import { makePublisherKeyPair, parsePublicKeyLine } from "./publisherKey.js";
import { MAX_SIGNATURE_BYTES, readSignature, signRelease, statementOf, verifyRelease } from "./signature.js";

const PACKAGE = Buffer.from("a release package, as bytes");
const publisher = makePublisherKeyPair();
const publisherKey = parsePublicKeyLine(publisher.publicLine);
const trusted = [publisherKey];
const signedText = (bytes: Uint8Array = PACKAGE, version = "4.24.0", pem = publisher.privatePem): string => JSON.stringify(signRelease(bytes, version, pem));

describe("the signed statement", () => {
  it("is three lines: the format, the version and the SHA-256 of the package", () => {
    expect(statementOf("4.24.0", "ab".repeat(32)).toString("utf8")).toBe(`fardesk-release-v1\nversion 4.24.0\nsha256 ${"ab".repeat(32)}\n`);
  });

  it("is what the signature covers: plain node:crypto verifies the document against the documented statement", () => {
    const signed = signRelease(PACKAGE, "4.24.0", publisher.privatePem);
    expect(signed).toMatchObject({ format: "fardesk-release-v1", version: "4.24.0", sha256: sha256Hex(PACKAGE), keyId: publisherKey.id });
    const statement = Buffer.from(`fardesk-release-v1\nversion 4.24.0\nsha256 ${sha256Hex(PACKAGE)}\n`);
    expect(verify(null, statement, publisherKey.key, Buffer.from(signed.signature, "base64"))).toBe(true);
  });

  it("refuses to sign with a key that is not Ed25519 or a version that holds a space or a line break", () => {
    const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });
    expect(() => signRelease(PACKAGE, "4.24.0", rsa)).toThrow("not an Ed25519 private key");
    expect(() => signRelease(PACKAGE, "4.24.0\nsha256 x", publisher.privatePem)).toThrow("cannot be signed");
    expect(() => signRelease(PACKAGE, "4.24 .0", publisher.privatePem)).toThrow("cannot be signed");
  });
});

describe("verifyRelease", () => {
  it("returns the signed statement for the right bytes, signature and key", () => {
    expect(verifyRelease(PACKAGE, signedText(), trusted)).toMatchObject({ version: "4.24.0", sha256: sha256Hex(PACKAGE) });
  });

  it("refuses a package without a signature", () => {
    expect(() => verifyRelease(PACKAGE, null, trusted)).toThrow("came without a signature");
  });

  it("refuses a document that is not a signature, and one that is far too large", () => {
    for (const text of ["", "{}", "not json", JSON.stringify({ ...JSON.parse(signedText()) as object, format: "fardesk-release-v2" }), " ".repeat(MAX_SIGNATURE_BYTES) + signedText()]) {
      expect(() => verifyRelease(PACKAGE, text, trusted), text.slice(0, 40)).toThrow("not a readable fardesk-release-v1 signature");
    }
  });

  it("refuses the signature of one package sent with other bytes", () => {
    expect(() => verifyRelease(Buffer.from("other bytes"), signedText(), trusted)).toThrow("belongs to another package");
  });

  it("refuses a package signed with a key this machine does not trust, and any package when the trusted set is empty", () => {
    const stranger = makePublisherKeyPair();
    const text = signedText(PACKAGE, "4.24.0", stranger.privatePem);
    expect(() => verifyRelease(PACKAGE, text, trusted)).toThrow(`signed with key ${parsePublicKeyLine(stranger.publicLine).id}, which this machine does not trust`);
    expect(() => verifyRelease(PACKAGE, signedText(), [])).toThrow("which this machine does not trust");
  });

  it("refuses a document whose version or signature was changed after signing, or that claims a trusted key it was not made with", () => {
    const signed = JSON.parse(signedText()) as Record<string, string>;
    const forged = JSON.parse(signedText(PACKAGE, "4.24.0", makePublisherKeyPair().privatePem)) as Record<string, string>;
    const changed = [{ ...signed, version: "9.9.9" }, { ...signed, signature: forged["signature"] ?? "" }, { ...forged, keyId: signed["keyId"] ?? "" }];
    for (const document of changed) expect(() => verifyRelease(PACKAGE, JSON.stringify(document), trusted)).toThrow("does not verify");
  });

  it("answers 403 forbidden for every refusal, and reads only a well-formed document", () => {
    try {
      verifyRelease(PACKAGE, null, trusted);
    } catch (error) {
      expect((error as { code: string }).code).toBe("forbidden");
    }
    expect(readSignature(signedText())).not.toBeNull();
    expect(readSignature("[]")).toBeNull();
  });
});
