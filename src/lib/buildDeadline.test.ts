import { describe, expect, it } from 'vitest';
import { buildDeadline, buildDeadlines } from './buildDeadline';
import { aStream } from '../test/factories';
import type { Build } from '../types';

const b = (label: string, freezeISO: string | null, retired = false): Build => ({ externalId: `B-${label}`, label, freezeISO, retired });

// The live Acme catalog's shape: a 264 line partly behind us, a 265 line ahead.
const TODAY = '2026-12-09';
const catalog = [
  b('264', '2026-10-19', true),
  b('264.1', '2026-11-15', true),
  b('264.2', '2026-11-29'), // passed but not yet retired — still frozen
  b('264.4', '2026-12-27'), // listed before 264.3 to prove the pick is by date
  b('264.3', '2026-12-13'),
  b('265', '2027-01-24'),
  b('265.1', null),
];

describe('buildDeadline', () => {
  it('has no deadline without a target, or for a target the catalog lacks', () => {
    expect(buildDeadline(null, catalog, TODAY)).toBeNull();
    expect(buildDeadline('999', catalog, TODAY)).toBeNull();
  });

  it("is an open target's own freeze", () => {
    expect(buildDeadline('264.3', catalog, TODAY)).toEqual({ dateISO: '2026-12-13', build: '264.3', missed: null });
    expect(buildDeadline('265', catalog, TODAY)).toEqual({ dateISO: '2027-01-24', build: '265', missed: null });
  });

  it('has none for an open target that is not dated yet', () => {
    expect(buildDeadline('265.1', catalog, TODAY)).toBeNull();
  });

  it('counts the freeze day itself as still open', () => {
    expect(buildDeadline('264.3', catalog, '2026-12-13')).toMatchObject({ build: '264.3', missed: null });
  });

  it('tracks the earliest open dated build in the same line once the target has frozen', () => {
    // 264.2's date has passed (not retired): missed, so the stream tracks 264.3, not 264.4.
    expect(buildDeadline('264.2', catalog, TODAY)).toEqual({ dateISO: '2026-12-13', build: '264.3', missed: '264.2' });
  });

  it('treats a retired target as frozen even before its date', () => {
    const early = [b('7.0', '2030-01-01', true), b('7.1', '2030-02-01')];
    expect(buildDeadline('7.0', early, TODAY)).toEqual({ dateISO: '2030-02-01', build: '7.1', missed: '7.0' });
  });

  it('never tracks into another line, and skips retired and undated builds in its own', () => {
    const cat = [b('264.2', '2026-11-29'), b('264.3', '2026-12-13', true), b('264.9', null), b('265', '2027-01-24')];
    // Missed, and nothing left to track in its line: the miss is kept, the date isn't.
    expect(buildDeadline('264.2', cat, TODAY)).toEqual({ dateISO: null, build: null, missed: '264.2' });
  });

  it('groups by the label prefix, so named lines work too', () => {
    const cat = [b('Nexus Beta 2', '2026-11-01', true), b('Nexus Beta 2.1', '2026-12-21'), b('Nexus 1.0', '2026-12-15')];
    expect(buildDeadline('Nexus Beta 2', cat, TODAY)).toEqual({ dateISO: '2026-12-21', build: 'Nexus Beta 2.1', missed: 'Nexus Beta 2' });
  });
});

describe('buildDeadlines', () => {
  it('keys each stream that has a deadline by id, leaving the rest out', () => {
    const streams = [
      aStream({ id: 'on', targetBuild: '264.3' }),
      aStream({ id: 'missed', targetBuild: '264.2' }),
      aStream({ id: 'none', targetBuild: null }),
      aStream({ id: 'undated', targetBuild: '265.1' }),
    ];
    const out = buildDeadlines(streams, catalog, TODAY);
    expect(Object.keys(out).sort()).toEqual(['missed', 'on']);
    expect(out.missed.missed).toBe('264.2');
  });

  it('is empty without a catalog', () => {
    expect(buildDeadlines([aStream({ targetBuild: '264.3' })], [], TODAY)).toEqual({});
  });
});
