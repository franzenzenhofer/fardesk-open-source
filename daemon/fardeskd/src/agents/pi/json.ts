// Tolerant reading of the JSON of a pi session file: pi adds record types and fields between versions, so every
// field is optional and what is not understood is skipped, never guessed. The small readers are shared (`src/feed/record.ts`).
import { asList, asRec, asStr, isoOrNull, parseJsonLine, textOfContent as contentText } from "../../feed/record.js";
import type { Rec } from "../../feed/record.js";

export { asList, asRec, asStr, isoOrNull, parseJsonLine as parseLine };
export type { Rec };

/** The text of a message `content`: a plain string, or the `text` blocks of an array (images and the rest are left out). */
export const textOfContent = (content: unknown): string => contentText(content, "typed");
