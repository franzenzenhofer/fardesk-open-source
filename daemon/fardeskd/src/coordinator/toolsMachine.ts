// The coordinator tool that renames a machine: only its display name changes, the configured name stays its identity.
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { MAX_DISPLAY_NAME_LENGTH } from "../contract/machineName.js";
import { answer, machine } from "./toolKit.js";
import type { ToolFactory } from "./toolKit.js";

export const renameMachine: ToolFactory = (backend) =>
  tool(
    "rename_machine",
    `Give a machine a new display name: the name the owner sees in the app and you use in answers. Its configured (technical) name stays and keeps working everywhere, so a machine is always reachable by both names. No two machines may share a name (configured or display, any case): a clash is refused. An empty name goes back to the configured name. Max ${MAX_DISPLAY_NAME_LENGTH} characters.`,
    { machine, name: z.string().max(MAX_DISPLAY_NAME_LENGTH).describe("The new display name; an empty text clears it") },
    async (args) =>
      answer(async () => {
        const target = await backend.renameMachine(args.machine, args.name.trim() === "" ? null : args.name);
        return args.name.trim() === "" ? `${target} shows under its configured name again` : `${target} is now called "${args.name.trim()}" (configured name ${target})`;
      }),
  );
