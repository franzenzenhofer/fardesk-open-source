import { describe, expect, it } from "vitest";
import { assertNameFree, describeMachine, resolveMachineName } from "./machineNames.js";

const STUDIO = { name: "Studio", displayName: "Office Mac" };
const LAPTOP = { name: "Laptop" };
const LINUX = { name: "Linux", displayName: "linux" };
const MACHINES = [STUDIO, LAPTOP, LINUX];

const clash = expect.objectContaining({ code: "conflict" }) as Error;

describe("assertNameFree", () => {
  it("refuses another machine's display name, in any case and with spaces around it", () => {
    expect(() => { assertNameFree("office mac", "Laptop", MACHINES); }).toThrow(clash);
    expect(() => { assertNameFree("  OFFICE MAC ", "Laptop", MACHINES); }).toThrow(clash);
  });

  it("refuses another machine's configured name", () => {
    expect(() => { assertNameFree("studio", "Laptop", MACHINES); }).toThrow(clash);
    expect(() => { assertNameFree("LAPTOP", "Studio", MACHINES); }).toThrow(clash);
  });

  it("allows a free name and a machine's own names", () => {
    expect(() => { assertNameFree("Desk", "Laptop", MACHINES); }).not.toThrow();
    expect(() => { assertNameFree("Office Mac", "Studio", MACHINES); }).not.toThrow();
    expect(() => { assertNameFree("studio", "Studio", MACHINES); }).not.toThrow();
  });

  it("names the clash in plain words", () => {
    expect(() => { assertNameFree("Office Mac", "Laptop", MACHINES); }).toThrow('another machine is already called "Office Mac"');
  });
});

describe("describeMachine", () => {
  it("shows both names when they differ and the configured name alone otherwise", () => {
    expect(describeMachine(STUDIO)).toBe("Office Mac (Studio)");
    expect(describeMachine(LAPTOP)).toBe("Laptop");
    expect(describeMachine({ name: "Same", displayName: "Same" })).toBe("Same");
  });
});

describe("resolveMachineName", () => {
  it("finds a machine by configured name, display name or any case of them", () => {
    expect(resolveMachineName("Studio", MACHINES)).toBe("Studio");
    expect(resolveMachineName("Office Mac", MACHINES)).toBe("Studio");
    expect(resolveMachineName("office mac", MACHINES)).toBe("Studio");
    expect(resolveMachineName("laptop", MACHINES)).toBe("Laptop");
  });

  it("prefers an exact configured name and answers null for none or an ambiguous match", () => {
    expect(resolveMachineName("Linux", MACHINES)).toBe("Linux");
    expect(resolveMachineName("nothing", MACHINES)).toBeNull();
    expect(resolveMachineName("same", [{ name: "Same" }, { name: "x", displayName: "SAME" }])).toBeNull();
  });
});
