// The two waiting helpers every part of the Claude agent shares: a deadline around one promise, and a poll loop.
import { sleep } from "./sleep.js";

/** Settles with `work`, or rejects with `onTimeout()` when it takes longer than `ms`. `work` itself keeps running. */
export async function withTimeout<T>(work: Promise<T>, ms: number, onTimeout: () => Error): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { reject(onTimeout()); }, ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export type PollOptions = { timeoutMs: number; pollMs: number };

/**
 * Calls `probe` until it answers something other than null, and resolves with that answer. Resolves null once the
 * deadline has passed without an answer. `probe` runs at least once; it may throw to end the wait early.
 */
export async function pollUntil<T>(probe: () => T | null | Promise<T | null>, options: PollOptions): Promise<T | null> {
  const deadline = Date.now() + options.timeoutMs;
  for (;;) {
    const answer = await probe();
    if (answer !== null) return answer;
    if (Date.now() >= deadline) return null;
    await sleep(options.pollMs);
  }
}
