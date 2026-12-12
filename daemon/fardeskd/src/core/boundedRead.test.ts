import { describe, expect, it } from "vitest";
import { limitWords, readCapped } from "./boundedRead.js";

const MIB = 1024 * 1024;

function streamOf(sizes: number[]): { reader: ReadableStreamDefaultReader<Uint8Array>; cancelled: () => boolean } {
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller): void {
      for (const size of sizes) controller.enqueue(new Uint8Array(size).fill(size));
      controller.close();
    },
    cancel(): void {
      cancelled = true;
    },
  });
  return { reader: stream.getReader(), cancelled: () => cancelled };
}

describe("limitWords", () => {
  it("words a byte limit like the picture store and the peer answers", () => {
    expect([2 * MIB, 5 * MIB, 1_000_000, 16_000_000, 20_000_000, 2_500_000].map(limitWords)).toEqual(["2 MB", "5 MB", "1 MB", "16 MB", "20 MB", "2.5 MB"]);
    expect([4096, 64_000, 10].map(limitWords)).toEqual(["4096 bytes", "64000 bytes", "10 bytes"]);
  });
});

describe("readCapped", () => {
  it("joins the chunks of a stream within the cap", async () => {
    const { reader, cancelled } = streamOf([2, 3]);
    const read = await readCapped(reader, 5);
    expect(read).toEqual({ bytes: Buffer.from([2, 2, 3, 3, 3]) });
    expect(cancelled()).toBe(false);
  });

  it("cancels the stream at the chunk that passes the cap and says how much had come", async () => {
    const { reader, cancelled } = streamOf([3, 4, 100]);
    expect(await readCapped(reader, 5)).toEqual({ over: 7 });
    expect(cancelled()).toBe(true);
  });

  it("hands a failed read to the caller with the bytes received so far", async () => {
    let pulls = 0;
    const reader = new ReadableStream<Uint8Array>({
      pull(controller): void {
        pulls += 1;
        if (pulls === 1) controller.enqueue(new Uint8Array(4));
        else controller.error(new Error("socket hang up"));
      },
    }).getReader();
    const failed = (error: unknown, received: number): never => {
      throw new Error(`${String(error)} after ${received}`);
    };
    await expect(readCapped(reader, 100, failed)).rejects.toThrow("Error: socket hang up after 4");
  });
});
