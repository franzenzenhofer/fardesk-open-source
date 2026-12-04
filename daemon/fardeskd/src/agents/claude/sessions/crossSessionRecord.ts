// Which Claude homes got `crossSessionInbound: "accept"` from `fardeskd cross-session accept` and did not have it
// before. `fardeskd uninstall` removes the setting only there: a value the owner set himself stays.
import { join } from "node:path";
import { z } from "zod";
import { readJsonState, writeJsonState } from "../../../core/jsonState.js";

export const CROSS_SESSION_RECORD_FILE = "cross-session-set.json";

const recordSchema = z.object({ homes: z.array(z.string()) });

const recordPath = (stateDir: string): string => join(stateDir, CROSS_SESSION_RECORD_FILE);

/** The Claude homes where Fardesk set the value (empty when there is no record). Throws when the record is corrupt. */
export const homesFardeskAccepted = (stateDir: string): string[] =>
  readJsonState(recordPath(stateDir), recordSchema, "cross-session record", { homes: [] }).homes;

/** Records that Fardesk set the value in `home` (true) or that it is no longer Fardesk's there (false). */
export function noteCrossSession(stateDir: string, home: string, setByFardesk: boolean): void {
  const others = homesFardeskAccepted(stateDir).filter((known) => known !== home);
  writeJsonState(recordPath(stateDir), { homes: setByFardesk ? [...others, home] : others });
}
