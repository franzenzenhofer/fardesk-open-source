// The user's chosen picture per chat: one JPEG or PNG file per session in <state dir>/session-images.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PRIVATE_DIR_MODE, PRIVATE_FILE_MODE } from "../config/fileModes.js";
import { FardeskError } from "../core/errors.js";

// The picture limit is binary (2 MiB = 2,097,152 bytes, as before) and is worded "2 MB" like the docs and the apps.
const BYTES_PER_MB = 1024 * 1024;
export const MAX_IMAGE_BYTES = 2 * BYTES_PER_MB;

/** A picture size in the words of an error message, rounded up to a tenth: 2,097,152 bytes read "2 MB", one byte more "2.1 MB". */
export const imageSizeWords = (bytes: number): string => `${Math.ceil((bytes / BYTES_PER_MB) * 10) / 10} MB`;

const IMAGE_DIR = "session-images";
const HASH_LENGTH = 16;
const SAFE_ID = /^[A-Za-z0-9_-]+$/;

export type ImageType = "image/jpeg" | "image/png";
const EXTENSIONS: Readonly<Record<ImageType, string>> = { "image/jpeg": ".jpg", "image/png": ".png" };
const ALL_TYPES = Object.keys(EXTENSIONS) as readonly ImageType[];
const MAGIC: Readonly<Record<ImageType, readonly number[]>> = {
  "image/jpeg": [0xff, 0xd8, 0xff],
  "image/png": [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
};

export type StoredImage = { mediaType: ImageType; bytes: Uint8Array<ArrayBuffer> };

export type ImageStore = {
  /**
   * Puts the new picture in place in one step (a temp file renamed over the old one of its type) and answers the content
   * hash. A picture of the other type stays until `dropOthers`: the caller removes it once the label names the new one.
   */
  save(sessionId: string, mediaType: string, bytes: Uint8Array): string;
  /** Removes the session's picture files of every type but `mediaType`. */
  dropOthers(sessionId: string, mediaType: ImageType): void;
  /** Removes the session's image file; true when there was one. */
  clear(sessionId: string): boolean;
  /** `not_found` when the session has no image. */
  read(sessionId: string): StoredImage;
};

export const imageHash = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex").slice(0, HASH_LENGTH);

function hasMagic(type: ImageType, bytes: Uint8Array): boolean {
  return MAGIC[type].every((byte, index) => bytes[index] === byte);
}

/** The image type that the bytes really are, or null. */
export function sniffImageType(bytes: Uint8Array): ImageType | null {
  return (Object.keys(MAGIC) as ImageType[]).find((type) => hasMagic(type, bytes)) ?? null;
}

/** Checks size, declared type and magic bytes; answers the type. Throws `invalid_request` with a plain message. */
export function checkImage(mediaType: string, bytes: Uint8Array): ImageType {
  const declared = mediaType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (declared !== "image/jpeg" && declared !== "image/png") throw new FardeskError("invalid_request", "the image must be a JPEG or a PNG");
  if (bytes.byteLength === 0) throw new FardeskError("invalid_request", "the image is empty");
  if (bytes.byteLength > MAX_IMAGE_BYTES) throw new FardeskError("invalid_request", `the image is larger than ${imageSizeWords(MAX_IMAGE_BYTES)}: scale it down first`);
  if (!hasMagic(declared, bytes)) throw new FardeskError("invalid_request", `the bytes are not a ${declared === "image/png" ? "PNG" : "JPEG"}`);
  return declared;
}

function removeIfThere(path: string): boolean {
  try {
    unlinkSync(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/** Writes a temp file next to `path` and renames it over: a failed or broken-off write leaves the old file whole (#318). */
function replaceFile(path: string, bytes: Uint8Array): void {
  const temp = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(temp, bytes, { mode: PRIVATE_FILE_MODE });
    renameSync(temp, path);
  } catch (error) {
    try {
      removeIfThere(temp);
    } catch {
      // The write's own error is the one to report; a temp file left behind is overwritten by the next save of this chat.
    }
    throw error;
  }
}

function readIfThere(path: string): Uint8Array<ArrayBuffer> | null {
  try {
    return new Uint8Array(readFileSync(path));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export function createImageStore(stateDir: string): ImageStore {
  const dir = join(stateDir, IMAGE_DIR);
  const pathOf = (sessionId: string, type: ImageType): string => {
    if (!SAFE_ID.test(sessionId)) throw new FardeskError("invalid_request", "the session id is not valid");
    return join(dir, `${sessionId}${EXTENSIONS[type]}`);
  };
  const removeTypes = (sessionId: string, types: readonly ImageType[]): boolean => types.map((type) => removeIfThere(pathOf(sessionId, type))).some(Boolean);
  const clear = (sessionId: string): boolean => removeTypes(sessionId, ALL_TYPES);
  return {
    save(sessionId, mediaType, bytes): string {
      const type = checkImage(mediaType, bytes);
      const path = pathOf(sessionId, type);
      mkdirSync(dir, { recursive: true, mode: PRIVATE_DIR_MODE });
      replaceFile(path, bytes);
      return imageHash(bytes);
    },
    dropOthers(sessionId, mediaType): void {
      removeTypes(sessionId, ALL_TYPES.filter((type) => type !== mediaType));
    },
    clear,
    read(sessionId): StoredImage {
      for (const type of ALL_TYPES) {
        const bytes = readIfThere(pathOf(sessionId, type));
        if (bytes !== null) return { mediaType: type, bytes };
      }
      throw new FardeskError("not_found", `session ${sessionId} has no image`);
    },
  };
}
