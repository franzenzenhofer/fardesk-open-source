import { describe, expect, it } from "vitest";
import { outputFor, timestamped } from "./timestamped.js";

describe("timestamped", () => {
  it("prefixes every line with the ISO UTC time of the moment it is written", () => {
    const lines: string[] = [];
    const times = [new Date("2026-11-22T08:48:30.029Z"), new Date("2026-11-22T08:48:32.500Z")];
    const write = timestamped((line) => lines.push(line), () => times.shift() ?? new Date(0));
    write("waiting for Tailscale: stopped");
    write("tailnet address 100.64.0.1");
    expect(lines).toEqual([
      "2026-11-22T08:48:30.029Z waiting for Tailscale: stopped",
      "2026-11-22T08:48:32.500Z tailnet address 100.64.0.1",
    ]);
  });
});

describe("outputFor", () => {
  const at = (): Date => new Date("2026-11-24T09:00:00.000Z");
  const capture = (): { out: string[]; err: string[]; plain: { stdout: (line: string) => void; stderr: (line: string) => void } } => {
    const out: string[] = [];
    const err: string[] = [];
    return { out, err, plain: { stdout: (line) => out.push(line), stderr: (line) => err.push(line) } };
  };

  it("stamps both streams of serve, so an error in the log can be placed in time", () => {
    const { out, err, plain } = capture();
    const io = outputFor("serve", plain, at);
    io.stdout("listening");
    io.stderr("hook payload unreadable");
    expect(out).toEqual(["2026-11-24T09:00:00.000Z listening"]);
    expect(err).toEqual(["2026-11-24T09:00:00.000Z hook payload unreadable"]);
  });

  it("leaves every other command as it prints: tables, diffs and the pairing link", () => {
    const { out, err, plain } = capture();
    const io = outputFor("status", plain, at);
    io.stdout("daemon: answers");
    io.stderr("unknown command");
    expect([out, err]).toEqual([["daemon: answers"], ["unknown command"]]);
    expect(outputFor(undefined, plain, at)).toBe(plain);
  });
});
