import { describe, expect, it } from "vitest";
import { factsOf } from "../../test/support/sessionFacts.js";
import { sessionSummarySchema } from "../contract/schema.js";
import { NO_LABEL } from "../service/labelStore.js";
import { decorate } from "./decorate.js";

const FACTS = factsOf("s1", { title: "T", cwd: "/work" });

describe("decorate", () => {
  it("puts the agent, the label, the mute flag and the colour on the facts and yields a valid summary", () => {
    const label = { ...NO_LABEL, name: "Mine" };
    const summary = decorate(FACTS, "future", { label, muted: true, autoColor: "#3366FF" });
    expect(summary).toMatchObject({ id: "s1", agent: "future", label, muted: true, autoColor: "#3366FF", capabilities: ["list", "read"] });
    expect(sessionSummarySchema.safeParse(summary).success).toBe(true);
  });

  it("copies the capabilities, so a later change of the facts cannot reach a published summary", () => {
    const summary = decorate(FACTS, "future", { label: NO_LABEL, muted: false, autoColor: null });
    expect(summary.capabilities).not.toBe(FACTS.capabilities);
  });
});
