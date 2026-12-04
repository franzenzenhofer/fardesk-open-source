import { readdirSync, statSync, type Dirent } from "node:fs";
import { join } from "node:path";
import { errorCode } from "../../../core/processes.js";
import { readByteRange } from "../homes/files.js";
import { TRANSCRIPT_FILE, projectsDirOf } from "../homes/layout.js";

/** `home`: the Claude home folder the transcript was found in. */
export type TranscriptRef = { sessionId: string; path: string; mtimeMs: number; sizeBytes: number; projectDir: string; home: string };

function readdirIfPresent(dir: string): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if (errorCode(error) === "ENOENT") return [];
    throw error;
  }
}

/** The transcript file `name` of a project folder, or null when the name is no transcript or the file is not there. */
export function describeTranscript(home: string, projectDir: string, name: string): TranscriptRef | null {
  const match = TRANSCRIPT_FILE.exec(name);
  const sessionId = match?.[1];
  if (sessionId === undefined) return null;
  const path = join(projectDir, name);
  try {
    const stats = statSync(path);
    if (!stats.isFile()) return null;
    return { sessionId, path, mtimeMs: stats.mtimeMs, sizeBytes: stats.size, projectDir, home };
  } catch (error) {
    if (errorCode(error) === "ENOENT") return null;
    throw error;
  }
}

function transcriptsInProject(home: string, projectDir: string): TranscriptRef[] {
  return readdirIfPresent(projectDir)
    .filter((entry) => !entry.isDirectory())
    .map((entry) => describeTranscript(home, projectDir, entry.name))
    .filter((ref): ref is TranscriptRef => ref !== null);
}

export function findTranscripts(claudeHome: string): TranscriptRef[] {
  const projectsDir = projectsDirOf(claudeHome);
  return readdirIfPresent(projectsDir)
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => transcriptsInProject(claudeHome, join(projectsDir, entry.name)))
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
}

export function readTranscriptHead(path: string, maxBytes: number): string[] {
  const text = readByteRange(path, 0, maxBytes).toString("utf8");
  const lastNewline = text.lastIndexOf("\n");
  if (lastNewline < 0) return [];
  return text.slice(0, lastNewline).split("\n");
}
