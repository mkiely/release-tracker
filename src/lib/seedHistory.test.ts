import { selPlans } from '../store/selectors';
import { describe, expect, it } from 'vitest';
import { DEMO_ACTIVE_SPRINT, DEMO_TEAM_ID, seed } from './seed';
import { todayISO } from './dates';
import type { AppState, Plan } from '../types';

const releaseOf = (s: AppState, id: string): Plan => selPlans(s).find((r) => r.id === id)!;
const idOf = (s: AppState, subject: string) => s.items.find((i) => i.subject === subject)!.id;
const ids = (r: { items: { id: string }[] } | null) => (r ? r.items.map((i) => i.id) : []);

describe('seeded sprint history', () => {
  const s = seed();
  const today = todayISO();

  it('elapsed sprints carry both readings, dated to their own ends', () => {
    const ended = releaseOf(s, DEMO_TEAM_ID).sprints.filter((x) => x.endISO < today);
    expect(ended).toHaveLength(DEMO_ACTIVE_SPRINT);
    for (const sp of ended) {
      expect(sp.opening?.dateISO).toBe(sp.startISO);
      expect(sp.closing?.dateISO).toBe(sp.endISO);
    }
  });

  it('the sprint underway has its opening, and leaves its closing to the live stamp', () => {
    const active = releaseOf(s, DEMO_TEAM_ID).sprints.find((x) => x.startISO <= today && today <= x.endISO)!;
    expect(active.opening?.dateISO).toBe(active.startISO);
    expect(active.closing).toBeNull();
  });

  it('leaves future sprints unobserved', () => {
    for (const sp of releaseOf(s, DEMO_TEAM_ID).sprints.filter((x) => x.startISO > today)) expect(sp).toMatchObject({ opening: null, closing: null });
  });

  it('the rate-limiting item slipped through two sprints, unfinished at each close', () => {
    const plan = releaseOf(s, DEMO_TEAM_ID);
    const id = idOf(s, 'Per-tenant rate limiting on the edge');
    for (const k of [4, 5]) {
      expect(ids(plan.sprints[k].opening)).toContain(id);
      expect(plan.sprints[k].closing!.items.find((i) => i.id === id)?.status).toBe('In Progress');
    }
    // ...and arrived in the active sprint already under way.
    expect(plan.sprints[DEMO_ACTIVE_SPRINT].opening!.items.find((i) => i.id === id)?.status).toBe('In Progress');
  });

  it('the cookie plan was pulled into its sprint after planning', () => {
    const plan = releaseOf(s, DEMO_TEAM_ID);
    const id = idOf(s, 'Define third-party cookie deprecation plan');
    expect(ids(plan.sprints[5].opening)).not.toContain(id);
    expect(ids(plan.sprints[5].closing)).toContain(id);
  });

  it('never reads an item before it was created', () => {
    const created = new Map(s.items.map((i) => [i.id, i.createdISO?.slice(0, 10)]));
    for (const r of selPlans(s)) {
      for (const sp of r.sprints) {
        for (const reading of [sp.opening, sp.closing]) {
          for (const it of reading?.items ?? []) expect(created.get(it.id)! <= reading!.dateISO).toBe(true);
        }
      }
    }
  });

  it('scope never shrinks across the seeded past — the seed adds work, it never removes it', () => {
    const totals = releaseOf(s, DEMO_TEAM_ID)
      .sprints.flatMap((sp) => [sp.opening, sp.closing])
      .filter((r) => r !== null)
      .map((r) => r!.streams.reduce((a, x) => a + x.scopePts, 0));
    expect(totals).toEqual([...totals].sort((a, b) => a - b));
  });

  it('dates seeded Blocked items from the seeded readings, like the migration does', () => {
    // Blocked in an elapsed sprint: a closing saw it, so it is dated. Blocked in the
    // sprint underway: its opening saw it Not Started, so no reading has seen it
    // blocked yet and the live stamp dates it on load — the honest lower bound.
    const endOf = new Map(selPlans(s).flatMap((r) => r.sprints.map((sp) => [sp.id, sp.endISO] as const)));
    const blocked = s.items.filter((i) => i.status === 'Blocked');
    const elapsed = blocked.filter((i) => i.sprintId && endOf.get(i.sprintId)! < today);
    expect(elapsed.length).toBeGreaterThan(0);
    for (const i of elapsed) expect(i.blockedSinceISO, i.key).toBe(endOf.get(i.sprintId!));
    for (const i of blocked.filter((b) => !elapsed.includes(b))) expect(i.blockedSinceISO, i.key).toBeNull();
  });
});
