import type { FixtureCases } from "./fixtureTypes.js";

export const machineNameRequestFixtures: FixtureCases<"MachineNameRequest"> = {
  rename: { name: "Office Mac" },
  clear: { name: null },
};
