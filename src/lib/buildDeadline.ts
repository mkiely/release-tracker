// A work stream's deadline from the build it aims at.
//
// Since team sync (schema v35) a stream names its target build (WorkStream.targetBuild)
// and the organization's build catalog (AppState.builds) says when each build
// freezes. The deadline a stream plans against is that freeze — with one twist that
// is the reason this module exists: a target is a plan, not a container. When the
// target build freezes and the stream is still going, the stream doesn't leave the
// plan; it has MISSED that build, and the next chance to ship is the next build in
// the same line ('264.2' missed → '264.3'). The user decided that the stream then
// tracks that next build (docs/team-timeline.md, decision 2) rather than going
// deadline-less until someone notices.
//
// The full ladder (`effectiveStreamCodeFreeze` in derive.ts applies it):
//   1. the stream's own codeFreezeISO override — app-owned, always wins;
//   2. its target build's freeze, or the next open build in the line if it was missed
//      (this module);
//   3. the plan's calendar end (derive.planEndISO): a stream with no deadline of its
//      own plans against everything still scheduled.
//
// Until schema v36 rung 3 was a plan-wide freeze the team carried from its seed
// release. With builds dated per stream it named nothing real, so the migration
// moved it onto the streams that read it (`stampPlanFreeze` below) and dropped it.
//
// A build is FROZEN once its freeze date has passed or the connector retired it. A
// frozen target is missed whether or not the stream's work is finished — a finished
// stream's deadline is moot (every verdict reads it as complete), and deciding
// "still open" would need the items, which this deliberately doesn't take: the plan
// view resolves deadlines once, from the team and the catalog alone.
//
// Pure and clock-free: `today` is a parameter.

import type { Build, WorkStream } from '../types';
import { prefixGroup } from './facets';

/** Where a stream's build deadline comes from. */
export interface BuildDeadline {
  /** The deadline, YYYY-MM-DD; null when the target was missed and no later dated
   *  build is left in its line — the miss is still a fact worth showing, but the
   *  deadline falls to the plan-wide default. */
  dateISO: string | null;
  /** The build whose freeze it is — the target, or the build tracked after a miss;
   *  null alongside a null date. */
  build: string | null;
  /** The target build this stream missed, when `build` is the one after it. */
  missed: string | null;
}

/** Builds are grouped into lines by label prefix, as the build facets group them
 *  ('264', '264.1', '264.2' → line '264'). */
const lineOf = prefixGroup();

const isFrozen = (b: Build, today: string): boolean => b.retired || (b.freezeISO !== null && b.freezeISO < today);

/**
 * The build deadline for a stream aiming at `targetBuild`, or null when there is none:
 * no target, or a target the catalog doesn't know or hasn't dated. A missed target
 * with no later dated build left in its line comes back with a null date, so the
 * miss stays visible while the deadline falls to the plan-wide default.
 */
export function buildDeadline(targetBuild: string | null, builds: readonly Build[], today: string): BuildDeadline | null {
  if (!targetBuild) return null;
  const target = builds.find((b) => b.label === targetBuild);
  if (!target) return null;
  if (!isFrozen(target, today)) {
    return target.freezeISO ? { dateISO: target.freezeISO, build: target.label, missed: null } : null;
  }
  // Missed: the earliest build in the same line that is dated and still open.
  const line = lineOf(target.label);
  const next = builds
    .filter((b) => b !== target && lineOf(b.label) === line && b.freezeISO !== null && !isFrozen(b, today))
    .sort((a, b) => a.freezeISO!.localeCompare(b.freezeISO!))[0];
  return next
    ? { dateISO: next.freezeISO!, build: next.label, missed: target.label }
    : { dateISO: null, build: null, missed: target.label };
}

/** Every stream's build deadline, keyed by stream id; streams with none are absent.
 *  What the plan view carries (lib/plan.ts), so derivations stay one-argument. */
export function buildDeadlines(
  workStreams: readonly WorkStream[],
  builds: readonly Build[],
  today: string,
): Record<string, BuildDeadline> {
  const out: Record<string, BuildDeadline> = {};
  if (builds.length === 0) return out;
  for (const ws of workStreams) {
    const d = buildDeadline(ws.targetBuild, builds, today);
    if (d) out[ws.id] = d;
  }
  return out;
}

/**
 * Carry a retired plan-wide freeze onto the streams that planned against it, as
 * their own override, so no deadline moves when the plan-wide value goes. A stream
 * read it when it had no override and no dated target: no target, one the catalog
 * doesn't know, or one it hasn't dated. Streams with a dated target keep their
 * build's freeze. (A target that is missed with no later build also fell to the
 * plan-wide value; that needs today's date to tell, and now falls to the calendar's
 * end instead.)
 *
 * Used by the v35 → v36 migration and by seeding a team from a legacy release.
 */
export function stampPlanFreeze(workStreams: readonly WorkStream[], freezeISO: string | null, builds: readonly Build[]): WorkStream[] {
  if (freezeISO == null) return [...workStreams];
  const dated = new Set(builds.filter((b) => b.freezeISO !== null).map((b) => b.label));
  return workStreams.map((ws) =>
    ws.codeFreezeISO == null && !(ws.targetBuild && dated.has(ws.targetBuild)) ? { ...ws, codeFreezeISO: freezeISO } : ws,
  );
}
