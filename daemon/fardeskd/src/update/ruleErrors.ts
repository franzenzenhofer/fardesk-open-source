// The plain Node modules that decide whether a release package is accepted (releaseKeys.mjs, releaseRules.mjs,
// packageRules.mjs, releaseFiles.mjs) cannot import the daemon's error class; they throw ReleaseRuleError. The typed
// wrappers around them turn it into the daemon's FardeskError, with the same code and the same sentence.
import { FardeskError } from "../core/errors.js";
import { ReleaseRuleError } from "./releaseKeys.mjs";

const toFardeskError = (error: unknown): unknown => (error instanceof ReleaseRuleError ? new FardeskError(error.code, error.message) : error);

/** Runs a rule; a refusal of the rule leaves as a FardeskError. */
export function asFardeskError<T>(rule: () => T): T {
  try {
    return rule();
  } catch (error) {
    throw toFardeskError(error);
  }
}

/** The same for a rule that answers later. */
export async function asFardeskErrorAsync<T>(rule: () => Promise<T>): Promise<T> {
  try {
    return await rule();
  } catch (error) {
    throw toFardeskError(error);
  }
}
