import { describe, expect, it } from 'vitest';
import { aConnectorPlan, aMember, aSprint, aStream, aTeam, anEvent } from '../test/factories';
import { encodeJson } from './urlCodec';
import type { Plan, Team } from '../types';
import {
  SHARE_PARAM,
  buildSharePayload,
  buildShareUrl,
  decodeSharePayload,
  encodeSharePayload,
  findSharedTeam,
} from './sharePlan';

const NOW = '2026-04-20'; // inside Sprint 1
import { MAX_URL_LENGTH } from './urlCodec';

const connectorPlan = (overrides: Partial<Plan> = {}): Plan =>
  aConnectorPlan({
    id: 'rel',
    name: 'Atlas 4.0',
    externalId: null,
    connector: { type: 'acme', config: { project: 'ATL', board: '42' } },
    workStreams: [aStream({ id: 'ws1', name: 'Payments', externalId: 'EPIC-1', engineersRequired: 2 })],
    events: [
      anEvent({ id: 'ev1', label: 'Code freeze', startISO: '2026-05-01', endISO: '2026-05-01', externalId: 'X-EV-1' }),
      anEvent({ id: 'ev2', label: 'GA', startISO: '2026-05-20', endISO: '2026-05-22', importance: 'high' }),
    ],
    sprints: [
      aSprint({ id: 'sp1', name: 'Sprint 1', startISO: '2026-04-13', endISO: '2026-04-26', daysOff: 3, externalId: 'JIRA-S1' }),
      aSprint({ id: 'sp2', name: 'Sprint 2', startISO: '2026-04-27', endISO: '2026-05-10', externalId: 'JIRA-S2' }),
    ],
    ...overrides,
  });

// Members deliberately mix synced/local and contributing/not: the share payload
// only carries overrides for members the connector knows (those with externalId).
const team = (overrides: Partial<Team> = {}): Team =>
  aTeam({
    id: 'team_local',
    name: 'Atlas',
    externalId: 'ACME-TEAM',
    members: [
      aMember({ id: 'm1', name: 'Ada L.', externalId: 'USR-ADA' }),
      aMember({ id: 'm2', name: 'Pete O.', externalId: 'USR-PETE', nonContributing: true }),
      aMember({ id: 'm3', name: 'Local Only', nonContributing: true }),
    ],
    ...overrides,
  });

/** The plan with the team's roster: a plan is its team, members and all. */
const withRoster = (overrides: Partial<Plan> = {}) => connectorPlan({ members: team().members, externalId: 'ACME-TEAM', ...overrides });

describe('buildSharePayload', () => {
  it('returns null for a Local (non-connector) release', () => {
    expect(buildSharePayload(connectorPlan({ connector: null }), NOW)).toBeNull();
  });

  it('carries each synced member\'s nonContributing flag, skipping members without an externalId', () => {
    const payload = buildSharePayload(withRoster(), NOW)!;
    expect(payload.members).toEqual([
      { externalId: 'USR-ADA', nonContributing: false },
      { externalId: 'USR-PETE', nonContributing: true },
    ]);
  });

  it('emits an empty members list for a team with no synced members', () => {
    expect(buildSharePayload(connectorPlan(), NOW)!.members).toEqual([]);
  });

  it('captures config + events + sprints (with days off) + stream local metadata, but not items', () => {
    const payload = buildSharePayload(connectorPlan(), NOW)!;
    expect(payload.connector).toEqual({ type: 'acme', config: { project: 'ATL', board: '42' } });
    expect(payload.events).toHaveLength(2);
    expect(payload.sprints.map((s) => s.daysOff)).toEqual([3, 0]);
    // Sprint externalIds survive so days off reattach on the recipient's first sync.
    expect(payload.sprints.map((s) => s.externalId)).toEqual(['JIRA-S1', 'JIRA-S2']);
    // Per-stream local metadata travels keyed by externalId, so engineersRequired
    // reattaches after the recipient's first sync (names/items come from sync).
    expect(payload.workStreams).toEqual([{ externalId: 'EPIC-1', engineersRequired: 2, muted: false }]);
    // The frozen plannedVelocity baseline is app-local and is NOT shared — the
    // recipient stamps their own once a sprint starts.
    expect(payload.sprints.every((s) => !('plannedVelocity' in s))).toBe(true);
    expect('items' in payload).toBe(false);
  });

  it('omits streams without a declared engineersRequired (nothing to reattach)', () => {
    const payload = buildSharePayload(
      connectorPlan({
        workStreams: [
          aStream({ id: 'ws1', name: 'Payments', externalId: 'EPIC-1', engineersRequired: 2 }),
          aStream({ id: 'ws2', name: 'Search', externalId: 'EPIC-2' }),
        ],
      }),
      NOW,
    )!;
    expect(payload.workStreams).toEqual([{ externalId: 'EPIC-1', engineersRequired: 2, muted: false }]);
  });
});

describe('encode/decode round-trip', () => {
  it('decodes back to an equivalent payload', async () => {
    const payload = buildSharePayload(connectorPlan(), NOW)!;
    const decoded = await decodeSharePayload(await encodeSharePayload(payload));
    expect(decoded).toEqual(payload);
  });

  it('preserves member overrides through a round-trip', async () => {
    const payload = buildSharePayload(withRoster(), NOW)!;
    const decoded = await decodeSharePayload(await encodeSharePayload(payload));
    expect(decoded?.members).toEqual([
      { externalId: 'USR-ADA', nonContributing: false },
      { externalId: 'USR-PETE', nonContributing: true },
    ]);
  });

  it('carries an event span and its importance', async () => {
    const payload = buildSharePayload(connectorPlan(), NOW)!;
    const decoded = await decodeSharePayload(await encodeSharePayload(payload));
    expect(decoded?.events.find((e) => e.label === 'GA')).toMatchObject({ startISO: '2026-05-20', endISO: '2026-05-22', importance: 'high' });
  });

  it('reads a v4 link\'s one-day events as one-day spans at normal importance', async () => {
    const payload = buildSharePayload(connectorPlan(), NOW)!;
    const v4 = { ...payload, v: 4, events: [{ label: 'GA', dateISO: '2026-05-20', externalId: null }] };
    const decoded = await decodeSharePayload(await encodeJson(v4));
    expect(decoded?.events).toEqual([{ label: 'GA', startISO: '2026-05-20', endISO: '2026-05-20', importance: 'normal', externalId: null }]);
  });

  it('returns null for malformed input', async () => {
    // Valid base64url but not a deflate stream, then invalid base64url, then empty.
    await expect(decodeSharePayload('bm90LWEtc2hhcmU')).resolves.toBeNull();
    await expect(decodeSharePayload('not-a-valid-payload!!!')).resolves.toBeNull();
    await expect(decodeSharePayload('')).resolves.toBeNull();
  });

  it('rejects a payload missing required fields', async () => {
    const encoded = await encodeSharePayload({ v: 1, name: 'X' } as never);
    await expect(decodeSharePayload(encoded)).resolves.toBeNull();
  });
});

describe('buildShareUrl', () => {
  it('produces a #share= URL under the safe length for a normal release', async () => {
    const result = await buildShareUrl(connectorPlan(), 'https://app.example.com', NOW);
    expect(result.ok).toBe(true);
    if (result.ok) {
      // The payload rides in the fragment, never a query param: it carries connector
      // config, which must not reach a server's access log.
      expect(result.url.startsWith(`https://app.example.com/#${SHARE_PARAM}=`)).toBe(true);
      expect(result.url).not.toContain('?');
      expect(result.url.length).toBeLessThanOrEqual(MAX_URL_LENGTH);
    }
  });

  it('reports not-connector for a Local release', async () => {
    const result = await buildShareUrl(connectorPlan({ connector: null }), 'https://app.example.com', NOW);
    expect(result).toEqual({ ok: false, reason: 'not-connector' });
  });

  it('reports too-long when metadata overflows the safe URL length', async () => {
    // Labels carry a pseudo-random suffix so the guard is exercised against realistic
    // entropy: 400 identically-shaped events compress away to almost nothing, which
    // would test deflate's ratio rather than the length branch.
    const many = Array.from({ length: 4000 }, (_, i) => ({
      id: `ev${i}`,
      label: `Milestone ${i} ${((i * 2654435761) % 2 ** 32).toString(36)}`,
      startISO: `2026-05-${String((i % 28) + 1).padStart(2, '0')}`,
      endISO: `2026-05-${String((i % 28) + 1).padStart(2, '0')}`,
      importance: 'normal' as const,
      externalId: `EXT-${((i * 40503) % 2 ** 16).toString(36)}-${i}`,
    }));
    const result = await buildShareUrl(connectorPlan({ events: many }), 'https://app.example.com', NOW);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('too-long');
      expect(result.length).toBeGreaterThan(MAX_URL_LENGTH);
    }
  });
});

describe('a team share (v5)', () => {
  it("carries the team's external id, and only what is still ahead", () => {
    // Today is in Sprint 2: Sprint 1 and the event dated in it stay behind.
    const payload = buildSharePayload(withRoster(), '2026-04-28')!;
    expect(payload.externalId).toBe('ACME-TEAM');
    expect(payload.sprints.map((s) => s.externalId)).toEqual(['JIRA-S2']);
    expect(payload.events.map((e) => e.label)).toEqual(['Code freeze', 'GA']);
    expect(buildSharePayload(withRoster(), '2026-05-12')!.events.map((e) => e.label)).toEqual(['GA']);
    expect('startISO' in payload).toBe(false);
  });

  it('carries a span that began behind the current sprint but runs into it', () => {
    const plan = withRoster();
    plan.events = [anEvent({ label: 'Offsite', startISO: '2026-04-24', endISO: '2026-04-28' })];
    expect(buildSharePayload(plan, '2026-04-28')!.events.map((e) => e.label)).toEqual(['Offsite']);
  });

  it('still opens a v3 link, which carried a start date and no team id', async () => {
    const v3 = await encodeJson({ v: 3, name: 'Atlas 4.0', startISO: '2026-04-13', connector: { type: 'acme', config: {} }, events: [], sprints: [] });
    const decoded = await decodeSharePayload(v3);
    expect(decoded?.name).toBe('Atlas 4.0');
    expect(decoded?.externalId).toBeUndefined();
  });
});

describe('findSharedTeam', () => {
  const payload = buildSharePayload(withRoster(), NOW)!;
  it('finds a team the recipient already has: same connector and external id', () => {
    const mine = { id: 't1', externalId: 'ACME-TEAM', connector: { type: 'acme', config: {} } };
    expect(findSharedTeam([mine], payload)).toBe(mine);
  });
  it('matches nothing on another connector, an unsynced team, or a link without a team id', () => {
    expect(findSharedTeam([{ externalId: 'ACME-TEAM', connector: { type: 'other', config: {} } }], payload)).toBeNull();
    expect(findSharedTeam([{ externalId: null, connector: { type: 'acme', config: {} } }], payload)).toBeNull();
    expect(findSharedTeam([{ externalId: 'ACME-TEAM', connector: { type: 'acme', config: {} } }], { ...payload, externalId: undefined })).toBeNull();
  });
});
