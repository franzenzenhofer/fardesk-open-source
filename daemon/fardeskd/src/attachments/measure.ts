// A stored picture's size and blurred preview, measured from its bytes: PNG through pngjs, JPEG through jpeg-js (both
// plain JavaScript), the preview through ThumbHash. Any other type, or bytes these cannot read, has no facts.
import { decode as decodeJpeg } from "jpeg-js";
import { PNG } from "pngjs";
import { rgbaToThumbHash } from "thumbhash";
import { exifOrientation, UPRIGHT } from "./exifOrientation.js";

export type MeasuredPicture = { width: number; height: number; blur: string };
export type Pixels = { width: number; height: number; data: Uint8Array };

/** ThumbHash takes pictures of at most 100 by 100 pixels. */
export const HASH_SIDE = 100;
/** Larger pictures are not decoded at all: a few seconds of work and hundreds of MB for one preview is too much. */
export const MAX_MEGAPIXELS = 40;
const MAX_DECODE_MB = 512;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47];
const PNG_SIZE_OFFSET = 16;

function pngTooLarge(bytes: Uint8Array): boolean {
  if (bytes.byteLength < PNG_SIZE_OFFSET + 8 || PNG_SIGNATURE.some((byte, index) => bytes[index] !== byte)) return true;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(PNG_SIZE_OFFSET) * view.getUint32(PNG_SIZE_OFFSET + 4) > MAX_MEGAPIXELS * 1_000_000;
}

function decodePng(bytes: Uint8Array): Pixels | null {
  if (pngTooLarge(bytes)) return null;
  const png = PNG.sync.read(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  return { width: png.width, height: png.height, data: png.data };
}

/** A JPEG the camera stored sideways (EXIF orientation other than 1) has no facts: its size would be the wrong way round. */
function decodeJpegPixels(bytes: Uint8Array): Pixels | null {
  // jpeg-js returns the EXIF bytes too; its type declaration does not name them.
  const jpeg: Pixels & { exifBuffer?: Uint8Array } = decodeJpeg(bytes, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: MAX_MEGAPIXELS, maxMemoryUsageInMB: MAX_DECODE_MB });
  if (exifOrientation(jpeg.exifBuffer) !== UPRIGHT) return null;
  return { width: jpeg.width, height: jpeg.height, data: jpeg.data };
}

const DECODERS: Readonly<Record<string, (bytes: Uint8Array) => Pixels | null>> = { "image/png": decodePng, "image/jpeg": decodeJpegPixels };

/** The average colour of every source pixel under each target pixel: the picture fitted into `side` by `side`. */
export function shrink(pixels: Pixels, side: number): Pixels {
  const scale = Math.max(pixels.width, pixels.height) / side;
  if (scale <= 1) return pixels;
  const width = Math.max(1, Math.round(pixels.width / scale));
  const height = Math.max(1, Math.round(pixels.height / scale));
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const [top, bottom] = span(y, height, pixels.height);
    for (let x = 0; x < width; x += 1) {
      const [left, right] = span(x, width, pixels.width);
      average(pixels, { left, right, top, bottom }, data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4));
    }
  }
  return { width, height, data };
}

/** The source rows (or columns) that target row `index` of `count` covers: at least one. */
function span(index: number, count: number, source: number): [number, number] {
  const start = Math.floor((index * source) / count);
  return [start, Math.max(start + 1, Math.floor(((index + 1) * source) / count))];
}

function average(pixels: Pixels, box: { left: number; right: number; top: number; bottom: number }, into: Uint8Array): void {
  const sums = [0, 0, 0, 0];
  for (let y = box.top; y < box.bottom; y += 1) {
    for (let x = box.left; x < box.right; x += 1) {
      const at = (y * pixels.width + x) * 4;
      for (let channel = 0; channel < 4; channel += 1) sums[channel] = (sums[channel] ?? 0) + (pixels.data[at + channel] ?? 0);
    }
  }
  const count = (box.right - box.left) * (box.bottom - box.top);
  sums.forEach((sum, channel) => { into[channel] = Math.round(sum / count); });
}

/** Size and preview of a PNG or JPEG; null for any other type and for bytes that do not decode. */
export function measurePicture(mediaType: string, bytes: Uint8Array): MeasuredPicture | null {
  const decoder = DECODERS[mediaType];
  if (decoder === undefined) return null;
  try {
    const pixels = decoder(bytes);
    if (pixels === null || pixels.width === 0 || pixels.height === 0) return null;
    const small = shrink(pixels, HASH_SIDE);
    const blur = Buffer.from(rgbaToThumbHash(small.width, small.height, small.data)).toString("base64");
    return { width: pixels.width, height: pixels.height, blur };
  } catch {
    return null;
  }
}
