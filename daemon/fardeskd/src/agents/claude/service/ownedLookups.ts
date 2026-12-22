// How the runner of the chats Fardesk starts itself finds a chat's folder, Claude home and permission mode: in the
// session store, which exists a moment after the runner does.
import type { PermissionMode } from "../../../contract/schema.js";
import { FardeskError } from "../../../core/errors.js";
import type { SessionStore } from "../../../sessions/store.js";
import { knownPermissionMode } from "../sessions/permissionMode.js";

export function requireHome(sessionId: string, home: string | null): string {
  if (home === null) throw new FardeskError("not_found", `session ${sessionId} is in no configured Claude home, or has not started yet: answer the question it asks at its start first`);
  return home;
}

export type OwnedLookups = {
  findCwd: (sessionId: string) => string;
  findHome: (sessionId: string) => string;
  findMode: (sessionId: string) => PermissionMode | null;
};

export function ownedLookups(store: Pick<SessionStore, "get" | "find">): OwnedLookups {
  return {
    findCwd: (id) => store.get(id).summary.cwd,
    findHome: (id) => requireHome(id, store.get(id).home),
    findMode: (id) => knownPermissionMode(store.find(id)?.permissionMode ?? null),
  };
}
