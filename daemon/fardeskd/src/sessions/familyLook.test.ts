// What the owner picked himself stays (#242): the family look never replaces a colour, picture, emoji pair or name the
// user chose, on a real session store with real label, colour and family stores.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createClaudeHome } from "../../test/support/claudeHome.js";
import { makeTempDir } from "../../test/support/env.js";
import { quietStoreDeps } from "../../test/support/storeDeps.js";
import { createAutoColourStore } from "../colour/autoColourStore.js";
import { withAutoImage } from "../service/autoImage.js";
import { createLabelStore } from "../service/labelStore.js";
import { createFamilyStore } from "./familyStore.js";
import { createSessionStore } from "./store.js";

const MINE = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";

describe("the family look and the user's own choice", () => {
  it("leaves the user's colour, picture, pair and name as they are, and refuses an automatic write onto them", () => {
    const home = createClaudeHome();
    try {
      for (const id of [MINE, OTHER]) home.addTranscript({ fixture: "01-simple-session", sessionId: id });
      const dir = makeTempDir();
      const labels = createLabelStore(join(dir, "labels.json"));
      labels.patch(MINE, { name: "Project: mine", color: "#000000", emoji: { main: "🦈", companion: "🐕" } });
      labels.setImage(MINE, "0123456789abcdef", "user");
      const before = readFileSync(join(dir, "labels.json"), "utf8");
      const families = createFamilyStore(join(dir, "families.json"), (cwd) => cwd);
      const store = createSessionStore(quietStoreDeps(home.dir, {
        labelOf: (id) => withAutoImage(labels.get(id), id, families.familyOf(id)),
        autoColors: createAutoColourStore(join(dir, "auto-colours.json")),
        families,
      }));
      try {
        const mine = store.list().find((session) => session.id === MINE);
        const other = store.list().find((session) => session.id === OTHER);
        expect(mine?.family).toBeDefined();
        expect(mine?.family).toBe(other?.family);
        expect(mine?.label).toEqual(labels.get(MINE));
        expect(mine?.label).toMatchObject({ name: "Project: mine", color: "#000000", image: "0123456789abcdef", emoji: { main: "🦈", companion: "🐕" } });
        expect(other?.label.imageSource).toBe("auto");
        expect(() => labels.patch(MINE, { name: "Project: family", by: "auto" })).toThrow(/user chose/);
        expect(() => labels.patch(MINE, { emoji: { main: "🐘", companion: "👖" }, by: "auto" })).toThrow(/user chose/);
        expect(() => labels.setImage(MINE, "fedcba9876543210", "auto")).toThrow(/user chose/);
        expect(readFileSync(join(dir, "labels.json"), "utf8")).toBe(before);
      } finally {
        store.close();
      }
    } finally {
      home.dispose();
    }
  });
});
