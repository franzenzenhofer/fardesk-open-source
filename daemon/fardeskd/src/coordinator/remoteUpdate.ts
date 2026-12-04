// The update calls of a peer daemon: its facts, its release package (down) and a new release package (up).
import { machineUpdateResultSchema } from "../contract/schema.js";
import type { Peer } from "../contract/schema.js";
import { PEER_JSON_BYTES, readPeerBytes, readPeerJson, readPeerText } from "../core/boundedRead.js";
import { FardeskError } from "../core/errors.js";
import { MAX_UPDATE_PACKAGE_BYTES } from "../update/updater.js";
import { MACHINE_UPDATE_PATH, PACKAGE_SHA_HEADER, UPDATE_PACKAGE_PATH } from "../update/lifeline.js";
import { MAX_SIGNATURE_BYTES } from "../update/signature.js";
import { PACKAGE_SIGNATURE_HEADER, UPDATE_SIGNATURE_PATH, encodeSignatureHeader } from "../update/signedUpdate.js";
import { PACKAGE_TRANSFER_TIMEOUT_MS, fetchPeer, machineFactsSchema, request } from "./remote.js";
import type { MachineEndpoint } from "./types.js";

type PackageInit = { method: "GET" | "POST"; headers?: Record<string, string>; body?: Buffer };

async function packageCall(peer: Peer, token: string, path: string, init: PackageInit): Promise<Response> {
  return fetchPeer(peer, path, { ...init, headers: { authorization: `Bearer ${token}`, ...init.headers } }, PACKAGE_TRANSFER_TIMEOUT_MS);
}

/** The peer's signature document; null on 404 (it has none, or it is older than `signed-update` and knows no such route). */
async function signatureOf(peer: Peer, token: string): Promise<string | null> {
  try {
    return await readPeerText(await packageCall(peer, token, UPDATE_SIGNATURE_PATH, { method: "GET" }), MAX_SIGNATURE_BYTES, `peer ${peer.name}`);
  } catch (error) {
    if (error instanceof FardeskError && error.code === "not_found") return null;
    throw error;
  }
}

export function updateCalls(peer: Peer, token: string): Pick<MachineEndpoint, "machine" | "updatePackage" | "updateSignature" | "startUpdate"> {
  return {
    // A newer peer may add fields or enum values to its machine facts: only the facts read here are checked.
    machine: async () => request(peer, token, { method: "GET", path: "/v1/machine" }, machineFactsSchema),
    updatePackage: async () => readPeerBytes(await packageCall(peer, token, UPDATE_PACKAGE_PATH, { method: "GET" }), MAX_UPDATE_PACKAGE_BYTES, `peer ${peer.name}`),
    updateSignature: async () => signatureOf(peer, token),
    // The signature goes in an optional header: an older peer ignores it and installs as before.
    async startUpdate(bytes, sha256, signature = null): Promise<void> {
      const signed = signature === null ? {} : { [PACKAGE_SIGNATURE_HEADER]: encodeSignatureHeader(signature) };
      const headers = { "content-type": "application/gzip", [PACKAGE_SHA_HEADER]: sha256, ...signed };
      const response = await packageCall(peer, token, MACHINE_UPDATE_PATH, { method: "POST", headers, body: Buffer.from(bytes) });
      machineUpdateResultSchema.parse(await readPeerJson(response, PEER_JSON_BYTES, `peer ${peer.name}`));
    },
  };
}
