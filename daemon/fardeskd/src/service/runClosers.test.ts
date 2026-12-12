import { describe, expect, it } from "vitest";
import { createLogger } from "../core/log.js";
import { closeAfter, runClosers } from "./services.js";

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

describe("closeAfter", () => {
  const logged = (): { lines: string[]; log: ReturnType<typeof createLogger> } => {
    const lines: string[] = [];
    return { lines, log: createLogger((line) => lines.push(line), () => new Date("2026-12-10T08:00:00.000Z")) };
  };

  it("closes everything after the work, also a closer added while it ran, and the work's error wins over a closer's", async () => {
    const order: string[] = [];
    const { lines, log } = logged();
    const closers = [(): void => { order.push("services"); }];
    const work = async (): Promise<void> => {
      closers.push((): void => { order.push("hub"); throw new Error("hub close failed"); });
      await Promise.reject(new Error("serve failed"));
    };
    await expect(closeAfter(closers, work, log)).rejects.toThrow("serve failed");
    expect(order).toEqual(["hub", "services"]);
    expect(lines.join("\n")).toContain("hub close failed");
  });

  it("throws the first closer failure after work that went well", async () => {
    const order: string[] = [];
    const closers = [(): void => { order.push("services"); }, (): void => { throw new Error("hub close failed"); }];
    await expect(closeAfter(closers, async () => Promise.resolve(), logged().log)).rejects.toThrow("hub close failed");
    expect(order).toEqual(["services"]);
  });
});
