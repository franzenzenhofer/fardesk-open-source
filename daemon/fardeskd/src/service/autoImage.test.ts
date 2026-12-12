import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { IMAGE_HASH_PATTERN, sessionLabelSchema } from "../contract/schema.js";
import { AVATAR_COLOURS, autoImageColours, autoImageHash, drawAutoImage, withAutoImage } from "./autoImage.js";
import { MAX_IMAGE_BYTES, sniffImageType } from "./imageStore.js";
import { NO_LABEL } from "./labelStore.js";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const KB = 1000;
const PNG_SIGNATURE_BYTES = 8;
const CHUNK_HEADER_BYTES = 8;
const CHUNK_CRC_BYTES = 4;
const MANY_CHATS = 400;
/** Channels further apart than this are a colour, not a grey. */
const COLOURFUL_SPREAD = 80;

/** The data of every chunk of one type, joined (IDAT may come in several chunks). */
function chunkData(png: Uint8Array, type: string): Buffer {
  const bytes = Buffer.from(png);
  const parts: Buffer[] = [];
  for (let at = PNG_SIGNATURE_BYTES; at < bytes.length;) {
    const length = bytes.readUInt32BE(at);
    const start = at + CHUNK_HEADER_BYTES;
    if (bytes.toString("latin1", at + 4, start) === type) parts.push(bytes.subarray(start, start + length));
    at = start + length + CHUNK_CRC_BYTES;
  }
  return Buffer.concat(parts);
}

/** The colour of the top left pixel of an indexed PNG: row byte 0 is the filter, byte 1 the palette index. */
function cornerColour(png: Uint8Array): number[] {
  const index = inflateSync(chunkData(png, "IDAT"))[1] ?? Number.NaN;
  return [...chunkData(png, "PLTE").subarray(index * 3, index * 3 + 3)];
}

function channels(hex: string): [number, number, number] {
  return [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as [number, number, number];
}

const chatId = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("the generated chat picture", () => {
  it("is a small PNG, the same for the same chat and different between chats", () => {
    const first = drawAutoImage(A);
    expect(first.mediaType).toBe("image/png");
    expect(sniffImageType(first.bytes)).toBe("image/png");
    expect(first.bytes.byteLength).toBeLessThan(10 * KB);
    expect(first.bytes.byteLength).toBeLessThan(MAX_IMAGE_BYTES);
    expect(drawAutoImage(A).bytes).toEqual(first.bytes);
    expect(drawAutoImage(B).bytes).not.toEqual(first.bytes);
  });

  it("draws a picture once and hands out the same bytes afterwards", () => {
    expect(drawAutoImage(A).bytes).toBe(drawAutoImage(A).bytes);
  });

  it("is colourful: a strong background colour fills the picture, so the round crop is a coloured disc", () => {
    const { background } = autoImageColours(A);
    expect(background).toMatch(/^#[0-9a-f]{6}$/);
    const rgb = channels(background);
    expect(Math.max(...rgb) - Math.min(...rgb)).toBeGreaterThan(COLOURFUL_SPREAD);
    expect(cornerColour(drawAutoImage(A).bytes)).toEqual(rgb);
  });

  it("tells chats apart by colour: many chats use every hue of the wheel", () => {
    const used = new Set(Array.from({ length: MANY_CHATS }, (_, n) => autoImageColours(chatId(n)).hue));
    expect(used.size).toBe(AVATAR_COLOURS.length);
    expect(new Set(AVATAR_COLOURS.map((colour) => colour.background)).size).toBe(AVATAR_COLOURS.length);
    expect(AVATAR_COLOURS.length).toBeGreaterThanOrEqual(12);
  });

  it("has a hash in the contract shape that differs per chat and needs no drawing", () => {
    expect(autoImageHash(A)).toMatch(IMAGE_HASH_PATTERN);
    expect(autoImageHash(A)).toBe(autoImageHash(A));
    expect(autoImageHash(A)).not.toBe(autoImageHash(B));
  });

  it("gives the chats of one family the colour of the disc and each its own pattern (#242)", () => {
    const family = "5e1f0c9a3b7d2e48";
    const discs = new Set(Array.from({ length: 20 }, (_, n) => autoImageColours(chatId(n), family).background));
    expect(discs.size).toBe(1);
    expect(cornerColour(drawAutoImage(A, family).bytes)).toEqual(channels(autoImageColours(B, family).background));
    expect(drawAutoImage(A, family).bytes).not.toEqual(drawAutoImage(B, family).bytes);
    expect(autoImageHash(A, family)).not.toBe(autoImageHash(B, family));
    expect(autoImageHash(A, family)).not.toBe(autoImageHash(A));
    expect(autoImageHash(A, null)).toBe(autoImageHash(A));
    const families = new Set(Array.from({ length: MANY_CHATS }, (_, n) => autoImageColours(A, chatId(n)).hue));
    expect(families.size).toBe(AVATAR_COLOURS.length);
    expect(withAutoImage(NO_LABEL, A, family).image).toBe(autoImageHash(A, family));
  });

  it("fills in only for a chat without a picture, marked automatic", () => {
    const shown = withAutoImage(NO_LABEL, A);
    expect(sessionLabelSchema.parse(shown)).toEqual({ ...NO_LABEL, image: autoImageHash(A), imageSource: "auto" });
    const own = { ...NO_LABEL, image: "0123456789abcdef" };
    expect(withAutoImage(own, A)).toBe(own);
  });

  it("leaves the emoji pair the user chose as it is, not marked automatic (DSC-17)", () => {
    const users = { ...NO_LABEL, emoji: { main: "🦊", companion: "🌙" } };
    expect(withAutoImage(users, A)).toBe(users);
    const chosenForHim = { ...users, imageSource: "auto" as const };
    expect(withAutoImage(chosenForHim, A)).toEqual({ ...chosenForHim, image: autoImageHash(A) });
  });
});
