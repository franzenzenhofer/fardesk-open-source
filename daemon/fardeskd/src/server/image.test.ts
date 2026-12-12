import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TEST_TOKEN, addEndedSession, startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { readImageFile } from "../coordinator/imageFile.js";
import { errorResponseSchema, imageResultSchema } from "../contract/schema.js";
import { MAX_IMAGE_BYTES, checkImage, imageHash } from "../service/imageStore.js";

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("jpeg picture bytes")]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("png picture bytes")]);
let daemon: TestDaemon;

beforeEach(async () => {
  daemon = await startTestDaemon();
});

afterEach(async () => {
  await daemon.close();
});

const imageDir = (): string => join(daemon.config.stateDir, "session-images");
const upload = async (id: string, type: string, body: Uint8Array): Promise<Response> =>
  daemon.fetch(`/v1/sessions/${id}/image`, { method: "POST", headers: { authorization: `Bearer ${TEST_TOKEN}`, "content-type": type }, body });
const download = async (id: string): Promise<Response> => daemon.fetch(`/v1/sessions/${id}/image`, { headers: { authorization: `Bearer ${TEST_TOKEN}` } });
const labelImage = (id: string): string | null | undefined => daemon.services.sessions().find((session) => session.id === id)?.label.image;
/** The label as the daemon stored it: the list keeps its last computed state when a write fails half way. */
const storedLabelImage = (id: string): string | null | undefined =>
  (JSON.parse(readFileSync(join(daemon.config.stateDir, "labels.json"), "utf8")) as { labels: Record<string, { image: string | null }> }).labels[id]?.image;

const seed = (): Promise<string> => addEndedSession(daemon);

describe("chat image routes", () => {
  it("stores a JPEG, shows its hash in the label and serves the same bytes with caching headers", async () => {
    const id = await seed();
    const response = await upload(id, "image/jpeg", JPEG);
    expect(response.status).toBe(200);
    const result = imageResultSchema.parse(await response.json());
    expect(result.image).toBe(imageHash(JPEG));
    expect(labelImage(id)).toBe(result.image);
    const served = await download(id);
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/jpeg");
    expect(served.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    expect(Buffer.from(await served.arrayBuffer())).toEqual(JPEG);
  });

  it("replaces a JPEG with a PNG and removes the old file", async () => {
    const id = await seed();
    await upload(id, "image/jpeg", JPEG);
    expect(readdirSync(imageDir())).toEqual([`${id}.jpg`]);
    expect((await upload(id, "image/png", PNG)).status).toBe(200);
    expect(readdirSync(imageDir())).toEqual([`${id}.png`]);
    expect(labelImage(id)).toBe(imageHash(PNG));
    const served = await download(id);
    expect(served.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await served.arrayBuffer())).toEqual(PNG);
  });

  it("refuses wrong bytes, a wrong type, an empty body and an upload over 2 MB, and keeps the old image", async () => {
    const id = await seed();
    await upload(id, "image/jpeg", JPEG);
    const refused = [
      await upload(id, "image/png", JPEG),
      await upload(id, "image/gif", JPEG),
      await upload(id, "image/jpeg", Buffer.alloc(0)),
      await upload(id, "image/jpeg", Buffer.concat([JPEG, Buffer.alloc(MAX_IMAGE_BYTES)])),
    ];
    for (const response of refused) {
      expect(response.status).toBe(400);
      expect(errorResponseSchema.parse(await response.json()).error.code).toBe("invalid_request");
    }
    expect(labelImage(id)).toBe(imageHash(JPEG));
  });

  it("clears the image: label null, file gone, GET answers 404", async () => {
    const id = await seed();
    await upload(id, "image/png", PNG);
    expect((await daemon.call("POST", `/v1/sessions/${id}/image/clear`)).json).toEqual({ ok: true });
    expect(labelImage(id)).toBeNull();
    expect(existsSync(join(imageDir(), `${id}.png`))).toBe(false);
    const missing = await download(id);
    expect(missing.status).toBe(404);
    expect(errorResponseSchema.parse(await missing.json()).error.code).toBe("not_found");
  });

  it("keeps the old hash and the old bytes when the image folder refuses the write (#318)", async () => {
    const id = await seed();
    await upload(id, "image/jpeg", JPEG);
    chmodSync(imageDir(), 0o500);
    try {
      expect((await upload(id, "image/png", PNG)).status).toBe(500);
      expect(storedLabelImage(id)).toBe(imageHash(JPEG));
      const served = await download(id);
      expect(served.status).toBe(200);
      expect(Buffer.from(await served.arrayBuffer())).toEqual(JPEG);
    } finally {
      chmodSync(imageDir(), 0o700);
    }
    expect(readdirSync(imageDir())).toEqual([`${id}.jpg`]);
  });

  it("keeps the old picture when the new file cannot take its place (#318)", async () => {
    const id = await seed();
    await upload(id, "image/jpeg", JPEG);
    // A folder where the new file must go: the write fails only after the old picture would have been removed.
    mkdirSync(join(imageDir(), `${id}.png`));
    expect((await upload(id, "image/png", PNG)).status).toBe(500);
    expect(storedLabelImage(id)).toBe(imageHash(JPEG));
    expect(Buffer.from(await (await download(id)).arrayBuffer())).toEqual(JPEG);
    expect(readdirSync(imageDir()).toSorted()).toEqual([`${id}.jpg`, `${id}.png`]);
  });

  it("refuses an automatic picture over the user's before any file changes (#318)", async () => {
    const id = await seed();
    await upload(id, "image/jpeg", JPEG);
    const refused = await daemon.fetch(`/v1/sessions/${id}/image?by=auto`, { method: "POST", headers: { authorization: `Bearer ${TEST_TOKEN}`, "content-type": "image/png" }, body: PNG });
    expect(refused.status).toBe(409);
    expect(readdirSync(imageDir())).toEqual([`${id}.jpg`]);
    expect(Buffer.from(await (await download(id)).arrayBuffer())).toEqual(JPEG);
  });

  it("drops the photo and its file when the owner asks for an emoji pair instead (#319)", async () => {
    const id = await seed();
    await upload(id, "image/png", PNG);
    const pair = { main: "🐘", companion: "👖" };
    expect((await daemon.call("POST", `/v1/sessions/${id}/label`, { emoji: pair, by: "auto-on-request" })).status).toBe(200);
    const label = daemon.services.sessions().find((session) => session.id === id)?.label;
    expect(label).toMatchObject({ image: null, emoji: pair });
    expect(label?.imageSource).toBeUndefined();
    expect(readdirSync(imageDir())).toEqual([]);
  });

  it("words the picture limit as 2 MB in the upload error and in the Coordinator's file check (#320)", () => {
    const tooBig = Buffer.concat([JPEG, Buffer.alloc(MAX_IMAGE_BYTES)]);
    expect(() => checkImage("image/jpeg", tooBig)).toThrow("the image is larger than 2 MB: scale it down first");
    const file = join(daemon.config.stateDir, "too-big.jpg");
    writeFileSync(file, tooBig);
    expect(() => readImageFile(file)).toThrow("the image is 2.1 MB, the limit is 2 MB");
  });

  it("answers 404 for an unknown session and keeps the image when the name changes", async () => {
    const id = await seed();
    expect((await upload("nope", "image/png", PNG)).status).toBe(404);
    await upload(id, "image/png", PNG);
    await daemon.call("POST", `/v1/sessions/${id}/label`, { name: "Named" });
    expect(labelImage(id)).toBe(imageHash(PNG));
  });
});
