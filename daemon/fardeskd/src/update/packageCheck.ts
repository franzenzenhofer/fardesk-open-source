// What an update package may hold (F12). It is judged twice: before tar runs, by reading the gzipped tar stream itself
// (kinds of entries, names, count, unpacked size), so a package that breaks a rule never reaches tar and nothing is
// written; and again on the folder tar unpacked, so a package that tar reads differently from this reader still leaves
// nothing but files and folders within the limits behind.
import { chmodSync, lstatSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createGunzip } from "node:zlib";
import { FardeskError } from "../core/errors.js";

export type PackageLimits = { maxBytes: number; maxEntries: number };

/** A release unpacks to about 5 MB in about 1,000 files and folders: the limits leave room twenty times over. */
export const RELEASE_PACKAGE_LIMITS: PackageLimits = { maxBytes: 100_000_000, maxEntries: 20_000 };

export const NOT_A_PACKAGE = "the body is not a release package (a .tgz that tar can unpack)";
const ONLY_FILES = "a release holds only files and folders";

const BLOCK = 512;
/** A pax header or a GNU long name is a few hundred bytes; more is not a release. */
const MAX_META_BYTES = 64 * 1024;
const FILE_TYPES: readonly string[] = ["0", "\0"];
const FOLDER_TYPE = "5";
const PAX_TYPE = "x";
const LONG_NAME_TYPE = "L";
const KIND_WORDS: Readonly<Record<string, string>> = {
  "1": "a hard link",
  "2": "a symbolic link",
  "3": "a character device",
  "4": "a block device",
  "6": "a named pipe",
  "7": "a contiguous file",
  g: "a global pax header",
  K: "a long link name",
  S: "a sparse file",
};
/** Pax keys that would make an entry something else than a plain file or folder. */
const REFUSED_PAX_KEYS = /^(linkpath|GNU\.sparse\..*|SCHILY\.filetype|SCHILY\.realsize)$/;

function refuse(message: string): never {
  throw new FardeskError("invalid_request", message);
}

const tooBig = (limits: PackageLimits): string => `the release package unpacks to more than ${limits.maxBytes} bytes`;
const tooMany = (limits: PackageLimits): string => `the release package holds more than ${limits.maxEntries} files and folders`;

/** The path a name stands for stays inside the unpacked folder: not absolute, no `..` part. */
function checkName(name: string): void {
  if (name.startsWith("/") || name.split("/").includes("..")) refuse(`the release package holds a name outside its folder (${name})`);
}

/** Reads exactly the bytes asked for from a stream of chunks; null when the stream ends first. */
type ByteReader = { take(count: number): Promise<Buffer | null>; skip(count: number): Promise<boolean> };

function byteReader(chunks: AsyncIterator<Buffer>): ByteReader {
  let pending: Buffer = Buffer.alloc(0);
  const fill = async (count: number): Promise<boolean> => {
    while (pending.length < count) {
      const next = await chunks.next();
      if (next.done === true) return false;
      pending = pending.length === 0 ? next.value : Buffer.concat([pending, next.value]);
    }
    return true;
  };
  return {
    async take(count): Promise<Buffer | null> {
      if (!(await fill(count))) return null;
      const taken = pending.subarray(0, count);
      pending = pending.subarray(count);
      return taken;
    },
    async skip(count): Promise<boolean> {
      let left = count;
      while (left > 0) {
        if (pending.length === 0 && !(await fill(1))) return false;
        const used = Math.min(left, pending.length);
        pending = pending.subarray(used);
        left -= used;
      }
      return true;
    },
  };
}

const text = (block: Buffer, offset: number, length: number): string => {
  const field = block.subarray(offset, offset + length);
  const end = field.indexOf(0);
  return field.subarray(0, end === -1 ? length : end).toString("utf8");
};

/** An octal number field; a base-256 field (the high bit set) only stands for sizes far above any limit. */
function octal(block: Buffer, offset: number, length: number): number {
  if (((block[offset] ?? 0) & 0x80) !== 0) return Number.MAX_SAFE_INTEGER;
  const digits = text(block, offset, length).trim();
  if (digits === "") return 0;
  if (!/^[0-7]+$/.test(digits)) refuse(NOT_A_PACKAGE);
  return Number.parseInt(digits, 8);
}

/** Tar's own check of a header: the sum of its bytes, with the checksum field read as spaces (signed or unsigned). */
function checksumHolds(block: Buffer): boolean {
  let unsigned = 0;
  let signed = 0;
  for (let index = 0; index < BLOCK; index += 1) {
    const byte = index >= 148 && index < 156 ? 0x20 : (block[index] ?? 0);
    unsigned += byte;
    signed += byte > 0x7f ? byte - 0x100 : byte;
  }
  const stated = octal(block, 148, 8);
  return stated === unsigned || stated === signed;
}

/** The entry's name: a POSIX header joins its prefix field to the name, a GNU header has no prefix there. */
function headerName(block: Buffer): string {
  const name = text(block, 0, 100);
  const posix = block.subarray(257, 263).toString("latin1") === "ustar\0";
  const prefix = posix ? text(block, 345, 155) : "";
  return prefix === "" ? name : `${prefix}/${name}`;
}

const isZero = (block: Buffer): boolean => block.every((byte) => byte === 0);
const padded = (size: number): number => Math.ceil(size / BLOCK) * BLOCK;

type Next = { name?: string; size?: number };

/** The records of a pax header ("<length> <key>=<value>\n"): the path and size of the next entry; refused keys refuse. */
function paxFields(body: Buffer, next: Next): Next {
  const fields: Next = { ...next };
  let offset = 0;
  while (offset < body.length) {
    const space = body.indexOf(0x20, offset);
    const length = Number.parseInt(body.subarray(offset, space).toString("latin1"), 10);
    if (space === -1 || !Number.isSafeInteger(length) || length <= 0 || offset + length > body.length) refuse(NOT_A_PACKAGE);
    const record = body.subarray(space + 1, offset + length - 1).toString("utf8");
    const equals = record.indexOf("=");
    const key = record.slice(0, equals);
    const value = record.slice(equals + 1);
    if (equals === -1 || REFUSED_PAX_KEYS.test(key)) refuse(`the release package holds an entry with the pax key ${key}: ${ONLY_FILES}`);
    if (key === "path") fields.name = value;
    if (key === "size") {
      if (!/^\d+$/.test(value)) refuse(NOT_A_PACKAGE);
      fields.size = Number(value);
    }
    offset += length;
  }
  return fields;
}

/** Counts what each entry adds; refuses as soon as a limit is passed. */
function counter(limits: PackageLimits): (size: number) => void {
  let entries = 0;
  let bytes = 0;
  return (size) => {
    entries += 1;
    bytes += size;
    if (entries > limits.maxEntries) refuse(tooMany(limits));
    if (bytes > limits.maxBytes) refuse(tooBig(limits));
  };
}

/** Walks the tar stream header by header. A stream that ends early is left to tar, which refuses a cut archive itself. */
async function walkTar(reader: ByteReader, limits: PackageLimits): Promise<void> {
  const count = counter(limits);
  let next: Next = {};
  for (;;) {
    const header = await reader.take(BLOCK);
    if (header === null) return;
    if (isZero(header)) {
      const second = await reader.take(BLOCK);
      if (second === null || isZero(second)) return;
      refuse(NOT_A_PACKAGE);
    }
    if (!checksumHolds(header)) refuse(NOT_A_PACKAGE);
    const type = String.fromCharCode(header[156] ?? 0);
    if (type === PAX_TYPE || type === LONG_NAME_TYPE) {
      const size = octal(header, 124, 12);
      if (size > MAX_META_BYTES) refuse(NOT_A_PACKAGE);
      const body = await reader.take(padded(size));
      if (body === null) return;
      next = type === PAX_TYPE ? paxFields(body.subarray(0, size), next) : { ...next, name: text(body, 0, size) };
      continue;
    }
    const name = next.name ?? headerName(header);
    const size = next.size ?? octal(header, 124, 12);
    next = {};
    if (!FILE_TYPES.includes(type) && type !== FOLDER_TYPE) refuse(`the release package holds ${KIND_WORDS[type] ?? `an entry of kind ${type}`} (${name}): ${ONLY_FILES}`);
    checkName(name);
    count(size);
    if (!(await reader.skip(padded(size)))) return;
  }
}

/** Judges the package before tar runs: gzip, then tar entries of files and folders only, inside the folder, within the limits. */
export async function checkPackage(compressed: Buffer, limits: PackageLimits): Promise<void> {
  const gunzip = createGunzip();
  gunzip.end(compressed);
  try {
    await walkTar(byteReader(gunzip[Symbol.asyncIterator]()), limits);
  } catch (error) {
    if (error instanceof FardeskError) throw error;
    refuse(NOT_A_PACKAGE);
  } finally {
    gunzip.destroy();
  }
}

/** A folder its owner can read, write and enter: the installer copies from it, and the next update removes it. */
const OWNER_ALL = 0o700;

/**
 * Judges what tar unpacked: only files and folders, within the limits, and every folder open to its owner (a package
 * can set the modes of its folders, also of the unpacked folder itself through its "./" entry). `dir` is not counted.
 */
export function checkUnpacked(dir: string, limits: PackageLimits): void {
  const count = counter(limits);
  const walk = (relative: string): void => {
    if ((lstatSync(join(dir, relative)).mode & OWNER_ALL) !== OWNER_ALL) refuse(`the release package holds a folder its owner cannot open (${relative === "" ? "." : relative})`);
    for (const entry of readdirSync(join(dir, relative), { withFileTypes: true })) {
      const path = relative === "" ? entry.name : `${relative}/${entry.name}`;
      const stats = lstatSync(join(dir, path));
      if (stats.isDirectory()) {
        count(0);
        walk(path);
      } else if (stats.isFile()) {
        count(stats.size);
      } else {
        refuse(`the release package holds ${stats.isSymbolicLink() ? "a symbolic link" : "an entry that is no file"} (${path}): ${ONLY_FILES}`);
      }
    }
  };
  walk("");
}

/** Removes an unpacked folder whatever modes its folders got (a closed folder would make the removal fail for good). */
export function removeUnpacked(dir: string): void {
  const open = (path: string): void => {
    const stats = lstatSync(path, { throwIfNoEntry: false });
    if (stats?.isDirectory() !== true) return;
    chmodSync(path, OWNER_ALL);
    for (const name of readdirSync(path)) open(join(path, name));
  };
  open(dir);
  rmSync(dir, { recursive: true, force: true });
}
