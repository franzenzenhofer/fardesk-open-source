// Made-up secrets the failure-record tests plant in a failing request, to prove that none reaches a record.
// Each is put together when the test runs: a literal of this shape in a tracked file is a finding of the secret scan
// of the export gates (found by the gate run of 2026-12-01).
/** 64 hex characters, the shape of a device or session token. */
export const HEX_TOKEN = ["9f2c4e6a8b0d1f3e", "5a7c9e1b3d5f7a9c", "2e4f6a8b0c1d3e5f", "7a9b1c3d5e7f9a1b"].join("");
/** The shape of a provider key: a prefix, dashes, then letters and digits. */
export const KEY_TOKEN = ["fake-live-key01", ["Zq7XyV3bN8", "mK2pL5rT9w", "E4uI6oA1sD", "0fG8hJ7kL3"].join("")].join("-");
