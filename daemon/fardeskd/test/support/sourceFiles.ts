// Every non-test TypeScript file under a folder: what the guard tests that read the source tree scan.
import { readdirSync } from "node:fs";
import { join } from "node:path";

/** `skip` names a folder (by its full path) the scan leaves out. */
export function sourceFiles(dir: string, skip: readonly string[] = []): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return skip.includes(path) ? [] : sourceFiles(path, skip);
    return entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") ? [path] : [];
  });
}
