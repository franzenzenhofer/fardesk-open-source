// #474: an id whose delivery is still on its way is never pruned, so its repeat cannot type the message a second time.
import { describe, expect, it } from "vitest";
import { createMessageDedupe, DEDUPE_IDS_PER_SESSION, DEDUPE_MAX_AGE_MS } from "./messageDedupe.js";

const deliverOk = (): Promise<"delivered"> => Promise.resolve("delivered");
const nothing = (): undefined => undefined;

type Held = { deliver: () => Promise<"delivered">; finish: () => void; typed: () => number };

/** A delivery that stays on its way until `finish`, counting how often it typed. */
function held(): Held {
  let count = 0;
  let release: () => void = nothing;
  const gate = new Promise<"delivered">((resolve) => { release = (): void => { resolve("delivered"); }; });
  return { deliver: (): Promise<"delivered"> => { count += 1; return gate; }, finish: (): void => { release(); }, typed: (): number => count };
}

describe("createMessageDedupe with deliveries in flight", () => {
  it("keeps the oldest id while it is in flight and the table is full: one delivery, one result for both callers", async () => {
    const dedupe = createMessageDedupe();
    const slow = held();
    const first = dedupe.once("s", "id-0", slow.deliver, nothing);
    for (let index = 1; index < DEDUPE_IDS_PER_SESSION; index += 1) await dedupe.once("s", `id-${index}`, deliverOk, nothing);
    await dedupe.once("other", "x", deliverOk, nothing);
    const repeat = dedupe.once("s", "id-0", slow.deliver, nothing);
    slow.finish();
    expect(await Promise.all([first, repeat])).toEqual(["delivered", "delivered"]);
    expect(slow.typed()).toBe(1);
  });

  it("does not expire an id in flight by age", async () => {
    let clock = 0;
    const dedupe = createMessageDedupe(() => clock);
    const slow = held();
    const first = dedupe.once("s", "a", slow.deliver, nothing);
    clock = DEDUPE_MAX_AGE_MS + 1;
    await dedupe.once("other", "x", deliverOk, nothing);
    const repeat = dedupe.once("s", "a", slow.deliver, nothing);
    slow.finish();
    await Promise.all([first, repeat]);
    expect(slow.typed()).toBe(1);
  });

  it("refuses a new id as rate_limited when every slot is in flight, drops none, and admits again once one ended", async () => {
    const dedupe = createMessageDedupe();
    const slow = Array.from({ length: DEDUPE_IDS_PER_SESSION }, held);
    const running = slow.map((delivery, index) => dedupe.once("s", `id-${index}`, delivery.deliver, nothing));
    const extra = held();
    extra.finish();
    await expect(dedupe.once("s", "new", extra.deliver, nothing)).rejects.toMatchObject({ code: "rate_limited" });
    expect(extra.typed()).toBe(0);
    await expect(dedupe.once("other", "new", deliverOk, nothing)).resolves.toBe("delivered");
    const repeats = slow.map((delivery, index) => dedupe.once("s", `id-${index}`, delivery.deliver, nothing));
    expect(slow.map((delivery) => delivery.typed())).toEqual(slow.map(() => 1));
    slow[1]?.finish();
    await running[1];
    await expect(dedupe.once("s", "new", deliverOk, nothing)).resolves.toBe("delivered");
    for (const delivery of slow) delivery.finish();
    await Promise.all([...running, ...repeats]);
  });
});
