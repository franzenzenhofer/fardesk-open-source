// The chat's emoji word-game picture (feature "chat-emoji"): two single emojis that rhyme or pun.
import { z } from "zod";

/** One emoji: a single grapheme that is a pictograph ("🦈", "🐿️"). */
const ONE_EMOJI = /^\p{Extended_Pictographic}/u;
export const emojiSchema = z.string().min(1).max(16).refine((value) => ONE_EMOJI.test(value) && [...new Intl.Segmenter().segment(value)].length === 1, "one emoji");
/** A big `main` and a small `companion` that rhyme or pun (shark + bark). */
export const emojiPairSchema = z.object({ main: emojiSchema, companion: emojiSchema });
