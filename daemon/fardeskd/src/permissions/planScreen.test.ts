// The plan dialog of Claude Code as a tmux pane showed it (test/fixtures/screens, captured from 2.1.333, plan text made up).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fixturePath } from "../../test/support/env.js";
import { PLAN_MARK_LENGTH, planChoicesShown, planDialogOptions, planMark, planOption } from "./dialogScreen.js";

const screen = (name: string): string => readFileSync(fixturePath("screens", `${name}.txt`), "utf8");
const PLAN = "1. Create `tea.txt` in the project folder with the Write tool.\n2. Set its content to `green` and check that the file holds it.\n";
const MARK = planMark(PLAN);

describe("planDialogOptions", () => {
  it.each([
    ["the open dialog", "plan-dialog", MARK, [["1", "Yes, and use auto mode", true], ["2", "Yes, manually approve edits", false], ["3", "Tell Claude what to change", false]]],
    ["option 3 selected by its key", "plan-dialog-change-selected", MARK, [["1", "Yes, and use auto mode", false], ["2", "Yes, manually approve edits", false], ["3", "Tell Claude what to change", true]]],
    ["the change typed into option 3", "plan-dialog-change-typed", MARK, [["1", "Yes, and use auto mode", false], ["2", "Yes, manually approve edits", false], ["3", "use black tea instead", true]]],
    ["the dialog of another plan", "plan-dialog", planMark("# Paint the fence"), null],
    ["no plan dialog: approved, the next permission asks", "plan-approved-write-asks", MARK, null],
    ["an empty mark never matches", "plan-dialog", "", null],
  ] as const)("%s", (_name, file, mark, expected) => {
    const options = planDialogOptions(screen(file), mark);
    expect(options?.map((option) => [option.digit, option.label, option.selected]) ?? null).toEqual(expected);
  });

  it("finds the question when a narrow terminal breaks it over two lines", () => {
    const narrow = screen("plan-dialog").replace("ready to execute. Would you like to proceed?", "ready to execute. Would you like to\n   proceed?");
    expect(planDialogOptions(narrow, MARK)?.map((option) => option.digit)).toEqual(["1", "2", "3"]);
  });

  it("is not the dialog while it is still drawing (no options yet), nor a plain permission dialog", () => {
    const drawing = screen("plan-dialog").split("\n").filter((line) => !/^\s*❯?\s*\d\.\s+(Yes|Tell)/.test(line)).join("\n");
    expect(planDialogOptions(drawing, MARK)).toBeNull();
    expect(planDialogOptions(" Bash command\n   ls\n Do you want to proceed?\n ❯ 1. Yes\n   2. No", MARK)).toBeNull();
  });

  it("knows the first option of a session that may bypass permissions (read on 2.1.354)", () => {
    const text = screen("plan-dialog").replace("Yes, and use auto mode", "Yes, and switch to BYPASS PERMISSIONS (no further prompts) for this session");
    expect(planChoicesShown(planDialogOptions(text, MARK) ?? [])).toEqual(["approve_bypass", "approve_manual", "revise"]);
  });

  it("names the choices by the dialog's own words, in its order, and only those it knows", () => {
    const options = planDialogOptions(screen("plan-dialog"), MARK) ?? [];
    expect(planChoicesShown(options)).toEqual(["approve_auto", "approve_manual", "revise"]);
    expect(planOption(options, "approve_manual")?.digit).toBe("2");
    expect(planOption(options, "approve_bypass")).toBeNull();
    const other = [{ digit: "1", label: "Yes, auto-accept edits", selected: true }, { digit: "2", label: "Yes, manually approve edits", selected: false }];
    expect(planChoicesShown(other)).toEqual(["approve_manual"]);
    expect(planChoicesShown([{ digit: "1", label: "toString", selected: true }])).toEqual([]);
  });
});

describe("planMark", () => {
  it.each([
    ["Markdown signs are not drawn", "# Make **green** `tea`\n\nmore", "Makegreentea"],
    ["a link counts with its words", "See [the guide](https://example.com/guide) first", "Seetheguidefirst"],
    ["the first line with text", "\n\n  \n1. Boil water", "1Boilwater"],
    ["no text at all", "  \n---\n", ""],
  ])("%s", (_name, plan, mark) => {
    expect(planMark(plan)).toBe(mark);
  });

  it("is cut to its length", () => {
    expect(planMark("a".repeat(PLAN_MARK_LENGTH + 5))).toHaveLength(PLAN_MARK_LENGTH);
  });
});
