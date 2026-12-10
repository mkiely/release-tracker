// Share a connected team's plan as a self-contained link.
//
// A team's *configuration* (which external system + routing config) plus its
// app-owned *local metadata* (calendar events, per-sprint days off, engineer
// counts, member overrides) is the only thing worth sharing — work items, streams
// and the roster are owned by the external system and arrive on the recipient's
// first sync. So the share payload deliberately excludes them: the recipient loads
// a thin team, then clicks Sync to pull the live data against their own backend.
//
// A team's calendar keeps going, so only what is still ahead travels: sprints that
// haven't ended (days off on a finished sprint change nothing) and events from the
// current sprint on. Without that, the link would grow with every sprint.
//
// The payload is JSON → deflate → URL-safe string (see lib/urlCodec), carried in a
// `#share=` fragment. The fragment is deliberate: this payload carries the team's
// *connector configuration*, and a query param is sent in the HTTP request line, so
// it would land in the access log of every server and proxy between the two people
// sharing the link. The fragment never leaves the recipient's browser.
//
// Sprints keep their `externalId` so days off reattach by id on the recipient's
// first sync (applySync matches sprints by externalId; daysOff is app-owned and
// survives). Events keep theirs for the same reason.

import type { EventImportance, MemberOverride, Plan, ReleaseConnector, Team } from '../types';
import { todayISO } from './dates';
import { MAX_URL_LENGTH, decodeJson, encodeJson } from './urlCodec';

/** Fragment key carrying an encoded share payload. */
export const SHARE_PARAM = 'share';

/** Schema version for the share payload, so a future shape change can be detected.
 *  v2 adds `members` (non-contributing overrides). v3 adds `muted` on each carried
 *  work stream. v4 is a team's: it adds the team's `externalId` and carries only
 *  what is still ahead, and `startISO` goes. Older links still decode — the added
 *  fields are simply absent, and the recipient's sync seeds those flags from the
 *  connector's own defaults. */
const SHARE_VERSION = 5;

/** Per-sprint metadata that travels in a share. Dates/name are for pre-sync
 *  display; `externalId` + `daysOff` are what make days off reattach on sync. */
interface ShareSprint {
  name: string;
  startISO: string;
  endISO: string;
  daysOff: number;
  externalId: string | null;
}

/** A calendar event that travels in a share. */
interface ShareEvent {
  label: string;
  startISO: string;
  endISO: string;
  importance: EventImportance;
  externalId: string | null;
}

/** Per-stream local metadata that travels in a share. `externalId` is the key used
 *  to reattach these app-owned values after the recipient syncs. */
interface ShareWorkStream {
  externalId: string | null;
  engineersRequired: number | null;
  /** The sharer's muted flag (see WorkStream.muted). Absent on pre-v3 links, where
   *  it reattaches as false — the same default a never-shared stream gets. */
  muted?: boolean;
}

/** The decoded contents of a share link: enough to recreate a connected team minus
 *  its externally-owned work (items + streams) and roster. */
export interface SharePayload {
  v: number;
  /** The team's name (v3 and earlier: the release's). */
  name: string;
  /** v4: the team's id in the external system, so a recipient who already has the
   *  team opens it rather than importing a second copy. Null before its first sync. */
  externalId?: string | null;
  /** v3 and earlier only: the release's start. Unused. */
  startISO?: string;
  connector: ReleaseConnector;
  events: ShareEvent[];
  sprints: ShareSprint[];
  /** Local-metadata-only slice of each work stream (no names/items — those come
   *  from sync). Only streams with an externalId can be reattached. */
  workStreams?: ShareWorkStream[];
  /** The sharer's app-owned `nonContributing` flag per synced member, keyed by
   *  `externalId`. Reattaches on the recipient's first sync so a manual override
   *  (either direction) survives instead of resetting to the connector's value.
   *  Absent on v1 links and for members with no externalId. */
  members?: MemberOverride[];
}

/**
 * Build a share payload from a team's plan. Returns null for a plan with no
 * connector — there's no external system for the recipient to sync against, so a
 * link would carry config that can't be filled in.
 *
 * Every synced member's app-owned `nonContributing` flag travels too, so a manual
 * override survives the recipient's first sync.
 */
export function buildSharePayload(plan: Plan, today: string = todayISO()): SharePayload | null {
  if (!plan.connector) return null;
  const ahead = plan.sprints.filter((s) => s.endISO >= today);
  // Events still running from the current sprint on: the ones a recipient will see
  // on a sprint that is still running or still to come. A span that started before
  // but ends inside it still shows there, so it travels.
  const fromISO = ahead[0]?.startISO ?? today;
  return {
    v: SHARE_VERSION,
    name: plan.name,
    externalId: plan.externalId,
    connector: plan.connector,
    events: plan.events
      .filter((e) => e.endISO >= fromISO)
      .map((e) => ({ label: e.label, startISO: e.startISO, endISO: e.endISO, importance: e.importance, externalId: e.externalId })),
    sprints: ahead.map((s) => ({
      name: s.name,
      startISO: s.startISO,
      endISO: s.endISO,
      daysOff: s.daysOff,
      externalId: s.externalId,
    })),
    // A stream travels when it carries ANY app-owned value worth reattaching. Testing
    // engineersRequired alone would drop a muted stream that never had an engineer
    // count — which is exactly the stream most likely to be muted.
    workStreams: plan.workStreams
      .filter((ws) => ws.engineersRequired !== null || ws.muted)
      .map((ws) => ({ externalId: ws.externalId, engineersRequired: ws.engineersRequired, muted: ws.muted })),
    // Every synced member's current (app-owned) flag, keyed by externalId — reattaches
    // on the recipient's first sync. Members with no externalId can't be matched there.
    members: plan.members
      .filter((m) => m.externalId !== null)
      .map((m) => ({ externalId: m.externalId!, nonContributing: m.nonContributing })),
  };
}

/** The team a share link is for, when the recipient already has it: same connector
 *  type and the same external team id. A pre-v4 link carries no team id, and a team
 *  that has never synced has none, so neither ever matches — those import fresh. */
export function findSharedTeam<T extends Pick<Team, 'externalId' | 'connector'>>(teams: readonly T[], payload: SharePayload): T | null {
  const id = payload.externalId;
  if (!id) return null;
  return teams.find((t) => t.externalId === id && t.connector?.type === payload.connector.type) ?? null;
}

/** Compress + URL-safe-encode a payload into the value for the `#share=` fragment. */
export function encodeSharePayload(payload: SharePayload): Promise<string> {
  return encodeJson(payload);
}

/** Decode + decompress a `#share=` value back into a payload. Returns null if the
 *  value is malformed, truncated, or not a recognized share payload. */
export async function decodeSharePayload(encoded: string): Promise<SharePayload | null> {
  const p = await decodeJson<Partial<SharePayload>>(encoded);
  if (
    typeof p !== 'object' || p === null ||
    typeof p.name !== 'string' ||
    !p.connector || typeof p.connector.type !== 'string' ||
    !Array.isArray(p.events) || !Array.isArray(p.sprints)
  ) {
    return null;
  }
  // A v4 link's events were single days (`dateISO`, no importance): read them as
  // one-day spans at normal importance rather than refusing a link still in use.
  const events = p.events.map((e) => {
    const { dateISO, ...rest } = e as Partial<ShareEvent> & { dateISO?: string };
    return { ...rest, startISO: rest.startISO ?? dateISO, endISO: rest.endISO ?? rest.startISO ?? dateISO, importance: rest.importance ?? 'normal' };
  });
  if (events.some((e) => typeof e.startISO !== 'string')) return null;
  return { ...p, events } as SharePayload;
}

/** Result of attempting to build a share link from a plan. */
export type ShareLinkResult =
  | { ok: true; url: string }
  | { ok: false; reason: 'not-connector' | 'too-long'; length?: number };

/**
 * Build the absolute share URL for a plan against `origin` (e.g.
 * window.location.origin). Reports `too-long` when the result would exceed
 * {@link MAX_URL_LENGTH} rather than producing a link that may be truncated.
 */
export async function buildShareUrl(plan: Plan, origin: string, today: string = todayISO()): Promise<ShareLinkResult> {
  const payload = buildSharePayload(plan, today);
  if (!payload) return { ok: false, reason: 'not-connector' };
  const url = `${origin}/#${SHARE_PARAM}=${await encodeSharePayload(payload)}`;
  if (url.length > MAX_URL_LENGTH) return { ok: false, reason: 'too-long', length: url.length };
  return { ok: true, url };
}
