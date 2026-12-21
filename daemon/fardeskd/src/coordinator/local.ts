// This machine as a coordinator endpoint (Services), and the table of all machines (this one plus the peers).
import type { Config } from "../config/config.js";
import { FardeskError } from "../core/errors.js";
import { describeMachine, resolveMachineName } from "../service/machineNames.js";
import type { KnownMachine } from "../service/machineNames.js";
import type { Services } from "../service/types.js";
import { createRemoteEndpoint } from "./remoteEndpoint.js";
import type { MachineEndpoint } from "./types.js";

export type LocalServices = Pick<
  Services,
  | "sessions"
  | "allSessions"
  | "activity"
  | "message"
  | "newSession"
  | "stop"
  | "searchFolders"
  | "notifyPhone"
  | "decide"
  | "answer"
  | "answerDialog"
  | "resume"
  | "clear"
  | "compact"
  | "takeover"
  | "kill"
  | "setSessionImage"
  | "clearSessionImage"
  | "label"
  | "hide"
  | "machine"
  | "renameMachine"
  | "updatePackage"
  | "updateSignature"
  | "verifyUpdatePackage"
  | "startUpdate"
  | "failure"
  | "noteFailureIssue"
>;
export type BackendConfig = Pick<Config, "name" | "peers" | "coordinator" | "claudeHomes" | "stateDir" | "hubAddress">;
export type Machine = { name: string; endpoint: MachineEndpoint | null };

/** Name, picture, pin and place in the list of a session of this machine. */
function labelEndpoint(services: LocalServices): Pick<MachineEndpoint, "setImage" | "clearImage" | "label" | "hide"> {
  return {
    setImage: async (sessionId, { image, by }) => Promise.resolve(services.setSessionImage(sessionId, { mediaType: image.mediaType, bytes: image.bytes, by })),
    clearImage: async (sessionId, by): Promise<void> => {
      services.clearSessionImage(sessionId, by);
      return Promise.resolve();
    },
    label: async (sessionId, request): Promise<void> => {
      services.label(sessionId, request);
      return Promise.resolve();
    },
    hide: async (sessionId): Promise<void> => {
      services.hide(sessionId, true);
      return Promise.resolve();
    },
  };
}

/** The failure records of this machine: one read, and the note of the issue it was reported in. */
function failureEndpoint(services: LocalServices): Pick<MachineEndpoint, "failure" | "noteFailureIssue"> {
  return {
    failure: async (failureId) => Promise.resolve(services.failure(failureId)),
    async noteFailureIssue(failureId, issue): Promise<void> {
      services.noteFailureIssue(failureId, issue);
      return Promise.resolve();
    },
  };
}

export function createLocalEndpoint(services: LocalServices): MachineEndpoint {
  return {
    sessions: () => Promise.resolve(services.sessions()),
    allSessions: () => Promise.resolve(services.allSessions()),
    activity: (sessionId, limit) => Promise.resolve(services.activity(sessionId, { limit })),
    message: async (sessionId, text): Promise<void> => {
      await services.message(sessionId, text);
    },
    spawn: async (request) => (await services.newSession(request)).sessionId,
    stop: async (sessionId) => services.stop(sessionId),
    folders: (query, limit) => Promise.resolve(services.searchFolders(query, limit)),
    decide: async (sessionId, requestId, decision, message) => services.decide(sessionId, requestId, decision, message),
    answer: async (sessionId, requestId, option) => services.answer(sessionId, requestId, option),
    answerDialog: async (sessionId, requestId, answer) => services.answerDialog(sessionId, requestId, answer),
    resume: async (sessionId) => (await services.resume(sessionId)).sessionId,
    clear: async (sessionId) => (await services.clear(sessionId)).sessionId,
    compact: async (sessionId) => (await services.compact(sessionId)).sessionId,
    takeover: async (sessionId) => (await services.takeover(sessionId)).sessionId,
    kill: async (sessionId) => services.kill(sessionId, false),
    machine: () => Promise.resolve(services.machine()),
    renameMachine: async (name) => Promise.resolve(services.renameMachine(name)),
    updatePackage: () => Promise.resolve(services.updatePackage()),
    updateSignature: () => Promise.resolve(services.updateSignature()),
    startUpdate: async (bytes, sha256, signature = null) => services.startUpdate(bytes, sha256, { signature, force: false }),
    ...failureEndpoint(services),
    ...labelEndpoint(services),
  };
}

export function machinesOf(config: BackendConfig, services: LocalServices): Machine[] {
  const local: Machine = { name: config.name, endpoint: createLocalEndpoint(services) };
  const peers = config.peers.map((peer): Machine => {
    const token = config.coordinator.peerTokens[peer.name];
    return { name: peer.name, endpoint: token === undefined ? null : createRemoteEndpoint(peer, token) };
  });
  return [local, ...peers];
}

/**
 * Every machine with the display name it has now. The display name is read from the machine itself (this daemon, or a
 * peer over HTTP); a peer that cannot be asked counts as having none, and a name that matches nothing is refused with
 * the list of what is known.
 */
export async function knownMachines(machines: Machine[]): Promise<KnownMachine[]> {
  return Promise.all(
    machines.map(async (machine): Promise<KnownMachine> => {
      if (machine.endpoint === null) return { name: machine.name };
      const facts = await machine.endpoint.machine().catch(() => null);
      const agents = (facts?.agents ?? []).map((agent) => ({ id: agent.id, name: agent.displayName, can: [...agent.capabilities] }));
      return facts?.displayName === undefined ? { name: machine.name, agents } : { name: machine.name, displayName: facts.displayName, agents };
    }),
  );
}

/** The configured name of the machine `wanted` means: its configured name, its display name, or the "<display name> (<configured name>)" the answers use. */
export function resolveKnown(known: KnownMachine[], wanted: string): string {
  const labelled = known.find((machine) => describeMachine(machine) === wanted.trim());
  const found = labelled?.name ?? resolveMachineName(wanted, known);
  if (found === null) throw new FardeskError("not_found", `unknown machine ${wanted}; known machines: ${known.map(describeMachine).join(", ")}`);
  return found;
}

/** Like resolveKnown; a configured name is taken as it is, without asking any machine for its display name. */
export async function resolveMachine(machines: Machine[], wanted: string): Promise<string> {
  return machines.some((machine) => machine.name === wanted) ? wanted : resolveKnown(await knownMachines(machines), wanted);
}

export function requireEndpoint(machines: Machine[], name: string): MachineEndpoint {
  const machine = machines.find((candidate) => candidate.name === name);
  if (machine === undefined) {
    throw new FardeskError("not_found", `unknown machine ${name}; known machines: ${machines.map((candidate) => candidate.name).join(", ")}`);
  }
  if (machine.endpoint === null) {
    throw new FardeskError("unsupported", `machine ${name} is not linked: add a token for it to coordinator.peerTokens in the config`);
  }
  return machine.endpoint;
}
