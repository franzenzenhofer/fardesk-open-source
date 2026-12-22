import { describe, expect, it } from "vitest";
import { INPUT_MAX_CHARS, editText, fieldsText } from "./inputText.js";

describe("the text of an edit card", () => {
  it("shows the whole content of a new file", () => {
    expect(editText("/w/notes.md", { file_path: "/w/notes.md", content: "one\ntwo\n" })).toBe("/w/notes.md\n\none\ntwo\n");
  });

  it("shows the lines an edit takes out and puts in", () => {
    expect(editText("/w/a.ts", { old_string: "a\nb\nc", new_string: "a\nB\nc" })).toBe("/w/a.ts\n\n  a\n- b\n+ B\n  c");
  });

  it("says when every occurrence changes, and shows each of several edits", () => {
    expect(editText("/w/a.ts", { old_string: "x", new_string: "y", replace_all: true })).toBe("/w/a.ts\n\nEvery occurrence:\n- x\n+ y");
    expect(editText("/w/a.ts", { edits: [{ old_string: "x", new_string: "y" }, { old_string: "p", new_string: "q" }] })).toBe("/w/a.ts\n\n- x\n+ y\n\n- p\n+ q");
  });

  it("shows a notebook cell, and only the path when nothing else is known", () => {
    expect(editText("/w/n.ipynb", { new_source: "print(1)" })).toBe("/w/n.ipynb\n\nprint(1)");
    expect(editText("/w/a.ts", { file_path: "/w/a.ts" })).toBe("/w/a.ts");
  });

  it("says how much is left out of a huge file", () => {
    const text = editText("/w/a", { content: "x".repeat(INPUT_MAX_CHARS) });
    expect(text.endsWith("\n... 6 more characters, see the terminal")).toBe(true);
  });
});

describe("the fields of another tool", () => {
  it("shows every field whole, a text as it is and the rest as JSON", () => {
    const body = "line\n".repeat(100);
    expect(fieldsText({ to: "team@example.com", body, cc: ["a"], urgent: true })).toBe(`to: team@example.com\nbody: ${body}\ncc: ["a"]\nurgent: true`);
  });

  it("shows an input without fields as JSON, and nothing for none", () => {
    expect(fieldsText(undefined)).toBe("");
    expect(fieldsText({})).toBe("");
    expect(fieldsText(["a", 1])).toBe('["a",1]');
    expect(fieldsText(null)).toBe("null");
  });
});
