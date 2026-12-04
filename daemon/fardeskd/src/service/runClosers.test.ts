import { describe, expect, it } from "vitest";
import { runClosers } from "./services.js";

describe("runClosers", () => {
  it("runs every closer, the last one added first, even when one of them throws, and then throws the first failure", async () => {
    const order: string[] = [];
    const closers = [
      (): void => { order.push("first"); },
      (): void => { order.push("second"); throw new Error("second failed"); },
      async (): Promise<void> => { order.push("third"); await Promise.reject(new Error("third failed")); },
    ];
    await expect(runClosers(closers)).rejects.toThrow("third failed");
    expect(order).toEqual(["third", "second", "first"]);
  });

  it("resolves when nothing failed", async () => {
    await expect(runClosers([(): void => undefined])).resolves.toBeUndefined();
  });
});
