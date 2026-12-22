// #512: the running hub changes its pending deliveries only once the file took the change.
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { createPendingDeliveries } from "./pendingDeliveries.js";
import type { Delivery, PendingDeliveries } from "./pendingDeliveries.js";

const READ_ONLY = 0o500;
const WRITABLE = 0o700;

const delivery = (key: string): Delivery => ({ key, label: "hub_test", path: "/v1/devices", headers: {}, body: "{}" });
const keys = (pending: PendingDeliveries, member: string): string[] => pending.list(member).map((entry) => entry.key);

/** Two members that keep `a` (one also `b`) in a file of a folder of its own. */
function kept(): { folder: string; file: string; pending: PendingDeliveries } {
  const folder = makeTempDir();
  const file = join(folder, "hub-pending.json");
  const pending = createPendingDeliveries(file);
  pending.add("one", delivery("a"));
  pending.add("one", delivery("b"));
  pending.add("two", delivery("a"));
  return { folder, file, pending };
}

/** Runs `change` while the folder takes no write. */
function unwritable(folder: string, change: () => void): void {
  chmodSync(folder, READ_ONLY);
  try {
    expect(change).toThrow();
  } finally {
    chmodSync(folder, WRITABLE);
  }
}

const both = (pending: PendingDeliveries): string[][] => [keys(pending, "one"), keys(pending, "two")];

describe("pending deliveries with a failing write", () => {
  const changes: [string, (pending: PendingDeliveries) => void, string[][]][] = [
    ["add", (pending): void => { pending.add("one", delivery("c")); }, [["a", "b", "c"], ["a"]]],
    ["remove", (pending): void => { const first = pending.list("one")[0]; if (first !== undefined) pending.remove("one", first); }, [["b"], ["a"]]],
    ["withdraw", (pending): void => { pending.withdraw("a"); }, [["b"], []]],
  ];

  it.each(changes)("%s: throws, changes nothing in memory or in the file, and a retry applies once", (_name, change, after) => {
    const { folder, file, pending } = kept();
    const before = [["a", "b"], ["a"]];
    unwritable(folder, () => { change(pending); });
    expect(both(pending)).toEqual(before);
    expect(both(createPendingDeliveries(file))).toEqual(before);
    change(pending);
    expect(both(pending)).toEqual(after);
    expect(both(createPendingDeliveries(file))).toEqual(after);
  });
});
