// The demo: one team, Halcyon Platform, with a plan full enough to show every
// shape the screens exist to read.
//
// Until the team model there were three seeded releases: two demos tuned to tell a
// coherent story (Orion, Nexus) and a third that was not a demo at all, one work
// stream per awkward shape, kept for validating against (Edge Cases). Since a team
// owns one continuing plan, the three became three teams, two of them pretending to
// be connected to an Acme backend that had never heard of them. This replaces them
// with one team that does both jobs: its streams have believable names and tell one
// story, and each is still one row in a table that says which case it covers.
//
// The team is local (no connector). Local mode is demo-only, and a local team can't
// be overwritten by a sync; the connected demo is work-truck's Acme fixture.
//
// It is authored as a team directly. Nothing here passes through the v33 → v34
// migration, which is for real stores.
//
// Everything is anchored to the Monday on or before today, so the story is the same
// on any day: sprint 7 of 12 is underway, in its second week, with six ended sprints
// behind it and five ahead. No randomness, so the tests can pin its figures.

import { SCHEMA_VERSION, SPRINT_LEN_DAYS, type AppState, type Build, type Member, type PlanningState, type Sprint, type Status, type Team, type WorkItem, type WorkStream } from '../types';
import { planOf } from './plan';
import { addDays, dOf, todayISO } from './dates';
import { seedSprintHistory, type SeedStory } from './seedHistory';
import { blockedSinceFromReadings } from './sprintHistory';

export const DEMO_TEAM_ID = 'team_demo';

/** Calendar lengths, in days. Whole weeks, so every sprint starts on a Monday; the
 *  short holiday week and the three-week hardening sprint keep the variable-length
 *  calendar a connector can send on screen. */
const SPRINT_LENGTHS = [14, 14, 7, 14, 14, 21, 14, 14, 14, 14, 14, 14];
/** Days off by sprint index, so effective capacity isn't uniformly 100%. */
const DAYS_OFF: Record<number, number> = { 4: 2, 8: 3, 10: 1 };
/** The sprint underway. Its first Monday is a week before this week's. */
export const DEMO_ACTIVE_SPRINT = 6;

/**
 * One work stream, as data.
 *
 * `occupancy` is one character per sprint: a digit for "this many items here" and
 * `.` for a deliberately empty sprint. `'221....221..'` is two runs of work with a
 * gap between them. Reading the coverage is reading this column, and adding the
 * next case is one row.
 *
 * Statuses follow the calendar unless the row says otherwise: an ended sprint's
 * items are Complete, the sprint underway cycles through `active`, and later ones
 * are Not Started. The exceptions the story needs (blocked, slipped, patches) are
 * placed by hand below the table.
 */
interface StreamCase {
  name: string;
  /** What this row exercises. Not rendered; it's for whoever validates against the
   *  demo, and for the next person wondering whether a case is already covered. */
  covers: string;
  occupancy: string;
  engineersRequired: number | null;
  planningState?: PlanningState;
  muted?: boolean;
  /** A build label from {@link demoBuilds}. */
  targetBuild?: string | null;
  /** Days after the plan start; overrides the build deadline. */
  freezeOffsetDays?: number;
  /** Cycled across the stream's items. `null` is the unestimated path. */
  points: number[] | null;
  /** The sprint underway's statuses, cycled. */
  active?: Status[];
  /** Overrides the calendar rule for every item. */
  statuses?: Status[];
  /** Items land in this build (WorkItem.build). */
  itemBuild?: string;
  subjects: string[];
}

// Sprint index → offset (days) from the plan start.
const startOffsets = SPRINT_LENGTHS.map((_, i) => SPRINT_LENGTHS.slice(0, i).reduce((a, n) => a + n, 0));
const PLAN_DAYS = startOffsets[startOffsets.length - 1] + SPRINT_LENGTHS[SPRINT_LENGTHS.length - 1];
/** A Friday: the end of the working week before sprint `k` starts. */
const fridayBefore = (k: number) => startOffsets[k] - 3;

/** The build line, as offsets from the plan start. 'Halcyon 3.0 Beta' froze and
 *  retired; its line's next open build is 'Halcyon 3.0 Beta 2', so a stream that
 *  missed the Beta tracks Beta 2 (lib/buildDeadline.ts). 3.1 freezes after 3.0,
 *  which is what lets a 3.1 stream hold its engineers after 3.0's have let go. */
const BUILDS: { label: string; offset: number | null; retired: boolean }[] = [
  { label: 'Halcyon 2.8', offset: -10, retired: true },
  { label: 'Halcyon 3.0 Beta', offset: fridayBefore(4), retired: true },
  { label: 'Halcyon 3.0 Beta 2', offset: fridayBefore(8), retired: false },
  { label: 'Halcyon 3.0', offset: fridayBefore(10), retired: false },
  { label: 'Halcyon 3.1', offset: PLAN_DAYS - 3, retired: false },
  { label: 'Halcyon 3.2', offset: null, retired: false },
];

const STREAMS: StreamCase[] = [
  {
    name: 'Checkout API',
    covers: 'More work than two engineers finish by the 3.0 freeze: at-risk, with points parked after the freeze and the freeze tick mid-bar.',
    occupancy: '111122212311',
    engineersRequired: 2,
    targetBuild: 'Halcyon 3.0',
    points: [5, 3, 8, 5, 3, 5, 2],
    subjects: ['Tokenize card vault', 'Idempotent charge endpoint', '3-D Secure handshake', 'Refund and partial refund flow', 'Webhook retry queue', 'Multi-currency rounding', 'Dispute evidence upload', 'Settlement reconciliation job', 'PCI scope audit hooks', 'Rate limit per merchant', 'Apple Pay and Google Pay adapter', 'Saved payment methods UI', 'Decline reason taxonomy', 'Split tender at checkout', 'Receipt email templates', 'Chargeback alerts', 'Fraud score passthrough', 'Payment links', 'Checkout load test', 'Post-GA dashboard tuning'],
  },
  {
    name: 'Search Revamp',
    covers: 'Finished early: every item complete ahead of the 3.0 freeze, scope settled and its engineers released (0). It reads Complete · Awaiting freeze until 3.0 freezes, then Closed out, and the summary of work in flight leaves it out.',
    occupancy: '22133.......',
    targetBuild: 'Halcyon 3.0',
    engineersRequired: 0,
    planningState: 'complete',
    points: [3, 2, 5, 3],
    subjects: ['Typeahead suggestions', 'Relevance ranking model', 'Faceted filter sidebar', 'Synonym dictionary', 'Search analytics events', 'Index backfill job', 'Zero-result fallbacks', 'Spelling correction', 'Query rewrite rules', 'Search result snippets', 'Ranking A/B harness', 'Index alias cutover'],
  },
  {
    name: 'API Gateway',
    covers: "Declared its scope settled in sprint 4, then grew (the History tab's growth), holds more engineers than its scope needs (over-reserved), and owns the chronic carry-over item.",
    occupancy: '1111121.....',
    engineersRequired: 1,
    planningState: 'complete',
    targetBuild: 'Halcyon 3.0',
    points: [3, 5, 2, 3],
    active: ['Complete'],
    subjects: ['Route configuration', 'Auth middleware', 'Rate limiting policies', 'Request transformation', 'Response caching layer', 'OpenAPI spec generation', 'Circuit breaker logic', 'Retry and timeout tuning', 'API versioning strategy', 'Traffic routing rules', 'Canary routing'],
  },
  {
    name: 'Data Ingestion',
    covers: 'Gapped delivery: two runs of work with four empty sprints between them. The timeline draws two bars, not one spanning the gap.',
    occupancy: '22.....221..',
    engineersRequired: 1,
    targetBuild: 'Halcyon 3.0',
    points: [3, 5, 2],
    subjects: ['Schema registry setup', 'Kafka topic configuration', 'Dead letter queue handler', 'Backfill pipeline', 'Data validation rules', 'Schema evolution for v2 envelope', 'Partition rebalancing safeguards', 'Backpressure tuning', 'Cold-path archival', 'Lag monitoring alerts'],
  },
  {
    name: 'Auth & SSO',
    covers: 'Thin planning: an engineer held, and nothing written past next sprint. Under-planned, with the alarm.',
    occupancy: '111111.1....',
    engineersRequired: 1,
    targetBuild: 'Halcyon 3.0',
    points: [3, 2],
    active: ['In Progress'],
    subjects: ['OIDC provider integration', 'JWT validation service', 'Token refresh flow', 'SAML assertion handler', 'Group membership sync', 'MFA enforcement rules', 'Session expiry handling', 'Permission scopes audit'],
  },
  {
    name: 'Reporting & Analytics',
    covers: 'Planning deferred while research is pending: reads under-planned but the alarm stays quiet. No target build, and its own earlier freeze (the "+N" header and the freeze editor).',
    occupancy: '...11111....',
    engineersRequired: 1,
    planningState: 'deferred',
    freezeOffsetDays: fridayBefore(9),
    points: [3, 5],
    subjects: ['Dashboard framework setup', 'KPI metric definitions', 'Data export pipeline', 'Report scheduling system', 'Cohort analysis queries'],
  },
  {
    name: 'Beta Carryover',
    covers: "Aimed at the 3.0 Beta, which froze with work left: it now tracks Beta 2, and the missed-target chip shows beside its verdict.",
    occupancy: '...1121.....',
    engineersRequired: 1,
    targetBuild: 'Halcyon 3.0 Beta',
    itemBuild: 'Halcyon 3.0 Beta',
    points: [3, 5, 2],
    subjects: ['Migrate legacy session store off Redis 5', 'Beta feedback: checkout copy fixes', 'Beta crash: null cart on resume', 'Decommission Beta feature flags', 'Beta telemetry cleanup'],
  },
  {
    name: 'Mobile SDK',
    covers: 'Aims at 3.1, which freezes after 3.0, so it keeps its engineers after the 3.0 streams have let theirs go: time-varying contention.',
    occupancy: '....11122332',
    engineersRequired: 1,
    targetBuild: 'Halcyon 3.1',
    points: [3, 5, 3, 2],
    subjects: ['Client SDK scaffolding', 'Code sample library', 'Offline cache layer', 'Push notification bridge', 'SDK versioning toolchain', 'Error code documentation', 'Integration test harness', 'Developer portal pages', 'Biometric login', 'Deep link router', 'Crash reporting hooks', 'Changelog automation', 'Release candidate soak', 'Store listing assets', 'Accessibility pass', 'Localization strings'],
  },
  {
    name: 'Legacy Roll-up',
    covers: "Muted: greyscale, sorts last, and its points and three engineers leave every team-level figure. Heavy enough that counting it would change the verdicts.",
    occupancy: '.1.1.1.1.1.1',
    engineersRequired: 3,
    muted: true,
    points: [8],
    statuses: ['Not Started'],
    subjects: ['Legacy admin console upkeep'],
  },
  {
    name: 'Research Spikes',
    covers: 'Real work with no estimates: the bar draws but never fills, and the verdict is unestimated rather than a guess.',
    occupancy: '....233.....',
    engineersRequired: 1,
    targetBuild: 'Halcyon 3.0',
    points: null,
    statuses: ['Complete', 'In Progress', 'Not Started'],
    subjects: ['Spike: event sourcing for ledger', 'Spike: edge caching vendors', 'Spike: on-device ML ranking', 'Spike: GraphQL federation', 'Spike: passkeys', 'Spike: WASM image pipeline', 'Spike: cost of multi-region', 'Spike: feature-flag vendor'],
  },
  {
    name: 'Platform Reserve',
    covers: 'An engineer held against no work at all: the unplanned verdict, and the prompt to write the work.',
    occupancy: '............',
    engineersRequired: 1,
    targetBuild: 'Halcyon 3.0',
    points: [],
    subjects: [],
  },
  {
    name: 'Webhooks',
    covers: 'Engineers not set ("Not assessed"), aiming at an undated build, with one item in the last sprint: the timeline bar\'s minimum width.',
    occupancy: '...........1',
    engineersRequired: null,
    targetBuild: 'Halcyon 3.2',
    points: [8],
    subjects: ['Webhook delivery log viewer'],
  },
];

/** What happened differently in the six ended sprints (see seedHistory.ts). */
const STORY: SeedStory = {
  // Two sprints running: the chronic carry-over the History tab exists to surface.
  slipped: {
    'Per-tenant rate limiting on the edge': [4, 5],
    'Security audit findings: triage and assign': [5],
  },
  addedMidSprint: ['Define third-party cookie deprecation plan'],
  // API Gateway wrote its tickets as it went, then settled its scope at
  // sprint 4. What it gained after that is growth; everything before is planning.
  // Search Revamp declared complete as its last tickets went in, so it never grew.
  declaredComplete: { 'API Gateway': 3, 'Search Revamp': 4 },
};

/** The rich HTML descriptions: one per kind of formatting the editor renders. */
const SSO_HTML = `<h3>Overview</h3>
<p>Implement SSO login via an external identity provider (IdP) using OIDC. Users authenticate through the IdP and receive a session cookie valid for <code>8h</code> of inactivity.</p>
<h3>Acceptance criteria</h3>
<ul>
  <li>Users can <strong>log in</strong> via SSO from the login page</li>
  <li>Session expires after <code>8h</code> of inactivity and <code>24h</code> absolute</li>
  <li>Failed attempts are logged with <em>reason code</em> and timestamp</li>
  <li>Deep-link redirect preserved through the auth flow (<code>?next=</code> param)</li>
</ul>
<h3>Technical notes</h3>
<ol>
  <li>Initiate the auth redirect with <code>state</code> and <code>nonce</code></li>
  <li>Validate the <code>id_token</code> (signature, <code>aud</code>, expiry)</li>
  <li>Mint the session cookie via <code>SessionService.create()</code></li>
</ol>
<blockquote>See the <a href="#">provider matrix</a> for IdP-initiated login and just-in-time provisioning.</blockquote>
<h3>Test plan</h3>
<table>
  <thead><tr><th>Scenario</th><th>Expected</th></tr></thead>
  <tbody>
    <tr><td>Happy path SSO login</td><td>Session cookie set, redirect to <code>?next</code></td></tr>
    <tr><td>Invalid <code>id_token</code> signature</td><td>401 and reason logged</td></tr>
    <tr><td>Session idle &gt; 8h</td><td>Redirected to login on next request</td></tr>
  </tbody>
</table>`;

const RATE_LIMIT_HTML = `<p>Move rate limiting from the origin services to the edge gateway, keyed per tenant rather than per IP, with a sliding window.</p>
<ul>
  <li>Default limits: <code>100 req/min</code> (free), <code>1000 req/min</code> (pro)</li>
  <li>Exceeding the limit returns <code>429</code> with a <code>Retry-After</code> header</li>
  <li>Overrides per tenant without a deploy</li>
</ul>
<table>
  <thead><tr><th>Phase</th><th>Scope</th></tr></thead>
  <tbody>
    <tr><td>1</td><td>Shadow mode: log would-be <code>429</code>s</td></tr>
    <tr><td>2</td><td>Enforce for free tier</td></tr>
    <tr><td>3</td><td>Enforce for all tiers</td></tr>
  </tbody>
</table>
<blockquote>Slipped twice: phase 1 found two large tenants near the free-tier ceiling.</blockquote>`;

/** Items the table can't express, by sprint index (null = no sprint). */
interface Placed {
  stream: string | null;
  sprint: number | null;
  subject: string;
  status: Status;
  points: number | null;
  build?: string;
  html?: string;
  /** The sprint whose start dates its creation, when that isn't its own. */
  createdIn?: number;
}

const PLACED: Placed[] = [
  // The chronic carry-over: slipped through sprints 5 and 6 (STORY).
  { stream: 'API Gateway', sprint: 6, subject: 'Per-tenant rate limiting on the edge', status: 'In Progress', points: 5, html: RATE_LIMIT_HTML, createdIn: 4 },
  { stream: 'Auth & SSO', sprint: 6, subject: 'SSO login via identity provider', status: 'Not Started', points: 5, html: SSO_HTML },
  // Patches carried from the 2.8 build.
  { stream: 'Checkout API', sprint: 6, subject: 'Fix decimal rounding on EUR refunds', status: 'In Progress', points: 3, build: 'Halcyon 2.8' },
  { stream: 'Checkout API', sprint: 7, subject: 'Hotfix: Apple Pay session expiry', status: 'Not Started', points: 3, build: 'Halcyon 2.8' },
  { stream: 'Auth & SSO', sprint: 6, subject: 'Backport JWT clock-skew tolerance', status: 'Under Review', points: 2, build: 'Halcyon 2.8' },
  // Blocked in an ended sprint and left there (dated from that sprint's close), and
  // blocked in the sprint underway (dated by the live stamp on load).
  { stream: 'Checkout API', sprint: 4, subject: 'Card vault key rotation: waiting on HSM vendor', status: 'Blocked', points: 5 },
  { stream: 'Mobile SDK', sprint: 6, subject: 'App Store review for the SDK sample app', status: 'Blocked', points: 2 },
  // A zero is an estimate, not a missing one: this shows as 0, not as unpointed.
  { stream: 'Checkout API', sprint: 6, subject: 'Rename payment feature flag', status: 'Complete', points: 0 },
  // No stream: the Unassigned screen. One was pulled in mid-sprint, one slipped.
  { stream: null, sprint: 5, subject: 'Define third-party cookie deprecation plan', status: 'Complete', points: 3 },
  { stream: null, sprint: 6, subject: 'Security audit findings: triage and assign', status: 'In Progress', points: 5, createdIn: 5 },
  { stream: null, sprint: 8, subject: 'Accessibility audit follow-ups', status: 'Not Started', points: 3 },
  // No sprint: the backlog, with and without a stream and an estimate.
  { stream: null, sprint: null, subject: 'Migrate internal tooling to the new auth provider', status: 'Not Started', points: 2 },
  { stream: 'Checkout API', sprint: null, subject: 'Saved-cart recovery emails', status: 'Not Started', points: 3 },
  { stream: 'Mobile SDK', sprint: null, subject: 'Explore offline mode for checkout', status: 'Not Started', points: null },
];

const MEMBERS: { name: string; nonContributing?: boolean }[] = [
  { name: 'Ada L.' }, { name: 'Marco P.' }, { name: 'Wei C.' }, { name: 'Devi R.' }, { name: 'Tom B.' }, { name: 'Cass L.' },
  // An engineering manager and a product manager: on the roster, out of capacity.
  { name: 'Yara F.', nonContributing: true }, { name: 'Dev A.', nonContributing: true },
];

/** Monday on or before `iso`. */
const mondayOf = (iso: string): string => addDays(iso, -((dOf(iso).getDay() + 6) % 7));

/** The demo's build catalog, as of `today`. */
export function demoBuilds(today: string): Build[] {
  const start = planStart(today);
  return BUILDS.map((b) => ({
    externalId: null,
    label: b.label,
    freezeISO: b.offset === null ? null : addDays(start, b.offset),
    retired: b.retired,
  }));
}

/** The plan's first day: sprint 7 began the Monday before this week's. */
const planStart = (today: string): string => addDays(mondayOf(today), -7 - startOffsets[DEMO_ACTIVE_SPRINT]);

/** The coverage table, for tests to assert against rather than re-list. */
export const DEMO_STREAM_CASES: readonly { name: string; occupancy: string }[] = STREAMS.map(({ name, occupancy }) => ({ name, occupancy }));

export function seed(today: string = todayISO()): AppState {
  const start = planStart(today);

  const members: Member[] = MEMBERS.map((m, i) => ({ id: `m_demo_${i + 1}`, name: m.name, externalId: null, nonContributing: m.nonContributing ?? false }));
  const engineers = members.filter((m) => !m.nonContributing);

  const sprints: Sprint[] = SPRINT_LENGTHS.map((len, i) => ({
    id: `sp_demo_${i + 1}`,
    name: `Sprint ${i + 1}`,
    startISO: addDays(start, startOffsets[i]),
    endISO: addDays(start, startOffsets[i] + len - 1),
    daysOff: DAYS_OFF[i] ?? 0,
    externalId: null,
    // Stamped on load for the sprints that have started (store/migrate stampSprints).
    plannedVelocity: null,
    opening: null,
    closing: null,
  }));

  const streams: WorkStream[] = STREAMS.map((c, i) => ({
    id: `ws_demo_${i + 1}`,
    name: c.name,
    externalId: null,
    engineersRequired: c.engineersRequired,
    planningState: c.planningState ?? 'open',
    muted: c.muted ?? false,
    targetBuild: c.targetBuild ?? null,
    externalUrl: null,
    codeFreezeISO: c.freezeOffsetDays != null ? addDays(start, c.freezeOffsetDays) : null,
  }));
  const streamId = (name: string) => streams.find((w) => w.name === name)!.id;

  // Created / last-modified instants: a few days before the sprint the item was
  // written for, spread across the day. Work written for a sprint still ahead was
  // written already, so nothing claims a time after the start of `today`: those are
  // pulled back into the days before it. No wall clock, so one day seeds one plan.
  // Local items have no author (WorkItem.createdBy).
  const cap = dOf(today).getTime();
  let n = 0;
  const stamps = (anchorISO: string) => {
    const k = n++;
    let created = dOf(addDays(anchorISO, -(3 + (k % 6))));
    created.setHours(9 + (k % 8), (k * 13) % 60, 0, 0);
    if (created.getTime() >= cap) created = new Date(cap - (1 + (k % 9)) * 13 * 3_600_000);
    const updated = new Date(Math.min(created.getTime() + ((1 + (k % 9)) * 24 + (k % 5)) * 3_600_000, cap - 3_600_000));
    return { createdISO: created.toISOString(), updatedISO: new Date(Math.max(updated.getTime(), created.getTime())).toISOString() };
  };

  const items: WorkItem[] = [];
  const add = (p: { stream: string | null; sprint: number | null; subject: string; status: Status; points: number | null; build?: string | null; html?: string; createdIn?: number }) => {
    const seq = items.length;
    // Round-robin over the engineers, with every seventh item left unassigned.
    const assignee = seq % 7 === 6 ? null : engineers[seq % engineers.length].id;
    const anchor = sprints[p.createdIn ?? p.sprint ?? 0].startISO;
    items.push({
      id: `it_demo_${seq + 1}`,
      teamId: DEMO_TEAM_ID,
      workStreamId: p.stream ? streamId(p.stream) : null,
      sprintId: p.sprint === null ? null : sprints[p.sprint].id,
      key: `HAL-${101 + seq}`,
      subject: p.subject,
      description: p.html ?? '',
      // Every local item is HTML, so any one opens the rich-text editor.
      descriptionFormat: 'html',
      status: p.status,
      points: p.points,
      externalId: null,
      assignedMemberId: assignee,
      build: p.build ?? null,
      externalUrl: null,
      dirtyFields: [],
      syncedValues: null,
      itemType: null,
      createdBy: null,
      blockedSinceISO: null,
      ...stamps(anchor),
    });
  };

  for (const c of STREAMS) {
    if (c.occupancy.length !== sprints.length) {
      // A mis-typed row would silently under-cover the very case it was added for.
      throw new Error(`Demo stream "${c.name}": occupancy must be ${sprints.length} characters, got ${c.occupancy.length}`);
    }
    const active = c.active ?? ['In Progress', 'Under Review', 'Not Started'];
    let nth = 0;
    let activeNth = 0;
    [...c.occupancy].forEach((ch, k) => {
      if (ch === '.') return;
      for (let i = 0; i < Number(ch); i++) {
        const status: Status = c.statuses
          ? c.statuses[nth % c.statuses.length]
          : k < DEMO_ACTIVE_SPRINT
            ? 'Complete'
            : k > DEMO_ACTIVE_SPRINT
              ? 'Not Started'
              : active[activeNth++ % active.length];
        const subject = c.subjects.length > 1 ? c.subjects[nth % c.subjects.length] : `${c.subjects[0]} ${nth + 1}`;
        add({ stream: c.name, sprint: k, subject, status, points: c.points ? c.points[nth % c.points.length] : null, build: c.itemBuild });
        nth++;
      }
    });
  }
  PLACED.forEach((p) => add(p));

  const builds = demoBuilds(today);
  const at = (offset: number) => addDays(start, offset);
  const day = (iso: string) => ({ startISO: iso, endISO: iso });

  const team: Team = {
    id: DEMO_TEAM_ID,
    name: 'Halcyon Platform',
    velocity: 34,
    members,
    externalId: null,
    workStreams: streams,
    events: [
      { id: 'ev_demo_1', label: 'Kickoff', ...day(at(0)), importance: 'normal', externalId: null },
      { id: 'ev_demo_2', label: 'Beta', ...day(at(fridayBefore(4))), importance: 'high', externalId: null },
      // Wed–Thu of sprint 6's second week: a multi-day event inside one sprint.
      { id: 'ev_demo_3', label: 'Design review', startISO: at(startOffsets[5] + 9), endISO: at(startOffsets[5] + 10), importance: 'low', externalId: null },
      // Thu to the next Tue: a span that crosses the boundary into sprint 9, so it
      // shows on both rows.
      { id: 'ev_demo_7', label: 'Team offsite', startISO: at(startOffsets[8] - 4), endISO: at(startOffsets[8] + 1), importance: 'normal', externalId: null },
      { id: 'ev_demo_4', label: 'Beta 2', ...day(at(fridayBefore(8))), importance: 'high', externalId: null },
      { id: 'ev_demo_5', label: 'RC cut', ...day(at(startOffsets[10])), importance: 'normal', externalId: null },
      { id: 'ev_demo_6', label: 'GA', ...day(at(PLAN_DAYS - 3)), importance: 'high', externalId: null },
    ],
    sprints,
    connector: null,
    sync: null,
    sprintLengthDays: SPRINT_LEN_DAYS,
  };

  // The past, so the History surfaces have something true-to-shape from first load.
  const observed: Team = { ...team, sprints: seedSprintHistory(planOf(team, today, builds), team, items, today, STORY) };
  // Blocked items are dated from those readings, exactly as the v33 migration dated
  // real ones; one the readings never saw blocked is left to the live stamp.
  const plan = planOf(observed, today, builds);
  const dated = items.map((it) => (it.status === 'Blocked' ? { ...it, blockedSinceISO: blockedSinceFromReadings(plan, it.id) } : it));

  return {
    version: SCHEMA_VERSION,
    teams: [observed],
    items: dated,
    builds,
    meta: { lastSyncISO: null },
  };
}
