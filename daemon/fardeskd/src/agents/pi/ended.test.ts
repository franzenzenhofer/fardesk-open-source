// The words for a pi that ended while it started (#217).
import { describe, expect, it } from "vitest";
import { ERROR_TAIL_CHARS } from "../../config/bind.js";
import { FardeskError } from "../../core/errors.js";
import { asStartError, endedWhileStarting, firstLine, startFailure } from "./ended.js";
import { PiEnded } from "./rpcClient.js";

describe("the words for a pi that ended while starting", () => {
  it("carries the first line pi wrote, or how it ended when it wrote nothing", () => {
    expect(endedWhileStarting(3, "\n  Error: no model named tiny\n    at somewhere\n")).toBe("Pi ended while starting: Error: no model named tiny");
    expect(endedWhileStarting(3, "")).toBe("Pi ended while starting (exit code 3) and said nothing");
    expect(endedWhileStarting(null, " \n")).toBe("Pi ended while starting (stopped by a signal) and said nothing");
    expect(endedWhileStarting(new Error("spawn EACCES"), "")).toBe("Pi ended while starting (it could not run: spawn EACCES) and said nothing");
  });

  it("skips a line the bound cut at the front, and shortens a very long line", () => {
    const cut = `${"x".repeat(ERROR_TAIL_CHARS - 10)}\nwhole line`;
    expect(firstLine(cut.slice(-ERROR_TAIL_CHARS))).toBe("whole line");
    expect(firstLine("y".repeat(400))).toBe(`${"y".repeat(300)}...`);
    expect(firstLine("")).toBeNull();
  });

  it("turns only an ended pi into a conflict, logs it once, and leaves every other error as it is", () => {
    const lines: string[] = [];
    const log = { warn: (msg: string, fields?: object): void => { lines.push(`${msg} ${JSON.stringify(fields)}`); } };
    const failure = startFailure(new PiEnded(3, "bad flag\n"), log, "/srv/work/app");
    expect(failure).toBeInstanceOf(FardeskError);
    expect(failure).toMatchObject({ code: "conflict", message: "Pi ended while starting: bad flag", process: { exit: "exit code 3", lines: ["bad flag"] } });
    expect(lines).toEqual(['pi_rpc_exited {"session":"starting","cwd":"/srv/work/app","result":"3","output":"bad flag\\n"}']);
    const other = new Error("something else");
    expect(startFailure(other, log, "/srv/work/app")).toBe(other);
    expect(asStartError(other)).toBe(other);
    expect(lines).toHaveLength(1);
  });
});
