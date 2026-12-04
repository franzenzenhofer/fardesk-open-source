import { describe, expect, it } from "vitest";
import { FardeskError } from "../core/errors.js";
import { VECTOR, decryptRelay } from "../../test/support/relayVector.js";
import { MAX_CIPHERTEXT_CHARS, RELAY_BODY_MAX_CHARS, RELAY_TITLE_MAX_CHARS, encryptForRelay, relayPlaintext } from "./relayCrypto.js";

describe("relay encryption", () => {
  it("encrypts with AES-256-GCM so that only the key and the relay id open it", () => {
    const sealed = encryptForRelay(VECTOR.key, VECTOR.relayId, VECTOR.plaintext);
    expect(decryptRelay(VECTOR.key, VECTOR.relayId, sealed)).toEqual(VECTOR.plaintext);
    expect(() => decryptRelay(VECTOR.key, "A".repeat(22), sealed)).toThrow();
    expect(() => decryptRelay("B".repeat(43), VECTOR.relayId, sealed)).toThrow();
    expect(sealed.ciphertext).not.toContain("Deploy");
  });

  it("draws a fresh nonce for every push", () => {
    const first = encryptForRelay(VECTOR.key, VECTOR.relayId, VECTOR.plaintext);
    const second = encryptForRelay(VECTOR.key, VECTOR.relayId, VECTOR.plaintext);
    expect(first.nonce).not.toBe(second.nonce);
    expect(Buffer.from(first.nonce, "base64url")).toHaveLength(12);
  });

  it("produces the pinned vector for the Swift decryption test", () => {
    const sealed = encryptForRelay(VECTOR.key, VECTOR.relayId, VECTOR.plaintext, Buffer.from(VECTOR.nonce, "base64url"));
    expect(sealed).toEqual({ ciphertext: VECTOR.ciphertext, nonce: VECTOR.nonce });
  });

  it("refuses a key that is not 256 bits and a push too large for the relay", () => {
    expect(() => encryptForRelay("AAAA", VECTOR.relayId, VECTOR.plaintext)).toThrow(FardeskError);
    const huge = { ...VECTOR.plaintext, data: { blob: "x".repeat(MAX_CIPHERTEXT_CHARS) } };
    expect(() => encryptForRelay(VECTOR.key, VECTOR.relayId, huge)).toThrow(/too large/);
  });

  it("clips a long title and body, and keeps the rest of the notification", () => {
    const notification = { title: "t".repeat(500), body: "b".repeat(500), category: "DONE", threadId: "s1", data: { sessionId: "s1" } } as const;
    const plaintext = relayPlaintext(notification);
    expect(plaintext.title).toHaveLength(RELAY_TITLE_MAX_CHARS);
    expect(plaintext.body).toHaveLength(RELAY_BODY_MAX_CHARS);
    expect(plaintext).toMatchObject({ category: "DONE", threadId: "s1", data: { sessionId: "s1" } });
    expect(relayPlaintext({ ...notification, title: "short", body: "short" })).toMatchObject({ title: "short", body: "short" });
    expect(relayPlaintext(notification, new Date("2026-11-24T12:00:00.000Z")).sentAt).toBe(1795521600);
  });
});
