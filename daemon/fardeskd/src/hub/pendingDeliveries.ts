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

/** Keeps only what `keep` accepts; true when that changed something (then the caller saves). */
function keepOnlyIn(byMember: Map<string, Delivery[]>, member: string, keep: (entry: Delivery) => boolean): boolean {
  const held = byMember.get(member) ?? [];
  const left = held.filter(keep);
  if (left.length === held.length) return false;
  byMember.set(member, left);
  return true;
}

export function createPendingDeliveries(path: string): PendingDeliveries {
  const byMember = new Map(Object.entries(readJsonState(path, fileSchema, "pending hub deliveries", {})));
  const save = (): void => {
    writeJsonState(path, Object.fromEntries([...byMember].filter(([, deliveries]) => deliveries.length > 0)));
  };
  const keepOnly = (member: string, keep: (entry: Delivery) => boolean): boolean => keepOnlyIn(byMember, member, keep);
  return {
    list: (member) => [...(byMember.get(member) ?? [])],
    add(member, delivery): number {
      const kept = (byMember.get(member) ?? []).filter((entry) => entry.key !== delivery.key);
      const next = [...kept, delivery];
      const dropped = Math.max(0, next.length - MAX_PENDING_PER_MEMBER);
      byMember.set(member, next.slice(dropped));
      save();
      return dropped;
    },
    remove(member, delivery): void {
      // The very entry `list` handed out: one that replaced it meanwhile is a new object and stays.
      if (keepOnly(member, (entry) => entry !== delivery)) save();
    },
    withdraw(key): void {
      const changed = [...byMember.keys()].map((member) => keepOnly(member, (entry) => entry.key !== key));
      if (changed.includes(true)) save();
    },
  };
}
