import { createDecipheriv } from "node:crypto";
import type { RelayPlaintext } from "../../src/push/relayCrypto.js";

/** The vector the Swift side decrypts too (packages/FardeskKit/Tests/FardeskModelsTests/RelayPushTests.swift): change both or neither. */
export const VECTOR = {
  key: "QUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUE",
  relayId: "Zk3vQ9mT2xLp7WcR5nYb8H",
  nonce: "AAECAwQFBgcICQoL",
  plaintext: { title: "Deploy", body: "Bash: npm test", threadId: "s1", category: "PERMISSION", data: { sessionId: "s1", requestId: "r1", machine: "Studio" }, sentAt: 1795500000 } satisfies RelayPlaintext,
  ciphertext: "NY-CWKKa7wFURsaQtokruqwW7UdVD8-ntr6CiIAGmbChFABOFqQdLYhOncV5dfBMBVDpDIHJUzXZ_JAOw2IeySXhfXBrNBh8IH7rjYMTjHvarJhXl9agUtSr2AdIADTxIUI1NSLuzpY5rYmrLd1s_dqvfOEQ1UxaXj3qUBXxJM8pPxn66hrD-jzRwDAyoEdaz-d-OeyB_lY9dUcyJycRSBYN57aE-wA17k9c30e4COJLlz3C",
};

const TAG_BYTES = 16;

/** What the phone does: open the sealed push with the key and the relay id. Throws when either is wrong. */
export function decryptRelay(key: string, relayId: string, push: { nonce: string; ciphertext: string }): RelayPlaintext {
  const sealed = Buffer.from(push.ciphertext, "base64url");
  const decipher = createDecipheriv("aes-256-gcm", Buffer.from(key, "base64url"), Buffer.from(push.nonce, "base64url"));
  decipher.setAAD(Buffer.from(relayId, "utf8"));
  decipher.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES));
  const opened = Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - TAG_BYTES)), decipher.final()]);
  return JSON.parse(opened.toString("utf8")) as RelayPlaintext;
}
