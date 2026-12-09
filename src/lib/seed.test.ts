import { describe, expect, it } from 'vitest';
import { seed } from './seed';
import { selReleases } from '../store/selectors';
import { SCHEMA_VERSION } from '../types';
import { CANONICAL_BY_FIELD } from './connectorFields';

describe('seed', () => {
  it('produces state at the current schema version', () => {
    expect(seed().version).toBe(SCHEMA_VERSION);
  });

  it('runs its releases through the team migration: one plan per team, old ids redirected', () => {
    const state = seed();
    expect(state.awaitingSeed).toBeFalsy();
    expect(state.teams.map((t) => t.id)).toEqual(['team_core', 'team_integrations', 'team_edge']);
    expect(state.meta.releaseRedirects).toEqual({ rel_demo: 'team_core', rel_nexus: 'team_integrations', rel_edge: 'team_edge' });
    const teamIds = new Set(state.teams.map((t) => t.id));
    expect(state.items.every((i) => teamIds.has(i.teamId))).toBe(true);
  });

  it('seeds teams with plans, and items', () => {
    const state = seed();
    const releases = selReleases(state);
    const { teams } = state;
    const { items } = state;
    expect(teams.length).toBeGreaterThan(0);
    expect(releases.length).toBeGreaterThan(0);
    expect(items.length).toBeGreaterThan(0);
  });

  it('sets build: null on all items by default', () => {
    const { items } = seed();
    const missing = items.filter((i) => !('build' in i));
    expect(missing).toHaveLength(0);
  });

  it('seeds Orion 1.5 patch items on the demo release', () => {
    const { items } = seed();
    const patches = items.filter((i) => i.teamId === 'team_core' && i.build === 'Orion 1.5');
    expect(patches).toHaveLength(5);
  });

  it('seeds Nexus Beta 2 patch items on the nexus release', () => {
    const state = seed();
    const releases = selReleases(state);
    const { items } = state;
    const nexus = releases.find((r) => r.id === 'team_integrations')!;
    const carriedStreamIds = new Set(nexus.workStreams.filter((w) => w.name === 'Beta 2 Carryover').map((w) => w.id));
    // Patches sit in the 1.0 streams; exclude the Beta 2 stream's own items.
    const patches = items.filter(
      (i) => i.teamId === 'team_integrations' && i.build === 'Nexus Beta 2' && !carriedStreamIds.has(i.workStreamId ?? ''),
    );
    expect(patches).toHaveLength(3);
  });

  it('seeds a build catalog, and Nexus streams covering each deadline case', () => {
    const state = seed();
    const labels = new Set(state.builds.map((b) => b.label));
    const nexus = selReleases(state).find((r) => r.id === 'team_integrations')!;
    const deadline = (name: string) => nexus.buildDeadlines?.[nexus.workStreams.find((w) => w.name === name)!.id];
    // Every declared target is in the catalog — nothing warns.
    for (const ws of nexus.workStreams) if (ws.targetBuild) expect(labels.has(ws.targetBuild)).toBe(true);
    // On target: Data Ingestion aims at 1.0 and gets 1.0's freeze, which is the plan's.
    expect(deadline('Data Ingestion')).toMatchObject({ build: 'Nexus 1.0', missed: null, dateISO: nexus.codeFreezeISO });
    // Missed: Beta 2 froze with work left, so the stream tracks Beta 2.1.
    expect(deadline('Beta 2 Carryover')).toMatchObject({ build: 'Nexus Beta 2.1', missed: 'Nexus Beta 2' });
    // No target: no build deadline at all.
    expect(deadline('Reporting & Analytics')).toBeUndefined();
    expect(state.items.filter((i) => i.workStreamId === nexus.workStreams.find((w) => w.name === 'Beta 2 Carryover')!.id)).toHaveLength(2);
  });

  it('no stream in any demo carries the retired build field', () => {
    for (const r of selReleases(seed())) for (const ws of r.workStreams) expect('build' in ws).toBe(false);
  });

  it('all items with a non-null build belong to an expected build label', () => {
    const { items } = seed();
    const knownBuilds = new Set(['Orion 1.5', 'Nexus Beta 2', 'Edge 0.9']);
    const unknown = items.filter((i) => i.build !== null && !knownBuilds.has(i.build));
    expect(unknown).toHaveLength(0);
  });

  it('marks every demo (local) work item as HTML so the rich-text editor surfaces on any item', () => {
    const { items } = seed();
    const demoItems = items.filter((i) => i.teamId === 'team_core');
    expect(demoItems.length).toBeGreaterThan(0);
    expect(demoItems.every((i) => i.descriptionFormat === 'html')).toBe(true);
  });

  it('the rich HTML showcase item is a local (editable) item with real formatting and valid sprint placement', () => {
    const state = seed();
    const releases = selReleases(state);
    const { items } = state;
    const showcase = items.find((i) => i.subject === 'SSO login via identity provider')!;
    expect(showcase).toBeDefined();
    expect(showcase.descriptionFormat).toBe('html');
    expect(showcase.description).toContain('<h3>');
    // Local item → not synced → the modal renders the editor editable (toolbar shows).
    expect(showcase.externalId).toBeNull();
    const release = releases.find((r) => r.id === showcase.teamId)!;
    expect(release.connector).toBeNull();
    if (showcase.sprintId !== null) {
      expect(release.sprints.find((s) => s.id === showcase.sprintId)).toBeDefined();
    }
  });

  it('patch items are assigned to a valid sprint within their release', () => {
    const state = seed();
    const releases = selReleases(state);
    const { items } = state;
    const patchItems = items.filter((i) => i.build !== null);
    for (const item of patchItems) {
      const release = releases.find((r) => r.id === item.teamId);
      expect(release).toBeDefined();
      if (item.sprintId !== null) {
        const sprint = release!.sprints.find((s) => s.id === item.sprintId);
        expect(sprint).toBeDefined();
      }
    }
  });

  // The baseline is keyed by dirty-field name, and revert / push-preview look it up
  // by that name. A key the registry doesn't know reads as "no baseline": revert
  // silently restores nothing, and the push review shows an empty old value. Seeded
  // state is stamped at the current SCHEMA_VERSION, so no migration ever gets a
  // chance to correct one — the seed has to be right when it's written.
  it('keys every synced baseline by a canonical dirty-field name', () => {
    const { items } = seed();
    const synced = items.filter((i) => i.externalId != null);
    expect(synced.length).toBeGreaterThan(0);

    for (const item of synced) {
      expect(item.syncedValues).not.toBeNull();
      for (const key of Object.keys(item.syncedValues!)) {
        expect(CANONICAL_BY_FIELD.has(key)).toBe(true);
      }
    }
  });

  it('gives synced items a sprint baseline that matches their seeded sprint', () => {
    const { items } = seed();
    const synced = items.filter((i) => i.externalId != null);
    for (const item of synced) {
      expect(item.syncedValues!.sprint).toBe(item.sprintId);
    }
  });

  it('leaves local items without a baseline', () => {
    const { items } = seed();
    for (const item of items.filter((i) => i.externalId == null)) {
      expect(item.syncedValues).toBeNull();
    }
  });
});
