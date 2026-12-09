import { describe, expect, it } from 'vitest';
import { scopeLabel, scopeOptionLabel, scopeStreamCount, scopeStreamIds } from './exportScope';
import { releaseToTSV } from './exportRelease';
import { buildSnapshot } from './releaseSnapshot';
import { aState, aRelease, aSprint, aStream, anItem } from '../test/factories';
import type { Release, WorkItem, WorkStream } from '../types';

/** Minimal streams — the scope only reads ids and `muted`. */
const streams = [
  { id: 'a', name: 'API Gateway' },
  { id: 'b', name: 'Auth' },
  { id: 'c', name: 'Beta 2 Carryover' },
] as unknown as WorkStream[];

describe('scopeStreamIds', () => {
  it('all returns undefined — the "no filtering" signal both consumers take', () => {
    expect(scopeStreamIds('all', streams, undefined)).toBeUndefined();
  });

  it('filters passes the active facet selection straight through', () => {
    const facets = new Set(['c']);
    expect(scopeStreamIds('filters', streams, facets)).toBe(facets);
  });

  it('filters degrades to every stream when no facet is active, never to an empty export', () => {
    expect(scopeStreamIds('filters', streams, undefined)).toBeUndefined();
  });
});

describe('scopeStreamIds — muted streams', () => {
  // `b` is muted: the team keeps it for reporting but doesn't deliver it.
  const withMuted = [
    { id: 'a', name: 'API Gateway' },
    { id: 'b', name: 'Exec Roll-up', muted: true },
    { id: 'c', name: 'Beta 2 Carryover' },
  ] as unknown as WorkStream[];

  it('drops a muted stream from every scope, including all', () => {
    expect([...scopeStreamIds('all', withMuted, undefined)!].sort()).toEqual(['a', 'c']);
  });

  it('drops a muted stream even when a facet explicitly selected it', () => {
    // Muting is a property of the stream, not a scope the facets can override:
    // asking to export exactly the muted stream must still export nothing.
    expect([...scopeStreamIds('filters', withMuted, new Set(['b']))!]).toEqual([]);
    expect([...scopeStreamIds('filters', withMuted, new Set(['a', 'b']))!]).toEqual(['a']);
  });

  it('keeps the cheap undefined signal when nothing is muted', () => {
    expect(scopeStreamIds('all', streams, undefined)).toBeUndefined();
  });
});

describe('scopeStreamCount', () => {
  it('counts the selected streams, falling back to all for the undefined signal', () => {
    expect(scopeStreamCount('all', streams, undefined)).toBe(3);
    expect(scopeStreamCount('filters', streams, new Set(['c']))).toBe(1);
  });

  it('counts only the unmuted streams, so the menu states the real export size', () => {
    const withMuted = [
      { id: 'a', name: 'API Gateway' },
      { id: 'b', name: 'Exec Roll-up', muted: true },
    ] as unknown as WorkStream[];
    expect(scopeStreamCount('all', withMuted, undefined)).toBe(1);
  });
});

describe('labels', () => {
  it('states the scope and count for the confirmation toast', () => {
    expect(scopeLabel('all', 3)).toBe('all work streams (3 streams)');
    expect(scopeLabel('filters', 1)).toBe('current filters (1 stream)');
  });

  it('names each option without its count for the menu', () => {
    expect(scopeOptionLabel('all')).toBe('All work streams');
    expect(scopeOptionLabel('filters')).toBe('Match current filters');
  });
});

describe('the TSV export and the summary snapshot agree', () => {
  // Both read their stream set from scopeStreamIds, but each computes its own
  // release-wide sprint figures — those rows ignore the scope by design, so they
  // cannot inherit its muted subtraction and have to repeat it. That is exactly
  // where the two drifted: the summary once reported a sprint's planned points with
  // a muted stream's 90 still in them, next to a stream board that didn't list it.
  const sprints = [
    aSprint({ id: 'sp1', name: 'Sprint 1', startISO: '2026-04-13', endISO: '2026-04-26' }),
    aSprint({ id: 'sp2', name: 'Sprint 2', startISO: '2026-04-27', endISO: '2026-05-10' }),
  ];
  const withMuted = (): Release =>
    aRelease({
      id: 'rel',
      teamId: 't',
      workStreams: [aStream({ id: 'ws1', name: 'Payments' }), aStream({ id: 'ws2', name: 'Auth', muted: true })],
      sprints,
    });
  const items: WorkItem[] = [
    anItem({ id: 'i1', teamId: 'rel', workStreamId: 'ws1', sprintId: 'sp1', points: 3 }),
    anItem({ id: 'i2', teamId: 'rel', workStreamId: 'ws2', sprintId: 'sp1', points: 90 }),
  ];

  it('report the same planned points for a sprint when a stream is muted', () => {
    const r = withMuted();
    const scoped = scopeStreamIds('all', r.workStreams, undefined);

    const tsv = releaseToTSV(
      aState({ teams: [], releases: [r], items }),
      'rel',
      scoped,
    );
    // Row 5 is "Planned", col 1 is Sprint 1 — see exportRelease.test.ts.
    const tsvPlanned = Number(tsv.split('\n')[5].split('\t')[1]);
    const snapPlanned = buildSnapshot(r, undefined, items, { now: '2026-04-20', visibleStreamIds: scoped }).sprints[0]
      .planned;

    expect(tsvPlanned).toBe(3);
    expect(snapPlanned).toBe(tsvPlanned);
  });
});

describe('regression: export scope is independent of the view axis', () => {
  it('resolves identically whether or not the axis has deactivated the facets', () => {
    // The original bug: facets only applied on the stream axis, so flipping to
    // "By sprint" made facetVisibleIds undefined and silently exported the whole
    // release. A non-filters scope must ignore that entirely.
    const onStreamAxis = new Set(['a']);
    expect(scopeStreamIds('all', streams, onStreamAxis)).toEqual(scopeStreamIds('all', streams, undefined));
  });
});
