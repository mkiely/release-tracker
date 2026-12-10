// The two verdicts a work stream carries, side by side, plus the work neither of
// them measures.
//
// They answer opposite questions — "can we finish what's created?" and "is enough
// created to fill what we're holding?" — and collapsing them loses the case that
// matters most: an under-planned stream is ALWAYS on-track on delivery, because it
// is green precisely for the reason it's being flagged. One chip could only ever
// tell half of that. See docs/metrics.md.

import { unpointedWarns, type StreamForecast, type StreamHealth, type StreamRunway } from '../lib/derive';
import type { PlanningState } from '../types';
import { RunwayBadge, VerdictBadge } from './VerdictLine';
import { runwayVars, verdictVars, warningVars } from './statusVars';
import styles from './StreamAssessmentChips.module.css';

export function StreamAssessmentChips({
  forecast,
  runway,
  health,
  planningState,
  muted = false,
  onOpenDelivery,
  onOpenPlanning,
  /** Hides the planning chip where there is no room for it (dense table cells). */
  planning = true,
}: {
  forecast: StreamForecast;
  runway: StreamRunway;
  /** Supplies the unpointed count — see the chip below. */
  health: Pick<StreamHealth, 'openCount' | 'unpointedCount'>;
  planningState: PlanningState;
  /** The stream is informational only (see WorkStream.muted). */
  muted?: boolean;
  onOpenDelivery: () => void;
  onOpenPlanning: () => void;
  planning?: boolean;
}) {
  // A muted stream took no part in the contention its verdicts would be read
  // against, so showing them would be stating a judgement the release doesn't act
  // on — "at-risk" on a stream nobody is staffing is noise, not a warning. The flag
  // itself is the only honest thing to report here. Not a button: there is nothing
  // to drill into, and the stream's own screen is one click away on the row.
  const postFreeze = Math.round(forecast.postFreezeRemainingPts);
  if (muted) {
    return (
      <div className={styles.chips}>
        <span
          className={styles.muted}
          title="Muted — informational only. This stream is left out of exports, summaries and the plan's capacity maths."
        >
          Muted
        </span>
      </div>
    );
  }
  // When neither side can be assessed they fail for the SAME reason (no engineer
  // count, nothing estimated) and render the same word twice. One chip, one fix.
  const sameStory = verdictVars(forecast.verdict).label === runwayVars(runway.verdict, planningState).label;
  return (
    <div className={styles.chips}>
      <button type="button" className={styles.chipBtn} onClick={(e) => { e.stopPropagation(); onOpenDelivery(); }} title={forecast.summary}>
        <VerdictBadge verdict={forecast.verdict} />
      </button>
      {/* Beside the verdict, not instead of it: the verdict measures the build now
          being tracked, so "Missed 264.2 · On track" is a slip that is now safe. */}
      {forecast.missedTarget && (
        <span
          className={styles.postFreeze}
          style={{ color: warningVars().text, borderColor: warningVars().soft, background: warningVars().soft }}
          title={
            forecast.missedTarget.tracking
              ? `Target build ${forecast.missedTarget.missed} froze with work still open. This stream now forecasts against ${forecast.missedTarget.tracking}.`
              : `Target build ${forecast.missedTarget.missed} froze with work still open, and its line has no later build. This stream forecasts against the plan's freeze until it gets a new target.`
          }
        >
          Missed {forecast.missedTarget.missed}
        </span>
      )}
      {planning && !sameStory && (
        <button
          type="button"
          className={styles.chipBtn}
          onClick={(e) => { e.stopPropagation(); onOpenPlanning(); }}
          title={`${runway.summary}\nPlanning status: ${planningLabel(planningState)}. Click for detail.`}
        >
          <RunwayBadge verdict={runway.verdict} planningState={planningState} />
        </button>
      )}
      {/* Open items nobody has estimated yet. They add 0 to every figure the verdicts
          read, so the verdicts above are judging a smaller stream than the one that
          exists. Suppressed when NOTHING is pointed: the 'unestimated' verdict already
          says exactly that, and a second chip would repeat it. */}
      {health.unpointedCount > 0 && forecast.verdict !== 'unestimated' && (
        <span
          className={styles.postFreeze}
          style={
            unpointedWarns(health)
              ? { color: warningVars().text, borderColor: warningVars().soft, background: warningVars().soft }
              : undefined
          }
          title={`${health.unpointedCount} of ${health.openCount} open items have no points yet, so the verdicts above don't account for them.`}
        >
          {health.unpointedCount} unpointed
        </span>
      )}
      {/* Scheduled past the freeze: outside the window both verdicts measure, so it
          states itself rather than sitting silently behind a green chip. */}
      {postFreeze > 0 && (
        <span
          className={styles.postFreeze}
          style={{ color: warningVars().text, borderColor: warningVars().soft, background: warningVars().soft }}
          title={`${postFreeze} pts are scheduled into sprints starting after this stream's code freeze — as planned, that work won't land by it.`}
        >
          {postFreeze} pts after freeze
        </span>
      )}
    </div>
  );
}

const planningLabel = (p: PlanningState): string =>
  p === 'complete' ? 'scope complete' : p === 'deferred' ? 'deferred' : 'open';
