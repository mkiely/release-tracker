import type { PlanningState, Status } from '../types';
import type { HealthVerdict, RunwayVerdict } from '../lib/derive';

const KEY: Record<Status, string> = {
  'Not Started':  'ns',
  'In Progress':  'ac',
  'Under Review': 'ur',
  'Blocked':      'bl',
  'Complete':     'co',
};

export function statusVars(s: Status) {
  const k = KEY[s] ?? 'ns';
  return {
    dot:  `var(--rt-st-${k}-dot)`,
    soft: `var(--rt-st-${k}-soft)`,
    text: `var(--rt-st-${k}-text)`,
  };
}

/** Warning tone — amber, distinct from every status hue (incl. Blocked's red).
 *  Reserved for the code-freeze chip: a deadline, not an error/blocked state. */
export function warningVars() {
  return { dot: 'var(--rt-st-wn-dot)', soft: 'var(--rt-st-wn-soft)', text: 'var(--rt-st-wn-text)' };
}

/** Fallback for a verdict this build doesn't know. Reachable in the standalone summary
 *  viewer, which renders snapshots produced by other (possibly newer) builds — an
 *  unknown verdict must degrade to a neutral chip, never throw on a missing map entry. */
const unknownVerdict = (label: string) => ({ label, tone: 'muted' as const, ...statusVars('Not Started') });

/** Health-verdict styling, reusing the status color tokens. `tone` lets non-status
 *  consumers (charts) pick a color without re-deriving the mapping. */
export function verdictVars(v: HealthVerdict): { label: string; tone: 'ok' | 'risk' | 'muted'; dot: string; soft: string; text: string } {
  const map = {
    'on-track':     { label: 'On track',     tone: 'ok' as const,    status: 'Complete' as const },
    'at-risk':      { label: 'At risk',       tone: 'risk' as const,  status: 'Blocked' as const },
    'complete':     { label: 'Complete',      tone: 'ok' as const,    status: 'Complete' as const },
    // Distinct from the runway's "Unplanned": this side says there's nothing to
    // forecast, the planning side says capacity is held against nothing.
    'no-work':      { label: 'No work',       tone: 'muted' as const, status: 'Not Started' as const },
    'unconfigured': { label: 'Not assessed',  tone: 'muted' as const, status: 'Not Started' as const },
    'unestimated':  { label: 'Unestimated',   tone: 'muted' as const, status: 'Not Started' as const },
  }[v];
  if (!map) return unknownVerdict('Unknown');
  return { label: map.label, tone: map.tone, ...statusVars(map.status) };
}

/**
 * Planning-runway verdict styling, reusing the status color tokens. The three
 * un-judgeable verdicts read muted (a number you can't stand a green behind).
 *
 * This chip sits BESIDE the delivery verdict, which is what drives two choices here:
 * `planned` reads muted rather than green, so a row with nothing to say doesn't
 * put two greens side by side and only the exceptions draw the eye; and the "no
 * work done and its deadline passed" verdict is labelled "Closed out" rather than
 * "Complete", which would repeat the delivery chip beside it. Done with the deadline
 * still ahead is "Closing out". (The verdict id stays `complete`: it is persisted in
 * exec-summary snapshots, where it meant "no sprints left to plan" — nearly always
 * a closed-out stream — so only the meaning tightened.)
 *
 * `planningState` is what produced an under-planned reading, so the chip carries it
 * when it changes the meaning — `deferred` is why an under-planned stream isn't
 * alarming. The other states are left to the tooltip rather than spent as label text.
 */
export function runwayVars(v: RunwayVerdict, planningState?: PlanningState): { label: string; tone: 'ok' | 'risk' | 'muted'; dot: string; soft: string; text: string } {
  // Over-reserved is an advisory (engineers held beyond a completed scope), not a
  // failure — an amber "attention" tone, distinct from under-planned's red risk.
  if (v === 'over-reserved') {
    return { label: 'Over-reserved', tone: 'risk', ...warningVars() };
  }
  const map = {
    'planned':        { label: 'Planned',        tone: 'muted' as const, status: 'Complete' as const },
    'complete':       { label: 'Closed out',     tone: 'muted' as const, status: 'Complete' as const },
    // Done, deadline still ahead. Muted like Planned: beside a green Complete it adds
    // when the stream leaves the plan, not a second verdict.
    'done':           { label: 'Closing out',    tone: 'muted' as const, status: 'Complete' as const },
    'past-deadline':  { label: 'Past deadline',  tone: 'risk' as const,  status: 'Blocked' as const },
    'under-planned':  { label: 'Under-planned',  tone: 'risk' as const,  status: 'Blocked' as const },
    'unplanned':      { label: 'Unplanned',      tone: 'muted' as const, status: 'Not Started' as const },
    'unestimated':    { label: 'Unestimated',    tone: 'muted' as const, status: 'Not Started' as const },
    'unconfigured':   { label: 'Not assessed',   tone: 'muted' as const, status: 'Not Started' as const },
  }[v];
  if (!map) return unknownVerdict('Unknown');
  const label = v === 'under-planned' && planningState === 'deferred' ? `${map.label} \xb7 deferred` : map.label;
  return { label, tone: map.tone, ...statusVars(map.status) };
}
