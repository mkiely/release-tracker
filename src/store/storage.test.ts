// @vitest-environment jsdom
//
// True storage-layer tests. Unlike migrate.test.ts (which exercises the pure
// `migrate()` function), these run in jsdom so `load()`/`persist()` hit a real
// localStorage — covering the full round-trip: serialize → store → parse →
// version-check → migrate → return, plus the corrupt-data and quota catch paths.

import { selReleases } from './selectors';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LEGACY_V33_KEY, LS_KEY, load, persist, stampSprints, stampStartedSprints } from './store';
import { localSavedAt } from './local';
import { seed } from '../lib/seed';
import { aMember, aRelease, aSprint, aState, aTeam } from '../test/factories';
import { SCHEMA_VERSION, type AppState } from '../types';

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('persist', () => {
  it('writes the state under LS_KEY as JSON', () => {
    const state = seed();
    persist(state);
    const raw = localStorage.getItem(LS_KEY);
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw!)).toEqual(state);
  });

  it('overwrites any previous value at the key', () => {
    persist(seed());
    const next: AppState = { version: SCHEMA_VERSION, teams: [], items: [], builds: [], meta: { lastSyncISO: '2026-06-07' } };
    persist(next);
    expect(JSON.parse(localStorage.getItem(LS_KEY)!)).toEqual(next);
  });

  it('stamps savedAt for a user change but not for a quiet write', () => {
    // store.ts writes the first-run seed quietly; a stamped seed would look newer
    // than a real backup after a wipe and overwrite it.
    persist(seed(), { quiet: true });
    expect(localSavedAt()).toBeNull();
    persist(seed());
    expect(localSavedAt()).not.toBeNull();
  });

  it('swallows storage errors (e.g. quota exceeded) without throwing', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError');
    });
    expect(() => persist(seed())).not.toThrow();
    expect(spy).toHaveBeenCalled();
  });
});

describe('load', () => {
  it('round-trips persisted state with full fidelity', () => {
    // Persist an already-stamped state so load()'s lazy sprint stamps are a no-op
    // and the round-trip is a true identity (raw seed leaves started sprints
    // unstamped and the active sprint unread, which load would then fill in).
    const original = stampSprints(seed());
    persist(original);
    expect(load()).toEqual(original);
  });

  it('returns fresh seed data when localStorage is empty', () => {
    const loaded = load();
    expect(loaded.version).toBe(SCHEMA_VERSION);
    // Seed populates demo content, so this is not an empty store.
    expect(selReleases(loaded).length).toBeGreaterThan(0);
  });

  it('returns seed data when the stored JSON is corrupt', () => {
    localStorage.setItem(LS_KEY, '{ not valid json ]');
    const loaded = load();
    expect(loaded.version).toBe(SCHEMA_VERSION);
    expect(selReleases(loaded).length).toBeGreaterThan(0);
  });

  it('returns a current-version payload as-is (no migration)', () => {
    const current: AppState = { version: SCHEMA_VERSION, teams: [], items: [], builds: [], meta: { lastSyncISO: null } };
    localStorage.setItem(LS_KEY, JSON.stringify(current));
    expect(load()).toEqual(current);
  });

  it('migrates an old-version payload up to the current schema', () => {
    // A v1 payload: releases lack connector/sync; items lack later fields.
    const v1 = {
      version: 1,
      teams: [],
      releases: [{ id: 'r1', name: 'Orion 2.0', startISO: '2026-04-13', teamId: 't1', workStreams: [], events: [], sprints: [], externalId: null }],
      items: [],
      meta: { lastSyncISO: null },
    };
    localStorage.setItem(LS_KEY, JSON.stringify(v1));
    const loaded = load();
    expect(loaded.version).toBe(SCHEMA_VERSION);
    expect(loaded.teams[0].connector).toBeNull();
    expect(loaded.teams[0].sync).toBeNull();
    // Not reseeded: the release had no team, so it became one of its own (one
    // release, nothing to choose), and its old id redirects there.
    expect(loaded.teams.map((t) => t.name)).toEqual(['Orion 2.0']);
    expect(loaded.meta.releaseRedirects).toEqual({ r1: loaded.teams[0].id });
    expect(loaded.awaitingSeed).toBeFalsy();
    // The pre-team payload is kept as it was.
    expect(JSON.parse(localStorage.getItem(LEGACY_V33_KEY)!)).toEqual(v1);
  });

  it('parks a team with several releases until the seed is chosen', () => {
    const rel = (id: string, start: string) => ({
      id, name: id, startISO: start, teamId: 't1', workStreams: [], events: [], externalId: null,
      sprints: [{ id: `${id}_sp`, name: 'S1', startISO: start, endISO: start, daysOff: 0, externalId: null }],
    });
    const v1 = {
      version: 1,
      teams: [{ id: 't1', name: 'Core', velocity: 30, members: [] }],
      releases: [rel('old', '2026-01-05'), rel('new', '2026-04-13')],
      items: [],
      meta: { lastSyncISO: null },
    };
    localStorage.setItem(LS_KEY, JSON.stringify(v1));
    const loaded = load();
    expect(loaded.teams).toEqual([]);
    expect(loaded.awaitingSeed?.releases.map((r) => r.id)).toEqual(['old', 'new']);
  });

  it('falls back to seed when the stored version is unknown/unmigratable', () => {
    const unknown = { version: 999, teams: [], releases: [], items: [], meta: { lastSyncISO: null } };
    localStorage.setItem(LS_KEY, JSON.stringify(unknown));
    const loaded = load();
    expect(loaded.version).toBe(SCHEMA_VERSION);
    // Did not adopt the unmigratable payload (which had no releases by design);
    // seed restores demo content instead.
    expect(selReleases(loaded).length).toBeGreaterThan(0);
  });

  it('removes the deprecated on-build lens key (replaced by ephemeral stream facets)', () => {
    localStorage.setItem('release-tracker:buildFilter', '1');
    load();
    expect(localStorage.getItem('release-tracker:buildFilter')).toBeNull();
  });

  it('loading is never a user change, even when it cleans up', () => {
    localStorage.setItem('release-tracker:buildFilter', '1');
    load();
    expect(localSavedAt()).toBeNull();
  });

  it('stamps user data that predates change stamps, so a backup cannot silently replace it', () => {
    localStorage.setItem(LS_KEY, JSON.stringify(stampSprints(seed())));
    load();
    expect(localSavedAt()).not.toBeNull();
  });

  it('does not stamp data the app seeded itself, on that boot or the next', () => {
    load(); // empty → seed
    persist(load(), { quiet: true }); // as store.ts does on first run
    load(); // second boot finds the seed in storage
    expect(localSavedAt()).toBeNull();
  });

  it('survives a persist → load → persist → load cycle without drift', () => {
    const a = load();        // seed (empty start)
    persist(a);
    const b = load();
    persist(b);
    const c = load();
    expect(b).toEqual(a);
    expect(c).toEqual(a);
  });
});

describe('stampStartedSprints', () => {
  const today = '2026-07-22';
  // A sprint whose window has already begun relative to `today`, so the lazy
  // stamp-on-start trigger applies to it.
  const startedSprint = (plannedVelocity: number | null) =>
    aSprint({ id: 'sp1', name: 'Sprint 1', startISO: '2026-06-01', endISO: '2026-06-14', plannedVelocity });

  const stateWith = (velocity: number, plannedVelocity: number | null): AppState =>
    aState({
      teams: [aTeam({ id: 't1', name: 'T', velocity, members: [aMember({ id: 'm1', name: 'A' })] })],
      releases: [
        aRelease({ id: 'r1', name: 'R', startISO: '2026-06-01', teamId: 't1', workStreams: [], sprints: [startedSprint(plannedVelocity)] }),
      ],
    });

  it('does not freeze a started sprint while the team velocity is unset (0)', () => {
    const out = stampStartedSprints(stateWith(0, null), today);
    expect(selReleases(out)[0].sprints[0].plannedVelocity).toBeNull(); // stays unstamped, not trapped at 0
  });

  it('freezes a started sprint once a real velocity exists', () => {
    const out = stampStartedSprints(stateWith(40, null), today);
    expect(selReleases(out)[0].sprints[0].plannedVelocity).toBe(40);
  });

  it('re-stamps a stale 0 baseline with the now-set velocity', () => {
    const out = stampStartedSprints(stateWith(40, 0), today);
    expect(selReleases(out)[0].sprints[0].plannedVelocity).toBe(40); // 0 treated as unstamped
  });
});
