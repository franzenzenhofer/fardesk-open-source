// devices, revoke and rotate-token: through the running daemon when there is one, else straight on the files.
import { join } from "node:path";
import { createDeviceRegistry, MASTER_DEVICE_ID, REGISTRY_FILE } from "../auth/deviceRegistry.js";
import type { DeviceRegistry } from "../auth/deviceRegistry.js";
import { newMasterToken } from "../auth/masterToken.js";
import { loadConfig, updateConfigFile } from "../config/config.js";
import { authDeviceListSchema, okResultSchema, revokeResultSchema } from "../contract/schema.js";
import type { AuthDevice } from "../contract/schema.js";
import { FardeskError } from "../core/errors.js";
import { callDaemon } from "./daemonClient.js";
import { EXIT_OK, EXIT_USAGE } from "./types.js";
import type { CommandContext } from "./types.js";

const COLUMNS = ["NAME", "ID", "CREATED", "LAST SEEN", "LAST IP", "PAIRED BY", "STATE"];
const EMPTY = "-";

function openRegistry(context: CommandContext): DeviceRegistry {
  const { stateDir } = loadConfig(context.configPath);
  return createDeviceRegistry({ path: join(stateDir, REGISTRY_FILE), now: context.now });
}

const cell = (value: string | null): string => value ?? EMPTY;

/** Who opened the window a device paired through: `master`, the opening device's name (its id once it left the list), or "-" when unknown. */
const pairedByCell = (device: AuthDevice, devices: AuthDevice[]): string => {
  if (device.pairedBy === undefined || device.pairedBy === MASTER_DEVICE_ID) return device.pairedBy ?? EMPTY;
  return devices.find((candidate) => candidate.id === device.pairedBy)?.name ?? device.pairedBy;
};

/** How many of the revoked devices went because a revoked device had paired them (SEC-04); nothing when none did. */
const chainNote = (chained: number): string => (chained === 0 ? "" : `, ${chained} of them paired through a revoked device`);

export function formatDeviceTable(devices: AuthDevice[]): string[] {
  const rows = devices.map((device) => [
    device.name,
    device.id,
    device.createdAt,
    cell(device.lastSeenAt),
    cell(device.lastIp),
    pairedByCell(device, devices),
    device.revoked ? "revoked" : "active",
  ]);
  const widths = COLUMNS.map((title, index) => Math.max(title.length, ...rows.map((row) => (row[index] as string).length)));
  const line = (values: string[]): string => values.map((value, index) => value.padEnd(widths[index] as number)).join("  ").trimEnd();
  return [line(COLUMNS), ...rows.map(line)];
}

export async function runDevices(context: CommandContext): Promise<number> {
  const answer = await callDaemon(context, { method: "GET", path: "/v1/auth/devices" }, authDeviceListSchema);
  const devices = answer.kind === "offline" ? openRegistry(context).list(null) : answer.value.devices;
  if (answer.kind === "offline") context.io.stdout(`${answer.reason}: reading the registry file`);
  for (const line of formatDeviceTable(devices)) context.io.stdout(line);
  return EXIT_OK;
}

/** Files are edited only when the daemon is really not running: if its address was not found it may still hold the old state in memory and overwrite the edit (L16). */
function requireNotRunning(answer: { reason: string; notRunning: boolean }): void {
  if (answer.notRunning) return;
  throw new FardeskError("machine_offline", `${answer.reason}; nothing was changed because the daemon may still be running, fix the address problem or stop the daemon first`);
}

export async function runRevoke(context: CommandContext): Promise<number> {
  if (context.all === (context.target !== null)) {
    context.io.stderr("revoke needs exactly one of <device> or --all");
    return EXIT_USAGE;
  }
  const device = context.target;
  const answer = await callDaemon(context, { method: "POST", path: "/v1/auth/revoke", body: { device } }, revokeResultSchema);
  if (answer.kind === "answered") {
    context.io.stdout(`revoked ${answer.value.revoked} device(s)${chainNote(answer.value.chained ?? 0)}; open streams closed and wipe pushes sent`);
    return EXIT_OK;
  }
  requireNotRunning(answer);
  const { revoked, chained } = openRegistry(context).revoke(device, null);
  context.io.stdout(`${answer.reason}: revoked ${revoked.length} device(s)${chainNote(chained.length)} in the registry file (no wipe push sent)`);
  return EXIT_OK;
}

/** Replaces the master token; device tokens (phones) stay valid, hubs that hold the old token must be given the new one. */
export async function runRotateToken(context: CommandContext): Promise<number> {
  const config = loadConfig(context.configPath);
  const answer = await callDaemon(context, { method: "POST", path: "/v1/auth/rotate-token" }, okResultSchema);
  if (answer.kind === "offline") {
    requireNotRunning(answer);
    updateConfigFile(context.configPath, { token: newMasterToken() });
    context.io.stdout(`${answer.reason}: wrote a new master token to ${context.configPath}; the next fardeskd start uses it`);
  } else {
    context.io.stdout(`master token replaced in ${context.configPath}; the running daemon uses it already`);
  }
  context.io.stdout("the old master token is dead; logged-in devices (phones) keep working");
  context.io.stdout(`hub links to renew: every hub that lists "${config.name}" in coordinator.peerTokens holds the old token; copy the new one from ${context.configPath} (key token) to that hub`);
  return EXIT_OK;
}
