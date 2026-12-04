// Public surface of the transcript module: the ONE place that understands transcript lines.
export { buildDetail, createDetailBuilder } from "./detail.js";
export type { DetailBuilder, DetailOptions } from "./detail.js";
export { finishedToolCalls } from "./finished.js";
export { isSettled, startsTurn } from "./settled.js";
export type { FinishedToolCall } from "./finished.js";
export { createParseStats, parseLine } from "./lineSchema.js";
export type { ParseStats, TranscriptLine } from "./lineTypes.js";
export { mapActivities } from "./mapper.js";
export type { MapOptions } from "./mapper.js";
export { pageActivities } from "../../../feed/page.js";
export type { PageOptions } from "../../../feed/page.js";
export { summarise } from "./summary.js";
export type { TranscriptSummary } from "./summary.js";
export { createTailer } from "./tailer.js";
export type { Tailer, TailerDeps } from "./tailer.js";
