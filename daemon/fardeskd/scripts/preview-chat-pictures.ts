// Writes the generated chat pictures of sample session ids as PNG files, to look at the style.
// Usage: npx tsx scripts/preview-chat-pictures.ts <output folder> [count]
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { drawAutoImage } from "../src/service/autoImage.js";

const DEFAULT_COUNT = 24;
const [folder, countArg] = process.argv.slice(2);
if (folder === undefined) throw new Error("usage: preview-chat-pictures.ts <output folder> [count]");
const count = countArg === undefined ? DEFAULT_COUNT : Number.parseInt(countArg, 10);
mkdirSync(folder, { recursive: true });
for (let n = 0; n < count; n++) {
  const sessionId = `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  writeFileSync(join(folder, `chat-${String(n).padStart(2, "0")}.png`), drawAutoImage(sessionId).bytes);
}
process.stdout.write(`wrote ${count} pictures to ${folder}\n`);
