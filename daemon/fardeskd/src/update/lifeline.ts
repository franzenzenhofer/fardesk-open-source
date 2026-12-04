// The update lifeline of public/docs/VERSIONING.md: the two routes and the header that never change shape. Defined once,
// read by the daemon's routes, by the hub's forwarding tables and by the fleet client.
export const UPDATE_PACKAGE_PATH = "/v1/update/package";
export const MACHINE_UPDATE_PATH = "/v1/machine/update";
export const PACKAGE_SHA_HEADER = "x-fardesk-package-sha256";
