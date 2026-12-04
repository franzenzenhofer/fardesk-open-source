// The family of every chat (#242, feature "chat-family"): chats of one project share a stable, opaque key, so the
// list can give them one family look. The key is a hash of a random seed of this machine and the project folder
// (sessions/familyRoot.ts), never the path. A chat made from another chat under a new id (a fork, a resume or a clear
// that gave a new id) joins the family of the chat it came from, also when its folder would say otherwise.
// Kept in a strict JSON state file (owner only, atomic write), like the label and colour stores: the seed, the
// joined chats and the base colour of each family (colour/autoColourStore.ts) stay the same across restarts.
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { readJsonState, writeJsonState } from "../core/jsonState.js";
import type { FamilyColours } from "../colour/autoColourStore.js";
import { FAMILY_KEY_PATTERN } from "../contract/family.js";
import { labelColorSchema } from "../contract/label.js";

const SEED_BYTES = 16;
const KEY_LENGTH = 16;
/** Joined chats and family colours kept before the ones that no longer exist are dropped. */
const MEMBER_LIMIT = 500;

const familyKey = z.string().regex(FAMILY_KEY_PATTERN);
const fileSchema = z.strictObject({
  seed: z.string().regex(/^[0-9a-f]{32}$/),
  /** Chats that joined the family of the chat they came from: session id to family key. */
  members: z.record(z.string().min(1), familyKey),
  /** The base of each family's automatic colours, one of the presets. */
  colours: z.record(familyKey, labelColorSchema).default({}),
});
type FamilyFile = z.infer<typeof fileSchema>;

export type FamilyInput = { id: string; cwd: string };

export type FamilyStore = FamilyColours & {
  /** Works out the family of every read session. `presentIds`: all sessions that exist; past `MEMBER_LIMIT` joined chats outside it are forgotten. */
  assign(sessions: readonly FamilyInput[], presentIds: readonly string[]): void;
  /** The family key of a session as the last `assign` or `derived` left it; null: it belongs to no family. */
  familyOf(sessionId: string): string | null;
  /** `childId` was made from `parentId` (a fork, a new id after a resume or clear): it joins the parent's family. */
  derived(childId: string, parentId: string): void;
};

const sorted = (record: Readonly<Record<string, string>>): Record<string, string> => Object.fromEntries(Object.entries(record).toSorted(([a], [b]) => a.localeCompare(b)));

/** The file and the family each session had at the last look. */
type State = { file: FamilyFile; current: Map<string, string | null>; path: string };

function save(state: State, change: Partial<Pick<FamilyFile, "members" | "colours">>): void {
  const next: FamilyFile = { seed: state.file.seed, members: sorted(change.members ?? state.file.members), colours: sorted(change.colours ?? state.file.colours) };
  if (JSON.stringify(next) === JSON.stringify(state.file)) return;
  state.file = next;
  writeJsonState(state.path, next);
}

function forgetGone(state: State, presentIds: readonly string[]): void {
  if (presentIds.length === 0) return;
  const present = new Set(presentIds);
  // A chat that was just made is not listed yet: joined chats are forgotten only once there are many.
  if (Object.keys(state.file.members).length > MEMBER_LIMIT) save(state, { members: Object.fromEntries(Object.entries(state.file.members).filter(([id]) => present.has(id))) });
  for (const id of state.current.keys()) if (!present.has(id)) state.current.delete(id);
  if (Object.keys(state.file.colours).length > MEMBER_LIMIT) {
    const living = new Set(state.current.values());
    save(state, { colours: Object.fromEntries(Object.entries(state.file.colours).filter(([family]) => living.has(family))) });
  }
}

/** `rootOf`: the project folder of a chat's folder, null for no family (sessions/familyRoot.ts). */
export function createFamilyStore(path: string, rootOf: (cwd: string) => string | null): FamilyStore {
  const missing: FamilyFile = { seed: randomBytes(SEED_BYTES).toString("hex"), members: {}, colours: {} };
  const state: State = { file: readJsonState(path, fileSchema, "family store", missing), current: new Map(), path };
  if (state.file === missing) writeJsonState(path, missing);
  const keyOf = (root: string): string => createHash("sha256").update(`${state.file.seed}\0${root}`).digest("hex").slice(0, KEY_LENGTH);
  return {
    assign(sessions, presentIds): void {
      forgetGone(state, presentIds);
      for (const { id, cwd } of sessions) {
        const root = rootOf(cwd);
        state.current.set(id, state.file.members[id] ?? (root === null ? null : keyOf(root)));
      }
    },
    familyOf: (sessionId): string | null => state.current.get(sessionId) ?? null,
    derived(childId, parentId): void {
      const family = state.current.get(parentId) ?? state.file.members[parentId] ?? null;
      if (family === null || childId === parentId) return;
      state.current.set(childId, family);
      save(state, { members: { ...state.file.members, [childId]: family } });
    },
    base: (family): string | undefined => state.file.colours[family],
    setBase(family, colour): void {
      save(state, { colours: { ...state.file.colours, [family]: colour } });
    },
  };
}
