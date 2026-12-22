// What the hub could not hand to a member yet (a device registration, a revoke): kept per member, in a small JSON file so a
// restart of the hub does not lose it (same helper as the other state files), until the member can take it.
import { z } from "zod";
import { readJsonState, writeJsonState } from "../core/jsonState.js";

export const deliverySchema = z.object({
  /** Replaces an older pending delivery with the same key (a device that registers again). */
  key: z.string().min(1),
  /** The log event this delivery reports its problems under. */
  label: z.string().min(1),
  path: z.string().min(1),
  headers: z.record(z.string(), z.string()),
  /** The request body as text (JSON). */
  body: z.string(),
});

export type Delivery = z.infer<typeof deliverySchema>;

const fileSchema = z.record(z.string(), z.array(deliverySchema));

/** A member that stays away for weeks must not grow the file without limit: the oldest deliveries give way. */
export const MAX_PENDING_PER_MEMBER = 500;

export type PendingDeliveries = {
  list(member: string): Delivery[];
  /** Returns how many older deliveries were dropped to stay within the limit. */
  add(member: string, delivery: Delivery): number;
  /** Removes `delivery` (an entry `list` returned) once it is done; a newer one with the same key that replaced it meanwhile stays. */
  remove(member: string, delivery: Delivery): void;
  /** Removes the delivery with this key for every member (a registration of a device that is revoked). */
  withdraw(key: string): void;
};

type ByMember<T> = ReadonlyMap<string, T[]>;

/** A copy of the per-member lists with the list of `member` replaced. */
export const withMember = <T>(byMember: ByMember<T>, member: string, entries: T[]): Map<string, T[]> => new Map(byMember).set(member, entries);

/** The per-member lists as the state files hold them: a member with nothing kept is left out. */
export const storedQueues = <T>(byMember: ByMember<T>): Record<string, T[]> => Object.fromEntries([...byMember].filter(([, entries]) => entries.length > 0));

export function createPendingDeliveries(path: string): PendingDeliveries {
  let byMember = new Map(Object.entries(readJsonState(path, fileSchema, "pending hub deliveries", {})));
  // Memory changes only after the file took the change: a failed write throws and leaves both as they were.
  const commit = (next: Map<string, Delivery[]>): void => {
    writeJsonState(path, storedQueues(next));
    byMember = next;
  };
  const list = (member: string): Delivery[] => [...(byMember.get(member) ?? [])];
  return {
    list,
    add(member, delivery): number {
      const next = [...list(member).filter((entry) => entry.key !== delivery.key), delivery];
      const dropped = Math.max(0, next.length - MAX_PENDING_PER_MEMBER);
      commit(withMember(byMember, member, next.slice(dropped)));
      return dropped;
    },
    remove(member, delivery): void {
      // The very entry `list` handed out: one that replaced it meanwhile is a new object and stays.
      const left = list(member).filter((entry) => entry !== delivery);
      if (left.length < list(member).length) commit(withMember(byMember, member, left));
    },
    withdraw(key): void {
      const next = new Map([...byMember].map(([member, held]) => [member, held.filter((entry) => entry.key !== key)]));
      if ([...next].some(([member, left]) => left.length < list(member).length)) commit(next);
    },
  };
}
