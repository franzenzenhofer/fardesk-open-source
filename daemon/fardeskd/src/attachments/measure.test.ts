import { thumbHashToApproximateAspectRatio, thumbHashToAverageRGBA } from "thumbhash";
import { describe, expect, it } from "vitest";
import { jpegOf, jpegWithOrientation, pngOf, twoColours } from "../../test/support/pictures.js";
import { exifOrientation } from "./exifOrientation.js";
import { HASH_SIDE, measurePicture, shrink } from "./measure.js";

const RED: [number, number, number, number] = [220, 30, 30, 255];
const BLUE: [number, number, number, number] = [30, 30, 220, 255];

const hashOf = (blur: string): Uint8Array => new Uint8Array(Buffer.from(blur, "base64"));

describe("measurePicture", () => {
  it("gives a PNG's size and a ThumbHash of a few dozen characters that keeps its colour and shape", () => {
    const facts = measurePicture("image/png", pngOf(400, 200, RED));
    expect(facts).toMatchObject({ width: 400, height: 200 });
    const blur = facts?.blur ?? "";
    expect(blur.length).toBeGreaterThan(10);
    expect(blur.length).toBeLessThan(60);
    expect(thumbHashToApproximateAspectRatio(hashOf(blur))).toBeCloseTo(2, 0);
    const average = thumbHashToAverageRGBA(hashOf(blur));
    expect(average.r).toBeGreaterThan(0.7);
    expect(average.b).toBeLessThan(0.3);
  });

  it("measures a JPEG, and a small picture without shrinking it", () => {
    expect(measurePicture("image/jpeg", jpegOf(64, 48, BLUE))).toMatchObject({ width: 64, height: 48 });
  });

  it("has no facts for a sideways JPEG, other types, bytes that do not decode, and a PNG that claims too many pixels", () => {
    expect(measurePicture("image/jpeg", jpegWithOrientation(40, 20, 6))).toBeNull();
    expect(measurePicture("image/jpeg", jpegWithOrientation(40, 20, 1))).toMatchObject({ width: 40, height: 20 });
    expect(measurePicture("image/heic", pngOf(10, 10, RED))).toBeNull();
    expect(measurePicture("image/png", Buffer.from("not a picture"))).toBeNull();
    expect(measurePicture("image/jpeg", Buffer.from("not a picture"))).toBeNull();
    const huge = pngOf(10, 10, RED);
    huge.writeUInt32BE(100_000, 16);
    huge.writeUInt32BE(100_000, 20);
    expect(measurePicture("image/png", huge)).toBeNull();
  });
});

describe("shrink", () => {
  it("fits a picture into the side and averages the pixels under each new pixel", () => {
    const small = shrink({ width: 400, height: 100, data: twoColours(400, 100, RED, BLUE) }, HASH_SIDE);
    expect([small.width, small.height]).toEqual([100, 25]);
    expect([...small.data.subarray(0, 4)]).toEqual(RED);
    expect([...small.data.subarray(small.data.length - 4)]).toEqual(BLUE);
  });

  it("keeps a picture that already fits", () => {
    const pixels = { width: 3, height: 2, data: twoColours(3, 2, RED) };
    expect(shrink(pixels, HASH_SIDE)).toBe(pixels);
  });
});

describe("exifOrientation", () => {
  const tiff = (order: number[], body: number[]): Uint8Array => new Uint8Array([0, ...order, ...body]);

  it("reads the orientation in either byte order and says upright when nothing is said", () => {
    expect(exifOrientation(undefined)).toBe(1);
    expect(exifOrientation(new Uint8Array([0]))).toBe(1);
    expect(exifOrientation(tiff([0x49, 0x49], [0x2a, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, 8, 0, 0, 0]))).toBe(8);
    expect(exifOrientation(tiff([0x49, 0x49], [0x2a, 0, 8, 0, 0, 0, 1, 0, 0x10, 0x01, 3, 0, 1, 0, 0, 0, 8, 0, 0, 0]))).toBe(1);
    expect(exifOrientation(tiff([0x41, 0x41], [0, 0]))).toBe(1);
    expect(exifOrientation(tiff([0x4d, 0x4d], [0, 0x2a, 0x7f, 0, 0, 0]))).toBe(1);
  });
});
