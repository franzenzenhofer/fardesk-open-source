// Reading untyped JSON records (agent session files): every field is optional and checked where it is read, so a
// record from a newer agent version with other fields is skipped field by field, never guessed. Shared by the agents.

export type Rec = Record<string, unknown>;

export const asRec = (value: unknown): Rec | null => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Rec) : null);
export const asStr = (value: unknown): string | null => (typeof value === "string" ? value : null);
export const asList = (value: unknown): readonly unknown[] => (Array.isArray(value) ? (value as unknown[]) : []);

/** One JSON line of a session file as a record; a line that is not JSON, or not an object, is null (skipped, never fatal). */
export function parseJsonLine(raw: string): Rec | null {
  try {
    return asRec(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** A time the way the feed writes it (ISO, UTC); null when the value is not a time. */
export function isoOrNull(value: unknown): string | null {
  const text = asStr(value);
  const ms = text === null ? Number.NaN : Date.parse(text);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/**
 * The text of a message `content`, one paragraph per part. The one difference between the agents is `parts`:
 * "typed" (pi) takes a plain string and the blocks whose `type` is "text"; "any" (Codex) takes every part that has a `text`.
 */
export type ContentParts = "typed" | "any";

export function textOfContent(content: unknown, parts: ContentParts): string {
  if (typeof content === "string") return parts === "typed" ? content : "";
  const texts = asList(content).map((part) => {
    const record = asRec(part);
    return parts === "typed" && record?.["type"] !== "text" ? "" : (asStr(record?.["text"]) ?? "");
  });
  return texts.filter((text) => text !== "").join("\n\n");
}
