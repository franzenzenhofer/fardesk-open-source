// The family of a chat (feature "chat-family", #242): chats of one project (one git repository, else one folder) and
// the chats made from them share a key, so the list can give them one family look. The key is opaque and stable
// on its machine; it says nothing about the folder. Absent: the chat belongs to no family, or the daemon is older.
import { z } from "zod";

export const FAMILY_KEY_PATTERN = /^[0-9a-f]{16}$/;
export const familyKeySchema = z.string().regex(FAMILY_KEY_PATTERN);
