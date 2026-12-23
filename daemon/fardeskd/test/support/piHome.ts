// A real pi home in a temp dir for tests: session files in pi's own layout (`sessions/--<folder>--/<time>_<id>.jsonl`)
// and a fake `pi` executable that speaks the rpc protocol (fakePi.mjs).
import { appendFileSync, copyFileSync, mkdirSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixturePath, makeTempDir } from "./env.js";

export type PiTestHome = {
  dir: string;
  sessionsDir: string;
  /** A session file: the lines, or a fixture file name under test/fixtures/pi. `ageMs`: how long ago it was last written. */
  addSession(spec: { id: string; lines?: string[]; fixture?: string; folder?: string; ageMs?: number }): string;
  append(path: string, lines: string[]): void;
  /** The path of a `pi` executable that runs the fake pi (rpc) under node. */
  fakePi(): string;
};

/** Never touched here: macOS refuses to start (SIGKILL) a program whose file changes while other tests start it; git keeps it executable. */
const FAKE_PI = new URL("./fakePi.mjs", import.meta.url).pathname;

export const piLine = {
  header: (id: string, cwd: string, timestamp = "2026-11-24T10:00:00.000Z", version = 3): string => JSON.stringify({ type: "session", version, id, timestamp, cwd }),
  user: (id: string, parentId: string | null, text: string, timestamp = "2026-11-24T10:00:01.000Z"): string => JSON.stringify({ type: "message", id, parentId, timestamp, message: { role: "user", content: [{ type: "text", text }] } }),
  assistant: (id: string, parentId: string | null, text: string, stopReason = "stop"): string => JSON.stringify({ type: "message", id, parentId, timestamp: "2026-11-24T10:00:02.000Z", message: { role: "assistant", content: [{ type: "text", text }], stopReason } }),
};

export function createPiHome(): PiTestHome {
  const dir = makeTempDir("fd-pi-");
  const sessionsDir = join(dir, "sessions");
  return {
    dir,
    sessionsDir,
    addSession({ id, lines = [], fixture, folder = "--work-project--", ageMs = 0 }): string {
      const folderPath = join(sessionsDir, folder);
      mkdirSync(folderPath, { recursive: true });
      const path = join(folderPath, `2026-11-24T10-00-00-000Z_${id}.jsonl`);
      if (fixture === undefined) writeFileSync(path, `${lines.join("\n")}\n`);
      else copyFileSync(fixturePath("pi", fixture), path);
      const at = new Date(Date.now() - ageMs);
      utimesSync(path, at, at);
      return path;
    },
    append: (path, lines): void => { appendFileSync(path, `${lines.join("\n")}\n`); },
    fakePi(): string {
      const path = join(dir, "pi");
      symlinkSync(FAKE_PI, path);
      return path;
    },
  };
}
