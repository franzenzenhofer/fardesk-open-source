// A user row with the measured pictures its text names: an app reserves each picture's size and shows its blurred
// preview before the bytes arrive. Added where rows leave the daemon (the activity page and the stream), so every agent
// gets it and the stored rows stay as their agent made them.
import type { PictureFacts } from "../contract/picture.js";
import type { Activity } from "../contract/schema.js";
import type { Bus } from "../core/bus.js";
import { picturePaths } from "./attachedLines.js";
import type { AttachmentStore } from "./store.js";

export type PictureLookup = AttachmentStore["picture"];

export function withPictures(activity: Activity, sessionId: string, lookup: PictureLookup): Activity {
  if (activity.kind !== "user") return activity;
  const pictures = picturePaths(activity.text).flatMap((path): PictureFacts[] => {
    const facts = lookup(sessionId, path);
    return facts === null ? [] : [{ path, ...facts }];
  });
  return pictures.length === 0 ? activity : { ...activity, pictures };
}

/** The bus `/v1/stream` listens to: its activity events carry the pictures of user rows. */
export function picturesBus(bus: Bus, lookup: PictureLookup): Bus {
  return {
    publish: (event): void => { bus.publish(event); },
    subscribe: (listener) =>
      bus.subscribe((event) => {
        listener(event.type === "activity" ? { ...event, activity: withPictures(event.activity, event.sessionId, lookup) } : event);
      }),
  };
}
