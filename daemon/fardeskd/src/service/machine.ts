// Facts about this machine: name, host, OS and the daemon version. What its agents add is merged in by the services.
import { readFileSync } from "node:fs";
import { hostname } from "node:os";
import { z } from "zod";
import type { Config } from "../config/config.js";
import type { Machine } from "../contract/schema.js";
import { FEATURES } from "../contract/features.js";
import { CONTRACT_VERSION } from "../contract/schema.js";
import { FardeskError } from "../core/errors.js";
import { coordinatorRunsHere } from "../coordinator/placement.js";
import { readDistro } from "./distro.js";

const OS_BY_PLATFORM: Partial<Record<NodeJS.Platform, Machine["os"]>> = { darwin: "macos", linux: "linux" };
const PACKAGE_JSON = new URL("../../package.json", import.meta.url);
const packageSchema = z.looseObject({ version: z.string().min(1) });

export type MachineFacts = Omit<Machine, "sessionsCount" | "ghosttyAutomation" | "homes" | "tailscale" | "update" | "claudeVersion" | "agents">;

export function readDaemonVersion(): string {
  return packageSchema.parse(JSON.parse(readFileSync(PACKAGE_JSON, "utf8"))).version;
}

export function resolveOs(platform: NodeJS.Platform): Machine["os"] {
  const os = OS_BY_PLATFORM[platform];
  if (os === undefined) throw new FardeskError("unsupported", `unsupported platform ${platform}: fardeskd runs on macOS and Linux`);
  return os;
}

const distroOf = (platform: NodeJS.Platform): { distro?: string } => {
  const distro = platform === "linux" ? readDistro() : undefined;
  return distro === undefined ? {} : { distro };
};

/** The facts that hold for the daemon itself; the features of its agents are added by the services. */
export function collectMachineFacts(config: Config): MachineFacts {
  return {
    contractVersion: CONTRACT_VERSION,
    name: config.name,
    hostname: hostname(),
    os: resolveOs(process.platform),
    ...distroOf(process.platform),
    version: readDaemonVersion(),
    models: config.models,
    allowBypass: config.owned.allowBypass,
    coordinatorEnabled: coordinatorRunsHere(config),
    features: [...FEATURES],
  };
}
