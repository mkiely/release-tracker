import { describe, expect, it } from 'vitest';
import { partitionStreams, slicePlan, windowSpan, windowStartIndex, workInFlightSpan } from './planWindow';
import { aPlan, aSprint, aStream, anItem } from '../test/factories';
import { effectiveStreamCodeFreeze, sprintEventChips } from './derive';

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
  // TODAY sits in s5 (May 1–14).
  const streams = [
    aStream({ id: 'open' }),
    aStream({ id: 'oldDone' }),
    aStream({ id: 'recentDone' }),
    aStream({ id: 'empty' }),
    aStream({ id: 'undated' }),
    aStream({ id: 'buildAhead', targetBuild: '2.0' }),
    aStream({ id: 'buildFrozen', targetBuild: '1.0' }),
  ];
  const plan = aPlan({
    sprints,
    workStreams: streams,
    buildDeadlines: {
      buildAhead: { dateISO: '2026-06-05', build: '2.0', missed: null },
      buildFrozen: { dateISO: '2026-06-05', build: '2.0', missed: '1.0' },
    },
  });
  const items = [
    anItem({ workStreamId: 'open', sprintId: 's1', status: 'Complete' }),
    anItem({ workStreamId: 'open', sprintId: 's2', status: 'In Progress' }),
    anItem({ workStreamId: 'oldDone', sprintId: 's1', status: 'Complete' }),
    anItem({ workStreamId: 'oldDone', sprintId: 's2', status: 'Complete' }),
    anItem({ workStreamId: 'recentDone', sprintId: 's4', status: 'Complete' }),
    anItem({ workStreamId: 'recentDone', sprintId: 's5', status: 'Complete' }),
    anItem({ workStreamId: 'undated', sprintId: null, status: 'Complete' }),
    anItem({ workStreamId: 'buildAhead', sprintId: 's2', status: 'Complete' }),
    anItem({ workStreamId: 'buildFrozen', sprintId: 's2', status: 'Complete' }),
  ];

  it('folds exactly the closed-out streams: done, and past their deadline', () => {
    const { shown, completed } = partitionStreams(plan, streams, items, TODAY);
    expect(completed.map((w) => w.id)).toEqual(['oldDone', 'undated', 'buildFrozen']);
    // recentDone's last sprint is still running; buildAhead finished long ago but its
    // build hasn't frozen, so it stays on the plan, closing out.
    expect(shown.map((w) => w.id)).toEqual(['open', 'recentDone', 'empty', 'buildAhead']);
  });
});

describe('workInFlightSpan', () => {
  const plan = (workStreams = [aStream({ id: 'a' }), aStream({ id: 'b' }), aStream({ id: 'done' }), aStream({ id: 'old' })]) =>
    aPlan({ sprints, workStreams });
  const items = [
    anItem({ id: '1', workStreamId: 'a', sprintId: 's2', status: 'Complete' }),
    anItem({ id: '2', workStreamId: 'a', sprintId: 's5', status: 'In Progress' }),
    anItem({ id: '3', workStreamId: 'b', sprintId: 's5', status: 'Not Started' }),
    // Finished inside the span, and finished before it.
    anItem({ id: '4', workStreamId: 'done', sprintId: 's3', status: 'Complete' }),
    anItem({ id: '5', workStreamId: 'old', sprintId: 's1', status: 'Complete' }),
  ];

  it("runs from an open stream's first sprint through the latest open deadline", () => {
    const span = workInFlightSpan(plan(), items, TODAY)!;
    // a started in s2; nothing has a deadline of its own, so the plan freeze (s6's end) ends it.
    expect(span).toMatchObject({ kind: 'work', startIndex: 1, endIndex: 5 });
    expect(span.streamIds).toEqual(['a', 'b', 'done']);
  });

  it('ends at the latest deadline among open streams, not the calendar', () => {
    const ws = [aStream({ id: 'a', codeFreezeISO: '2026-05-10' }), aStream({ id: 'b', codeFreezeISO: '2026-04-05' })];
    expect(workInFlightSpan(plan(ws), items, TODAY)).toMatchObject({ startIndex: 1, endIndex: 4 });
  });

  it('ignores muted streams, and is null with no open work', () => {
    const ws = [aStream({ id: 'a', muted: true }), aStream({ id: 'b', muted: true })];
    expect(workInFlightSpan(plan(ws), items, TODAY)).toBeNull();
    expect(workInFlightSpan(plan(), items.map((i) => ({ ...i, status: 'Complete' as const })), TODAY)).toBeNull();
  });

  it('always includes the current sprint', () => {
    const later = [anItem({ id: 'x', workStreamId: 'a', sprintId: 's6', status: 'Not Started' })];
    expect(workInFlightSpan(plan(), later, TODAY)).toMatchObject({ startIndex: 4, endIndex: 5 });
  });
});

describe('windowSpan', () => {
  it("is the plan screen's window and the streams it shows", () => {
    const p = aPlan({ sprints, workStreams: [aStream({ id: 'a' }), aStream({ id: 'old' })] });
    const items = [
      anItem({ id: '1', workStreamId: 'a', sprintId: 's5', status: 'In Progress' }),
      anItem({ id: '2', workStreamId: 'old', sprintId: 's1', status: 'Complete' }),
    ];
    expect(windowSpan(p, items, TODAY, 2)).toEqual({ kind: 'window', startIndex: 2, endIndex: 5, streamIds: ['a'] });
  });
});

describe('slicePlan', () => {
  it('keeps every deadline where the full plan put it', () => {
    const p = aPlan({ sprints, workStreams: [aStream({ id: 'a' })] });
    const cut = slicePlan(p, { startIndex: 1, endIndex: 3 });
    expect(cut.sprints.map((s) => s.id)).toEqual(['s2', 's3', 's4']);
    expect(effectiveStreamCodeFreeze(cut, cut.workStreams[0])).toBe('2026-06-14');
    // No "Code freeze" chip at the cut's last sprint.
    expect(sprintEventChips(cut, cut.sprints[2]).some((c) => c.label === 'Code freeze')).toBe(false);
  });
});
