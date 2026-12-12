// "~" at the start of a configured path means the user's home. A file of its own, so workFolder.ts and codexHomes.ts
// need not import config.ts, which reaches them again through bind.ts (an import cycle, DPA-13).
import { homedir } from "node:os";
import { join } from "node:path";

const HOME_PREFIX = "~";

export function expandHome(p: string): string {
  if (p === HOME_PREFIX) return homedir();
  if (p.startsWith(`${HOME_PREFIX}/`)) return join(homedir(), p.slice(HOME_PREFIX.length + 1));
  return p;
}
