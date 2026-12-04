// Collects close functions during a test and runs them all after it.
import { afterEach } from "vitest";

export function closeAfterEach(): (close: () => void) => void {
  const closers: (() => void)[] = [];
  afterEach(() => {
    for (const close of closers.splice(0)) close();
  });
  return (close) => { closers.push(close); };
}
