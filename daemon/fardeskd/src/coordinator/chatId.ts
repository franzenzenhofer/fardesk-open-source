// To everyone outside (the apps, the hub, a notification) the Coordinator is one chat with one id that never changes: not
// when a piece is cut off, not after a restart, not on another computer. The ids of its pieces stay inside the daemon.
import type { SessionSummary } from "../contract/schema.js";
import type { Diary } from "./diary.js";

export const COORDINATOR_ID = "coordinator";

/** The chats the Coordinator works with: a computer without this hub has a Coordinator of its own, which is none of them. */
export const withoutCoordinator = (sessions: readonly SessionSummary[]): SessionSummary[] => sessions.filter(({ id }) => id !== COORDINATOR_ID);

/** The id a chat has outside the daemon. */
export const chatIdOf = (diary: Pick<Diary, "has">, sessionId: string): string => (diary.has(sessionId) ? COORDINATOR_ID : sessionId);

/** Whether an id from outside means the Coordinator's chat: its own id, or a piece's id an older app still holds. */
export const isCoordinatorChat = (diary: Pick<Diary, "has">, id: string): boolean => chatIdOf(diary, id) === COORDINATOR_ID || id === COORDINATOR_ID;

/** Whether two ids are one chat: the same id, or two of the Coordinator's. */
export const inOneChat = (diary: Pick<Diary, "has">, a: string, b: string): boolean => a === b || (isCoordinatorChat(diary, a) && isCoordinatorChat(diary, b));
