import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { errorCode, isProcessAlive } from "../../../core/processes.js";
import { parseJsonOrUndefined } from "../homes/files.js";
import { REGISTRY_FILE, sessionsDirOf } from "../homes/layout.js";

export const liveProcessSchema = z.looseObject({
  pid: z.number().int().positive(),
  sessionId: z.string().min(1),
  cwd: z.string().min(1),
  status: z.string().min(1),
  kind: z.string().min(1),
  entrypoint: z.string().min(1),
  startedAt: z.number(),
  updatedAt: z.number(),
  procStart: z.string().nullish(),
  name: z.string().nullish(),
  tmux: z.string().nullish(),
  messagingSocketPath: z.string().nullish(),
  waitingFor: z.string().nullish(),
  statusUpdatedAt: z.number().nullish(),
});

export type LiveProcess = {
  pid: number;
  sessionId: string;
  cwd: string;
  status: "busy" | "idle" | "waiting" | "shell" | (string & {});
  name: string | null;
  kind: string;
  entrypoint: string;
  tmux: string | null;
  messagingSocketPath: string | null;
  waitingFor: string | null;
  startedAt: number;
  updatedAt: number;
  /** The start of the process as Claude Code read it from the system (`Mon Nov 30 09:42:41 2026`, UTC); newer versions write it. */
  procStart?: string | null;
  /** When `status` last changed (Claude Code writes it; `updatedAt` also moves for other writes). Absent from older versions. */
  statusUpdatedAt?: number | null;
  /** It asks something before its chat exists (startingChat.ts); never from a registry file. */
  starting?: true;
};

export type RegistrySkipCounts = { invalidJson: number; invalidShape: number; dead: number };
export type RegistryReadResult = { processes: LiveProcess[]; skipped: RegistrySkipCounts };

function toLiveProcess(parsed: z.infer<typeof liveProcessSchema>): LiveProcess {
  return {
    pid: parsed.pid,
    sessionId: parsed.sessionId,
    cwd: parsed.cwd,
    status: parsed.status,
    name: parsed.name ?? null,
    kind: parsed.kind,
    entrypoint: parsed.entrypoint,
    tmux: parsed.tmux ?? null,
    messagingSocketPath: parsed.messagingSocketPath ?? null,
    waitingFor: parsed.waitingFor ?? null,
    startedAt: parsed.startedAt,
    updatedAt: parsed.updatedAt,
    procStart: parsed.procStart ?? null,
    statusUpdatedAt: parsed.statusUpdatedAt ?? null,
  };
}

function listRegistryFiles(sessionsDir: string): string[] {
  try {
    return readdirSync(sessionsDir).filter((name) => REGISTRY_FILE.test(name));
  } catch (error) {
    if (errorCode(error) === "ENOENT") return [];
    throw error;
  }
}

function readFileIfPresent(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (errorCode(error) === "ENOENT") return null;
    throw error;
  }
}

const acceptAny = (): boolean => true;

/**
 * `isAlive` says whether the pid runs; `isGenuine` whether that process is the one that wrote the file (a stale file
 * can name a pid the system gave to another program). A file that fails either is stale and counted as `dead`.
 */
export function readClaudeRegistry(
  claudeHome: string,
  isAlive: (pid: number) => boolean = isProcessAlive,
  isGenuine: (process: LiveProcess) => boolean = acceptAny,
): RegistryReadResult {
  const sessionsDir = sessionsDirOf(claudeHome);
  const skipped: RegistrySkipCounts = { invalidJson: 0, invalidShape: 0, dead: 0 };
  const processes: LiveProcess[] = [];
  for (const name of listRegistryFiles(sessionsDir)) {
    const text = readFileIfPresent(join(sessionsDir, name));
    if (text === null) continue;
    const json = parseJsonOrUndefined(text);
    if (json === undefined) {
      skipped.invalidJson += 1;
      continue;
    }
    const parsed = liveProcessSchema.safeParse(json);
    if (!parsed.success) {
      skipped.invalidShape += 1;
      continue;
    }
    const live = toLiveProcess(parsed.data);
    if (!isAlive(live.pid) || !isGenuine(live)) {
      skipped.dead += 1;
      continue;
    }
    processes.push(live);
  }
  return { processes: processes.sort((a, b) => a.pid - b.pid), skipped };
}
