// The coding agents on the wire: an agent is an id plus what it can do; nothing here names a concrete agent.
import { z } from "zod";

/** Which coding agent runs the session: its id, as in the descriptor of its adapter. Any non-empty string: a client shows an agent it does not know as a plain chat. */
export const agentSchema = z.string().min(1);
/** What one coding agent can do, as the kebab-case names of src/agents/types.ts. Any non-empty string: an app ignores a name it does not know. */
export const capabilitySchema = z.string().min(1);

/** One coding agent this machine can show (feature "agent-capabilities"): everything an app needs to present it without code of its own. */
export const agentInfoSchema = z.object({
  id: agentSchema,
  displayName: z.string().min(1),
  /** The most this agent can do on this machine. */
  capabilities: z.array(capabilitySchema),
  version: z.string().nullable(),
  /** The names of its homes (accounts) on this machine. */
  homes: z.array(z.string().min(1)),
  /** The command that continues a session in a terminal; "{id}" stands for the session id. */
  resumeCommand: z.string().min(1).optional(),
  /** An SF Symbol name for an agent the app has no picture for. */
  symbol: z.string().min(1).optional(),
  /** Why this agent's program cannot be started on this machine now, in plain words ("Claude Code was not found on this
   * computer"); its capabilities then leave out everything that starts the program, "start" first. Absent: nothing is
   * missing. Added in major 4: optional, an older app ignores it and still offers no start without "start". */
  unavailable: z.string().min(1).optional(),
});

export type Agent = z.infer<typeof agentSchema>;
export type AgentInfo = z.infer<typeof agentInfoSchema>;
