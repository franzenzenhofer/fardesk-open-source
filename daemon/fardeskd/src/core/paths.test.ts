import { describe, expect, it } from "vitest";
import { isInside, isInsideOrEqual } from "./paths.js";

describe("isInside and isInsideOrEqual", () => {
  const cases: { path: string; folder: string; inside: boolean; insideOrEqual: boolean }[] = [
    { path: "/home/dev", folder: "/home/dev", inside: false, insideOrEqual: true },
    { path: "/home/dev/", folder: "/home/dev/", inside: false, insideOrEqual: true },
    { path: "/home/dev/project", folder: "/home/dev", inside: true, insideOrEqual: true },
    { path: "/home/dev/project", folder: "/home/dev/", inside: true, insideOrEqual: true },
    { path: "/home/dev/a/b", folder: "/home/dev", inside: true, insideOrEqual: true },
    { path: "/home/dev/workshop", folder: "/home/dev/work", inside: false, insideOrEqual: false },
    { path: "/home", folder: "/home/dev", inside: false, insideOrEqual: false },
    { path: "/etc", folder: "/", inside: true, insideOrEqual: true },
    { path: "/", folder: "/", inside: false, insideOrEqual: true },
  ];

  it.each(cases)("$path in $folder: inside $inside, inside or equal $insideOrEqual", ({ path, folder, inside, insideOrEqual }) => {
    expect(isInside(path, folder)).toBe(inside);
    expect(isInsideOrEqual(path, folder)).toBe(insideOrEqual);
  });
});
