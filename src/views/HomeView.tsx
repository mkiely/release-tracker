import type { HomeViewProps, ReleaseCardData } from '../hooks/useHomeView';
import { planStartISO } from '../lib/plan';
import { Brand, TopBar } from '../components/AppChrome';
import { Icon } from '../components/Icon';
import { Meter } from '../components/Badges';
import { EmptyState } from '../components/EmptyState';
import { IconButton, PButton, PField, PInput, PSelect } from '../components/primitives';
import { capabilitySummary, missingCapabilities } from '../lib/connectorFields';
import { fmtShort } from '../lib/dates';
import styles from '../routes/Home.module.css';

function ReleaseCard({
  data,
  onNavigate,
  onDelete,
}: {
  data: ReleaseCardData;
  onNavigate: () => void;
  onDelete: (e: React.MouseEvent) => void;
}) {
  const { release: r, team, itemCount, doneRatio, connLabel } = data;
  return (
    <div
      className={`card ${styles.releaseCard}`}
      onClick={onNavigate}
      style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
        <div
          style={{
            fontWeight: 'var(--rt-fw-bold)',
            fontSize: 'var(--rt-fs-lg)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            flex: '1 1 auto',
            minWidth: 0,
          }}
        >
          {r.name}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: '0 0 auto' }}>
          <span style={{ fontSize: 'var(--rt-fs-sm)', fontWeight: 'var(--rt-fw-bold)', color: 'var(--rt-t2)' }}>{Math.round(doneRatio * 100)}%</span>
          <IconButton icon={Icon.trash} title="Clear plan" onClick={onDelete} className="t3" />
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 7, color: 'var(--rt-t3)', fontSize: 'var(--rt-fs-base)', whiteSpace: 'nowrap' }}>
        {Icon.team}
        <span>{team ? `${team.members.length} ${team.members.length === 1 ? 'member' : 'members'}` : '—'}</span>
        {connLabel && (
          <span className="tag" style={{ marginLeft: 'auto', flex: '0 0 auto' }}>
            {connLabel}
          </span>
        )}
      </div>
      <Meter v={doneRatio} />
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--rt-fs-sm)', color: 'var(--rt-t3)' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          {Icon.stream}
          {r.workStreams.length}
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          {Icon.item}
          {itemCount}
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          {Icon.cal}
          {fmtShort(planStartISO(r))}
        </span>
      </div>
    </div>
  );
}

/** The home screen: a connect-a-team form and a card per team plan. The entry
 *  point, so it's also where a first-run user meets the app. A plan only starts
 *  from a connector; without one, the demo data is the whole app. */
export function HomeView({
  releases,
  name,
  connectors,
  connType,
  meta,
  config,
  canCreate,
  isDev,
  onSetName,
  onSetConnType,
  onSetConfig,
  onCreate,
  onLoadDemo,
  onDeleteRelease,
  onNavigateToRelease,
  onNavigateToTeams,
  onNavigateToPortfolio,
}: HomeViewProps) {
  return (
    <div className="screen">
      <TopBar
        left={<Brand />}
        title={null}
        right={
          <div style={{ display: 'flex', gap: 8 }}>
            {isDev && (
              <PButton variant="subtle" sm onClick={onLoadDemo}>
                Load demo data
              </PButton>
            )}
            <PButton variant="subtle" sm icon={Icon.release} onClick={onNavigateToPortfolio}>
              Portfolio
            </PButton>
            <PButton variant="subtle" sm icon={Icon.team} onClick={onNavigateToTeams}>
              Teams
            </PButton>
          </div>
        }
      />
      <div
        style={{
          flex: 1,
          overflow: 'auto',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          padding: '40px 28px',
          gap: 40,
        }}
      >
        <div style={{ width: 440, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 22 }}>
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontSize: 'var(--rt-fs-display)', fontWeight: 'var(--rt-fw-heading)', letterSpacing: '-0.02em' }}>Connect a team</div>
            <div style={{ fontSize: 'var(--rt-fs-md)', color: 'var(--rt-t3)', marginTop: 5 }}>Its sprints, work streams and roster come from the connector.</div>
          </div>
          <div className="card" style={{ width: '100%', padding: 24, display: 'flex', flexDirection: 'column', gap: 16 }}>
            {connectors.length === 0 ? (
              <EmptyState>
                No connector is available. Start the sync service to connect a team.
              </EmptyState>
            ) : (
              <>
                <PField label="Team name">
                  <PInput
                    value={name}
                    placeholder="e.g. Platform Core"
                    onChange={(e) => onSetName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && canCreate) onCreate();
                    }}
                  />
                </PField>
                <PField label="Connector" hint="where the team's work lives">
                  <PSelect value={connType} onChange={(e) => onSetConnType(e.target.value)}>
                    {connectors.map((c) => (
                      <option key={c.type} value={c.type}>
                        {c.label}
                      </option>
                    ))}
                  </PSelect>
                </PField>
              </>
            )}
            {meta && (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 14,
                  padding: '14px 14px 2px',
                  borderLeft: '2px solid var(--rt-line)',
                  marginLeft: 2,
                }}
              >
                {/* Bind-time capability handshake: what this connector supports,
                    and which app features will degrade if its catalog misses a
                    semantic concept. */}
                {(capabilitySummary(meta) || missingCapabilities(meta.itemTypes).length > 0) && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 'var(--rt-fs-xs)', lineHeight: 'var(--rt-lh-normal)' }}>
                    {capabilitySummary(meta) && <span className="t3">{capabilitySummary(meta)}</span>}
                    {missingCapabilities(meta.itemTypes).map((m) => (
                      <span key={m.concept} style={{ color: 'var(--rt-st-bl-text)' }}>
                        {m.impact}
                      </span>
                    ))}
                  </div>
                )}
                {meta.configFields.map((f) => (
                  <PField key={f.key} label={f.label} hint={f.required ? undefined : 'optional'}>
                    <PInput
                      type={f.type ?? 'text'}
                      value={config[f.key] ?? ''}
                      placeholder={f.hint}
                      onChange={(e) => onSetConfig(f.key, e.target.value)}
                    />
                  </PField>
                ))}
              </div>
            )}
            {connectors.length > 0 && (
              <PButton onClick={onCreate} disabled={!canCreate} style={{ justifyContent: 'center', marginTop: 4 }}>
                Connect team
              </PButton>
            )}
          </div>
        </div>
        <div style={{ width: '100%', maxWidth: 920 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
            <span className="tag">Your teams · {releases.length}</span>
          </div>
          {releases.length === 0 ? (
            <EmptyState style={{ padding: 30 }}>No teams yet — connect one above.</EmptyState>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 16 }}>
              {releases.map((d) => (
                <ReleaseCard
                  key={d.release.id}
                  data={d}
                  onNavigate={() => onNavigateToRelease(d.release.id)}
                  onDelete={(e) => onDeleteRelease(e, d.release)}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
