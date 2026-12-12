// The generated picture of a chat that has none of its own: a colourful identicon drawn from the session id, so every
// chat is told apart at a glance, on every device the same, without a model call and without a file on disk.
// The background colour fills the whole square, so the app's round crop shows a coloured disc with a pattern on it,
// like the default avatars of chat apps. The app turns the picture grey while the chat is stopped. Chats of one family
// (#242) share the colour of the disc; the pattern still comes from each chat's id.
// Drawn with jdenticon (MIT, pure JavaScript PNG output): checked instead of writing our own pattern generator.
import { createHash } from "node:crypto";
import { toPng } from "jdenticon";
import type { SessionLabel } from "../contract/schema.js";
import type { StoredImage } from "./imageStore.js";
import { isUsers } from "./labelStore.js";

/** The app keeps 192 px thumbnails of chat images: the generated one is drawn at that size. */
const SIZE_PX = 192;
const HASH_LENGTH = 16;
/** Part of the hash: a change of the drawing below must change it, so devices fetch the new picture. */
const STYLE_VERSION = "identicon-colour-1";

export type AvatarColour = { readonly name: string; readonly hue: number; readonly background: string };

/** Twelve clear colours around the whole wheel (step 9 of the Radix Colors scales, MIT): the disc of the picture. */
export const AVATAR_COLOURS: readonly AvatarColour[] = [
  { name: "red", hue: 358, background: "#e5484d" },
  { name: "orange", hue: 23, background: "#f76b15" },
  { name: "amber", hue: 42, background: "#ffc53d" },
  { name: "lime", hue: 81, background: "#bdee63" },
  { name: "green", hue: 151, background: "#30a46c" },
  { name: "teal", hue: 173, background: "#12a594" },
  { name: "cyan", hue: 190, background: "#00a2c7" },
  { name: "blue", hue: 206, background: "#0090ff" },
  { name: "indigo", hue: 226, background: "#3e63dd" },
  { name: "violet", hue: 252, background: "#6e56cf" },
  { name: "purple", hue: 272, background: "#8e4ec6" },
  { name: "pink", hue: 336, background: "#d6409f" },
];

/** The pattern on the disc: white shapes and deep shapes of the disc's own hue, clear on every colour above. */
const PATTERN = {
  saturation: { color: 0.85, grayscale: 0 },
  lightness: { color: [0.14, 0.24] as [number, number], grayscale: [0.96, 1] as [number, number] },
};
/** The app shows the picture in a circle: the pattern keeps clear of the corners that the circle cuts off. */
const PADDING = 0.17;

/**
 * The colour of a chat's generated picture: from its family (#242) when it has one, so the chats of one project share
 * the colour of the disc and differ in the pattern on it; else from the session id alone.
 */
export function autoImageColours(sessionId: string, family: string | null = null): AvatarColour {
  const pick = createHash("sha256").update(family === null ? `hue:${sessionId}` : `family-hue:${family}`).digest().readUInt32BE(0) % AVATAR_COLOURS.length;
  const colour = AVATAR_COLOURS[pick];
  if (colour === undefined) throw new Error(`no avatar colour at ${pick}`);
  return colour;
}

/** The image hash of the generated picture: from the session id and family alone, so no picture is drawn to know it. */
export function autoImageHash(sessionId: string, family: string | null = null): string {
  return createHash("sha256").update(`${STYLE_VERSION}:${sessionId}${family === null ? "" : `:${family}`}`).digest("hex").slice(0, HASH_LENGTH);
}

/** Drawn pictures kept in memory: a new device asks for the picture of every listed chat at once. */
const DRAWN_LIMIT = 300;
const drawn = new Map<string, StoredImage["bytes"]>();

function draw(sessionId: string, family: string | null): StoredImage["bytes"] {
  const { hue, background } = autoImageColours(sessionId, family);
  const style = { ...PATTERN, hues: [hue], backColor: background, padding: PADDING };
  return new Uint8Array(toPng(sessionId, SIZE_PX, style));
}

/** The picture of a chat, drawn once: the same id and family always give the same bytes. The oldest entry leaves when the store is full. */
export function drawAutoImage(sessionId: string, family: string | null = null): StoredImage {
  const key = autoImageHash(sessionId, family);
  let bytes = drawn.get(key);
  if (bytes === undefined) {
    bytes = draw(sessionId, family);
    if (drawn.size >= DRAWN_LIMIT) drawn.delete(drawn.keys().next().value ?? key);
    drawn.set(key, bytes);
  }
  return { mediaType: "image/png", bytes };
}

/**
 * The label as clients see it: a chat without a picture of its own shows the generated one, marked automatic. An emoji
 * pair the user chose is his picture (labelStore `isUsers`): marking it automatic would say otherwise (DSC-17).
 */
export function withAutoImage(label: SessionLabel, sessionId: string, family: string | null = null): SessionLabel {
  if (label.image !== null || isUsers(label, "image")) return label;
  return { ...label, image: autoImageHash(sessionId, family), imageSource: "auto" };
}
