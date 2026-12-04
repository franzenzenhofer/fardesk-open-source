// Feature `signed-update` (public/docs/RELEASE-SIGNING.md): the route that serves a machine's package signature and the
// optional signature header of POST /v1/machine/update. The lifeline (lifeline.ts) keeps its shape: an older daemon
// ignores the header, an older caller simply does not send it. A forced update (a package that is not newer) has its own
// master-only route, so the hub keeps a device from it on a member like from every other master-only route.
export const UPDATE_SIGNATURE_PATH = "/v1/update/signature";
/** The signature document of the posted package, base64 of its JSON text (an HTTP header holds no line break). */
export const PACKAGE_SIGNATURE_HEADER = "x-fardesk-package-signature";

export const encodeSignatureHeader = (text: string): string => Buffer.from(text, "utf8").toString("base64");

/** The signature text of the header; null when the header is missing or empty. */
export function decodeSignatureHeader(value: string | undefined): string | null {
  if (value === undefined || value.trim() === "") return null;
  return Buffer.from(value.trim(), "base64").toString("utf8");
}
