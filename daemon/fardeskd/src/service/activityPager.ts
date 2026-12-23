// One page of a chat's rows as a client gets it: at most the configured number of rows, each user row with its pictures.
import { withPictures, type PictureLookup } from "../attachments/userPictures.js";
import type { Config } from "../config/config.js";
import type { Activity, ActivityPage } from "../contract/schema.js";
import { pageActivities } from "../feed/page.js";
import type { ActivityQuery } from "./types.js";

export type ActivityPager = (rows: readonly Activity[], sessionId: string, query: ActivityQuery) => ActivityPage;

export function createActivityPager({ activityPageLimit }: Pick<Config, "activityPageLimit">, pictures: PictureLookup): ActivityPager {
  return (rows, sessionId, { before, limit }) => {
    const page = pageActivities(rows, { ...(before === undefined ? {} : { before }), limit: Math.min(limit ?? activityPageLimit.default, activityPageLimit.max) });
    return { ...page, items: page.items.map((activity) => withPictures(activity, sessionId, pictures)) };
  };
}
