// An option without a number, chosen by the pointer and Enter, against the folder trust question of Claude Code 2.1.355
// (test/fixtures/screens). A fake pad moves the pointer as the real dialog does, and records every key.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fixturePath } from "../../../../test/support/env.js";
import { rejected } from "../../../../test/support/errors.js";
import { screenDialogOf } from "../../../permissions/screenDialog.js";
import { confirmPointed } from "./pointerKeys.js";
import type { PointerPad } from "./pointerKeys.js";

const TRUST = readFileSync(fixturePath("screens", "dialog-trust-folder-2.1.355.txt"), "utf8");
const ON_YES = TRUST.replace("❯ No, exit", "  No, exit").replace("  Yes, I trust", "❯ Yes, I trust");
const ID = screenDialogOf(TRUST)?.id ?? "";

/** `lost`: how many of the first keys the dialog does not take. `late`: the pointer moves back once after it was seen on the option. */
function trustPad(options: { lost?: number; late?: boolean; becomes?: string } = {}): PointerPad & { keys: string[] } {
  const keys: string[] = [];
  let onYes = false;
  let late = options.late === true;
  return {
    keys,
    read: async (): Promise<string> => {
      if (keys.length > 0 && options.becomes !== undefined) return Promise.resolve(options.becomes);
      const shown = onYes ? ON_YES : TRUST;
      if (onYes && late) {
        late = false;
        onYes = false;
      }
      return Promise.resolve(shown);
    },
    move: async (direction): Promise<void> => {
      keys.push(direction);
      if (keys.length > (options.lost ?? 0)) onYes = !onYes;
      return Promise.resolve();
    },
    enter: async (): Promise<void> => {
      keys.push(`enter on ${onYes ? "yes" : "no"}`);
      return Promise.resolve();
    },
  };
}

const refusal = async (pad: PointerPad, choice: { id: string; digit: string }): Promise<string> => {
  const error = await rejected(async () => confirmPointed(pad, choice, 1));
  return `${error.code}: ${error.message}`;
};

describe("confirmPointed", () => {
  it("moves the pointer to the wanted option and confirms it there", async () => {
    const yes = trustPad();
    await confirmPointed(yes, { id: ID, digit: "2" }, 1);
    expect(yes.keys).toEqual(["down", "enter on yes"]);
    const no = trustPad();
    await confirmPointed(no, { id: ID, digit: "1" }, 1);
    expect(no.keys).toEqual(["enter on no"]);
  });

  it("presses a lost key again, and does not confirm while the pointer still moves", async () => {
    const lost = trustPad({ lost: 2 });
    await confirmPointed(lost, { id: ID, digit: "2" }, 1);
    expect(lost.keys).toEqual(["down", "down", "down", "enter on yes"]);
    const late = trustPad({ late: true });
    await confirmPointed(late, { id: ID, digit: "2" }, 1);
    expect(late.keys.at(-1)).toBe("enter on yes");
  });

  it("confirms nothing in another dialog, in one that changes under the keys, or for a choice it does not have", async () => {
    const pads = { other: trustPad(), changed: trustPad({ becomes: TRUST.replace("kettle", "teapot") }), third: trustPad(), stuck: trustPad({ lost: 1000 }) };
    expect(await refusal(pads.other, { id: "0".repeat(64), digit: "2" })).toContain("conflict: the screen does not show the dialog the phone showed, so nothing was confirmed");
    expect(await refusal(pads.changed, { id: ID, digit: "2" })).toContain("the dialog on the screen changed, so nothing was confirmed");
    expect(await refusal(pads.third, { id: ID, digit: "3" })).toContain("nothing was confirmed");
    expect(await refusal(pads.stuck, { id: ID, digit: "2" })).toContain("the pointer of the dialog did not move, so nothing was confirmed");
    expect(Object.values(pads).flatMap((pad) => pad.keys).filter((key) => key.startsWith("enter"))).toEqual([]);
  });
});
