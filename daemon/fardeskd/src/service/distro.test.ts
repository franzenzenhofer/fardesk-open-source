// The Linux distribution a machine reports (feature "os-distro"): the app shows its logo on the machine's chip.
import { describe, expect, it } from "vitest";
import { machineSchema } from "../contract/schema.js";
import { hubMachineSchema } from "../contract/hub.js";
import { distroFromOsRelease } from "./distro.js";
import { FEATURES } from "../contract/features.js";

describe("distroFromOsRelease", () => {
  it("reads the ID of /etc/os-release, quoted or not", () => {
    expect(distroFromOsRelease('NAME="Fedora Linux"\nID=fedora\nVERSION_ID=41\n')).toBe("fedora");
    expect(distroFromOsRelease('NAME="Ubuntu"\nID="ubuntu"\nID_LIKE=debian\n')).toBe("ubuntu");
    expect(distroFromOsRelease("ID='arch'\n")).toBe("arch");
  });

  it("takes the first family of ID_LIKE for a distribution the app may not know, after its own ID", () => {
    expect(distroFromOsRelease('ID=pop\nID_LIKE="ubuntu debian"\n')).toBe("pop");
  });

  it("gives nothing for a file without an ID or with a value that is not a plain word", () => {
    expect(distroFromOsRelease("NAME=Something\n")).toBeUndefined();
    expect(distroFromOsRelease("ID=\"bad value; rm\"\n")).toBeUndefined();
    expect(distroFromOsRelease("")).toBeUndefined();
  });
});

describe("the distro in the contract", () => {
  it("is an optional addition on /v1/machine and on the hub's machine list, and is named as a feature", () => {
    expect(machineSchema.shape.distro.safeParse(undefined).success).toBe(true);
    expect(machineSchema.shape.distro.safeParse("fedora").success).toBe(true);
    expect(hubMachineSchema.shape.distro.safeParse("ubuntu").success).toBe(true);
    expect(FEATURES).toContain("os-distro");
  });
});
