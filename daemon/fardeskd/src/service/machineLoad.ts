// How busy this machine is right now, for whoever chooses where a new chat starts.
import { statfsSync } from "node:fs";
import { availableParallelism, homedir, loadavg } from "node:os";
import type { Machine } from "../contract/schema.js";

const BYTES_PER_GB = 1_000_000_000;

export function machineLoad(): NonNullable<Machine["load"]> {
  const { bavail, bsize } = statfsSync(homedir());
  return { perCore: (loadavg()[0] ?? 0) / availableParallelism(), diskFreeGB: (bavail * bsize) / BYTES_PER_GB };
}
