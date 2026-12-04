// What a user row says about the pictures its text names (feature "picture-preview"): its optional `pictures` holds
// the pictures of the text this daemon could measure, in order; absent when there are none or from an older daemon.
import { z } from "zod";

/**
 * One picture a user message names (`Attached image: <path>` in its text), measured once when it was stored: its size
 * in pixels, upright, and `blur`, a ThumbHash (https://github.com/evanw/thumbhash) in standard base64 that decodes to a
 * small blurred preview. `blur` is absent when no preview could be made.
 */
export const pictureFactsSchema = z.object({
  path: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  blur: z.string().min(1).max(100).optional(),
});
export type PictureFacts = z.infer<typeof pictureFactsSchema>;
