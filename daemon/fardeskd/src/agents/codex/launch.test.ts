// The lines Fardesk adds to Codex chats stay bounded over months of daemon uptime (#391).
import { describe, expect, it } from "vitest";
import { createNotices, MAX_NOTICE_CHATS, MAX_NOTICES_PER_CHAT } from "./launch.js";

const textsOf = (rows: readonly { kind: string }[]): string[] => rows.map((row) => ("text" in row && typeof row.text === "string" ? row.text : ""));

describe("createNotices", () => {
  it("keeps the newest lines of a chat", () => {
    const notices = createNotices();
    for (let index = 0; index <= MAX_NOTICES_PER_CHAT; index += 1) notices.add("c1", `line ${index}`);
    const texts = textsOf(notices.of("c1"));
    expect(texts).toHaveLength(MAX_NOTICES_PER_CHAT);
    expect(texts[0]).toBe("line 1");
    expect(texts.at(-1)).toBe(`line ${MAX_NOTICES_PER_CHAT}`);
  });

  it("forgets the chat that got its last line longest ago once too many chats have lines", () => {
    const notices = createNotices();
    for (let index = 0; index < MAX_NOTICE_CHATS; index += 1) notices.add(`chat-${index}`, "a line");
    notices.add("chat-0", "a newer line");
    notices.add("one more", "a line");
    expect(notices.of("chat-1")).toEqual([]);
    expect(textsOf(notices.of("chat-0"))).toEqual(["a line", "a newer line"]);
    expect(textsOf(notices.of("one more"))).toEqual(["a line"]);
  });
});
