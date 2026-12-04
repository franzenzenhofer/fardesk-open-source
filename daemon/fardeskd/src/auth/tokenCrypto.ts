// The one place that hashes a secret and draws a new token: master token, device tokens, pairing codes and the update package all go through it.
import { createHash, randomBytes } from "node:crypto";

export const TOKEN_BYTES = 32;

export const sha256 = (value: string | Uint8Array): Buffer => createHash("sha256").update(value).digest();
export const sha256Hex = (value: string | Uint8Array): string => sha256(value).toString("hex");

/** A new random token: 64 lower-case hex characters. */
export const newTokenHex = (): string => randomBytes(TOKEN_BYTES).toString("hex");
