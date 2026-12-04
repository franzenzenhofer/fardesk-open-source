// What the core does when a chat leaves its waiting state or finishes a tool call (cancel what the phone was asked)
// only applies to chats Fardesk does not run itself: an owned chat answers its requests through the runner.
import type { OwnedRunner } from "./types.js";

export function unlessOwned<A extends unknown[]>(owned: Pick<OwnedRunner, "isOwned">, callback: (sessionId: string, ...rest: A) => void): (sessionId: string, ...rest: A) => void {
  return (sessionId, ...rest) => {
    if (!owned.isOwned(sessionId)) callback(sessionId, ...rest);
  };
}
