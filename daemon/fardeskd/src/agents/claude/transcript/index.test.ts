import { describe, expect, it } from "vitest";
import * as transcript from "./index.js";

describe("transcript public surface", () => {
  it("exports the documented functions", () => {
    expect(Object.keys(transcript).sort()).toEqual(
      ["buildDetail", "createDetailBuilder", "createParseStats", "createTailer", "finishedToolCalls", "isSettled", "mapActivities", "pageActivities", "parseLine", "startsTurn", "summarise"].sort(),
    );
  });
});
