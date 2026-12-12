// The marker file that says a state folder is the Fardesk daemon's own. The daemon writes it into its state folder at
// every start (once; an existing file stays). `fardeskd uninstall` removes a state folder that is not at the default
// path only when this marker is in it: a `stateDir` in the config that names some other folder (a checkout that happens
// to be called `fardesk`) is never removed only because the config points there (security review 2026-12-01, N-8).
import { lstatSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PRIVATE_DIR_MODE, PRIVATE_FILE_MODE } from "./fileModes.js";

export const STATE_MARKER_FILE = ".fardesk-state";
const MARKER_TEXT = "This folder is the state folder of the Fardesk daemon (fardeskd): paired devices, push keys, logs, audit.\n`fardeskd uninstall --purge` removes it.\n";

/** Creates the state folder (private) when it is missing and writes the marker into it unless one is there. */
export function markStateDir(stateDir: string): void {
  mkdirSync(stateDir, { recursive: true, mode: PRIVATE_DIR_MODE });
  try {
    writeFileSync(join(stateDir, STATE_MARKER_FILE), MARKER_TEXT, { flag: "wx", mode: PRIVATE_FILE_MODE });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
}

/** True when the folder holds the marker as a plain file (a symbolic link or a folder of that name does not count). */
export function hasStateMarker(stateDir: string): boolean {
  return lstatSync(join(stateDir, STATE_MARKER_FILE), { throwIfNoEntry: false })?.isFile() === true;
}
