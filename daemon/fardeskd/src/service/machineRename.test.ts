import { describe, expect, it } from "vitest";
import { FardeskError } from "../core/errors.js";
import { checkedDisplayName } from "./machineRename.js";

const machines = [{ name: "Studio" }, { name: "Laptop", displayName: "Travel" }];

describe("checkedDisplayName", () => {
  it("trims the name and gives null for an empty one (back to the configured name)", () => {
    expect(checkedDisplayName("  Desk  ", "Studio", machines)).toBe("Desk");
    expect(checkedDisplayName("   ", "Studio", machines)).toBeNull();
    expect(checkedDisplayName(null, "Studio", machines)).toBeNull();
  });

  it("refuses the configured or display name of another machine, in any case, but not the machine's own", () => {
    expect(() => checkedDisplayName("laptop", "Studio", machines)).toThrow(FardeskError);
    expect(() => checkedDisplayName("TRAVEL", "Studio", machines)).toThrow(/another machine is already called "TRAVEL"/);
    expect(checkedDisplayName("Travel", "Laptop", machines)).toBe("Travel");
  });

  it("refuses a name that is too long", () => {
    expect(() => checkedDisplayName("x".repeat(500), "Studio", machines)).toThrow(/at most/);
  });
});
