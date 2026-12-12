import { describe, expect, it } from "vitest";
import { keepNewest } from "./keepNewest.js";

describe("keepNewest", () => {
  it("drops the oldest keys of a map until the limit holds", () => {
    const map = new Map([["a", 1], ["b", 2], ["c", 3], ["d", 4]]);
    keepNewest(map, 2);
    expect([...map.keys()]).toEqual(["c", "d"]);
  });

  it("works on a set and leaves one within the limit alone", () => {
    const set = new Set(["a", "b"]);
    keepNewest(set, 2);
    expect([...set]).toEqual(["a", "b"]);
    set.add("c");
    keepNewest(set, 1);
    expect([...set]).toEqual(["c"]);
  });
});
