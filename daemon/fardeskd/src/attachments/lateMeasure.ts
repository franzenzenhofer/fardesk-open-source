// Pictures stored before the daemon measured pictures: measured one at a time, each on its own turn of the event loop,
// after the request that first named them. A chat with many old pictures never holds the daemon up; the next page of
// that chat carries their facts, and they are kept like those of a new picture.
import { measurePicture, type MeasuredPicture } from "./measure.js";
import type { PictureIndex } from "./pictureIndex.js";
import type { StoredAttachment } from "./store.js";

export type LateMeasure = { ask(attachment: StoredAttachment): void };

const nextTurn = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });

function measureStored(attachment: StoredAttachment, read: (attachment: StoredAttachment) => Uint8Array): MeasuredPicture | null {
  try {
    return measurePicture(attachment.mediaType, read(attachment));
  } catch {
    // the file is gone or no longer a regular file: remembered as not measurable
    return null;
  }
}

export function createLateMeasure(pictures: PictureIndex, read: (attachment: StoredAttachment) => Uint8Array): LateMeasure {
  const waiting = new Map<string, StoredAttachment>();
  let running = false;
  const drain = async (): Promise<void> => {
    // A Map visits entries added while it is walked: pictures asked for meanwhile join this run.
    for (const [id, attachment] of waiting) {
      await nextTurn();
      waiting.delete(id);
      try {
        pictures.set(id, measureStored(attachment, read));
      } catch {
        // the picture index could not be written: the picture is asked for again next time
      }
    }
    running = false;
  };
  return {
    ask(attachment): void {
      if (waiting.has(attachment.attachmentId)) return;
      waiting.set(attachment.attachmentId, attachment);
      if (running) return;
      running = true;
      void drain();
    },
  };
}
