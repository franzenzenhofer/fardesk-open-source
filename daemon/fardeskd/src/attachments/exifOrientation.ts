// The EXIF orientation of a JPEG (1 = upright, also when the picture says nothing), read from the bytes of its APP1
// segment after "Exif\0" as jpeg-js hands them over: one padding byte, then a TIFF header and its first directory.
const ORIENTATION_TAG = 0x0112;
const LITTLE_ENDIAN = 0x4949;
const BIG_ENDIAN = 0x4d4d;
const ENTRY_BYTES = 12;
const VALUE_OFFSET = 8;
export const UPRIGHT = 1;

export function exifOrientation(exif: Uint8Array | undefined): number {
  if (exif === undefined || exif.byteLength < 2) return UPRIGHT;
  const start = exif[0] === 0 ? 1 : 0;
  const view = new DataView(exif.buffer, exif.byteOffset + start, exif.byteLength - start);
  try {
    const order = view.getUint16(0);
    if (order !== LITTLE_ENDIAN && order !== BIG_ENDIAN) return UPRIGHT;
    const little = order === LITTLE_ENDIAN;
    const directory = view.getUint32(4, little);
    const count = view.getUint16(directory, little);
    for (let index = 0; index < count; index += 1) {
      const at = directory + 2 + index * ENTRY_BYTES;
      if (view.getUint16(at, little) === ORIENTATION_TAG) return view.getUint16(at + VALUE_OFFSET, little);
    }
    return UPRIGHT;
  } catch {
    // A directory that points past the end: the picture is read as it is stored.
    return UPRIGHT;
  }
}
