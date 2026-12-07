// @ts-check
// What an update package may hold (F12), the part that reads the package bytes: the gzipped tar stream is walked entry by
// entry (kinds of entries, names, count, unpacked size) before tar runs, so a package that breaks a rule never reaches
// tar and nothing is written. The same walk reads the package's package.json, so a check needs no unpacking at all.
// A plain Node module (node: imports only): scripts/setup.sh runs it from a fresh checkout, without `npm ci`.
import { createGunzip } from "node:zlib";
import { ReleaseRuleError } from "./releaseKeys.mjs";

/** @typedef {{ maxBytes: number; maxEntries: number }} PackageLimits */

/** A release unpacks to about 5 MB in about 1,000 files and folders: the limits leave room twenty times over.
 * @type {PackageLimits} */
export const RELEASE_PACKAGE_LIMITS = { maxBytes: 100_000_000, maxEntries: 20_000 };

export const NOT_A_PACKAGE = "the body is not a release package (a .tgz that tar can unpack)";
export const INSTALL_SCRIPT = "install-local.sh";
const MANIFEST = "package.json";
export const ONLY_FILES = "a release holds only files and folders";

const BLOCK = 512;
/** A pax header or a GNU long name is a few hundred bytes; more is not a release. */
const MAX_META_BYTES = 64 * 1024;
/** A package.json is a few hundred bytes; a larger one is not read, so it cannot be a release manifest. */
const MAX_MANIFEST_BYTES = 64 * 1024;
const FILE_TYPES = ["0", "\0"];
const FOLDER_TYPE = "5";
const PAX_TYPE = "x";
const LONG_NAME_TYPE = "L";
/** @type {Readonly<Record<string, string>>} */
const KIND_WORDS = {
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

/**
 * @param {string} message
 * @returns {never}
 */
export function refuse(message) {
  throw new ReleaseRuleError("invalid_request", message);
}

/** @param {PackageLimits} limits */
const tooBig = (limits) => `the release package unpacks to more than ${limits.maxBytes} bytes`;
/** @param {PackageLimits} limits */
const tooMany = (limits) => `the release package holds more than ${limits.maxEntries} files and folders`;

/**
 * The path a name stands for stays inside the unpacked folder: not absolute, no `..` part.
 * @param {string} name
 */
function checkName(name) {
  if (name.startsWith("/") || name.split("/").includes("..")) refuse(`the release package holds a name outside its folder (${name})`);
}

/**
 * Reads exactly the bytes asked for from a stream of chunks; null when the stream ends first.
 * @typedef {{ take(count: number): Promise<Buffer | null>; skip(count: number): Promise<boolean> }} ByteReader
 */

/**
 * @param {AsyncIterator<Buffer>} chunks
 * @returns {ByteReader}
 */
function byteReader(chunks) {
  /** @type {Buffer} */
  let pending = Buffer.alloc(0);
  /** @param {number} count */
  const fill = async (count) => {
    while (pending.length < count) {
      const next = await chunks.next();
      if (next.done === true) return false;
      pending = pending.length === 0 ? next.value : Buffer.concat([pending, next.value]);
    }
    return true;
  };
  return {
    async take(count) {
      if (!(await fill(count))) return null;
      const taken = pending.subarray(0, count);
      pending = pending.subarray(count);
      return taken;
    },
    async skip(count) {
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

/**
 * @param {Buffer} block
 * @param {number} offset
 * @param {number} length
 * @returns {string}
 */
const text = (block, offset, length) => {
  const field = block.subarray(offset, offset + length);
  const end = field.indexOf(0);
  return field.subarray(0, end === -1 ? length : end).toString("utf8");
};

/**
 * An octal number field; a base-256 field (the high bit set) only stands for sizes far above any limit.
 * @param {Buffer} block
 * @param {number} offset
 * @param {number} length
 * @returns {number}
 */
function octal(block, offset, length) {
  if (((block[offset] ?? 0) & 0x80) !== 0) return Number.MAX_SAFE_INTEGER;
  const digits = text(block, offset, length).trim();
  if (digits === "") return 0;
  if (!/^[0-7]+$/.test(digits)) refuse(NOT_A_PACKAGE);
  return Number.parseInt(digits, 8);
}

/**
 * Tar's own check of a header: the sum of its bytes, with the checksum field read as spaces (signed or unsigned).
 * @param {Buffer} block
 * @returns {boolean}
 */
function checksumHolds(block) {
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

/**
 * The entry's name: a POSIX header joins its prefix field to the name, a GNU header has no prefix there.
 * @param {Buffer} block
 * @returns {string}
 */
function headerName(block) {
  const name = text(block, 0, 100);
  const posix = block.subarray(257, 263).toString("latin1") === "ustar\0";
  const prefix = posix ? text(block, 345, 155) : "";
  return prefix === "" ? name : `${prefix}/${name}`;
}

/** @param {Buffer} block */
const isZero = (block) => block.every((byte) => byte === 0);
/** @param {number} size */
const padded = (size) => Math.ceil(size / BLOCK) * BLOCK;

/** @typedef {{ name?: string; size?: number }} Next */

/**
 * The records of a pax header ("<length> <key>=<value>\n"): the path and size of the next entry; refused keys refuse.
 * @param {Buffer} body
 * @param {Next} next
 * @returns {Next}
 */
function paxFields(body, next) {
  /** @type {Next} */
  const fields = { ...next };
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

/**
 * Counts what each entry adds; refuses as soon as a limit is passed.
 * @param {PackageLimits} limits
 * @returns {(size: number) => void}
 */
export function counter(limits) {
  let entries = 0;
  let bytes = 0;
  return (size) => {
    entries += 1;
    bytes += size;
    if (entries > limits.maxEntries) refuse(tooMany(limits));
    if (bytes > limits.maxBytes) refuse(tooBig(limits));
  };
}

/** @param {string} name */
const rootName = (name) => name.replace(/^(\.\/)+/, "");

/**
 * What the walk found out about the package: its top-level package.json (null when absent or too large to be one) and
 * whether it holds the installer script.
 * @typedef {{ manifest: string | null; hasInstallScript: boolean }} PackageFacts
 */

/**
 * Walks the tar stream header by header. A stream that ends early is left to tar, which refuses a cut archive itself.
 * @param {ByteReader} reader
 * @param {PackageLimits} limits
 * @returns {Promise<PackageFacts>}
 */
async function walkTar(reader, limits) {
  const count = counter(limits);
  /** @type {PackageFacts} */
  const facts = { manifest: null, hasInstallScript: false };
  /** @type {Next} */
  let next = {};
  for (;;) {
    const header = await reader.take(BLOCK);
    if (header === null) return facts;
    if (isZero(header)) {
      const second = await reader.take(BLOCK);
      if (second === null || isZero(second)) return facts;
      refuse(NOT_A_PACKAGE);
    }
    if (!checksumHolds(header)) refuse(NOT_A_PACKAGE);
    const type = String.fromCharCode(header[156] ?? 0);
    if (type === PAX_TYPE || type === LONG_NAME_TYPE) {
      const size = octal(header, 124, 12);
      if (size > MAX_META_BYTES) refuse(NOT_A_PACKAGE);
      const body = await reader.take(padded(size));
      if (body === null) return facts;
      next = type === PAX_TYPE ? paxFields(body.subarray(0, size), next) : { ...next, name: text(body, 0, size) };
      continue;
    }
    const name = next.name ?? headerName(header);
    const size = next.size ?? octal(header, 124, 12);
    next = {};
    if (!FILE_TYPES.includes(type) && type !== FOLDER_TYPE) refuse(`the release package holds ${KIND_WORDS[type] ?? `an entry of kind ${type}`} (${name}): ${ONLY_FILES}`);
    checkName(name);
    count(size);
    const isFile = FILE_TYPES.includes(type);
    if (isFile && rootName(name) === INSTALL_SCRIPT) facts.hasInstallScript = true;
    if (isFile && rootName(name) === MANIFEST) {
      // A later entry of the same name wins, as it does when tar unpacks.
      facts.manifest = size > MAX_MANIFEST_BYTES ? null : ((await reader.take(padded(size)))?.subarray(0, size).toString("utf8") ?? null);
      if (size > MAX_MANIFEST_BYTES && !(await reader.skip(padded(size)))) return facts;
      continue;
    }
    if (!(await reader.skip(padded(size)))) return facts;
  }
}

/**
 * Judges the package before tar runs: gzip, then tar entries of files and folders only, inside the folder, within the
 * limits. Returns what it read of the package on the way.
 * @param {Buffer} compressed
 * @param {PackageLimits} limits
 * @returns {Promise<PackageFacts>}
 */
export async function inspectPackage(compressed, limits) {
  const gunzip = createGunzip();
  gunzip.end(compressed);
  try {
    return await walkTar(byteReader(gunzip[Symbol.asyncIterator]()), limits);
  } catch (error) {
    if (error instanceof ReleaseRuleError) throw error;
    return refuse(NOT_A_PACKAGE);
  } finally {
    gunzip.destroy();
  }
}

/**
 * The version of a release from its package.json text (null: there is none) and whether it holds the installer script.
 * Anything that is not a Fardesk release is `invalid_request`.
 * @param {string | null} manifest
 * @param {boolean} hasInstallScript
 * @returns {string}
 */
export function releaseVersionOf(manifest, hasInstallScript) {
  if (manifest === null || !hasInstallScript) refuse(`the release package has no ${MANIFEST} and ${INSTALL_SCRIPT}`);
  /** @type {unknown} */
  let parsed = null;
  try {
    parsed = JSON.parse(manifest ?? "");
  } catch {
    parsed = null;
  }
  const record = typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? /** @type {Record<string, unknown>} */ (parsed) : {};
  const { name, version } = record;
  if (name !== "fardeskd" || typeof version !== "string" || version === "") refuse("the release package is not a fardeskd release (package.json name and version)");
  return /** @type {string} */ (version);
}
