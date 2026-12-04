// `fardeskd uninstall` against a complete install laid out in a temporary home folder. The service manager is a stand-in:
// no test touches the real home, the real service or the real config.
import { existsSync, mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { captureIo } from "../../test/support/cliConfig.js";
import { TEST_TOKEN } from "../../test/support/daemon.js";
import { makeTempDir } from "../../test/support/env.js";
import { createRealOwned } from "../agents/claude/service/ownedFactory.js";
import { hookEntriesOf } from "../agents/claude/hooks/state.js";
import { CROSS_SESSION_RECORD_FILE } from "../agents/claude/sessions/crossSessionRecord.js";
import { markStateDir, STATE_MARKER_FILE } from "../config/stateMarker.js";
import { runCli } from "./index.js";
import type { ServiceControl } from "./uninstallService.js";

const NOW = new Date("2026-12-01T10:00:00.000Z");
const OTHER_HOOK = { hooks: [{ type: "command", command: "echo mine" }] };

type Install = { home: string; config: string; state: string; claude: string; program: string; plist: string; outside: string };

/** Everything an install writes, in a temporary home: config, state, program, Node copy, command, launchd agent, Claude settings. */
function install(options: { crossSessionRecorded?: boolean } = {}): Install {
  const home = makeTempDir("fdui-home-");
  const at = (...parts: string[]): string => join(home, ...parts);
  const state = at(".local", "state", "fardesk");
  const claude = at(".claude");
  const program = at(".local", "share", "fardeskd");
  const plist = at("Library", "LaunchAgents", "com.example.fardeskd.plist");
  for (const folder of [join(state, "logs"), claude, join(program, "dist"), at(".local", "share", "fardeskd-node", "bin"), at(".local", "bin"), at("Library", "LaunchAgents"), at(".config", "fardesk")]) {
    mkdirSync(folder, { recursive: true });
  }
  const config = at(".config", "fardesk", "config.json");
  writeFileSync(config, JSON.stringify({ name: "test-box", token: TEST_TOKEN, claudeHomes: [claude], stateDir: state }));
  writeFileSync(join(state, "logs", "fardeskd.out.log"), "log");
  const fardeskHooks = hookEntriesOf({ stateDir: state, permissionTimeoutSeconds: 900 });
  writeFileSync(join(claude, "settings.json"), JSON.stringify({ theme: "dark", crossSessionInbound: "accept", hooks: { ...fardeskHooks, Stop: [...(fardeskHooks["Stop"] ?? []), OTHER_HOOK] } }));
  if (options.crossSessionRecorded !== false) writeFileSync(join(state, CROSS_SESSION_RECORD_FILE), JSON.stringify({ homes: [claude] }));
  writeFileSync(join(program, "dist", "main.js"), "// program");
  writeFileSync(join(program, "checkout"), "/home/dev/fardesk\n");
  writeFileSync(at(".local", "share", "fardeskd-node", "bin", "node"), "node");
  writeFileSync(at(".local", "bin", "fardeskd"), `#!/bin/sh\nexec "node" "${program}/dist/main.js" "$@"\n`);
  writeFileSync(plist, `<string>${program}/dist/main.js</string>`);
  writeFileSync(`${plist}.previous`, "previous");
  const outside = makeTempDir("fdui-outside-");
  writeFileSync(join(outside, "keep.txt"), "keep");
  return { home, config, state, claude, program, plist, outside };
}

type FakeService = ServiceControl & { calls: string[] };

function fakeService(options: { pid?: number | null; ancestors?: number[]; stopFails?: boolean } = {}): FakeService {
  const calls: string[] = [];
  return {
    calls,
    pid: async (unit) => Promise.resolve(options.pid === undefined ? 4242 : options.pid).finally(() => calls.push(`pid ${unit.name}`)),
    stop: async (unit): Promise<void> => {
      calls.push(`stop ${unit.name}`);
      return options.stopFails === true ? Promise.reject(new Error("launchctl did not answer")) : Promise.resolve();
    },
    forget: async (unit): Promise<void> => {
      calls.push(`forget ${unit.name}`);
      return Promise.resolve();
    },
    ancestors: async () => Promise.resolve(options.ancestors ?? [900, 800]),
  };
}

type Run = { code: number; out: string[]; err: string[]; asked: string[] };

type Options = { answers?: (string | null)[]; platform?: NodeJS.Platform };

async function run(fixture: Install, argv: string[], service: FakeService, { answers = [], platform = "darwin" }: Options = {}): Promise<Run> {
  const io = captureIo({ HOME: fixture.home });
  const asked: string[] = [];
  const ask = async (question: string): Promise<string | null> => {
    asked.push(question);
    return Promise.resolve(answers.shift() ?? null);
  };
  const code = await runCli(["uninstall", "--config", fixture.config, ...argv], io, { createOwned: createRealOwned, service, ask, platform, now: () => NOW });
  return { code, out: io.out, err: io.err, asked };
}

function pointStateDirAt(fixture: Install, stateDir: string): void {
  const settings = JSON.parse(readFileSync(fixture.config, "utf8")) as Record<string, unknown>;
  writeFileSync(fixture.config, JSON.stringify({ ...settings, stateDir }));
}

const settingsOf = (fixture: Install): Record<string, unknown> => JSON.parse(readFileSync(join(fixture.claude, "settings.json"), "utf8")) as Record<string, unknown>;
const untouched = (fixture: Install): boolean =>
  [fixture.program, fixture.state, fixture.plist, join(fixture.home, ".local", "bin", "fardeskd"), fixture.config].every(existsSync) && settingsOf(fixture)["crossSessionInbound"] === "accept";

describe("fardeskd uninstall", () => {
  it("--dry-run prints what it finds and what it would do, and changes nothing", async () => {
    const fixture = install();
    const service = fakeService();
    const result = await run(fixture, ["--dry-run"], service);
    expect(result.code).toBe(0);
    const text = result.out.join("\n");
    expect(text).toContain(`edit       Fardesk hooks in ${join(fixture.claude, "settings.json")}`);
    expect(text).toContain(`edit       crossSessionInbound "accept" in ${join(fixture.claude, "settings.json")} (Fardesk set it)`);
    expect(text).toContain("stop       service: launchd agent com.example.fardeskd (running, process 4242)");
    expect(text).toContain(`remove     service file ${fixture.plist}`);
    expect(text).toContain(`remove     service file ${fixture.plist}.previous`);
    expect(text).toContain(`remove     program folder ${fixture.program}`);
    expect(text).toContain("remove     Node.js copy");
    expect(text).toContain(`keep       state folder (paired devices, push keys, logs, audit) ${fixture.state} (--purge removes it too)`);
    expect(text).toContain("keep       config folder (master token and keys)");
    expect(text).toContain("the repository checkout /home/dev/fardesk");
    expect(result.asked).toEqual([]);
    expect(service.calls).toEqual(["pid com.example.fardeskd"]);
    expect(untouched(fixture)).toBe(true);
  });

  it("asks, then removes hooks, setting, service, command, program and Node copy; config and pairing stay on a second no, and it says so", async () => {
    const fixture = install();
    const service = fakeService();
    const result = await run(fixture, [], service, { answers: ["y", "n"] });
    expect(result.code).toBe(0);
    expect(result.asked).toEqual([
      "Remove Fardesk as listed above? [y/N] ",
      `Also remove what is kept (${join(fixture.home, ".config", "fardesk")} and ${fixture.state}: master token, keys and paired devices; the phone must pair again after a new install)? [y/N] `,
    ]);
    expect(service.calls).toEqual(["pid com.example.fardeskd", "stop com.example.fardeskd", "forget com.example.fardeskd"]);
    for (const path of [fixture.program, fixture.plist, `${fixture.plist}.previous`, join(fixture.home, ".local", "bin", "fardeskd"), join(fixture.home, ".local", "share", "fardeskd-node")]) {
      expect(existsSync(path)).toBe(false);
    }
    expect(settingsOf(fixture)).toEqual({ theme: "dark", hooks: { Stop: [OTHER_HOOK] } });
    expect(existsSync(fixture.config)).toBe(true);
    expect(existsSync(join(fixture.state, "logs"))).toBe(true);
    expect(result.out.join("\n")).toContain(`kept: config folder (master token and keys) ${join(fixture.home, ".config", "fardesk")}`);
    expect(result.out.join("\n")).toContain(`kept: state folder (paired devices, push keys, logs, audit) ${fixture.state}`);
    expect(result.out.join("\n")).toContain(`a new install uses them again; remove them with: rm -r "${join(fixture.home, ".config", "fardesk")}" "${fixture.state}"`);
    expect(result.out.at(-1)).toBe("Fardesk is removed from this computer.");
  });

  it("--yes --purge asks nothing and removes the config and the state folder too; --yes alone keeps both (config and pairing)", async () => {
    const purged = install();
    const all = await run(purged, ["--yes", "--purge"], fakeService());
    expect(all.code).toBe(0);
    expect(all.asked).toEqual([]);
    expect(existsSync(join(purged.home, ".config", "fardesk"))).toBe(false);
    expect(existsSync(purged.state)).toBe(false);
    expect(all.out.join("\n")).not.toContain("kept:");
    const kept = install();
    const some = await run(kept, ["--yes"], fakeService());
    expect(some.code).toBe(0);
    expect(some.asked).toEqual([]);
    expect(existsSync(kept.config)).toBe(true);
    expect(existsSync(join(kept.state, CROSS_SESSION_RECORD_FILE))).toBe(true);
    expect(existsSync(kept.program)).toBe(false);
  });

  it("a second yes removes the config and the state folder too", async () => {
    const fixture = install();
    expect((await run(fixture, [], fakeService(), { answers: ["yes", "Y"] })).code).toBe(0);
    expect(existsSync(join(fixture.home, ".config", "fardesk"))).toBe(false);
    expect(existsSync(fixture.state)).toBe(false);
  });

  it("a second run finds only what it keeps: it asks nothing, changes nothing, says what is kept and ends 0", async () => {
    const fixture = install();
    expect((await run(fixture, ["--yes"], fakeService())).code).toBe(0);
    const before = readFileSync(join(fixture.claude, "settings.json"), "utf8");
    const again = await run(fixture, [], fakeService(), { answers: [null] });
    expect(again.code).toBe(0);
    expect(again.asked).toEqual([]);
    expect(again.err).toEqual([]);
    const text = again.out.join("\n");
    expect(text).toContain("nothing else of Fardesk is installed here");
    expect(text).toContain(`kept: config folder (master token and keys) ${join(fixture.home, ".config", "fardesk")}`);
    expect(readFileSync(join(fixture.claude, "settings.json"), "utf8")).toBe(before);
    expect([fixture.config, fixture.state].every(existsSync)).toBe(true);
    const purge = await run(fixture, ["--yes", "--purge"], fakeService());
    expect(purge.code).toBe(0);
    expect([join(fixture.home, ".config", "fardesk"), fixture.state].some(existsSync)).toBe(false);
    const third = await run(fixture, ["--purge"], fakeService(), { answers: [null] });
    expect(third.code).toBe(0);
    expect(third.out.at(-1)).toBe("nothing of Fardesk is installed here");
  });

  it("finds Fardesk hooks in a Claude home that is not in the config, also when the config is gone, and leaves other homes alone", async () => {
    const fixture = install();
    const work = join(fixture.home, ".claude-work");
    const other = join(fixture.home, ".claude-other");
    mkdirSync(work);
    mkdirSync(other);
    const fardeskHooks = hookEntriesOf({ stateDir: fixture.state, permissionTimeoutSeconds: 900 });
    writeFileSync(join(work, "settings.json"), JSON.stringify({ model: "opus", hooks: { ...fardeskHooks, Stop: [...(fardeskHooks["Stop"] ?? []), OTHER_HOOK] } }));
    const otherBytes = JSON.stringify({ hooks: { Stop: [OTHER_HOOK] } });
    writeFileSync(join(other, "settings.json"), otherBytes);
    renameSync(fixture.config, join(fixture.outside, "config.json"));
    const result = await run(fixture, ["--yes", "--purge"], fakeService());
    expect(result.code).toBe(0);
    expect(JSON.parse(readFileSync(join(work, "settings.json"), "utf8"))).toEqual({ model: "opus", hooks: { Stop: [OTHER_HOOK] } });
    expect(settingsOf(fixture)["hooks"]).toEqual({ Stop: [OTHER_HOOK] });
    expect(readFileSync(join(other, "settings.json"), "utf8")).toBe(otherBytes);
    expect(result.out.join("\n")).not.toContain(other);
  });

  it("a state folder outside the default: the default log folder the installer writes is kept with it, and --purge removes both", async () => {
    const fixture = install();
    const custom = join(fixture.home, "data", "fardesk");
    markStateDir(custom);
    writeFileSync(join(custom, "devices.json"), "[]");
    pointStateDirAt(fixture, custom);
    const kept = await run(fixture, ["--yes"], fakeService());
    expect(kept.code).toBe(0);
    expect([custom, fixture.state].every(existsSync)).toBe(true);
    expect(kept.out.join("\n")).toContain(`kept: state folder (paired devices, push keys, logs, audit) ${custom}`);
    expect(kept.out.join("\n")).toContain(`kept: install logs ${fixture.state}`);
    expect((await run(fixture, ["--yes", "--purge"], fakeService())).code).toBe(0);
    expect([custom, fixture.state].some(existsSync)).toBe(false);
  });

  it("never removes a folder only because stateDir in the config names it: off the default path it needs the daemon's marker (finding N-8)", async () => {
    const fixture = install();
    const checkout = join(fixture.home, "projects", "fardesk");
    mkdirSync(checkout, { recursive: true });
    writeFileSync(join(checkout, "README.md"), "my checkout");
    pointStateDirAt(fixture, checkout);
    const result = await run(fixture, ["--yes", "--purge"], fakeService());
    expect(result.code).toBe(0);
    expect(readFileSync(join(checkout, "README.md"), "utf8")).toBe("my checkout");
    expect(result.out.join("\n")).toContain(
      `left alone state folder (paired devices, push keys, logs, audit) ${checkout}: it is not the default state folder and has no ${STATE_MARKER_FILE} marker of the Fardesk daemon, so it may not be Fardesk's; remove it yourself if it is`,
    );
    expect([fixture.program, join(fixture.home, ".config", "fardesk"), fixture.state].some(existsSync)).toBe(false);
  });

  it("changes nothing on a no, and refuses without a terminal to ask on", async () => {
    const fixture = install();
    const no = await run(fixture, [], fakeService(), { answers: ["n"] });
    expect(no.code).toBe(0);
    expect(no.out.at(-1)).toBe("nothing was changed");
    const noTerminal = await run(fixture, [], fakeService(), { answers: [null] });
    expect(noTerminal.code).toBe(2);
    expect(noTerminal.err.join("\n")).toContain("run `fardeskd uninstall --yes`");
    expect(untouched(fixture)).toBe(true);
  });

  it("refuses inside a session the daemon started (the daemon is one of its parents); a dry run only says so", async () => {
    const fixture = install();
    const inside = await run(fixture, ["--yes", "--purge"], fakeService({ pid: 800, ancestors: [900, 800, 700] }));
    expect(inside.code).toBe(1);
    expect(inside.err.join("\n")).toContain("runs inside a session that the Fardesk daemon (com.example.fardeskd) started");
    expect(untouched(fixture)).toBe(true);
    const dry = await run(fixture, ["--dry-run"], fakeService({ pid: 800, ancestors: [900, 800] }));
    expect(dry.code).toBe(0);
    expect(dry.err.join("\n")).toContain("Run `fardeskd uninstall` in a terminal of your own.");
  });

  it("stops at a service that does not stop: nothing after it is removed", async () => {
    const fixture = install();
    const result = await run(fixture, ["--yes"], fakeService({ stopFails: true }));
    expect(result.code).toBe(1);
    expect(result.err.join("\n")).toContain("failed: stop service: launchd agent com.example.fardeskd (running, process 4242): launchctl did not answer");
    expect([fixture.program, fixture.state, fixture.plist].every(existsSync)).toBe(true);
    expect(settingsOf(fixture)["hooks"]).toEqual({ Stop: [OTHER_HOOK] });
  });

  it("works when the daemon does not run and parts are already gone, and says so", async () => {
    const fixture = install();
    await run(fixture, ["--yes", "--purge"], fakeService());
    const again = await run(fixture, ["--dry-run"], fakeService());
    const text = again.out.join("\n");
    expect(text).toContain("gone       Fardesk hooks: none in");
    expect(text).toContain("gone       service: no launchd agent or systemd user unit runs the Fardesk program");
    expect(text).toContain(`gone       program folder: no ${fixture.program}`);
    expect(text).toContain(`gone       state folder (paired devices, push keys, logs, audit): no ${fixture.state}`);
    const stopped = install();
    const result = await run(stopped, ["--yes"], fakeService({ pid: null }));
    expect(result.code).toBe(0);
    expect(result.out.join("\n")).toContain("launchd agent com.example.fardeskd (not running)");
  });

  it("says when nothing of Fardesk is installed, and uses the default folders when the config cannot be read", async () => {
    const home = makeTempDir("fdui-empty-");
    const empty = { ...install(), home, config: join(home, ".config", "fardesk", "config.json") };
    const result = await run(empty, ["--yes"], fakeService());
    expect(result.code).toBe(0);
    expect(result.out[0]).toMatch(/^config: not read/);
    expect(result.out.join("\n")).toContain(`gone       Fardesk hooks: no ${join(empty.home, ".claude", "settings.json")}`);
    expect(result.out.at(-1)).toBe("nothing of Fardesk is installed here");
  });

  it("leaves alone a crossSessionInbound that Fardesk has no record of setting", async () => {
    const fixture = install({ crossSessionRecorded: false });
    const result = await run(fixture, ["--yes"], fakeService());
    expect(result.out.join("\n")).toContain("left alone crossSessionInbound \"accept\"");
    expect(settingsOf(fixture)["crossSessionInbound"]).toBe("accept");
    const corrupt = install();
    writeFileSync(join(corrupt.state, CROSS_SESSION_RECORD_FILE), "not json");
    expect((await run(corrupt, ["--dry-run"], fakeService())).out.join("\n")).toContain("the record of who set it cannot be read");
  });

  it("leaves alone a program folder that is a symlink out of the home folder, and a command that is not the Fardesk launcher", async () => {
    const fixture = install();
    const elsewhere = join(fixture.outside, "fardeskd");
    renameSync(fixture.program, elsewhere);
    symlinkSync(elsewhere, fixture.program);
    const launcher = join(fixture.home, ".local", "bin", "fardeskd");
    writeFileSync(launcher, "#!/bin/sh\necho something else\n");
    const result = await run(fixture, ["--yes"], fakeService());
    expect(result.code).toBe(0);
    const text = result.out.join("\n");
    expect(text).toContain(`left alone program folder ${fixture.program}: a symbolic link (not followed)`);
    expect(text).toContain(`left alone command ${launcher}: it does not start the Fardesk program`);
    expect(existsSync(join(elsewhere, "dist", "main.js"))).toBe(true);
    expect(existsSync(fixture.program)).toBe(true);
    expect(existsSync(launcher)).toBe(true);
    expect(existsSync(fixture.state)).toBe(true);
  });

  it("refuses when the home folder is the root folder", async () => {
    const io = captureIo({ HOME: "/" });
    const service = fakeService();
    expect(await runCli(["uninstall", "--yes", "--purge"], io, { createOwned: createRealOwned, service })).toBe(1);
    expect(io.err).toEqual(["uninstall: the home folder is /, refusing to remove anything"]);
    expect(service.calls).toEqual([]);
  });

  it("on Linux: the systemd unit and its wants link go, and linger is named as staying", async () => {
    const fixture = install();
    const units = join(fixture.home, ".config", "systemd", "user");
    mkdirSync(join(units, "default.target.wants"), { recursive: true });
    writeFileSync(join(units, "fardeskd.service"), `ExecStart=/bin/bash -l ${fixture.program}/deploy/fardeskd-run.sh`);
    symlinkSync(join(units, "fardeskd.service"), join(units, "default.target.wants", "fardeskd.service"));
    const service = fakeService();
    const result = await run(fixture, ["--yes"], service, { platform: "linux" });
    expect(result.code).toBe(0);
    expect(result.out.join("\n")).toContain("linger for your user");
    expect(service.calls).toEqual(["pid fardeskd.service", "stop fardeskd.service", "forget fardeskd.service"]);
    expect(existsSync(join(units, "fardeskd.service"))).toBe(false);
    expect(existsSync(join(units, "default.target.wants", "fardeskd.service"))).toBe(false);
    expect(existsSync(fixture.plist)).toBe(true);
  });
});
