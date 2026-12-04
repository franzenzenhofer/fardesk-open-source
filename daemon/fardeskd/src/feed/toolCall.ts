/** A tool call of a chat whose result has arrived: a request the phone was asked for that same call is moot. */
export type FinishedToolCall = { id: string; tool: string; input: Record<string, unknown>; startedAt: string };
