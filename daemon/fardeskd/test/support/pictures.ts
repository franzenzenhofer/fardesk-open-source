// Plain test pictures made in the test: a PNG or JPEG of one or two colours, never a real photo.
import { encode as encodeJpeg } from "jpeg-js";
import { PNG } from "pngjs";

export type Colour = [number, number, number, number];

/** RGBA pixels: the left half `left`, the right half `right`. */
export function twoColours(width: number, height: number, left: Colour, right: Colour = left): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) data.set(x < width / 2 ? left : right, (y * width + x) * 4);
  }
  return data;
}

export function pngOf(width: number, height: number, left: Colour, right: Colour = left): Buffer {
  const png = new PNG({ width, height });
  png.data = Buffer.from(twoColours(width, height, left, right));
  return PNG.sync.write(png);
}

export function jpegOf(width: number, height: number, colour: Colour): Buffer {
  return encodeJpeg({ width, height, data: twoColours(width, height, colour) }, 90).data;
}

/** A JPEG with an EXIF segment that says `orientation` (6 = turned a quarter, as a phone held upright stores it). */
export function jpegWithOrientation(width: number, height: number, orientation: number): Buffer {
  const jpeg = jpegOf(width, height, [200, 40, 40, 255]);
  const tiff = Buffer.from([0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0, 0, 0]);
  const body = Buffer.concat([Buffer.from("Exif\0\0", "binary"), tiff]);
  const length = Buffer.from([(body.length + 2) >> 8, (body.length + 2) & 0xff]);
  return Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xe1]), length, body, jpeg.subarray(2)]);
}
