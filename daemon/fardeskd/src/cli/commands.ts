// serve, init and status.
import { literalBindAddress } from "../config/bind.js";
import { createTailscaleProbe, describeState } from "../config/tailscale.js";
import { loadConfig, writeInitialConfig } from "../config/config.js";
import type { Config } from "../config/config.js";
import { daemonUrl } from "../pairing/index.js";
import { startHub } from "../hub/hub.js";
import { createTailnetPeers } from "../hub/tailnetPeers.js";
import { errorMessage } from "../core/errors.js";
import { createLogger, stderrSink } from "../core/log.js";
import type { Logger } from "../core/log.js";
import { MS_PER_SECOND } from "../core/time.js";
import { createStreamRouter } from "../hub/relay.js";
import { createApp } from "../server/app.js";
import { startServer } from "../server/listen.js";
import type { Closer } from "../service/core.js";
import { closeAfter, createServices } from "../service/services.js";
import type { Services } from "../service/types.js";
import { AGENT_ADAPTERS } from "../agents/registry.js";
import { trustedKeysOf } from "../update/publisherKey.js";
import { signingLine } from "../update/signingState.js";
import { requestDaemon } from "./daemonClient.js";
import { serveOnAddresses } from "./serveLoop.js";
import { EXIT_FAILURE, EXIT_OK, EXIT_USAGE } from "./types.js";
import type { CommandContext } from "./types.js";

/** `fardeskd status` asks once and briefly: it reports, it does not wait for a restart like the other commands. */
const STATUS_TIMEOUT_MS = 2 * MS_PER_SECOND;

/** What `serve` runs on: the bind address from the config (null: the tailnet address), the services, and the closers that end them. */
type Serving = { config: Config; literal: string | null; services: Services; closers: Closer[]; log: Logger };

/** The listeners on every address, while the hub runs; the hub is closed before the services (it was added after them). */
async function serveAll(context: CommandContext, { config, literal, services, closers, log }: Serving): Promise<void> {
  const hub = startHub(config, services, createTailnetPeers({ commands: context.tailscaleCommands, run: context.run, log }));
  if (hub !== null) closers.push(() => { hub.close(); });
  const streamRouter = hub === null ? {} : { streamRouter: createStreamRouter(hub) };
  const wiring = hub === null ? null : { hub, config };
  await serveOnAddresses(context, literal, async (address) => {
    const listen = { address, port: config.bind.port, pingMs: config.intervals.pingMs, ...streamRouter };
    const running = await startServer(createApp(services, undefined, wiring), listen, services.bus, services);
    context.io.stdout(`fardeskd listening on ${daemonUrl(config, running.address)}`);
    return running;
  });
}

export async function runServe(context: CommandContext): Promise<number> {
  const config = loadConfig(context.configPath);
  const literal = literalBindAddress(config);
  const services = await createServices(config, { createOwned: context.deps.createOwned, run: context.run, configPath: context.configPath });
  const log = createLogger(stderrSink, context.now);
  const serving: Serving = { config, literal, services, closers: [async (): Promise<void> => services.close()], log };
  await closeAfter(serving.closers, async () => serveAll(context, serving), log);
  return EXIT_OK;
}

export function runInit(context: CommandContext): number {
  if (context.name === null) {
    context.io.stderr("init needs --name <machine name>");
    return EXIT_USAGE;
  }
  writeInitialConfig(context.configPath, context.name);
  context.io.stdout(`wrote ${context.configPath} (machine name ${context.name})`);
  context.io.stdout("run `fardeskd install-hooks` and `fardeskd pair` next");
  return EXIT_OK;
}

/** The daemon's state line, and whether it answered OK. */
async function daemonAnswer(url: string, token: string): Promise<{ line: string; ok: boolean }> {
  try {
    const response = await requestDaemon(url, token, { method: "GET", path: "/v1/machine" }, STATUS_TIMEOUT_MS);
    return { line: response.ok ? "answers GET /v1/machine" : `answered HTTP ${response.status}`, ok: response.ok };
  } catch (error) {
    return { line: `does not answer (${errorMessage(error)})`, ok: false };
  }
}

/** The address to ask, or null when Tailscale has none (its state is printed as one plain line). */
async function statusAddress(context: CommandContext, config: Config): Promise<string | null> {
  const literal = literalBindAddress(config);
  if (literal !== null) return literal;
  const state = await createTailscaleProbe(context.tailscaleCommands, context.run, () => undefined)();
  context.io.stdout(describeState(state));
  return state.kind === "running" ? state.address : null;
}

/** Prints the address and the daemon's answer; true only when the daemon answered OK. */
async function reportDaemon(context: CommandContext, config: Config): Promise<boolean> {
  try {
    const address = await statusAddress(context, config);
    if (address === null) return false;
    const url = daemonUrl(config, address);
    context.io.stdout(`bind address: ${url}`);
    const answer = await daemonAnswer(url, config.token);
    context.io.stdout(`daemon: ${answer.line}`);
    return answer.ok;
  } catch (error) {
    context.io.stdout(`bind address: not resolved (${errorMessage(error)})`);
    return false;
  }
}

/** Exits 1 when the daemon did not answer OK (no address, refused, HTTP error), so `fardeskd status && ...` means up. */
export async function runStatus(context: CommandContext): Promise<number> {
  const { io } = context;
  const config = loadConfig(context.configPath);
  io.stdout(`config: ${context.configPath}`);
  io.stdout(signingLine(trustedKeysOf(config.update.trustedKeys, context.deps.publisherKeys)));
  const answered = await reportDaemon(context, config);
  for (const adapter of AGENT_ADAPTERS) await adapter.cli?.status?.(context, config);
  return answered ? EXIT_OK : EXIT_FAILURE;
}
