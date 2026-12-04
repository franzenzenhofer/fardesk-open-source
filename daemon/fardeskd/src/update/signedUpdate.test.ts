// Feature `signed-update` on one receiving daemon: the signature is checked before a byte is unpacked, while at least
// one key is trusted; with no trusted key the update works exactly as before. A real daemon, a real installer script.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { installDirWith, makeRelease, makeTestPublisher, scriptInstaller } from "../../test/support/release.js";
import type { Release, ScriptInstaller } from "../../test/support/release.js";
import { TEST_TOKEN, startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { pairAs } from "../../test/support/auth.js";
import { FEATURES } from "../contract/features.js";
import { errorResponseSchema, machineSchema } from "../contract/schema.js";
import { updatePaths } from "./paths.js";
import { encodeSignatureHeader } from "./signedUpdate.js";

const publisher = makeTestPublisher();
let daemon: TestDaemon | null = null;

afterEach(async () => {
  await daemon?.close();
  daemon = null;
});

type Receiver = { target: TestDaemon; script: ScriptInstaller };

/** A receiving daemon; `trust` = the key lines of its config's update.trustedKeys. */
async function receiver(trust: string[], version = "4.2.0"): Promise<Receiver> {
  const script = scriptInstaller(0, "installing");
  const target = await startTestDaemon({ update: { trustedKeys: trust } }, { version, update: { installDir: installDirWith(null), installer: script.installer } });
  daemon = target;
  return { target, script };
}

type Post = { signature?: string; force?: boolean; token?: string };

async function postUpdate(target: TestDaemon, release: Release, post: Post = {}): Promise<Response> {
  const headers: Record<string, string> = { authorization: `Bearer ${post.token ?? TEST_TOKEN}`, "content-type": "application/gzip", "x-fardesk-package-sha256": release.sha256 };
  if (post.signature !== undefined) headers["x-fardesk-package-signature"] = encodeSignatureHeader(post.signature);
  return target.fetch(post.force === true ? "/v1/machine/update/force" : "/v1/machine/update", { method: "POST", headers, body: release.bytes });
}

async function refusal(response: Response): Promise<{ status: number; code: string; message: string }> {
  const { error } = errorResponseSchema.parse(await response.json());
  return { status: response.status, code: error.code, message: error.message };
}

const stateOf = async (target: TestDaemon): Promise<string> => machineSchema.parse((await target.call("GET", "/v1/machine")).json).update.state;

/** The refused package never reached the disk: nothing staged, nothing unpacked, no update running. */
async function expectNothingStaged(target: TestDaemon): Promise<void> {
  const paths = updatePaths(target.config.stateDir);
  expect(existsSync(paths.stagedPackage)).toBe(false);
  expect(existsSync(paths.unpackedDir)).toBe(false);
  expect(await stateOf(target)).toBe("idle");
}

describe("a daemon that trusts no key", () => {
  it("installs an unsigned package exactly as before", async () => {
    const { target, script } = await receiver([]);
    expect((await postUpdate(target, makeRelease("9.9.9"))).status).toBe(200);
    expect((await script.ran()).packageVersion).toBe("9.9.9");
  });

  it("installs a package with a signature it cannot check, and keeps the signature only when it belongs to the package", async () => {
    const { target, script } = await receiver([]);
    const release = makeRelease("9.9.9");
    const signature = makeTestPublisher().sign(release);
    expect((await postUpdate(target, release, { signature })).status).toBe(200);
    const { packageDir } = await script.ran();
    expect(readFileSync(join(packageDir, "release-signature.json"), "utf8")).toBe(signature);
  });
});

describe("a daemon that trusts a key", () => {
  it("installs a package signed with it, and keeps the signature beside the package for the next machine", async () => {
    const { target, script } = await receiver([publisher.publicLine]);
    const release = makeRelease("9.9.9");
    const signature = publisher.sign(release);
    expect((await postUpdate(target, release, { signature })).status).toBe(200);
    const { packageDir, packageVersion } = await script.ran();
    expect(packageVersion).toBe("9.9.9");
    expect(readFileSync(join(packageDir, "release-signature.json"), "utf8")).toBe(signature);
  });

  it("refuses an unsigned package with 403 and a sentence the app can show, before a byte is written", async () => {
    const { target } = await receiver([publisher.publicLine]);
    expect(await refusal(await postUpdate(target, makeRelease("9.9.9")))).toEqual({
      status: 403,
      code: "forbidden",
      message: "this machine installs only signed release packages, and this package came without a signature: update it from a machine that has the signed release",
    });
    await expectNothingStaged(target);
  });

  it("refuses a package signed with a key it does not trust", async () => {
    const { target } = await receiver([publisher.publicLine]);
    const release = makeRelease("9.9.9");
    const answer = await refusal(await postUpdate(target, release, { signature: makeTestPublisher().sign(release) }));
    expect(answer).toMatchObject({ status: 403, code: "forbidden" });
    expect(answer.message).toMatch(/^the package is signed with key [0-9a-f]{16}, which this machine does not trust$/);
    await expectNothingStaged(target);
  });

  it("refuses the signature of one package sent with another, and a signature header that is no signature", async () => {
    const { target } = await receiver([publisher.publicLine]);
    const release = makeRelease("9.9.9");
    const other = publisher.sign(makeRelease("9.9.9", "#!/bin/sh\necho other\n"));
    expect((await refusal(await postUpdate(target, release, { signature: other }))).message).toBe("the signature belongs to another package: its SHA-256 differs from the package that was sent");
    expect((await refusal(await postUpdate(target, release, { signature: "not a signature" }))).message).toBe("the signature of the package is not a readable fardesk-release-v1 signature");
    await expectNothingStaged(target);
  });

  it("refuses a package whose signature is for another version than the package says it is, and runs no installer", async () => {
    const { target } = await receiver([publisher.publicLine]);
    const release = makeRelease("9.9.9");
    expect(await refusal(await postUpdate(target, release, { signature: publisher.sign(release, "9.9.8") }))).toEqual({
      status: 403,
      code: "forbidden",
      message: "the package is version 9.9.9, but its signature is for version 9.9.8",
    });
    expect(await stateOf(target)).toBe("idle");
  });

  it("refuses an older signed package unless this machine's own master token forces it; a paired device cannot force", async () => {
    const { target, script } = await receiver([publisher.publicLine], "9.9.9");
    const older = makeRelease("4.2.0");
    const signature = publisher.sign(older);
    const refused = await refusal(await postUpdate(target, older, { signature }));
    expect(refused).toMatchObject({ status: 400, code: "invalid_request" });
    expect(refused.message).toContain("the package is version 4.2.0, which is not newer than the running version 9.9.9");
    const phone = await pairAs(target, "Phone");
    expect(await refusal(await postUpdate(target, older, { signature, force: true, token: phone.token }))).toEqual({
      status: 401,
      code: "unauthorized",
      message: "only the master token can force an update to an older or the same version",
    });
    expect((await postUpdate(target, older, { signature, force: true })).status).toBe(200);
    expect((await script.ran()).packageVersion).toBe("4.2.0");
  });

  it("is not talked out of the check by force: a forced package still needs a trusted signature", async () => {
    const { target } = await receiver([publisher.publicLine], "9.9.9");
    expect((await refusal(await postUpdate(target, makeRelease("4.2.0"), { force: true }))).code).toBe("forbidden");
    await expectNothingStaged(target);
  });
});

describe("GET /v1/update/signature", () => {
  it("serves the signature of the installed package, and the feature is listed", async () => {
    const release = makeRelease("4.2.0");
    const signature = publisher.sign(release);
    daemon = await startTestDaemon({}, { update: { installDir: installDirWith(release, signature) } });
    const response = await daemon.fetch("/v1/update/signature", { headers: { authorization: `Bearer ${TEST_TOKEN}` } });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(await response.text()).toBe(signature);
    expect(FEATURES).toContain("signed-update");
    expect((await daemon.fetch("/v1/update/signature")).status).toBe(401);
  });

  it("answers 404 when the install has no signature, or only one left over from another package", async () => {
    const stale = publisher.sign(makeRelease("4.1.0"));
    for (const installDir of [installDirWith(makeRelease("4.2.0")), installDirWith(makeRelease("4.2.0"), stale), installDirWith(null, stale)]) {
      const target = await startTestDaemon({}, { update: { installDir } });
      const missing = await target.fetch("/v1/update/signature", { headers: { authorization: `Bearer ${TEST_TOKEN}` } });
      await target.close();
      expect(await refusal(missing)).toMatchObject({ status: 404, code: "not_found", message: "this machine's release package has no signature" });
    }
  });
});

describe("update.trustedKeys in the config", () => {
  it("must hold only key lines: a malformed one stops the start instead of being skipped", async () => {
    await expect(startTestDaemon({ update: { trustedKeys: [publisher.publicLine, "ed25519:abc"] } })).rejects.toThrow("update.trustedKeys entry 2 is not a key line");
  });
});
