// The text Claude receives for a reply with attachments: the user's words plus one line per file with its path.
import { readFileSync } from "node:fs";
import type { OwnedImage } from "../owned/types.js";
import { attachedLine } from "../../../attachments/attachedLines.js";
import { mediaInfo, type StoredAttachment } from "../../../attachments/store.js";

/** The Messages API takes images up to 5 MB; larger ones reach Claude by path only. */
export const MAX_IMAGE_BLOCK_BYTES = 5_000_000;
const IMAGE_BLOCK_TYPES: ReadonlySet<string> = new Set(["image/png", "image/jpeg"]);

export function composeText(text: string, attachments: readonly StoredAttachment[]): string {
  if (attachments.length === 0) return text;
  return [text, ...attachments.map((attachment) => attachedLine(mediaInfo(attachment.mediaType).kind, attachment.path))].join("\n");
}

export function imageBlocks(attachments: readonly StoredAttachment[]): OwnedImage[] {
  return attachments
    .filter((attachment) => IMAGE_BLOCK_TYPES.has(attachment.mediaType) && attachment.bytes <= MAX_IMAGE_BLOCK_BYTES)
    .map((attachment) => ({
      mediaType: attachment.mediaType as OwnedImage["mediaType"],
      data: readFileSync(attachment.path).toString("base64"),
    }));
}
