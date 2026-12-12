import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import type { RunCommand } from "../config/bind.js";
import { createServiceControl, findServices } from "./uninstallService.js";
import type { ServiceUnit } from "./uninstallService.js";

const LAUNCHD: ServiceUnit = { manager: "launchd", name: "com.example.fardeskd", files: [] };
const SYSTEMD: ServiceUnit = { manager: "systemd", name: "fardeskd.service", files: [] };

/** What launchctl print writes to stderr (exit 113) for a label that is not loaded; the runner rejects with it. */
const GONE = new Error('Bad request.\nCould not find service "com.example.fardeskd" in domain for user gui: 501');

/** A stand-in for launchctl, systemctl and ps: answers from a table, records every call, never runs a process. */
function fakeRun(answers: (command: string, args: string[]) => string | null | Error): { run: RunCommand; calls: string[] } {
  const calls: string[] = [];
  const run: RunCommand = async (command, args) => {
    calls.push([command, ...args].join(" "));
    const answer = answers(command, args);
    if (answer instanceof Error) return Promise.reject(answer);
    return answer === null ? Promise.reject(new Error(`${command} failed`)) : Promise.resolve(answer);
  };
  return { run, calls };
}

const control = (run: RunCommand): ReturnType<typeof createServiceControl> => createServiceControl({ run, uid: 501, pid: 900, sleep: async () => Promise.resolve() });

describe("finding the service", () => {
  it("finds a launchd agent only when its plist starts the program in this home's program folder", () => {
    const home = makeTempDir("fdsv-home-");
    const agents = join(home, "Library", "LaunchAgents");
    mkdirSync(agents, { recursive: true });
    writeFileSync(join(agents, "com.example.fardeskd.plist"), `<string>${home}/.local/share/fardeskd/dist/main.js</string>`);
    writeFileSync(join(agents, "org.other.fardeskd.plist"), "<string>/opt/elsewhere/dist/main.js</string>");
    writeFileSync(join(agents, "com.example.other.plist"), `<string>${home}/.local/share/fardeskd/dist/main.js</string>`);
    const [unit, ...rest] = findServices(home, "darwin");
    expect(rest).toEqual([]);
    expect(unit?.name).toBe("com.example.fardeskd");
    expect(unit?.files.map((file) => file.name)).toEqual(["com.example.fardeskd.plist", "com.example.fardeskd.plist.previous", "com.example.fardeskd.plist.new"]);
  });

  it("finds the systemd user unit and its link in default.target.wants; nothing on another system or without a unit", () => {
    const home = makeTempDir("fdsv-home-");
    expect(findServices(home, "linux")).toEqual([]);
    const units = join(home, ".config", "systemd", "user");
    mkdirSync(units, { recursive: true });
    writeFileSync(join(units, "fardeskd.service"), `ExecStart=/bin/bash -l ${home}/.local/share/fardeskd/deploy/fardeskd-run.sh`);
    const [unit] = findServices(home, "linux");
    expect(unit?.files.map((file) => [file.kind, file.path])).toEqual([
      ["file", join(units, "fardeskd.service")],
      ["link", join(units, "default.target.wants", "fardeskd.service")],
    ]);
    expect(findServices(home, "darwin")).toEqual([]);
    expect(findServices(home, "win32")).toEqual([]);
  });
});

describe("the real service control, with launchctl, systemctl and ps stood in for", () => {
  it("reads the launchd pid, boots the agent out and waits until it is gone", async () => {
    let loaded = 2;
    const { run, calls } = fakeRun((_command, args) => {
      if (args[0] === "print") return loaded-- > 0 ? "state = running\n\tpid = 4242\n" : GONE;
      return "";
    });
    expect(await control(run).pid(LAUNCHD)).toBe(4242);
    await control(run).stop(LAUNCHD);
    expect(calls).toContain("launchctl bootout gui/501/com.example.fardeskd");
    await control(run).forget(LAUNCHD);
    expect(calls.filter((call) => call.startsWith("systemctl"))).toEqual([]);
  });

  it("says no pid for a loaded agent without one, and fails when the agent does not go away", async () => {
    const { run } = fakeRun(() => "state = waiting\n");
    expect(await control(run).pid(LAUNCHD)).toBeNull();
    await expect(control(run).stop(LAUNCHD)).rejects.toThrow("com.example.fardeskd still runs after the stop");
  });

  it("does not take a launchctl that cannot answer for a stopped agent: pid and stop fail and say why (DSC-9)", async () => {
    const { run } = fakeRun((command) => new Error(`${command} did not answer within 20 s`));
    expect(await control(fakeRun(() => GONE).run).pid(LAUNCHD)).toBeNull();
    await expect(control(run).pid(LAUNCHD)).rejects.toThrow("launchctl did not answer within 20 s");
    await expect(control(run).stop(LAUNCHD)).rejects.toThrow("launchctl did not answer within 20 s");
  });

  it("disables the systemd unit now, waits until it is inactive, and forgets it after the file is gone", async () => {
    let state = "active";
    const { run, calls } = fakeRun((_command, args) => {
      if (args.includes("--property=MainPID")) return "0\n";
      if (args.includes("--property=ActiveState")) return state;
      if (args.includes("disable")) state = "inactive";
      return "";
    });
    expect(await control(run).pid(SYSTEMD)).toBeNull();
    await control(run).stop(SYSTEMD);
    await control(run).forget(SYSTEMD);
    expect(calls).toEqual([
      "systemctl --user show --property=MainPID --value fardeskd.service",
      "systemctl --user disable --now fardeskd.service",
      "systemctl --user show --property=ActiveState --value fardeskd.service",
      "systemctl --user daemon-reload",
      "systemctl --user reset-failed fardeskd.service",
    ]);
  });

  it("does not take a systemctl show that fails for a stopped unit: pid and stop fail and say why (DSC-9)", async () => {
    const { run } = fakeRun((_command, args) => (args.includes("show") ? new Error("Failed to connect to bus: No medium found") : ""));
    await expect(control(run).pid(SYSTEMD)).rejects.toThrow("Failed to connect to bus");
    await expect(control(run).stop(SYSTEMD)).rejects.toThrow("systemctl cannot say whether fardeskd.service runs");
  });

  it("reads the systemd main pid", async () => {
    const { run } = fakeRun(() => "777\n");
    expect(await control(run).pid(SYSTEMD)).toBe(777);
  });

  it("walks the parents of this process with ps until the first process, a loop or a failure", async () => {
    const parents: Record<string, string> = { "900": "800", "800": "  700\n", "700": "1" };
    const { run } = fakeRun((_command, args) => parents[args[3] ?? ""] ?? null);
    expect(await control(run).ancestors()).toEqual([900, 800, 700]);
    const looping = fakeRun((_command, args) => (args[3] === "900" ? "800" : "900"));
    expect(await control(looping.run).ancestors()).toEqual([900, 800]);
    const failing = fakeRun(() => null);
    expect(await control(failing.run).ancestors()).toEqual([900]);
  });
});
