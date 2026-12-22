// Which folders have a pi process: a scripted ps and lsof, the way the real tools answer.
import { describe, expect, it } from "vitest";
import type { RunCommand } from "../../config/bind.js";
import { NOT_AN_ERROR } from "../../../test/support/fakeAgents.js";
import { createLogger } from "../../core/log.js";
import { folderFromLsof } from "../../core/processFolder.js";
import { createLiveness } from "./liveness.js";

type Rig = { run: RunCommand; calls: string[]; processes: string[]; folders: Record<string, string | Error> };

function rig(processes: string[], folders: Record<string, string | Error>): Rig {
  const calls: string[] = [];
  const state: Rig = { calls, processes, folders, run: (): Promise<string> => Promise.resolve("") };
  state.run = (command, args): Promise<string> => {
    calls.push(`${command} ${args.join(" ")}`);
    if (command === "ps") return Promise.resolve(state.processes.join("\n"));
    const folder = state.folders[args.at(-1) ?? ""];
    if (folder === "reject-plain") return Promise.reject(NOT_AN_ERROR);
    if (folder === undefined || folder instanceof Error) return Promise.reject(folder ?? new Error("no such process"));
    return Promise.resolve(`p${args.at(-1)}\nfcwd\nn${folder}\n`);
  };
  return state;
}

function liveness(state: Rig, options: { owned?: number[]; lines?: string[]; changes?: number[] } = {}): ReturnType<typeof createLiveness> {
  let now = 0;
  const changes = options.changes ?? [];
  return createLiveness({
    run: (command, args) => state.run(command, args),
    log: createLogger((line) => options.lines?.push(line), () => new Date()),
    now: () => { now += 10; return now; },
    ownedPids: () => new Set(options.owned ?? []),
    onChange: () => { changes.push(changes.length); },
    pollMs: 0,
  });
}

describe("pi process folders", () => {
  it("counts the pi processes per working folder, ignores other processes and the chats Fardesk started", async () => {
    const state = rig(["  100 1 ?? pi", "  101 1 ?? /usr/bin/pi", "  102 1 ?? node", "  103 1 ?? pi", "  104 1 ?? pi"], { "100": "/work/a", "101": "/work/a", "103": "/work/b", "104": "/work/own" });
    const changes: number[] = [];
    const watch = liveness(state, { owned: [104], changes });
    watch.poll();
    await watch.idle();
    expect(new Map(watch.counts())).toEqual(new Map([["/work/a", 2], ["/work/b", 1]]));
    expect(changes).toEqual([0]);
    expect(state.calls.filter((call) => call.startsWith("lsof")).sort()).toEqual(["lsof -a -d cwd -Fn -p 100", "lsof -a -d cwd -Fn -p 101", "lsof -a -d cwd -Fn -p 103"]);
  });

  it("asks for the folder of a process once, forgets a process that is gone, and reports only a change", async () => {
    const state = rig(["  100 1 ?? pi"], { "100": "/work/a", "105": "/work/c" });
    const changes: number[] = [];
    const watch = liveness(state, { changes });
    watch.poll();
    await watch.idle();
    watch.poll();
    await watch.idle();
    expect(state.calls.filter((call) => call.startsWith("lsof"))).toHaveLength(1);
    expect(changes).toHaveLength(1);
    state.processes = ["  105 1 ?? pi"];
    watch.poll();
    await watch.idle();
    expect(new Map(watch.counts())).toEqual(new Map([["/work/c", 1]]));
    expect(changes).toHaveLength(2);
    state.processes = [];
    watch.poll();
    await watch.idle();
    expect(watch.counts().size).toBe(0);
  });

  it("does not start a second look while one runs, nor before the poll interval has passed", async () => {
    const state = rig(["  100 1 ?? pi"], { "100": "/work/a" });
    const slow = createLiveness({ run: (c, a) => state.run(c, a), log: createLogger(() => undefined, () => new Date()), now: () => 1000, ownedPids: () => new Set(), onChange: () => undefined, pollMs: 5000 });
    slow.poll();
    slow.poll();
    await slow.idle();
    slow.poll();
    await slow.idle();
    expect(state.calls.filter((call) => call.startsWith("ps"))).toHaveLength(1);
  });

  it("logs a process whose folder cannot be read and a process table that cannot be read, and carries on", async () => {
    const lines: string[] = [];
    const state = rig(["  100 1 ?? pi", "  101 1 ?? pi"], { "100": new Error("lsof failed"), "101": "reject-plain" });
    const watch = liveness(state, { lines });
    watch.poll();
    await watch.idle();
    expect(watch.counts().size).toBe(0);
    expect(lines.some((line) => line.includes("pi_folder_unknown") && line.includes("lsof failed"))).toBe(true);
    expect(lines.some((line) => line.includes("pi_folder_unknown") && line.includes("plain text"))).toBe(true);
    state.run = (): Promise<string> => Promise.reject(new Error("ps hung"));
    state.processes = [];
    const broken = liveness(state, { lines });
    broken.poll();
    await broken.idle();
    expect(lines.some((line) => line.includes("pi_processes_unreadable") && line.includes("ps hung"))).toBe(true);
    state.run = (): Promise<string> => Promise.reject(NOT_AN_ERROR);
    const stubborn = liveness(state, { lines });
    stubborn.poll();
    await stubborn.idle();
    expect(lines.some((line) => line.includes("plain text"))).toBe(true);
  });

  it("asks again at the next look for a folder whose lookup failed, instead of keeping the failure", async () => {
    const state = rig(["  100 1 ?? pi"], { "100": new Error("lsof timed out") });
    const watch = liveness(state);
    watch.poll();
    await watch.idle();
    expect(watch.counts().size).toBe(0);
    state.folders["100"] = "/work/a";
    watch.poll();
    await watch.idle();
    expect(new Map(watch.counts())).toEqual(new Map([["/work/a", 1]]));
    expect(state.calls.filter((call) => call.startsWith("lsof"))).toHaveLength(2);
  });

  it("reads a folder out of lsof's field output", () => {
    expect(folderFromLsof("p12\nfcwd\nn/work/a b\n")).toBe("/work/a b");
    expect(folderFromLsof("p12\n")).toBeNull();
  });
});
