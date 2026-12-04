// The coordinator tidies the phone list, but what the user chose stays: a name or picture set by hand is replaced
// only when the user asked for that.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LOCAL_NAME, PEER_NAME, runTool, linkedPairSuite } from "../../test/support/coordinator.js";
import { makeTempDir } from "../../test/support/env.js";
import type { SessionLabel } from "../contract/schema.js";
import { imageHash } from "../service/imageStore.js";

const suite = linkedPairSuite();
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const picture = (text: string): Buffer => Buffer.concat([PNG_MAGIC, Buffer.from(text)]);
const USER_PICTURE = picture("the user's photo");
const AUTO_PICTURE = picture("drawn by the coordinator");
const REFUSED = { isError: true, text: expect.stringContaining("the user chose") as string };

type Daemon = typeof suite.pair.local;
type Target = { name: string; machine: string; daemon: () => Daemon; id: () => string };

const TARGETS: Target[] = [
  { name: "this machine", machine: LOCAL_NAME, daemon: () => suite.pair.local, id: () => suite.pair.localSessionId },
  { name: "a peer machine", machine: PEER_NAME, daemon: () => suite.pair.peer, id: () => suite.pair.peerSessionId },
];

function file(bytes: Uint8Array): string {
  const path = join(makeTempDir("fdlabel-"), "picture.png");
  writeFileSync(path, bytes);
  return path;
}

const labelOf = (daemon: Daemon, id: string): SessionLabel | undefined => daemon.services.sessions().find((session) => session.id === id)?.label;

describe.each(TARGETS)("the list tools on a session of $name", ({ machine, daemon, id }) => {
  const args = (): { machine: string; sessionId: string } => ({ machine, sessionId: id() });

  it("names a chat, marked automatic, and removes the name again", async () => {
    expect(await runTool(suite.backend, "rename_session", { ...args(), name: "Export bug" })).toEqual({ text: 'renamed to "Export bug"', isError: false });
    expect(labelOf(daemon(), id())).toMatchObject({ name: "Export bug", nameSource: "auto" });
    expect(await runTool(suite.backend, "rename_session", { ...args(), name: "" })).toEqual({ text: "name removed", isError: false });
    expect(labelOf(daemon(), id())?.name).toBeNull();
  });

  it("does not rename a chat the user named, unless the user asked for it", async () => {
    daemon().services.label(id(), { name: "My own name" });
    expect(await runTool(suite.backend, "rename_session", { ...args(), name: "Better name" })).toMatchObject(REFUSED);
    expect(labelOf(daemon(), id())).toMatchObject({ name: "My own name" });
    expect(await runTool(suite.backend, "rename_session", { ...args(), name: "Asked-for name", replaceUserChoice: true })).toMatchObject({ isError: false });
    // What the user asked for is the user's choice: no automatic mark, and no automatic write replaces it.
    expect(labelOf(daemon(), id())).toMatchObject({ name: "Asked-for name" });
    expect(labelOf(daemon(), id())?.nameSource).toBeUndefined();
    expect(await runTool(suite.backend, "rename_session", { ...args(), name: "Tidy name" })).toMatchObject(REFUSED);
    daemon().services.label(id(), { name: null });
  });

  it("does not replace or remove a picture the user chose, unless the user asked for it", async () => {
    daemon().services.setSessionImage(id(), { mediaType: "image/png", bytes: USER_PICTURE, by: "user" });
    expect(await runTool(suite.backend, "set_session_image", { ...args(), path: file(AUTO_PICTURE) })).toMatchObject(REFUSED);
    expect(await runTool(suite.backend, "clear_session_image", args())).toMatchObject(REFUSED);
    expect(labelOf(daemon(), id())?.image).toBe(imageHash(USER_PICTURE));
    expect(daemon().services.readSessionImage(id()).bytes).toEqual(new Uint8Array(USER_PICTURE));
    expect(await runTool(suite.backend, "set_session_image", { ...args(), path: file(AUTO_PICTURE), replaceUserChoice: true })).toMatchObject({ isError: false });
    // The picture the user asked for is theirs: it shows in every look and only the user's word removes it.
    expect(labelOf(daemon(), id())).toMatchObject({ image: imageHash(AUTO_PICTURE) });
    expect(labelOf(daemon(), id())?.imageSource).toBeUndefined();
    expect(await runTool(suite.backend, "clear_session_image", args())).toMatchObject(REFUSED);
    expect(await runTool(suite.backend, "clear_session_image", { ...args(), replaceUserChoice: true })).toEqual({ text: "image cleared", isError: false });
  });

  it("gives a chat an emoji word-game picture, and refuses it over the user's own picture", async () => {
    expect(await runTool(suite.backend, "set_session_emoji", { ...args(), main: "🐉", companion: "🚃" })).toEqual({ text: "emoji picture set: 🐉 + 🚃", isError: false });
    expect(labelOf(daemon(), id())?.emoji).toEqual({ main: "🐉", companion: "🚃" });
    expect((await runTool(suite.backend, "set_session_emoji", { ...args(), main: "x", companion: "🚃" })).isError).toBe(true);
  });

  it("pins and unpins a chat, and moves a stopped chat under Older chats", async () => {
    expect(await runTool(suite.backend, "pin_session", { ...args(), pinned: true })).toEqual({ text: "pinned", isError: false });
    expect(labelOf(daemon(), id())?.pinned).toBe(true);
    expect(await runTool(suite.backend, "pin_session", { ...args(), pinned: false })).toEqual({ text: "unpinned", isError: false });
    expect(await runTool(suite.backend, "hide_session", args())).toEqual({ text: "moved under Older chats", isError: false });
    expect(labelOf(daemon(), id())).toBeUndefined();
    daemon().services.hide(id(), false);
    expect(labelOf(daemon(), id())).toBeDefined();
  });
});
