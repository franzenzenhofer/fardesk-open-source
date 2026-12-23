// What one computer hands another of the Coordinator's chat: rows of the diary and the memory. The hub hands its stand-ins
// every new row; a stand-in hands back what was said on it while the hub was away.
import { z } from "zod";
import { diaryRowSchema } from "./diary.js";
import type { Diary, DiaryRow } from "./diary.js";
import { memorySchema } from "./memory.js";
import type { Memory } from "./memory.js";

export const chatPartSchema = z.object({ rows: z.array(diaryRowSchema), memory: memorySchema });
export type ChatPart = z.infer<typeof chatPartSchema>;

/** `rows`: what was said on this computer. `known`: the last row it got from elsewhere, so what comes after that is news to it. `busy`: an answer is still on its way here, ask again. */
export const chatReportSchema = chatPartSchema.extend({ known: z.string().min(1).nullable(), busy: z.boolean() });
export type ChatReport = z.infer<typeof chatReportSchema>;
/** What the other computers say at a start; `isAll`: none is missing that may still be answering the last message. */
export type Elsewhere = { reports: readonly ChatReport[]; isAll: boolean };
export const NOTHING_ELSEWHERE: Elsewhere = { reports: [], isAll: true };

/** Writes the part into this computer's copy: the rows and the lines of the memory it lacks. Gives the new rows. */
export function takePart({ diary, memory }: { diary: Diary; memory: Memory }, part: ChatPart): DiaryRow[] {
  memory.adopt(part.memory);
  return diary.add(part.rows);
}
