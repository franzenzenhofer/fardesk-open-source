import { afterEach, describe, expect, it } from "vitest";
import { addIdleSession } from "../../test/support/hubRig.js";
import { startPushRig } from "../../test/support/pushRig.js";
import type { PushRig } from "../../test/support/pushRig.js";
import type { NotificationType } from "../contract/schema.js";
import { createNoteLimiter, NOTES_PER_HOUR } from "../push/note.js";
import { ACTING_DEVICE_HEADER } from "./context.js";

let rig: PushRig | null = null;

afterEach(async () => {
  await rig?.close();
  rig = null;
});

async function start(content: "full" | "generic" = "full", wanted: NotificationType[] = ["done"]): Promise<PushRig & { chat: string }> {
  rig = await startPushRig({ content });
  const chat = await addIdleSession(rig.daemon);
  rig.daemon.services.registerDevice({ apnsToken: "aa".repeat(32), environment: "sandbox", name: "Phone", notifications: wanted });
  return { ...rig, chat };
}

const note = (sessionId: string): Record<string, string> => ({ sessionId, title: "Build finished", body: "All tests are green." });

describe("POST /v1/notify", () => {
  it("sends the note to the phones, opening the chat, and refuses a second one within a minute", async () => {
    const { daemon: running, server: apns, chat } = await start();
    const sent = await running.call("POST", "/v1/notify", note(chat));
    expect(sent).toMatchObject({ status: 200, json: { devices: 1, textShown: true } });
    const push = JSON.parse(apns.requests[0]?.body ?? "{}") as { aps: { alert: unknown }; sessionId: string };
    expect(push).toMatchObject({ sessionId: chat, aps: { alert: { title: "Build finished", body: "All tests are green." } } });
    const again = await running.call("POST", "/v1/notify", note(chat));
    expect(again.status).toBe(429);
    expect(JSON.stringify(again.json)).toContain("less than a minute ago");
    expect(apns.requests).toHaveLength(1);
  });

  it("says that the words are hidden when this computer pushes without content", async () => {
    const { daemon: running, server: apns, chat } = await start("generic");
    expect((await running.call("POST", "/v1/notify", note(chat))).json).toEqual({ devices: 1, textShown: false });
    expect(apns.requests[0]?.body).not.toContain("All tests are green");
  });

  it("refuses a muted chat, paused notifications, a chat the phone does not show, and too long a text, and sends nothing", async () => {
    const { daemon: running, server: apns, chat } = await start();
    expect((await running.call("POST", "/v1/notify", note("no-such-chat"))).status).toBe(404);
    expect((await running.call("POST", "/v1/notify", { ...note(chat), body: "x".repeat(241) })).status).toBe(400);
    running.services.mute(chat, true);
    expect(JSON.stringify((await running.call("POST", "/v1/notify", note(chat))).json)).toContain("this chat is muted");
    running.services.mute(chat, false);
    running.services.pauseNotifications(10);
    expect(JSON.stringify((await running.call("POST", "/v1/notify", note(chat))).json)).toContain("notifications are paused until");
    expect(apns.requests).toHaveLength(0);
  });

  it("lets one of many notes at the same moment through", async () => {
    const { daemon: running, server: apns, chat } = await start();
    const answers = await Promise.all(Array.from({ length: 20 }, async () => running.call("POST", "/v1/notify", note(chat))));
    expect(answers.filter(({ status }) => status === 200)).toHaveLength(1);
    expect(answers.filter(({ status }) => status === 429)).toHaveLength(19);
    expect(apns.requests).toHaveLength(1);
  });

  it("goes to no phone that switched off finished chats, and says so", async () => {
    const { daemon: running, server: apns, chat } = await start("full", ["permission"]);
    const refused = await running.call("POST", "/v1/notify", note(chat));
    expect(refused.status).toBe(409);
    expect(JSON.stringify(refused.json)).toContain("notifications for finished chats are off on it");
    expect(apns.requests).toHaveLength(0);
  });

  it("refuses a phone whose request an older hub forwards with the master token", async () => {
    const { daemon: running, server: apns, chat } = await start();
    const response = await fetch(`${running.url}/v1/notify`, {
      method: "POST",
      headers: { authorization: `Bearer ${running.config.token}`, "content-type": "application/json", [ACTING_DEVICE_HEADER]: "phone-1" },
      body: JSON.stringify(note(chat)),
    });
    expect(response.status).toBe(401);
    expect(apns.requests).toHaveLength(0);
  });
});

describe("createNoteLimiter", () => {
  it("allows one note a minute for a chat and a fixed number an hour for the computer", () => {
    let now = 0;
    const limiter = createNoteLimiter(() => now);
    for (let index = 0; index < NOTES_PER_HOUR; index += 1) {
      limiter.take(`chat-${index}`);
      now += 1_000;
    }
    expect(() => { limiter.take("one-more"); }).toThrow(`this computer sent ${NOTES_PER_HOUR} notes in the last hour`);
    now = 60 * 60_000;
    expect(() => { limiter.take("one-more"); }).not.toThrow();
    now += 59_000;
    expect(() => { limiter.take("one-more"); }).toThrow("the next note can go out in 1 s");
    now += 1_000;
    expect(() => { limiter.take("one-more"); }).not.toThrow();
  });
});
