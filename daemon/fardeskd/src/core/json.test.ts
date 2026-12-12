import { describe, expect, it } from "vitest";
import { parseJsonOrNull } from "./json.js";

describe("parseJsonOrNull", () => {
  it("parses JSON and gives null for a text that is no JSON", () => {
    expect(parseJsonOrNull('{"a":[1,"b"]}')).toEqual({ a: [1, "b"] });
    expect(parseJsonOrNull("null")).toBeNull();
    expect(parseJsonOrNull("")).toBeNull();
    expect(parseJsonOrNull("{broken")).toBeNull();
  });
});
