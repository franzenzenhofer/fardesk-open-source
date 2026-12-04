// The Linux distribution of this machine (feature "os-distro"): the ID of /etc/os-release ("ubuntu", "arch", "fedora").
// The app shows its logo on the machine's chip; an ID it does not know gets the plain Linux logo.
import { readFileSync } from "node:fs";
import { machineDistroSchema } from "../contract/states.js";

const OS_RELEASE_FILES = ["/etc/os-release", "/usr/lib/os-release"];

/** The ID line of an os-release text, unquoted; undefined when there is none or it is not a plain word. */
export function distroFromOsRelease(text: string): string | undefined {
  const line = text.split("\n").find((entry) => entry.startsWith("ID="));
  if (line === undefined) return undefined;
  const value = line.slice("ID=".length).trim().replace(/^(["'])(.*)\1$/, "$2").toLowerCase();
  const parsed = machineDistroSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

/** This machine's distribution, read once per call from the usual places; undefined when none can be read. */
export function readDistro(files: readonly string[] = OS_RELEASE_FILES): string | undefined {
  for (const file of files) {
    try {
      return distroFromOsRelease(readFileSync(file, "utf8"));
    } catch {
      // Not there: the next place.
    }
  }
  return undefined;
}
