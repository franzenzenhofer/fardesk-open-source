// The folders a new chat can start in: recent ones and a name search. Re-exported by contract/schema.ts.
import { z } from "zod";
import { isoTimestamp } from "./states.js";

/**
 * `group` (feature `folder-browse`, optional to read): "place" for a usual place (the home folder, a code folder under it),
 * "used" for a folder chats ran in. Absent from an older daemon; an app shows the list in its order then.
 */
export const folderGroupSchema = z.enum(["used", "place"]);
export const recentFolderSchema = z.object({ path: z.string().min(1), lastUsedAt: isoTimestamp, group: folderGroupSchema.optional() });
export const recentFoldersSchema = z.object({ folders: z.array(recentFolderSchema) });

/**
 * Folders matching a name query: recently used ones first, then git repos, then plain folders. With feature
 * `folder-browse` a query that starts with "/" or "~" lists the folders inside the folder it names instead.
 */
export const folderSearchSchema = z.object({
  folders: z.array(z.object({ path: z.string().min(1), recent: z.boolean() })),
});
