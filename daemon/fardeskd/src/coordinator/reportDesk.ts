// What report_bug needs of this daemon (feature "bug-reports", #219): the repository from the config, what the scrubber
// knows of this computer (its config, its chats, its paired devices, its peers, the system), the versions, the question
// gate in the Coordinator's own chat, and the GitHub command line as the poster and the (read-only) issue searcher.
import { FardeskError } from "../core/errors.js";
import type { Config } from "../config/config.js";
import { versionsOf } from "../failures/service.js";
import type { Broker, BrokerAnswer } from "../permissions/broker.js";
import { createGhPoster, createGhSearcher } from "../bugReport/gh.js";
import type { BugReportPoster } from "../bugReport/gh.js";
import type { BugReportSearcher } from "../bugReport/search.js";
import type { BugReportDesk, OwnerQuestion } from "../bugReport/flow.js";
import { hostFacts, knownValuesOf } from "../bugReport/known.js";
import type { HostFacts } from "../bugReport/known.js";
import type { KnownValues } from "../bugReport/scrub.js";
import { knownMachines } from "./local.js";
import type { LocalServices, Machine } from "./local.js";

/** What services.ts hands over; absent (a test backend), the tool cannot ask and says so. */
export type ReportWiring = {
  broker: Pick<Broker, "ask">;
  /** The names of the devices paired with this computer. */
  deviceNames(): string[];
  /** The GitHub command line by default; tests give a fake. */
  poster?: BugReportPoster;
  /** The GitHub command line's issue search by default (read only); tests give a fake. */
  searcher?: BugReportSearcher;
  host?: () => HostFacts;
};

export type ReportDeskConfig = Pick<Config, "name" | "peers" | "coordinator" | "claudeHomes" | "stateDir" | "hubAddress">;
type DeskParts = { config: ReportDeskConfig; services: Pick<LocalServices, "allSessions" | "machine">; machines: Machine[]; currentSession: () => string | null };

/** Asks the owner in the Coordinator's chat, like any question there: the phone shows it, a preview whole. */
export function askThroughBroker(broker: Pick<Broker, "ask">, sessionId: () => string | null, cwd: string): (question: OwnerQuestion) => Promise<BrokerAnswer> {
  return async (question) => {
    const id = sessionId();
    if (id === null) throw new FardeskError("conflict", "the Coordinator has no chat yet to ask the owner in");
    return broker.ask({ sessionId: id, toolName: "AskUserQuestion", toolInput: question, cwd, fallback: "none" }).answer;
  };
}

const cannotAsk = async (): Promise<BrokerAnswer> => Promise.reject(new FardeskError("unsupported", "this Coordinator cannot ask the owner about a bug report"));

export function createReportDesk(parts: DeskParts, wiring: ReportWiring | undefined): BugReportDesk {
  const { config, services, machines } = parts;
  return {
    repository: config.coordinator.bugReports.repository,
    known: async (): Promise<KnownValues> => {
      const peers = new Map((await knownMachines(machines)).map((machine) => [machine.name, machine.displayName]));
      return knownValuesOf({
        name: config.name,
        displayName: peers.get(config.name),
        peers: config.peers.map((peer) => ({ ...peer, displayName: peers.get(peer.name) })),
        hubAddress: config.hubAddress,
        claudeHomes: config.claudeHomes,
        devices: wiring?.deviceNames() ?? [],
        folders: services.allSessions().map((session) => session.cwd),
        stateDir: config.stateDir,
        host: (wiring?.host ?? hostFacts)(),
      });
    },
    versions: () => versionsOf(services.machine),
    ask: wiring === undefined ? cannotAsk : askThroughBroker(wiring.broker, parts.currentSession, config.stateDir),
    poster: wiring?.poster ?? createGhPoster(),
    searcher: wiring?.searcher ?? createGhSearcher(),
  };
}
