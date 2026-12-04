// The lifeline of public/docs/VERSIONING.md: fetch this machine's release package and give it a new one. These never change their shape.
// Feature `signed-update` adds the signature route and two optional headers of the update (public/docs/RELEASE-SIGNING.md).
import { MASTER_ROUTE, requireMasterCaller } from "../auth/masterRoutes.js";
import type { MachineUpdateResult } from "../contract/schema.js";
import { FardeskError } from "../core/errors.js";
import type { Services } from "../service/types.js";
import { MACHINE_UPDATE_PATH, PACKAGE_SHA_HEADER, UPDATE_PACKAGE_PATH } from "../update/lifeline.js";
import { PACKAGE_SIGNATURE_HEADER, UPDATE_SIGNATURE_PATH, decodeSignatureHeader } from "../update/signedUpdate.js";
import { MAX_UPDATE_PACKAGE_BYTES } from "../update/updater.js";
import { readBoundedBody } from "./boundedBody.js";
import type { App, AppEnv } from "./context.js";
import type { Context } from "hono";

const SHA256_PATTERN = /^[0-9a-fA-F]{64}$/;

/** The update of both routes: the header checks, then the package goes to the updater (which verifies it before a byte is kept). */
async function startUpdate(c: Context<AppEnv>, services: Services, force: boolean): Promise<Response> {
  const sha256 = c.req.header(PACKAGE_SHA_HEADER) ?? "";
  if (!SHA256_PATTERN.test(sha256)) throw new FardeskError("invalid_request", "the X-Fardesk-Package-Sha256 header must hold the SHA-256 of the package (64 hex characters)");
  const request = { signature: decodeSignatureHeader(c.req.header(PACKAGE_SIGNATURE_HEADER)), force };
  await services.startUpdate(await readBoundedBody(c.req.raw, MAX_UPDATE_PACKAGE_BYTES), sha256, request);
  return c.json({ ok: true, state: "running" } satisfies MachineUpdateResult);
}

export function registerUpdateRoutes(app: App, services: Services): void {
  app.get(UPDATE_PACKAGE_PATH, (c) => c.body(services.updatePackage(), 200, { "content-type": "application/gzip" }));
  app.get(UPDATE_SIGNATURE_PATH, (c) => {
    const signature = services.updateSignature();
    if (signature === null) throw new FardeskError("not_found", "this machine's release package has no signature");
    return c.body(signature, 200, { "content-type": "application/json" });
  });
  app.post(MACHINE_UPDATE_PATH, async (c) => startUpdate(c, services, false));
  // Force installs a package that is not newer than the running version. Master-only: it stops a stolen device token
  // from rolling a machine back to an older, perhaps vulnerable, release (the hub keeps devices from it on members).
  app.post(MASTER_ROUTE.forceUpdate, async (c) => {
    requireMasterCaller(MASTER_ROUTE.forceUpdate, c.get("deviceId"), "force an update to an older or the same version");
    return startUpdate(c, services, true);
  });
}
