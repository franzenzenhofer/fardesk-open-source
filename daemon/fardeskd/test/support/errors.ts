// The FardeskError a call fails with. Both helpers fail the test when nothing is thrown or another error comes, so a
// check of the code or the message can never pass because the call under test stopped failing.
import { FardeskError, errorMessage } from "../../src/core/errors.js";

function asFardeskError(error: unknown): FardeskError {
  if (error instanceof FardeskError) return error;
  throw new Error(`expected a FardeskError, got: ${errorMessage(error)}`, { cause: error });
}

/** The FardeskError that `action` throws. */
export function thrown(action: () => unknown): FardeskError {
  let result: unknown;
  try {
    result = action();
  } catch (error) {
    return asFardeskError(error);
  }
  // A promise here would hide its rejection from this check: such a call belongs to `rejected`.
  // Its own rejection is observed, so that only this message reaches the test.
  if (result instanceof Promise) {
    result.catch(() => undefined);
    throw new Error("the action returned a promise: use rejected()");
  }
  throw new Error("expected a FardeskError, nothing was thrown");
}

/** The FardeskError that `work` rejects with: a promise, or a function whose call may also throw at once. */
export async function rejected(work: Promise<unknown> | (() => Promise<unknown>)): Promise<FardeskError> {
  try {
    await (typeof work === "function" ? work() : work);
  } catch (error) {
    return asFardeskError(error);
  }
  throw new Error("expected a FardeskError, the call succeeded");
}
