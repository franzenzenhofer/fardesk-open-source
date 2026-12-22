// The session store: one list over the sources of every agent (PLAN-AGENT-ADAPTERS). Each source knows its sessions as
// facts; the store adds the overlays the core owns (agent, label, mute, automatic colour, family), publishes what changed and
// answers lists, finds, feeds and details by routing to the source that owns the session.
import { AGENT_ADAPTERS } from "../agents/registry.js";
import type { AgentSource, SessionFacts, SessionSource, SourceEvents, SourceRecord } from "../agents/types.js";
import type { Activity, ActivityDetail, RecentFolders, SessionStatus, SessionSummary } from "../contract/schema.js";
import { FardeskError } from "../core/errors.js";
import { decorate } from "./decorate.js";
import { commonFolders, startFolders, tidyHere } from "./startFolders.js";
import type { PendingKind, StoreDeps } from "./storeDeps.js";

const STATUS_ORDER: Record<SessionStatus, number> = { waiting: 0, working: 1, idle: 2, ended: 3 };

export type { PendingKind, StoreDeps };

/** What the store knows about a session: its summary, the agent it belongs to, and the agent's own facts about it (null where it has none). */
export type SessionRecord = SourceRecord & { summary: SessionSummary; agent: string };

export type DetailLimits = { maxOutputLines: number; maxDiffLines: number };

export type SessionStore = {
  list(): SessionSummary[];
  find(sessionId: string): SessionRecord | undefined;
  get(sessionId: string): SessionRecord;
  /** The agent's own rows, not a copy: read them at once and never change them (a page copies only its rows, #465). */
  activities(sessionId: string): readonly Activity[];
  /** The raw rows the detail of a session is built from; empty for an agent without such rows. */
  lines(sessionId: string): readonly unknown[];
  /** The detail of one feed row; `not_found` for a session or row the agent has no detail for. */
  detail(sessionId: string, activityId: string, limits: DetailLimits): ActivityDetail;
  recentFolders(): RecentFolders;
  /** How many live sessions the last refresh could not read (a registry file that is not valid): they are missing from the list. */
  unreadable(): number;
  /** The facts of the session depend on something that changed: its source builds them again, then they are published. */
  recompute(sessionId: string): void;
  /** The source already has new facts for the session: publish them. */
  changed(sessionId: string): void;
  refresh(): void;
  /** What the timer tick does, run now: no full transcript scan. Errors are logged, never thrown. */
  poll(): void;
  /**
   * `listener` runs when a chat that had not ended left the list (its process went before it had a transcript, or it goes
   * on under another id): no session event can say that, so an open stream would show it for ever.
   */
  onVanished(listener: () => void): void;
  close(): void;
};

type Shown = { agent: string; source: SessionSource; summary: SessionSummary };

type Context = {
  deps: StoreDeps;
  /** Set once, right after the context exists: a source made by the default path reports back into it. */
  sources: readonly AgentSource[];
  shown: Map<string, Shown>;
  /** What clients were last told about each session, as JSON. */
  published: Map<string, string>;
  /** The session ids two sources list right now: each clash is logged once. */
  clashes: Set<string>;
  vanished: (() => void)[];
};

const byNewest = (a: SessionSummary, b: SessionSummary): number => Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
const byOrder = (a: SessionSummary, b: SessionSummary): number => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || byNewest(a, b);

function shownOf(ctx: Context, sessionId: string): Shown {
  const shown = ctx.shown.get(sessionId);
  if (shown === undefined) throw new FardeskError("not_found", `no session ${sessionId}`);
  return shown;
}

function recordOf({ agent, source, summary }: Shown): SessionRecord {
  return { transcriptPath: null, process: null, permissionMode: null, home: null, ...source.record?.(summary.id), summary, agent };
}

function recentFoldersOf(ctx: Context): RecentFolders {
  const sessions = [...ctx.shown.values()].map((shown) => shown.summary);
  const nowMs = (ctx.deps.now ?? Date.now)();
  const tidy = ctx.deps.tidyFolders === true ? tidyHere(nowMs) : null;
  return startFolders(sessions, { limit: ctx.deps.limits.maxFolders, common: ctx.deps.commonFolders?.() ?? commonFolders(), now: new Date(nowMs).toISOString(), tidy });
}

type Listed = { agent: string; source: SessionSource; facts: SessionFacts };

/** Every listed session once: when two sources list one id the first is shown (no action runs on it), and the clash is logged. */
function mergedFacts(ctx: Context): Map<string, Listed> {
  const merged = new Map<string, Listed>();
  const clashes = new Set<string>();
  for (const { agent, source } of ctx.sources) {
    for (const facts of source.list()) {
      const known = merged.get(facts.id);
      if (known === undefined) merged.set(facts.id, { agent, source, facts });
      else {
        clashes.add(facts.id);
        if (!ctx.clashes.has(facts.id)) ctx.deps.log.warn("session_id_collision", { sessionId: facts.id, kept: known.agent, ignored: agent });
      }
    }
  }
  ctx.clashes = clashes;
  return merged;
}

/** Every session that exists, read or not. */
const presentIds = (ctx: Context, merged: ReadonlyMap<string, Listed>): string[] => [...new Set([...merged.keys(), ...ctx.sources.flatMap(({ source }) => source.present?.() ?? [])])];

/** Every read session gets its family (sessions/familyStore.ts), then its automatic colour, oldest first (colour/autoColourStore.ts). */
function assignAutoColours(ctx: Context, merged: ReadonlyMap<string, Listed>): void {
  const present = presentIds(ctx, merged);
  ctx.deps.families?.assign([...merged.values()].map(({ facts }) => ({ id: facts.id, cwd: facts.cwd })), present);
  const { families } = ctx.deps;
  const read = [...merged.values()].map(({ facts }) => ({ id: facts.id, startedAtMs: Date.parse(facts.startedAt), userColor: ctx.deps.labelOf(facts.id).color, family: families?.familyOf(facts.id) ?? null }));
  ctx.deps.autoColors.assign(read, present, families);
}

/** Remembers `next` and tells the bus when it differs from what was published last. */
function publishIfChanged(ctx: Context, next: Shown): void {
  ctx.shown.set(next.summary.id, next);
  tellIfChanged(ctx, next.summary);
}

function tellIfChanged(ctx: Context, summary: SessionSummary): void {
  const json = JSON.stringify(summary);
  if (ctx.published.get(summary.id) === json) return;
  ctx.published.set(summary.id, json);
  ctx.deps.bus.publish({ type: "session", session: summary });
}

function summaryOf(ctx: Context, agent: string, facts: SessionFacts): SessionSummary {
  const { deps } = ctx;
  const family = deps.families?.familyOf(facts.id) ?? null;
  const dismissed = facts.attentionId !== undefined && deps.dismissals?.isDismissed(facts.id, facts.attentionId) === true;
  return decorate(facts, agent, { label: deps.labelOf(facts.id), muted: deps.isMuted(facts.id), autoColor: deps.autoColors.get(facts.id), family, dismissed });
}

// The new list is built aside and replaces the old one whole (#288): a throw half way (a state file that cannot be
// written, a summary that fails) leaves the list of before, never a half-filled one.
function publishAll(ctx: Context): void {
  const before = ctx.shown;
  const merged = mergedFacts(ctx);
  assignAutoColours(ctx, merged);
  const shown = new Map<string, Shown>();
  for (const { agent, source, facts } of merged.values()) shown.set(facts.id, { agent, source, summary: summaryOf(ctx, agent, facts) });
  ctx.shown = shown;
  for (const { summary } of shown.values()) tellIfChanged(ctx, summary);
  const present = new Set(presentIds(ctx, merged));
  // A dismissed wait that is over is forgotten (#260): the chat's next wait shows as normal. A chat that exists but
  // could not be read this time keeps its dismissal (DSC-16).
  ctx.deps.dismissals?.keepCurrent(new Map([...merged.values()].map(({ facts }) => [facts.id, facts.attentionId])), present);
  for (const id of ctx.published.keys()) if (!present.has(id)) ctx.published.delete(id);
  if ([...before.values()].some(({ summary }) => summary.status !== "ended" && !present.has(summary.id))) for (const tell of ctx.vanished) tell();
}

/** Runs `work`; a throw is logged under `at.msg` and added to `failures`, never thrown on. */
function collect(ctx: Context, failures: Error[], at: { msg: string; agent?: string }, work: () => void): void {
  try {
    work();
  } catch (error) {
    const { msg, ...fields } = at;
    ctx.deps.log.error(msg, { ...fields, error: String(error) });
    failures.push(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Refreshes every source; one that fails is logged and never keeps the others from being read. Publishing runs from
 * the poll timer, so its failures (a state file that cannot be written) are collected the same way (#288).
 * Returns the failures.
 */
function refreshSources(ctx: Context, full: boolean): Error[] {
  const failures: Error[] = [];
  for (const { agent, source } of ctx.sources) collect(ctx, failures, { msg: "session_refresh_failed", agent }, () => { source.refresh(full); });
  collect(ctx, failures, { msg: "session_publish_failed" }, () => { publishAll(ctx); });
  for (const { agent, source } of ctx.sources) collect(ctx, failures, { msg: "session_after_publish_failed", agent }, () => source.afterPublish?.());
  return failures;
}

/** An asked-for refresh follows an event (a session started or ended, an action ran): everything is looked at. */
function refreshNow(ctx: Context, full: boolean): void {
  const [first] = refreshSources(ctx, full);
  if (first !== undefined) throw first;
}

function republish(ctx: Context, sessionId: string, rebuild: boolean): void {
  const shown = ctx.shown.get(sessionId);
  if (shown === undefined) return;
  if (rebuild) shown.source.recompute?.(sessionId);
  const facts = shown.source.find(sessionId);
  if (facts !== undefined) publishIfChanged(ctx, { ...shown, summary: summaryOf(ctx, shown.agent, facts) });
}

function startPolling(ctx: Context): () => void {
  const { deps } = ctx;
  const unsubscribe = deps.bus.subscribe((event) => {
    if (event.type !== "activity" || (event.activity.kind !== "permission" && event.activity.kind !== "question" && event.activity.kind !== "dialog")) return;
    republish(ctx, event.sessionId, true);
  });
  const timer = setInterval(() => { pollOnce(ctx); }, deps.registryPollMs);
  timer.unref();
  return (): void => {
    clearInterval(timer);
    unsubscribe();
  };
}

// One timer tick, also callable on demand ("something just changed": a Stop hook, a delivered message): reads the
// registries and the known transcripts, no full scan.
function pollOnce(ctx: Context): void {
  refreshSources(ctx, false);
}

/** The sources every agent adapter lists on this machine, for a store that is not handed its own (tests, a bare store). */
function defaultSources(deps: StoreDeps, events: SourceEvents): AgentSource[] {
  return AGENT_ADAPTERS.flatMap((adapter) => {
    const source = adapter.createSource(deps, events);
    return source === null ? [] : [{ agent: adapter.descriptor.id, source }];
  });
}

function storeOf(ctx: Context, stopPolling: () => void): SessionStore {
  const sourceOf = (sessionId: string): SessionSource => shownOf(ctx, sessionId).source;
  return {
    list: (): SessionSummary[] => [...ctx.shown.values()].map((shown) => shown.summary).sort(byOrder),
    find: (sessionId): SessionRecord | undefined => {
      const shown = ctx.shown.get(sessionId);
      return shown === undefined ? undefined : recordOf(shown);
    },
    get: (sessionId): SessionRecord => recordOf(shownOf(ctx, sessionId)),
    activities: (sessionId): readonly Activity[] => sourceOf(sessionId).activities(sessionId),
    lines: (sessionId): readonly unknown[] => sourceOf(sessionId).lines?.(sessionId) ?? [],
    detail(sessionId, activityId, limits): ActivityDetail {
      const source = sourceOf(sessionId);
      if (source.detail === undefined) throw new FardeskError("not_found", `No activity ${activityId}`);
      return source.detail(sessionId, activityId, limits);
    },
    recentFolders: (): RecentFolders => recentFoldersOf(ctx),
    unreadable: (): number => ctx.sources.reduce((total, { source }) => total + source.unreadable(), 0),
    recompute: (sessionId): void => { republish(ctx, sessionId, true); },
    changed: (sessionId): void => { republish(ctx, sessionId, false); },
    refresh: (): void => { refreshNow(ctx, true); },
    poll: (): void => { pollOnce(ctx); },
    onVanished: (listener): void => { ctx.vanished.push(listener); },
    close(): void {
      stopPolling();
      for (const { source } of ctx.sources) source.close();
    },
  };
}

/** `sources`: what the agents of this machine list; absent, the store lists what every known agent adapter finds in `deps`. */
export function createSessionStore(deps: StoreDeps, sources?: readonly AgentSource[]): SessionStore {
  const ctx: Context = { deps, sources: [], shown: new Map(), published: new Map(), clashes: new Set(), vanished: [] };
  ctx.sources = sources ?? defaultSources(deps, { changed: (sessionId) => { republish(ctx, sessionId, false); } });
  refreshNow(ctx, false);
  return storeOf(ctx, startPolling(ctx));
}
