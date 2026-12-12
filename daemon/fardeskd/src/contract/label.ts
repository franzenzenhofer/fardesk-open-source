// The session label: the user's own name, colour, pin and picture, who set them, and the coordinator's emoji pair.
import { z } from "zod";
import { emojiPairSchema } from "./emoji.js";
import { COLOR_PATTERN, PALETTE_SIZE } from "./palette.js";

/** A label colour is `#RRGGBB`, upper case. The 64 presets are in palette.ts; any other colour is the user's own pick. */
export const labelColorSchema = z.string().regex(COLOR_PATTERN);
/** The preset palette, in picker order (hue order). The fixture carries the values; the app's table must equal it. */
export const labelPaletteSchema = z.array(z.object({ name: z.string().min(1), color: labelColorSchema })).length(PALETTE_SIZE);
/** The form of a chat image hash: 16 lower-case hex characters. */
export const IMAGE_HASH_PATTERN = /^[0-9a-f]{16}$/;
/** Who set a name or a picture: the person ("user") or the daemon and the coordinator ("auto"). Absent = "user" (and every daemon before 4.6.0). */
export const labelSourceSchema = z.enum(["user", "auto"]);
/** Who writes a name or picture. "user": the person. "auto": the daemon or the coordinator on its own, refused where the user set a value. "auto-on-request": the coordinator after the user asked it to replace their own value. */
export const labelWriterSchema = z.enum(["user", "auto", "auto-on-request"]);
/** The longest name a person gives a chat or a device. */
export const NAME_MAX_LENGTH = 80;
/** The user's own name, colour and pin for a session; `name: null` means the app shows `title`. */
export const sessionLabelSchema = z.object({
  name: z.string().min(1).max(NAME_MAX_LENGTH).nullable(),
  color: labelColorSchema.nullable(),
  pinned: z.boolean(),
  /** The first 16 hex characters of the sha256 of the stored chat image, or null when the chat has none. */
  image: z.string().regex(IMAGE_HASH_PATTERN).nullable(),
  nameSource: labelSourceSchema.optional(),
  imageSource: labelSourceSchema.optional(),
  emoji: emojiPairSchema.optional(), // the coordinator's word-game pair; absent = the app's pair from the id
});
