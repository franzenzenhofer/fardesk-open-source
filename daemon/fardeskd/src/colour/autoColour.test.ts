import { describe, expect, it } from "vitest";
import { LABEL_PRESETS, PALETTE_SIZE } from "../contract/palette.js";
import { familyColours, pickAutoColour, pickFamilyColour } from "./autoColour.js";
import { colourDistance, hexToRgb, rgbToLab } from "./colourMath.js";

function assignInOrder(count: number): string[] {
  const taken: string[] = [];
  for (let index = 0; index < count; index++) taken.push(pickAutoColour(taken));
  return taken;
}

describe("pickAutoColour", () => {
  it("starts with Azure and is a pure function of the colours in use", () => {
    expect(pickAutoColour([])).toBe("#1AA1FB");
    expect(pickAutoColour(["#1AA1FB"])).toBe(pickAutoColour(["#1AA1FB"]));
  });

  it("hands out 64 different presets to 64 sessions", () => {
    const colours = assignInOrder(PALETTE_SIZE);
    expect(new Set(colours).size).toBe(PALETTE_SIZE);
    expect(colours.every((colour) => LABEL_PRESETS.some((preset) => preset.color === colour))).toBe(true);
    expect(assignInOrder(PALETTE_SIZE)).toEqual(colours);
  });

  it("makes the first few sessions clearly different: at least 20 apart for the first 8", () => {
    const colours = assignInOrder(8);
    const gaps = colours.flatMap((one, index) => colours.slice(index + 1).map((two) => colourDistance(one, two)));
    expect(Math.min(...gaps)).toBeGreaterThan(20);
  });

  it("skips a colour a user picked and one too close to it", () => {
    const picked = "#1AA1FB";
    const next = pickAutoColour([picked]);
    expect(next).not.toBe(picked);
    expect(colourDistance(next, picked)).toBeGreaterThan(30);
  });

  it("takes the least used preset again when all 64 are in use", () => {
    const all = LABEL_PRESETS.map((preset) => preset.color);
    expect(pickAutoColour([...all, ...all.slice(1)])).toBe(all[0]);
  });
});

/** Hue angle in degrees (CIE LCh). */
const hueOf = (colour: string): number => {
  const [, a, b] = rgbToLab(hexToRgb(colour));
  return ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
};
const hueGap = (x: number, y: number): number => Math.min(Math.abs(x - y) % 360, 360 - (Math.abs(x - y) % 360));

describe("the colours of a family (#242)", () => {
  it("start with the base and share its hue for every preset, each a different preset", () => {
    for (const { color: base } of LABEL_PRESETS) {
      const colours = familyColours(base);
      expect(colours[0]).toBe(base);
      expect(new Set(colours).size).toBe(colours.length);
      expect(colours.every((colour) => hueGap(hueOf(colour), hueOf(base)) <= 15)).toBe(true);
      expect(colours.every((colour) => LABEL_PRESETS.some((preset) => preset.color === colour))).toBe(true);
    }
  });

  it("give the chats of a family different colours of its hue, then repeat the least used", () => {
    const base = "#5774E6";
    const taken: string[] = [];
    for (let index = 0; index < familyColours(base).length; index++) taken.push(pickFamilyColour(base, taken));
    expect(taken[0]).toBe(base);
    expect(new Set(taken).size).toBe(familyColours(base).length);
    expect(Math.min(...taken.slice(1).map((colour) => colourDistance(colour, base)))).toBeGreaterThanOrEqual(7);
    expect(familyColours(base)).toContain(pickFamilyColour(base, taken));
  });
});
