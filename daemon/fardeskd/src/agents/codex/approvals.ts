// What the Codex app-server asks (public/docs/CODEX-APP-SERVER.md) as a request of the core gate, and the gate's answer
// back in the server's words. The card shows what the terminal would: the whole command with its reason, the files with
// their diff, the questions with their options. Whatever does not come back as an allow is a decline: a request that
// timed out or was withdrawn never runs anything.
import { relative } from "node:path";
import { z } from "zod";
import type { AskInput, BrokerAnswer } from "../../permissions/broker.js";

/** The ask without the session (the turn knows it) and what to send back for each answer. */
export type CodexAsk = { input: Omit<AskInput, "sessionId">; reply(answer: BrokerAnswer): unknown };

export const COMMAND_APPROVAL = "item/commandExecution/requestApproval";
export const FILE_CHANGE_APPROVAL = "item/fileChange/requestApproval";
export const USER_INPUT = "item/tool/requestUserInput";

/** The `fileChange` items of a turn by id: their files and diffs, which the approval itself does not carry. */
export type FileChanges = ReadonlyMap<string, readonly FileChange[]>;

const fileChangeSchema = z.object({ path: z.string().min(1), kind: z.looseObject({ type: z.string(), move_path: z.string().nullish() }), diff: z.string() });
export type FileChange = z.infer<typeof fileChangeSchema>;
export const fileChangeItemSchema = z.looseObject({ type: z.literal("fileChange"), id: z.string(), changes: z.array(fileChangeSchema) });

const commandSchema = z.looseObject({ command: z.string().min(1), cwd: z.string().nullish(), reason: z.string().nullish(), availableDecisions: z.array(z.unknown()).nullish() });
const fileSchema = z.looseObject({ itemId: z.string(), reason: z.string().nullish() });
const questionSchema = z.looseObject({
  id: z.string().min(1),
  header: z.string(),
  question: z.string().min(1),
  options: z.array(z.looseObject({ label: z.string().min(1), description: z.string() })).nullish(),
});
const userInputSchema = z.looseObject({ questions: z.array(questionSchema).min(1) });

/** How many diff lines the card shows in all; the rest is counted. */
export const MAX_DIFF_LINES = 80;
const DECLINE = { decision: "decline" };

const allowed = (answer: BrokerAnswer): answer is Extract<BrokerAnswer, { state: "allowed" }> => answer.state === "allowed";

function commandAsk(params: z.infer<typeof commandSchema>, cwd: string): CodexAsk {
  const reason = params.reason?.trim() ?? "";
  const forSession = params.availableDecisions?.includes("acceptForSession") === true;
  return {
    input: { toolName: "Bash", toolInput: { command: params.command }, cwd: params.cwd ?? cwd, view: { title: "Allow command?", summary: reason === "" ? params.command : `${params.command}\n\n${reason}` } },
    reply: (answer) => (allowed(answer) ? { decision: answer.always && forSession ? "acceptForSession" : "accept" } : DECLINE),
  };
}

const shown = (path: string, cwd: string): string => (path.startsWith(`${cwd}/`) ? relative(cwd, path) : path);
const counted = (lines: readonly string[], mark: string): number => lines.filter((line) => line.startsWith(mark) && !line.startsWith(mark.repeat(3))).length;

function headingOf(change: FileChange, cwd: string, lines: readonly string[]): string {
  const path = shown(change.path, cwd);
  if (change.kind.type === "add") return `Add ${path} (+${lines.length})`;
  if (change.kind.type === "delete") return `Delete ${path}`;
  const moved = typeof change.kind.move_path === "string" ? ` to ${shown(change.kind.move_path, cwd)}` : "";
  return `Update ${path}${moved} (+${counted(lines, "+")} -${counted(lines, "-")})`;
}

/** Every file with what happens to it, then the diffs until `MAX_DIFF_LINES`. */
export function diffSummary(changes: readonly FileChange[], cwd: string): string {
  const parts = changes.map((change) => {
    const lines = change.diff.split("\n").filter((line, index, all) => line !== "" || index < all.length - 1);
    return { heading: headingOf(change, cwd, lines), lines: change.kind.type === "delete" ? [] : lines };
  });
  const all = parts.flatMap((part) => part.lines);
  const cut = all.length > MAX_DIFF_LINES ? [...all.slice(0, MAX_DIFF_LINES), `... ${all.length - MAX_DIFF_LINES} more lines`] : all;
  return [...parts.map((part) => part.heading), ...(cut.length === 0 ? [] : ["", ...cut])].join("\n");
}

function fileAsk(params: z.infer<typeof fileSchema>, changes: FileChanges, cwd: string): CodexAsk {
  const files = changes.get(params.itemId) ?? [];
  const reason = params.reason?.trim() ?? "";
  const summary = [files.length === 0 ? "Codex wants to change files." : diffSummary(files, cwd), ...(reason === "" ? [] : ["", reason])].join("\n");
  return {
    input: { toolName: "Edit", toolInput: { file_path: files[0]?.path ?? cwd }, cwd, view: { title: "Allow edit?", summary } },
    reply: (answer) => (allowed(answer) ? { decision: answer.always ? "acceptForSession" : "accept" } : DECLINE),
  };
}

function userInputAsk(params: z.infer<typeof userInputSchema>, cwd: string): CodexAsk {
  const questions = params.questions.map((question) => ({ question: question.question, header: question.header, multiSelect: false, options: question.options ?? [] }));
  return {
    input: { toolName: "AskUserQuestion", toolInput: { questions }, cwd },
    reply(answer): unknown {
      if (answer.state !== "answered") return { answers: {} };
      const texts = answer.answers ?? [answer.option];
      return { answers: Object.fromEntries(params.questions.flatMap((question, index) => (texts[index] === undefined ? [] : [[question.id, { answers: [texts[index]] }]]))) };
    },
  };
}

/** The ask for a server request: null for a method Fardesk does not answer; throws (zod) when its params are not the recorded shape. */
export function askFor(method: string, params: unknown, changes: FileChanges, cwd: string): CodexAsk | null {
  if (method === COMMAND_APPROVAL) return commandAsk(commandSchema.parse(params), cwd);
  if (method === FILE_CHANGE_APPROVAL) return fileAsk(fileSchema.parse(params), changes, cwd);
  if (method === USER_INPUT) return userInputAsk(userInputSchema.parse(params), cwd);
  return null;
}
