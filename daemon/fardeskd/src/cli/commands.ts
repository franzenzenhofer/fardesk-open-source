// serve and init.
import { literalBindAddress } from "../config/bind.js";
import { loadConfig, writeInitialConfig } from "../config/config.js";
import type { Config } from "../config/config.js";
import { daemonUrl } from "../pairing/index.js";
import { startHub } from "../hub/hub.js";
import { createTailnetPeers } from "../hub/tailnetPeers.js";
import { createLogger, stderrSink } from "../core/log.js";
import type { Logger } from "../core/log.js";
import { createStreamRouter } from "../hub/relay.js";
import { createApp } from "../server/app.js";
import { startServer } from "../server/listen.js";
import type { Closer } from "../service/core.js";
import { closeAfter, createServices } from "../service/services.js";
import type { Services } from "../service/types.js";
import { serveOnAddresses } from "./serveLoop.js";
import { EXIT_OK, EXIT_USAGE } from "./types.js";
import type { CommandContext } from "./types.js";

/** What `serve` runs on: the bind address from the config (null: the tailnet address), the services, and the closers that end them. */
type Serving = { config: Config; literal: string | null; services: Services; closers: Closer[]; log: Logger };

/** The listeners on every address, while the hub runs; the hub is closed before the services (it was added after them). */
async function serveAll(context: CommandContext, { config, literal, services, closers, log }: Serving): Promise<void> {
  const hub = startHub(config, services, createTailnetPeers({ commands: context.tailscaleCommands, run: context.run, log }));
  if (hub !== null) closers.push(() => { hub.close(); });
  const streamRouter = createStreamRouter(() => hub ?? services.standIn.wiring()?.hub ?? null);
  const wiring = hub === null ? null : { hub, config };
  await serveOnAddresses(context, literal, async (address) => {
    const listen = { address, port: config.bind.port, pingMs: config.intervals.pingMs, streamRouter };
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
