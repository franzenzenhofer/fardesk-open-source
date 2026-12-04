// The last sentence of a reply: what the session list shows as its one-line summary.
const SENTENCE_BREAK = /(?<=[.!?])\s+|\n+/;

export function lastSentence(text: string): string {
  const sentences = text
    .split(SENTENCE_BREAK)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence !== "");
  return sentences.slice(-1).join("");
}
