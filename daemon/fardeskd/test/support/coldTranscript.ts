// Makes a real chat look cold without waiting for its prompt cache to expire (#237): its transcript is moved back in time
// and its last answer claims a big context. Nothing is sent for the claimed tokens: the next turn reads what is really there.
import { readFileSync, writeFileSync } from "node:fs";

type Line = Record<string, unknown>;

const parse = (text: string): Line | null => {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null ? (value as Line) : null;
  } catch {
    return null;
  }
};

const timeOf = (line: Line | null): number => (typeof line?.["timestamp"] === "string" ? Date.parse(line["timestamp"]) : Number.NaN);

const isMainAnswer = (line: Line | null): boolean =>
  line?.["type"] === "assistant" && line["isSidechain"] !== true && typeof (line["message"] as Line | undefined)?.["usage"] === "object";

/**
 * Every timestamp moves back by the same amount, so the newest line is `idleMs` old; the last main answer's usage then
 * reads `contextTokens` (all as plain input, so the cache it names is the 5-minute one and long expired).
 */
export function ageTranscript(path: string, idleMs: number, contextTokens: number): void {
  const texts = readFileSync(path, "utf8").split("\n").filter((text) => text !== "");
  const lines = texts.map(parse);
  const newest = Math.max(...lines.map(timeOf).filter((time) => !Number.isNaN(time)));
  const shift = Date.now() - idleMs - newest;
  const lastAnswer = lines.findLastIndex(isMainAnswer);
  const aged = lines.map((line, index) => {
    if (line === null) return texts[index];
    const time = timeOf(line);
    const moved: Line = Number.isNaN(time) ? line : { ...line, timestamp: new Date(time + shift).toISOString() };
    if (index !== lastAnswer) return JSON.stringify(moved);
    const message = moved["message"] as Line;
    return JSON.stringify({ ...moved, message: { ...message, usage: { input_tokens: contextTokens, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } });
  });
  writeFileSync(path, `${aged.join("\n")}\n`);
}
