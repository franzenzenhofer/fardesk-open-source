// End-to-end encryption of a push for the relay: AES-256-GCM under the 256-bit key the phone made for this computer.
// Wire format (the Swift side in FardeskModels/RelayPush.swift reads the same): nonce = 12 random bytes, ciphertext = encrypted
// JSON plus the 16-byte tag, authenticated with the relay id as additional data; both base64url.
import { createCipheriv, randomBytes } from "node:crypto";
import { FardeskError } from "../core/errors.js";
import { truncate } from "../feed/text.js";
import type { ApnsNotification } from "./apns.js";

export const RELAY_KEY_CHARS = 43;
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
/** The relay forwards at most this many characters of ciphertext (Apple's payload limit is 4096 bytes). */
export const MAX_CIPHERTEXT_CHARS = 2800;
export const RELAY_TITLE_MAX_CHARS = 120;
export const RELAY_BODY_MAX_CHARS = 200;

export type EncryptedPush = { ciphertext: string; nonce: string };

/** What the phone's notification extension reads back: the real texts and everything the app needs to open the right chat. */
export type RelayPlaintext = { title: string; body: string; threadId: string; category: string; data: Record<string, string>; /** When this was sealed, in seconds since 1970: the phone drops a push older than 24 hours or older than the newest one it showed (SEC-12). */ sentAt: number };

const clip = (text: string, max: number): string => truncate(text, max, "…");

export const relayPlaintext = (notification: ApnsNotification, now: Date = new Date()): RelayPlaintext => ({
  title: clip(notification.title, RELAY_TITLE_MAX_CHARS),
  body: clip(notification.body, RELAY_BODY_MAX_CHARS),
  threadId: notification.threadId,
  category: notification.category,
  data: notification.data,
  sentAt: Math.floor(now.getTime() / 1000),
});

/** Encrypts one push. `nonce` is only given by tests that pin a vector; production always draws a fresh one. */
export function encryptForRelay(keyBase64Url: string, relayId: string, plaintext: RelayPlaintext, nonce: Buffer = randomBytes(NONCE_BYTES)): EncryptedPush {
  const key = Buffer.from(keyBase64Url, "base64url");
  if (key.length !== KEY_BYTES) throw new FardeskError("internal", `relay key must be ${KEY_BYTES} bytes, got ${key.length}`);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(relayId, "utf8"));
  const sealed = Buffer.concat([cipher.update(JSON.stringify(plaintext), "utf8"), cipher.final(), cipher.getAuthTag()]).toString("base64url");
  if (sealed.length > MAX_CIPHERTEXT_CHARS) throw new FardeskError("internal", `push of ${sealed.length} characters is too large for the relay`);
  return { ciphertext: sealed, nonce: nonce.toString("base64url") };
}
