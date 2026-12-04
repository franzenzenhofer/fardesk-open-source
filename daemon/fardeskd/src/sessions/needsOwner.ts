// The one rule for "this chat needs the owner now", used by every count the daemon makes of such chats (the hub's
// view, the pushes, the Coordinator): it waits, and not at a wait at the computer he dismissed from a phone (#260).
export type WaitFacts = { status: string; attentionDismissed?: true | undefined };

export const needsOwner = (session: WaitFacts): boolean => session.status === "waiting" && session.attentionDismissed !== true;
