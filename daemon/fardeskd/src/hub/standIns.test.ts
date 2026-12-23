// Which answers of a stand-in are final. The three daemons together are in standIn/standIn.test.ts.
import { describe, expect, it } from "vitest";
import { errorCodeSchema } from "../contract/errors.js";
import { FardeskError } from "../core/errors.js";
import { isRefusal } from "./standIns.js";

describe("a stand-in that says no", () => {
  it("is asked again when it only cannot answer now, and left alone when it refuses", () => {
    const askedAgain = errorCodeSchema.options.filter((code) => !isRefusal(new FardeskError(code, "no")));
    expect(askedAgain.toSorted()).toEqual(["internal", "machine_offline", "rate_limited", "tailscale_unavailable"]);
    expect(isRefusal(new Error("a bug"))).toBe(false);
  });
});
