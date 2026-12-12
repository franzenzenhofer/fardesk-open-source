// The name, colour, pin and picture per session, and who set the name and the picture: the user, or the daemon
// and the coordinator ("auto"). An automatic write never replaces what the user chose unless the user asked for it,
// and what the user asked for ("auto-on-request") is stored as the user's choice.
// Strict JSON state file, same helper as the mute store.
import { z } from "zod";
import { readJsonState, writeJsonState } from "../core/jsonState.js";
import { FardeskError } from "../core/errors.js";
import { sessionLabelSchema } from "../contract/schema.js";
import type { LabelRequest, LabelWriter, SessionLabel } from "../contract/schema.js";

// A label stored before chat images existed has no image key: it reads as null and is written back with it.
const storedLabelSchema = sessionLabelSchema.extend({ image: sessionLabelSchema.shape.image.default(null) });
const labelFileSchema = z.strictObject({ labels: z.record(z.string().min(1), storedLabelSchema) });

export const NO_LABEL: SessionLabel = { name: null, color: null, pinned: false, image: null };

export type LabelStore = {
  get(sessionId: string): SessionLabel;
  /** Applies a patch: only the keys present change; an empty name clears the custom name. `by` (default the user) is who writes the name. */
  patch(sessionId: string, request: LabelRequest): SessionLabel;
  /** Sets or clears (null) the chat image hash; the other label parts stay. */
  setImage(sessionId: string, image: string | null, by: LabelWriter): SessionLabel;
  /** Throws `conflict` when `setImage` by this writer would be refused; changes nothing, so the picture file can be written first. */
  checkImageWrite(sessionId: string, by: LabelWriter): void;
};

type Part = "name" | "image";
const WORDS: Record<Part, string> = { name: "name", image: "picture" };

const AUTO_MARK: Record<Part, Pick<SessionLabel, "nameSource" | "imageSource">> = { name: { nameSource: "auto" }, image: { imageSource: "auto" } };
/** The source mark of the other part, carried over as it is (absent stays absent). */
const kept = <K extends "nameSource" | "imageSource">(key: K, source: SessionLabel[K]): Pick<SessionLabel, K> | Record<string, never> =>
  (source === undefined ? {} : ({ [key]: source } as Pick<SessionLabel, K>));

const isEmpty = (label: SessionLabel): boolean => label.name === null && label.color === null && !label.pinned && label.image === null && label.emoji === undefined;

/**
 * True when the user chose this part: it has a value that no automatic write put there. The picture is the image or the
 * emoji pair, and the one `imageSource` mark covers both; a picture without a mark (also a pair stored before the pair was
 * marked) counts as the user's.
 */
export function isUsers(label: SessionLabel, part: Part): boolean {
  if (part === "name") return label.name !== null && label.nameSource !== "auto";
  return (label.image !== null || label.emoji !== undefined) && label.imageSource !== "auto";
}

/** An automatic write never touches a part the user chose: refused before anything changes. */
function refuseAutoOnUsers(label: SessionLabel, part: Part, by: LabelWriter): void {
  if (by === "auto" && isUsers(label, part)) {
    throw new FardeskError("conflict", `this chat has a ${WORDS[part]} the user chose: it is replaced only when the user asks for that`);
  }
}

/** The label with one part replaced. The source key is kept only for an automatic value, so a user's label reads as before. */
function withPart(label: SessionLabel, part: Part, value: string | null, by: LabelWriter): SessionLabel {
  refuseAutoOnUsers(label, part, by);
  const { name, color, pinned, image, nameSource, imageSource, emoji } = label;
  // clearing the image leaves the emoji pair as the picture, and the pair keeps whoever set it
  const pairStays = part === "image" && value === null && emoji !== undefined;
  // Only a write nobody asked for is marked automatic: what the user asked for is the user's choice (an app that draws
  // its own default pictures shows only a picture without the mark).
  const mark = pairStays ? kept("imageSource", imageSource) : by !== "auto" || value === null ? {} : AUTO_MARK[part];
  const pair = emoji === undefined ? {} : { emoji };
  if (part === "name") return { name: value, color, pinned, image, ...kept("imageSource", imageSource), ...mark, ...pair };
  return { name, color, pinned, image: value, ...kept("nameSource", nameSource), ...mark, ...pair };
}

/**
 * The emoji pair is the chat's picture too: an automatic write never sets, replaces or clears a pair or image the user chose.
 * A pair that is set replaces the photo: one picture choice, else the app keeps showing the photo in front of it (#319).
 */
function withEmoji(label: SessionLabel, emoji: LabelRequest["emoji"], by: LabelWriter): SessionLabel {
  refuseAutoOnUsers(label, "image", by);
  const { name, color, pinned, image, nameSource, imageSource } = label;
  const base: SessionLabel = { name, color, pinned, image, ...kept("nameSource", nameSource) };
  if (emoji === null || emoji === undefined) return image === null ? base : { ...base, ...kept("imageSource", imageSource) };
  return { ...base, image: null, ...(by === "auto" ? AUTO_MARK.image : {}), emoji };
}

function applyPatch(current: SessionLabel, request: LabelRequest): SessionLabel {
  const by = request.by ?? "user";
  const named = request.name === undefined ? current : withPart(current, "name", request.name?.trim() || null, by);
  const pictured = request.emoji === undefined ? named : withEmoji(named, request.emoji, by);
  return { ...pictured, color: request.color === undefined ? current.color : request.color, pinned: request.pinned ?? current.pinned };
}

export function createLabelStore(path: string): LabelStore {
  let labels: Record<string, SessionLabel> = readJsonState(path, labelFileSchema, "label store", { labels: {} }).labels;
  const save = (sessionId: string, next: SessionLabel): SessionLabel => {
    const others = Object.fromEntries(Object.entries(labels).filter(([id]) => id !== sessionId));
    const updated = isEmpty(next) ? others : { ...others, [sessionId]: next };
    writeJsonState(path, { labels: Object.fromEntries(Object.entries(updated).toSorted(([a], [b]) => a.localeCompare(b))) });
    labels = updated;
    return next;
  };
  const current = (sessionId: string): SessionLabel => labels[sessionId] ?? NO_LABEL;
  return {
    get: current,
    patch: (sessionId, request) => save(sessionId, applyPatch(current(sessionId), request)),
    setImage: (sessionId, image, by) => save(sessionId, withPart(current(sessionId), "image", image, by)),
    checkImageWrite: (sessionId, by): void => { refuseAutoOnUsers(current(sessionId), "image", by); },
  };
}
