// Pictures and audio sent from the phone: stored on this machine so Claude can Read them by path.
import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { z } from "zod";
import { attachmentResultSchema } from "../contract/schema.js";
import type { AttachmentResult } from "../contract/schema.js";
import { FardeskError } from "../core/errors.js";
import { errorFields } from "../core/errorFields.js";
import { createLogger, stderrSink } from "../core/log.js";
import type { Logger } from "../core/log.js";
import { readJsonState, writeJsonState } from "../core/jsonState.js";
import { measurePicture, type MeasuredPicture } from "./measure.js";
import { createLateMeasure, type LateMeasure } from "./lateMeasure.js";
import { createPictureIndex, type PictureIndex } from "./pictureIndex.js";

export const MAX_ATTACHMENT_BYTES = 20_000_000;
/** All attachments of one session together. */
export const MAX_SESSION_ATTACHMENT_BYTES = 200_000_000;
export const INDEX_FILE = "attachments-index.json";
const FALLBACK_DIR = "attachments";
const FARDESK_DIR = ".fardesk";
const CWD_DIR = join(FARDESK_DIR, "attachments");
const GITIGNORE_FILE = ".gitignore";
const GITIGNORE_BODY = "*\n";
const MAX_NAME_LENGTH = 80;
const FILE_MODE = 0o600;
const FALLBACK_NAME = "attachment";

export type AttachmentKind = "image" | "audio" | "file";
type MediaInfo = { extension: string; kind: AttachmentKind };
// Every media type not listed below is kept as a plain file under the extension of its own filename.
const OTHER_FILE: MediaInfo = { extension: "", kind: "file" };

const MEDIA_TYPES: Readonly<Record<string, MediaInfo>> = {
  "image/png": { extension: ".png", kind: "image" },
  "image/jpeg": { extension: ".jpg", kind: "image" },
  "image/heic": { extension: ".heic", kind: "image" },
  "audio/m4a": { extension: ".m4a", kind: "audio" },
  "audio/mp4": { extension: ".m4a", kind: "audio" },
  "audio/wav": { extension: ".wav", kind: "audio" },
};

const indexSchema = z.strictObject({ attachments: z.record(z.string(), attachmentResultSchema.extend({ sessionId: z.string().min(1) })) });
type Index = z.infer<typeof indexSchema>;
export type StoredAttachment = AttachmentResult & { sessionId: string };

export type AttachmentStore = {
  save(input: { sessionId: string; cwd: string; mediaType: string; filename: string | null; bytes: Uint8Array }): AttachmentResult;
  /** The stored attachments with these ids; `not_found` when an id is unknown or belongs to another session. */
  resolve(sessionId: string, ids: string[]): StoredAttachment[];
  /** The stored file at exactly this path, uploaded to this session; `not_found` for any other path. */
  readByPath(sessionId: string, path: string): { mediaType: string; bytes: Uint8Array<ArrayBuffer> };
  /** Size and preview of the picture at this path of this session; null for no such picture or one that cannot be measured. */
  picture: (sessionId: string, path: string) => MeasuredPicture | null;
};

// Other extensions that name the same type as the daemon's own: a name ending in one of them gets the daemon's
// extension instead of a second one ("picture-1.jpeg" is stored as "picture-1.jpg", not "picture-1.jpeg.jpg").
const EXTENSION_ALIASES: Readonly<Record<string, readonly string[]>> = {
  ".jpg": [".jpeg", ".jpe"],
  ".heic": [".heif"],
  ".m4a": [".mp4"],
  ".wav": [".wave"],
};

export function mediaInfo(mediaType: string): MediaInfo {
  return MEDIA_TYPES[mediaType.split(";")[0]?.trim().toLowerCase() ?? ""] ?? OTHER_FILE;
}

export function safeName(filename: string | null, extension: string): string {
  const base = basename((filename ?? "").replaceAll("\\", "/")).replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, "");
  const stem = (base.length === 0 ? FALLBACK_NAME : base).slice(0, MAX_NAME_LENGTH);
  const own = extname(stem);
  if (extension === "" || own.toLowerCase() === extension) return stem;
  const alias = EXTENSION_ALIASES[extension]?.includes(own.toLowerCase()) ?? false;
  return `${alias ? stem.slice(0, -own.length) : stem}${extension}`;
}

const stamp = (now: Date): string => now.toISOString().replace(/[-:.]/g, "");

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function writeUnique(dir: string, name: string, bytes: Uint8Array): string {
  mkdirSync(dir, { recursive: true });
  for (let attempt = 0; ; attempt += 1) {
    const path = join(dir, attempt === 0 ? name : `${attempt}-${name}`);
    try {
      writeFileSync(path, bytes, { flag: "wx", mode: FILE_MODE });
      return path;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
}

function checkQuota(index: Index, sessionId: string, incoming: number, quota: number): void {
  const used = Object.values(index.attachments).filter((entry) => entry.sessionId === sessionId).reduce((sum, entry) => sum + entry.bytes, 0);
  if (used + incoming > quota) {
    throw new FardeskError("invalid_request", `this session already holds ${used / 1_000_000} MB of attachments, the limit is ${quota / 1_000_000} MB`);
  }
}

/** Whether two session ids are one chat, which then finds the files of both (the Coordinator's chat runs in several sessions). */
export type InOneChat = (a: string, b: string) => boolean;
const sameId: InOneChat = (a, b) => a === b;

/** `log`: where a file that could not go into the chat's folder says why; absent: standard error. `inOneChat`: absent: each session is a chat of its own. */
export type AttachmentStoreOptions = { stateDir: string; now?: () => Date; sessionQuotaBytes?: number; log?: Logger; inOneChat?: InOneChat };

function checkUpload(mediaType: string, bytes: Uint8Array): MediaInfo {
  const info = mediaInfo(mediaType);
  if (bytes.byteLength === 0) throw new FardeskError("invalid_request", "attachment is empty");
  if (bytes.byteLength > MAX_ATTACHMENT_BYTES) throw new FardeskError("invalid_request", `attachment is larger than ${MAX_ATTACHMENT_BYTES / 1_000_000} MB`);
  return info;
}

/** Throws when `.fardesk` or `.fardesk/attachments` in the chat's folder is a symbolic link: a cloned repository could aim uploads at a folder of its choice (SEC-16). */
function refuseSymlinkedParts(cwd: string): void {
  for (const part of [FARDESK_DIR, CWD_DIR]) {
    try {
      if (lstatSync(join(cwd, part)).isSymbolicLink()) throw new FardeskError("internal", `${part} in the chat's folder is a symbolic link`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
}

// A `*` .gitignore in the .fardesk folder keeps a `git add -A` of the user's project from picking uploads up.
function ensureGitignore(cwd: string): void {
  const dir = join(cwd, FARDESK_DIR);
  mkdirSync(dir, { recursive: true });
  try {
    writeFileSync(join(dir, GITIGNORE_FILE), GITIGNORE_BODY, { flag: "wx", mode: FILE_MODE });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
}

type Target = { sessionId: string; cwd: string };

// In the session's own folder when it is writable, else in the daemon data dir. The upload still succeeds there; the
// log says why (a folder that cannot be written, a refused symbolic link, a full disk), so a refusal is never silent.
function place(options: { stateDir: string; log: Logger }, target: Target, fileName: string, bytes: Uint8Array): string {
  if (isDirectory(target.cwd)) {
    try {
      refuseSymlinkedParts(target.cwd);
      ensureGitignore(target.cwd);
      return writeUnique(join(target.cwd, CWD_DIR), fileName, bytes);
    } catch (error) {
      options.log.warn("attachment_stored_in_state_folder", { session: target.sessionId, ...errorFields(error) });
    }
  }
  return writeUnique(join(options.stateDir, FALLBACK_DIR, target.sessionId), fileName, bytes);
}

export function createAttachmentStore(options: AttachmentStoreOptions): AttachmentStore {
  const indexPath = join(options.stateDir, INDEX_FILE);
  const now = options.now ?? ((): Date => new Date());
  const log = options.log ?? createLogger(stderrSink, now);
  const index: Index = readJsonState(indexPath, indexSchema, "attachment index", { attachments: {} });
  const inOneChat = options.inOneChat ?? sameId;
  const find: FindStored = (sessionId, path) => Object.values(index.attachments).find((entry) => entry.path === path && inOneChat(entry.sessionId, sessionId));
  const pictures = createPictureIndex(options.stateDir);
  const late = createLateMeasure(pictures, (stored) => readStored(find, stored.sessionId, stored.path).bytes);
  return {
    save({ sessionId, cwd, mediaType, filename, bytes }): AttachmentResult {
      const info = checkUpload(mediaType, bytes);
      checkQuota(index, sessionId, bytes.byteLength, options.sessionQuotaBytes ?? MAX_SESSION_ATTACHMENT_BYTES);
      const fileName = `${stamp(now())}-${safeName(filename, info.extension)}`;
      const path = place({ stateDir: options.stateDir, log }, { sessionId, cwd }, fileName, bytes);
      const result: AttachmentResult = { attachmentId: randomUUID(), path, mediaType: mediaType.split(";")[0]?.trim().toLowerCase() ?? mediaType, bytes: bytes.byteLength };
      keepInIndex({ index, indexPath }, { ...result, sessionId });
      if (info.kind === "image") keepPictureFacts(pictures, result, bytes, log);
      return result;
    },
    resolve: (sessionId, ids) => ids.map((id) => {
      const found = index.attachments[id];
      if (found === undefined || !inOneChat(found.sessionId, sessionId)) throw new FardeskError("not_found", `attachment ${id} was not uploaded to session ${sessionId}`);
      return found;
    }),
    readByPath: (sessionId, path) => readStored(find, sessionId, path),
    picture: (sessionId, path) => pictureOf(find(sessionId, path), { index: pictures, late }),
  };
}

// An index that cannot be written leaves no trace: the app gets an error and no id, so a kept file or entry would only
// use up the session's quota and never be named again (DSV-5). The entry joins the index once the file holds it.
function keepInIndex(state: { index: Index; indexPath: string }, stored: StoredAttachment): void {
  try {
    writeJsonState(state.indexPath, { attachments: { ...state.index.attachments, [stored.attachmentId]: stored } });
  } catch (error) {
    unlinkSync(stored.path);
    throw error;
  }
  state.index.attachments[stored.attachmentId] = stored;
}

// The picture facts are a speed-up only: when they cannot be written the upload still stands, and the first page that
// names the picture measures it again (lateMeasure).
function keepPictureFacts(pictures: PictureIndex, stored: AttachmentResult, bytes: Uint8Array, log: Logger): void {
  try {
    pictures.set(stored.attachmentId, measurePicture(stored.mediaType, bytes));
  } catch (error) {
    log.warn("attachment_picture_facts_not_kept", { attachment: stored.attachmentId, ...errorFields(error) });
  }
}

type FindStored = (sessionId: string, path: string) => StoredAttachment | undefined;

/** The kept facts of a picture; a picture stored before the daemon measured pictures is measured soon after this first ask. */
function pictureOf(found: StoredAttachment | undefined, pictures: { index: PictureIndex; late: LateMeasure }): MeasuredPicture | null {
  if (found === undefined || mediaInfo(found.mediaType).kind !== "image") return null;
  const known = pictures.index.get(found.attachmentId);
  if (known === undefined) pictures.late.ask(found);
  return known ?? null;
}

function readStored(find: FindStored, sessionId: string, path: string): { mediaType: string; bytes: Uint8Array<ArrayBuffer> } {
  const found = find(sessionId, path);
  if (found === undefined) throw new FardeskError("not_found", `no attachment ${path} in session ${sessionId}`);
  try {
    if (!lstatSync(found.path).isFile()) throw new Error("not a regular file");
    return { mediaType: found.mediaType, bytes: readFileSync(found.path) };
  } catch {
    throw new FardeskError("not_found", `attachment ${path} is no longer a regular file on disk`);
  }
}
