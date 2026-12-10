import { describe, expect, it } from 'vitest';
import { partitionStreams, windowStartIndex } from './planWindow';
import { aSprint, aStream, anItem } from '../test/factories';

// Six two-week sprints; "today" sits in s5.
const sprints = [1, 2, 3, 4, 5, 6].map((n) =>
  aSprint({ id: `s${n}`, name: `S${n}`, startISO: `2026-0${n}-01`, endISO: `2026-0${n}-14` }),
);
const TODAY = '2026-05-07';

describe('windowStartIndex', () => {
  it('keeps the given number of ended sprints before the current one', () => {
    expect(windowStartIndex(sprints, TODAY, 2)).toBe(2); // s3, s4 ended; s5 current
    expect(windowStartIndex(sprints, TODAY, 1)).toBe(3);
    expect(windowStartIndex(sprints, TODAY, 4)).toBe(0);
  });

  it('never goes below the start of the calendar', () => {
    expect(windowStartIndex(sprints, TODAY, 9)).toBe(0);
    expect(windowStartIndex(sprints, '2026-01-02', 2)).toBe(0);
  });

  it('between sprints, counts from the next one', () => {
    expect(windowStartIndex(sprints, '2026-05-20', 2)).toBe(3); // s5 ended; s6 is next
  });

  it('with every sprint ended, keeps the last ones', () => {
    expect(windowStartIndex(sprints, '2026-12-01', 2)).toBe(4);
  });

  it('is 0 for an empty calendar', () => {
    expect(windowStartIndex([], TODAY, 2)).toBe(0);
  });
});

describe('partitionStreams', () => {
  const windowStart = '2026-03-01'; // s3 onward in view
  const streams = [aStream({ id: 'open' }), aStream({ id: 'oldDone' }), aStream({ id: 'recentDone' }), aStream({ id: 'empty' }), aStream({ id: 'undated' })];
  const items = [
    anItem({ workStreamId: 'open', sprintId: 's1', status: 'Complete' }),
    anItem({ workStreamId: 'open', sprintId: 's2', status: 'In Progress' }),
    anItem({ workStreamId: 'oldDone', sprintId: 's1', status: 'Complete' }),
    anItem({ workStreamId: 'oldDone', sprintId: 's2', status: 'Complete' }),
    anItem({ workStreamId: 'recentDone', sprintId: 's2', status: 'Complete' }),
    anItem({ workStreamId: 'recentDone', sprintId: 's3', status: 'Complete' }),
    anItem({ workStreamId: 'undated', sprintId: null, status: 'Complete' }),
  ];

  it('folds a finished stream whose last sprint ended before the window', () => {
    const { shown, completed } = partitionStreams(streams, items, sprints, windowStart);
    expect(completed.map((w) => w.id)).toEqual(['oldDone', 'undated']);
    expect(shown.map((w) => w.id)).toEqual(['open', 'recentDone', 'empty']);
  });

  it('keeps every stream when nothing is folded', () => {
    const { shown, completed } = partitionStreams(streams, items, sprints, null);
    expect(shown).toHaveLength(5);
    expect(completed).toEqual([]);
  });
});
