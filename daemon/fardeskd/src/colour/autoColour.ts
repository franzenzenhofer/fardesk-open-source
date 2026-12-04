// Automatic colour coding: which preset a new session gets. Pure and deterministic.
// The new session takes the preset that is farthest (CIEDE2000) from every colour in use on this machine, so
// the colours a person sees side by side are as different as the palette allows, and a colour that is taken
// (distance 0) is never chosen while a free one exists. With all 64 in use the least used one is taken again.
// A family of chats (#242) gets one base colour that way; each chat of the family takes a preset of nearly the same hue.
import { LABEL_PRESETS } from "../contract/palette.js";
import { colourDistance, hexToRgb, rgbToLab } from "./colourMath.js";

/** The first session of a machine gets Azure: a calm blue that reads on white and on black. */
const FIRST_COLOUR = "#1AA1FB";

const PRESET_COLOURS = LABEL_PRESETS.map((preset) => preset.color);

function leastUsed(taken: readonly string[]): string {
  const uses = (colour: string): number => taken.filter((other) => other === colour).length;
  return PRESET_COLOURS.reduce((best, colour) => (uses(colour) < uses(best) ? colour : best));
}

function nearestInUse(colour: string, taken: readonly string[]): number {
  return Math.min(...taken.map((other) => colourDistance(colour, other)));
}

/** How far (degrees of hue, CIE LCh) a preset may lie from a family's base colour and still look like the family. */
const FAMILY_HUE_DEGREES = 15;
/** At most this many colours per family: the base and its nearest kin. */
const FAMILY_SIZE = 5;

function hueOf(colour: string): number {
  const [, a, b] = rgbToLab(hexToRgb(colour));
  return ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
}

const hueGap = (x: number, y: number): number => {
  const gap = Math.abs(x - y) % 360;
  return Math.min(gap, 360 - gap);
};

/**
 * The colours of one family (#242): its base first, then the presets of nearly the same hue, the closest
 * (CIEDE2000) first. Every two presets are at least 7 apart, so chats of one family can still be told apart.
 */
export function familyColours(base: string): string[] {
  const hue = hueOf(base);
  const kin = PRESET_COLOURS.filter((colour) => colour !== base && hueGap(hueOf(colour), hue) <= FAMILY_HUE_DEGREES);
  return [base, ...kin.toSorted((a, b) => colourDistance(base, a) - colourDistance(base, b))].slice(0, FAMILY_SIZE);
}

/** The colour of a new chat of a family: the first family colour no other chat of the family has, else the least used one. */
export function pickFamilyColour(base: string, familyTaken: readonly string[]): string {
  const colours = familyColours(base);
  const uses = (colour: string): number => familyTaken.filter((other) => other === colour).length;
  return colours.find((colour) => uses(colour) === 0) ?? colours.reduce((best, colour) => (uses(colour) < uses(best) ? colour : best));
}

/** `taken`: the colours shown for the other sessions of the machine (a user's pick or an automatic colour). */
export function pickAutoColour(taken: readonly string[]): string {
  if (taken.length === 0) return FIRST_COLOUR;
  const free = PRESET_COLOURS.filter((colour) => !taken.includes(colour));
  if (free.length === 0) return leastUsed(taken);
  const scored = free.map((colour) => ({ colour, distance: nearestInUse(colour, taken) }));
  return scored.reduce((best, next) => (next.distance > best.distance ? next : best)).colour;
}
