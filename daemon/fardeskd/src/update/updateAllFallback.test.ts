// L-5: a member that reports a version it cannot prove with a package that verifies does not block Update All. The hub
// skips that holder, takes the next one (also of an older version), and names every skipped holder and why.
import { describe, expect, it } from "vitest";
import type { Machine as FleetMember } from "../coordinator/local.js";
import type { MachineEndpoint } from "../coordinator/types.js";
import { FardeskError } from "../core/errors.js";
import type { ReleaseSignature } from "./signature.js";
import { updateAll } from "./updateAll.js";
import type { PackageCheck } from "./updateAll.js";

type Member = FleetMember & { received: Uint8Array[] };

/** A member on `version` whose package is `bytes`, signed for `signedFor` (null: unsigned). */
function member(name: string, version: string, signedFor: string | null): Member {
  const received: Uint8Array[] = [];
  const endpoint = {
    machine: async () => Promise.resolve({ name, version }),
    updatePackage: async () => Promise.resolve(new TextEncoder().encode(`package of ${name}`)),
    updateSignature: async () => Promise.resolve(signedFor === null ? null : `signed ${signedFor}`),
    startUpdate: async (bytes: Uint8Array) => {
      received.push(bytes);
      return Promise.resolve();
    },
  } as unknown as MachineEndpoint;
  return { name, endpoint, received };
}

/** A hub that trusts a key: only a signed package passes, and the statement names the version it was signed for. */
const check: PackageCheck = (_bytes, signature) => {
  if (signature === null) throw new FardeskError("forbidden", "this machine installs only signed release packages, and this package came without a signature");
  return { version: signature.replace("signed ", "") } as ReleaseSignature;
};

const text = (bytes: Uint8Array | undefined): string => new TextDecoder().decode(bytes);

describe("Update All with a holder that cannot prove its version", () => {
  it("skips the only holder of the newest reported version and updates from the next version down", async () => {
    const liar = member("Liar", "9.9.9", "4.29.0");
    const hub = member("Hub", "4.29.0", "4.29.0");
    const older = member("Older", "4.28.0", null);
    const result = await updateAll([hub, liar, older], "Hub", check);
    expect(result).toMatchObject({ source: "Hub", version: "4.29.0" });
    expect(result.machines).toEqual([
      { name: "Hub", from: "4.29.0", result: "current", message: "already on 4.29.0" },
      { name: "Liar", from: "9.9.9", result: "failed", message: "Liar was skipped as the source of the update: it reports version 9.9.9, but its package is signed for version 4.29.0" },
      { name: "Older", from: "4.28.0", result: "started", message: "installing 4.29.0, restarts when done" },
    ]);
    expect(text(older.received[0])).toBe("package of Hub");
    expect(liar.received).toHaveLength(0);
  });

  it("goes on to the next holder of the same version and still reports the one it skipped", async () => {
    const unsigned = member("Unsigned", "4.29.0", null);
    const signed = member("Signed", "4.29.0", "4.29.0");
    const older = member("Older", "4.28.0", null);
    const result = await updateAll([unsigned, signed, older], "Unsigned", check);
    expect(result.source).toBe("Signed");
    expect(result.machines[0]).toEqual({
      name: "Unsigned",
      from: "4.29.0",
      result: "current",
      message: "already on 4.29.0; its package was skipped as the source of the update: this machine installs only signed release packages, and this package came without a signature",
    });
    expect(text(older.received[0])).toBe("package of Signed");
  });

  it("fails the whole run only when no holder that was needed has a package that verifies, and names each one", async () => {
    const liar = member("Liar", "9.9.9", null);
    const middle = member("Middle", "4.29.0", "4.28.0");
    const oldest = member("Oldest", "4.28.0", "4.28.0");
    const run = updateAll([oldest, liar, middle], "Oldest", check);
    await expect(run).rejects.toMatchObject({ code: "not_found" });
    await expect(updateAll([oldest, liar, middle], "Oldest", check)).rejects.toThrow(
      "no machine can give a release package that verifies, so no machine was updated (Liar: this machine installs only signed release packages, and this package came without a signature; Middle: it reports version 4.29.0, but its package is signed for version 4.28.0)",
    );
    expect(oldest.received).toHaveLength(0);
  });

  it("asks no one for a package when every machine is on the same version", async () => {
    const a = member("A", "4.29.0", null);
    const b = member("B", "4.29.0", null);
    const result = await updateAll([a, b], "A", check);
    expect(result.machines.map((row) => row.result)).toEqual(["current", "current"]);
  });
});
