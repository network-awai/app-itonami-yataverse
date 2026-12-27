// JUN-1882 (parent JUN-1843, Bot item 1629): E2EE Private-Twin x Public-Twin Local JOIN View
// Route: /ontology/private-twin
// Sumi & Washi Scientific Monograph (AWAI-4700) x 5-pattern Digital-Twin Views:
//   1. Explorer (Authorized local JOIN rows, OSP drop count only, PSP null masking, Marking propagation)
//   2. Vertex (Pure SVG bipartite graph separated by Client Memory Boundary, 0 B leaked)
//   3. Map (Schematic domain & storage-plane topology — ZERO external map APIs, ZERO lat/lng)
//   4. Quiver (5-preset SVG analytics, Encrypted Pack Storage Planner, Mikakunin gaps)
//   5. Notebook (Living Research Notebook [01]-[04] read-only B2 /ontology/sql)
import { useMemo, useState } from 'react';
import { readStoredTheme, writeStoredTheme, type YataverseTheme } from '../atg/theme.mts';
import {
  CANONICAL_DANGO_DELEGATIONS,
  CANONICAL_KEY_CUSTODY,
  CANONICAL_MARKINGS,
  CANONICAL_MIKAKUNIN,
  CANONICAL_STORAGE_PROFILES,
  DEFAULT_SIMULATION_NOW_ISO,
  POST_EXPIRY_SIMULATION_NOW_ISO,
  PRINCIPAL_PRESETS,
  PRIVATE_TWIN_NOTEBOOK_CELLS,
  PRIVATE_TWIN_PROVENANCE,
  REVOCATION_CAVEAT,
  REVOCATION_CAVEAT_DETAIL,
  SYNTHETIC_PUBLIC_TWIN_ANCHORS,
  assertReadOnlySelectSql,
  buildPrivatePackStoragePlan,
  computeBipartiteJoinGraphLayout,
  normalizeSqlRows,
  runPrincipalPresetSimulation,
  summarizeAllPresets,
  type CustodyPlatform,
  type PrincipalPresetId,
  type StorageWorkloadKind,
} from './private-twin-logic.mts';

type TwinTab = 'explorer' | 'vertex' | 'map' | 'quiver' | 'notebook';

interface CellState {
  sql: string;
  busy: boolean;
  error: string | null;
  columns: string[];
  rows: Record<string, unknown>[];
  elapsedMs: number | null;
}

const BASIS_CID = PRIVATE_TWIN_PROVENANCE.basisCid;

async function runLiveB2Sql(
  query: string,
): Promise<{ columns: string[]; rows: Record<string, unknown>[]; elapsedMs: number }> {
  const checked = assertReadOnlySelectSql(query);
  const t0 = performance.now();
  const res = await fetch('/ontology/sql', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ cid: BASIS_CID, query: checked }),
  });
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    const errMsg = typeof body?.error === 'string' ? body.error : 'HTTP ' + res.status;
    throw new Error('SQL request failed: ' + errMsg);
  }
  const rows = normalizeSqlRows(body);
  const target = (
    body?.result && typeof body.result === 'object' ? body.result : body
  ) as Record<string, unknown>;
  const columns = Array.isArray(target?.columns)
    ? target.columns.map((c) =>
        typeof c === 'string' ? c : String((c as Record<string, unknown>)?.name ?? ''),
      )
    : rows.length > 0
      ? Object.keys(rows[0]!)
      : [];
  return { columns, rows, elapsedMs: Math.round(performance.now() - t0) };
}

function renderFieldValue(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (Array.isArray(value)) return value.join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function FieldTable(props: {
  title: string;
  record: Readonly<Record<string, unknown>>;
}) {
  const entries = Object.entries(props.record);
  return (
    <div className="pt-panel" style={{ padding: '0.68rem 0.85rem', marginBottom: '0.6rem' }}>
      <h4 style={{ margin: '0 0 0.4rem', fontSize: '0.84rem', fontFamily: 'var(--yv-serif)', fontWeight: 400 }}>
        {props.title}
      </h4>
      <div className="pt-table-wrap">
        <table className="pt-table">
          <tbody>
            {entries.map(([k, v]) => (
              <tr key={k}>
                <th style={{ width: '38%' }}>{k}</th>
                <td>
                  {v === null ? (
                    <span className="pt-badge pt-badge-null" data-psp-null="true">
                      null (PSP masked)
                    </span>
                  ) : (
                    <span className="pt-mono" style={{ fontSize: '0.76rem' }}>
                      {renderFieldValue(v)}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function PrivateTwinApp() {
  const [theme, setTheme] = useState<YataverseTheme>(() => readStoredTheme());
  const [tab, setTab] = useState<TwinTab>('explorer');

  // Simulator state
  const [presetId, setPresetId] = useState<PrincipalPresetId>('dango-valid');
  const [markingOverride, setMarkingOverride] = useState<readonly string[] | null>(null);
  const [nowIso, setNowIso] = useState<string>(DEFAULT_SIMULATION_NOW_ISO);
  const [selectedJoinId, setSelectedJoinId] = useState<string | null>(null);

  // Storage planner state
  const [workloadKind, setWorkloadKind] = useState<StorageWorkloadKind>('range-indexed-contacts');
  const [platform, setPlatform] = useState<CustodyPlatform>('android');
  const [plannerMarkings, setPlannerMarkings] = useState<readonly string[]>([
    'mk:private-owner',
    'mk:business-card-pii',
  ]);
  const [plannerEpoch, setPlannerEpoch] = useState<string>('2026-12-epoch-01');
  const [hasDangoDelegates, setHasDangoDelegates] = useState<boolean>(true);

  // Notebook state
  const [cells, setCells] = useState<Record<string, CellState>>(() =>
    Object.fromEntries(
      PRIVATE_TWIN_NOTEBOOK_CELLS.map((c) => [
        c.id,
        { sql: c.sql, busy: false, error: null, columns: [], rows: [], elapsedMs: null },
      ]),
    ),
  );

  const toggleTheme = () => {
    const next: YataverseTheme = theme === 'paper' ? 'night' : 'paper';
    setTheme(next);
    writeStoredTheme(next);
  };

  const selectPreset = (nextId: PrincipalPresetId) => {
    setPresetId(nextId);
    setMarkingOverride(null);
    setSelectedJoinId(null);
  };

  const sim = useMemo(
    () =>
      runPrincipalPresetSimulation(presetId, {
        heldMarkingsOverride: markingOverride ?? undefined,
        nowIso,
      }),
    [presetId, markingOverride, nowIso],
  );

  const allPresetSummaries = useMemo(() => summarizeAllPresets(nowIso), [nowIso]);
  const graphLayout = useMemo(() => computeBipartiteJoinGraphLayout(sim.joinResult), [sim.joinResult]);

  const storagePlan = useMemo(
    () =>
      buildPrivatePackStoragePlan({
        requiredMarkings: plannerMarkings,
        workloadKind,
        platform,
        epoch: plannerEpoch,
        hasDangoDelegates,
      }),
    [plannerMarkings, workloadKind, platform, plannerEpoch, hasDangoDelegates],
  );

  const activeJoinRow = useMemo(() => {
    const rows = sim.joinResult.authorizedJoinedRows;
    if (rows.length === 0) return null;
    if (selectedJoinId) {
      const hit = rows.find((r) => r.joinId === selectedJoinId);
      if (hit) return hit;
    }
    return rows[0]!;
  }, [sim.joinResult.authorizedJoinedRows, selectedJoinId]);

  const togglePrincipalMarking = (markingId: string) => {
    const current = new Set(sim.activeMarkings);
    if (current.has(markingId)) current.delete(markingId);
    else current.add(markingId);
    setMarkingOverride([...current]);
  };

  const togglePlannerMarking = (markingId: string) => {
    setPlannerMarkings((prev) =>
      prev.includes(markingId) ? prev.filter((m) => m !== markingId) : [...prev, markingId],
    );
  };

  const runCell = async (id: string) => {
    const cell = cells[id];
    if (!cell) return;
    setCells((prev) => ({ ...prev, [id]: { ...prev[id]!, busy: true, error: null } }));
    try {
      const res = await runLiveB2Sql(cell.sql);
      setCells((prev) => ({
        ...prev,
        [id]: { ...prev[id]!, busy: false, error: null, ...res },
      }));
    } catch (err) {
      setCells((prev) => ({
        ...prev,
        [id]: {
          ...prev[id]!,
          busy: false,
          error: err instanceof Error ? err.message : String(err),
        },
      }));
    }
  };

  const activePublicNodeIds = useMemo(
    () => new Set(sim.joinResult.authorizedJoinedRows.map((r) => r.publicNode.domain + ':' + r.publicNode.nodeId)),
    [sim.joinResult.authorizedJoinedRows],
  );

  const activeDelegation = sim.preset.delegationId
    ? CANONICAL_DANGO_DELEGATIONS.find((d) => d.delegationId === sim.preset.delegationId) ?? null
    : null;

  const groupedDomains = useMemo(() => {
    const domains = ['keishicho-sosa-twin', 'kokusai-cyber-sousa', 'keiji-tetsuzuki'] as const;
    return domains.map((domain) => ({
      domain,
      nodes: SYNTHETIC_PUBLIC_TWIN_ANCHORS.filter((n) => n.domain === domain),
    }));
  }, []);

  const maxChartValue = useMemo(() => {
    let m = 1;
    for (const s of allPresetSummaries) {
      m = Math.max(m, s.authorizedJoinCount, s.droppedRowCount, s.maskedFieldCount);
    }
    return m;
  }, [allPresetSummaries]);

  return (
    <div className="pt-page" data-theme={theme}>
      <header className="pt-topbar" aria-label="Yataverse navigation">
        <div className="pt-topbar-left">
          <a className="pt-brand" href="/">Yataverse</a>
          <nav className="pt-nav" aria-label="Primary">
            <a href="/ontology/viewer?preset=catalog-bridges">Observatory</a>
            <a href="/ontology/position-map">Position Map</a>
            <a href="/wiki">Wiki</a>
            <a href="/ontology/private-twin" className="pt-nav-active" aria-current="page">
              Private Twin
            </a>
            <a href="/ontology/workbench">Workbench</a>
            <a href="/app">App</a>
          </nav>
        </div>
        <div className="pt-topbar-right">
          <span className="pt-badge pt-badge-ok">r2Used=false</span>
          <button
            type="button"
            className="pt-theme-btn"
            aria-label="Toggle Paper and Night Ink theme"
            aria-pressed={theme === 'night'}
            onClick={toggleTheme}
          >
            {theme === 'paper' ? 'Paper' : 'Night'}
          </button>
        </div>
      </header>

      <main className="pt-main">
        <p className="pt-kicker">
          codex:JUN-1882 · parent JUN-1843 · shiteki-jinmyaku-e2ee (osdk.v1) · Synthetic Fixtures Only
        </p>
        <h1 className="pt-title">E2EE Private-Twin × Public-Twin Local JOIN</h1>
        <p className="pt-subtitle">
          Client-memory JOIN simulator mirroring <span className="pt-code">evaluateAccessPolicy</span>,{' '}
          <span className="pt-code">propagateJoinMarkings</span>, and{' '}
          <span className="pt-code">localJoinPrivateWithPublicTwin</span> against the Backblaze B2{' '}
          <span className="pt-code">shiteki-jinmyaku-e2ee</span> schema (
          <span className="pt-code">basisCid: {BASIS_CID.slice(0, 18)}...</span>). Zero real PII, zero real
          names, zero real keys, zero external map APIs or CDNs.
        </p>

        <div className="pt-caveat-banner" role="note" aria-label="WNFS revocation caveat">
          <strong>{REVOCATION_CAVEAT}:</strong> {REVOCATION_CAVEAT_DETAIL}
        </div>

        {/* Persistent Principal / Key / Marking / dango Delegation Simulator Deck */}
        <section className="pt-sim-deck" aria-label="Principal and delegation simulator">
          <div className="pt-sim-head">
            <h2>Principal / Key / Marking / dango Delegation Simulator</h2>
            <span className="pt-badge">
              principal: {sim.preset.principalDid.slice(0, 26)}...
            </span>
          </div>

          <div className="pt-preset-grid" role="group" aria-label="Principal presets">
            {PRINCIPAL_PRESETS.map((p) => {
              const active = p.id === presetId;
              return (
                <button
                  key={p.id}
                  type="button"
                  className={active ? 'pt-preset-btn pt-preset-btn-active' : 'pt-preset-btn'}
                  aria-pressed={active}
                  onClick={() => selectPreset(p.id)}
                >
                  <span className="pt-preset-label">{p.label}</span>
                  <span className="pt-preset-meta">
                    {p.delegationId ? p.delegationId : p.id === 'owner-full' ? 'owner key' : 'no delegation'}
                  </span>
                </button>
              );
            })}
          </div>

          <p style={{ margin: '0 0 0.55rem', fontSize: '0.82rem', color: 'var(--yv-muted)' }}>
            {sim.preset.summary}
            {activeDelegation ? (
              <>
                {' '}
                [expiresAt: <span className="pt-code">{activeDelegation.expiresAt}</span>, revoked:{' '}
                <span className="pt-code">{String(activeDelegation.revoked)}</span>]
              </>
            ) : null}
          </p>

          <div className="pt-controls-row">
            <div className="pt-marking-checks" role="group" aria-label="Principal held Markings">
              <strong style={{ fontSize: '0.74rem', color: 'var(--yv-muted)' }}>Held Markings:</strong>
              {CANONICAL_MARKINGS.map((m) => {
                const checked = sim.activeMarkings.includes(m.markingId);
                return (
                  <label key={m.markingId}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => togglePrincipalMarking(m.markingId)}
                    />
                    {m.markingId}
                  </label>
                );
              })}
            </div>

            <div className="pt-time-select">
              <label htmlFor="pt-now-iso">nowIso:</label>
              <select
                id="pt-now-iso"
                value={nowIso}
                onChange={(e) => setNowIso(e.target.value)}
              >
                <option value={DEFAULT_SIMULATION_NOW_ISO}>{DEFAULT_SIMULATION_NOW_ISO} (active)</option>
                <option value={POST_EXPIRY_SIMULATION_NOW_ISO}>
                  {POST_EXPIRY_SIMULATION_NOW_ISO} (post team-read expiry)
                </option>
              </select>
            </div>
          </div>

          {/* Live Invariant Strip */}
          <div className="pt-kpi-grid" aria-live="polite">
            <div className="pt-kpi">
              <div className="pt-kpi-label">Authorized Joined Rows</div>
              <div className="pt-kpi-value pt-kpi-value-ok">
                {sim.joinResult.authorizedJoinedRows.length}
              </div>
              <div className="pt-kpi-sub">client-memory only</div>
            </div>
            <div className="pt-kpi">
              <div className="pt-kpi-label">OSP Dropped Rows</div>
              <div className="pt-kpi-value pt-kpi-value-shu" data-testid="dropped-row-count">
                {sim.joinResult.droppedRowCount}
              </div>
              <div className="pt-kpi-sub">count only (zero denied IDs leaked)</div>
            </div>
            <div className="pt-kpi">
              <div className="pt-kpi-label">PSP Masked Fields (null)</div>
              <div className="pt-kpi-value pt-kpi-value-ochre" data-testid="masked-field-count">
                {sim.joinResult.maskedFieldCount}
              </div>
              <div className="pt-kpi-sub">strictly JSON null</div>
            </div>
            <div className="pt-kpi">
              <div className="pt-kpi-label">publicSideLeakedBytes</div>
              <div className="pt-kpi-value pt-kpi-value-ok" data-testid="public-leaked-bytes">
                {sim.joinResult.publicSideLeakedBytes}
              </div>
              <div className="pt-kpi-sub">immutable public anchors</div>
            </div>
            <div className="pt-kpi">
              <div className="pt-kpi-label">Revocation Contract</div>
              <div className="pt-kpi-value" style={{ fontSize: '0.88rem', fontFamily: 'var(--yv-mono)', paddingTop: '0.35rem' }}>
                {REVOCATION_CAVEAT}
              </div>
              <div className="pt-kpi-sub">WNFS 0.3.0 fresh-root only</div>
            </div>
          </div>
        </section>

        {/* 5-Pattern Digital-Twin Tabs */}
        <div className="pt-tabs" role="tablist" aria-label="Digital twin views">
          {(
            [
              ['explorer', '1. Explorer (Local JOIN)'],
              ['vertex', '2. Vertex (JOIN Graph)'],
              ['map', '3. Map (Domain & Plane Topology)'],
              ['quiver', '4. Quiver (Storage Planner & Gaps)'],
              ['notebook', '5. Notebook (B2 SQL [01]–[04])'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={tab === id ? 'pt-tab pt-tab-active' : 'pt-tab'}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>

        {/* 1. Explorer: Local JOIN Results */}
        {tab === 'explorer' ? (
          <section className="pt-panel" aria-label="Explorer local join results">
            <h3>Authorized Local JOIN Rows (Zero-Leak Client Memory Projection)</h3>
            {sim.joinResult.authorizedJoinedRows.length === 0 ? (
              <div className="pt-empty">
                <strong>0 authorized rows returned.</strong> OSP dropped{' '}
                <strong>{sim.joinResult.droppedRowCount}</strong> private rows (fail-closed; zero denied row
                IDs, titles, or memos emitted). All {sim.joinResult.publicNodes.length} public twin anchors
                remain unmutated (<span className="pt-code">publicSideLeakedBytes: {sim.joinResult.publicSideLeakedBytes}</span>).
              </div>
            ) : (
              <div className="pt-split">
                <div className="pt-row-list">
                  {sim.joinResult.authorizedJoinedRows.map((row) => {
                    const isActive = activeJoinRow?.joinId === row.joinId;
                    return (
                      <button
                        key={row.joinId}
                        type="button"
                        className={isActive ? 'pt-row-item pt-row-item-active' : 'pt-row-item'}
                        onClick={() => setSelectedJoinId(row.joinId)}
                      >
                        <div className="pt-row-item-title">
                          {String(row.contact.contactId)} → {row.publicNode.label} ({row.publicNode.nodeId})
                        </div>
                        <div className="pt-row-item-sub">
                          {row.publicNode.domain} · {String(row.link.relationKind)} · basis: {row.accessBasis}
                        </div>
                        <div className="pt-chip-row" style={{ marginTop: '0.35rem' }}>
                          <span className="pt-badge pt-badge-cobalt">
                            markings: {row.effectiveMarkings.length}
                          </span>
                          {row.maskedProperties.length > 0 ? (
                            <span className="pt-badge pt-badge-null">
                              masked null: {row.maskedProperties.length}
                            </span>
                          ) : (
                            <span className="pt-badge pt-badge-ok">0 masked</span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                  <div className="pt-caption">
                    OSP suppressed <strong>{sim.joinResult.droppedRowCount}</strong> unauthorized row(s).
                    Suppressed identifiers are never serialized or rendered.
                  </div>
                </div>

                {activeJoinRow ? (
                  <div>
                    <div className="pt-panel" style={{ background: 'var(--yv-draft)' }}>
                      <h3 style={{ fontSize: '1rem' }}>
                        Join Infobox: <span className="pt-code">{activeJoinRow.joinId}</span>
                      </h3>
                      <div className="pt-chip-row" style={{ marginBottom: '0.55rem' }}>
                        <span className="pt-badge pt-badge-ok">
                          accessBasis: {activeJoinRow.accessBasis}
                        </span>
                        {activeJoinRow.matchedDelegationId ? (
                          <span className="pt-badge pt-badge-cobalt">
                            dango: {activeJoinRow.matchedDelegationId}
                          </span>
                        ) : null}
                        <span className="pt-badge">
                          publicSideLeakedBytes: {sim.joinResult.publicSideLeakedBytes}
                        </span>
                      </div>
                      <div style={{ marginBottom: '0.65rem' }}>
                        <strong style={{ fontSize: '0.76rem', color: 'var(--yv-muted)' }}>
                          Propagated Markings (left ∪ right, sorted &amp; unique):
                        </strong>
                        <div className="pt-chip-row" style={{ marginTop: '0.28rem' }}>
                          {activeJoinRow.effectiveMarkings.map((m) => (
                            <span key={m} className="pt-badge pt-badge-plum">
                              {m}
                            </span>
                          ))}
                        </div>
                      </div>
                      <FieldTable
                        title="Public Twin Anchor (immutable, publicOnly=true)"
                        record={{
                          domain: activeJoinRow.publicNode.domain,
                          nodeId: activeJoinRow.publicNode.nodeId,
                          label: activeJoinRow.publicNode.label,
                          markings: activeJoinRow.publicNode.markings ?? [],
                        }}
                      />
                      <FieldTable title="PrivateContact (PSP-filtered)" record={activeJoinRow.contact} />
                      <FieldTable title="PrivateAffiliationLink" record={activeJoinRow.link} />
                      {activeJoinRow.cards.map((card, i) => (
                        <FieldTable
                          key={String(card.cardId ?? i)}
                          title={'BusinessCardRecord: ' + String(card.cardId ?? i)}
                          record={card}
                        />
                      ))}
                      {activeJoinRow.notes.map((note, i) => (
                        <FieldTable
                          key={String(note.noteId ?? i)}
                          title={'PrivateMeetingNote: ' + String(note.noteId ?? i)}
                          record={note}
                        />
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </section>
        ) : null}

        {/* 2. Vertex: Pure SVG Bipartite Local JOIN Graph */}
        {tab === 'vertex' ? (
          <section className="pt-panel" aria-label="Vertex local join graph">
            <h3>Bipartite Client-Memory Local JOIN Graph</h3>
            <div className="pt-plate">
              <svg
                viewBox={'0 0 ' + graphLayout.width + ' ' + graphLayout.height}
                role="img"
                aria-label="Private to public local JOIN graph"
              >
                <defs>
                  <marker id="pt-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 0 L 10 5 L 0 10 z" fill="#b93815" />
                  </marker>
                </defs>
                {/* Boundary line */}
                <line
                  x1={graphLayout.boundaryX}
                  y1={24}
                  x2={graphLayout.boundaryX}
                  y2={graphLayout.height - 20}
                  stroke="#b93815"
                  strokeWidth={1.5}
                  strokeDasharray="6 5"
                />
                <rect
                  x={graphLayout.boundaryX - 115}
                  y={10}
                  width={230}
                  height={24}
                  rx={3}
                  fill="#efece4"
                  stroke="#b93815"
                />
                <text
                  x={graphLayout.boundaryX}
                  y={26}
                  textAnchor="middle"
                  fontFamily="ui-monospace, Menlo, monospace"
                  fontSize={10.5}
                  fill="#b93815"
                >
                  Client Memory Boundary · 0 B leaked
                </text>

                <text x={36} y={54} fontFamily="Georgia, serif" fontSize={13} fill="#161614">
                  Authorized Private Contacts (Client Memory)
                </text>
                <text x={graphLayout.width - 286} y={54} fontFamily="Georgia, serif" fontSize={13} fill="#161614">
                  Immutable Public Twin Anchors
                </text>

                {/* Edges */}
                {graphLayout.edges.map((e) => {
                  const midX = (e.x1 + e.x2) / 2;
                  const midY = (e.y1 + e.y2) / 2;
                  return (
                    <g key={e.id}>
                      <path
                        d={'M ' + e.x1 + ' ' + e.y1 + ' C ' + midX + ' ' + e.y1 + ', ' + midX + ' ' + e.y2 + ', ' + e.x2 + ' ' + e.y2}
                        fill="none"
                        stroke={e.accessBasis === 'owner' ? '#15803d' : '#1d4ed8'}
                        strokeWidth={1.8}
                        markerEnd="url(#pt-arrow)"
                      />
                      <rect x={midX - 66} y={midY - 9} width={132} height={18} rx={2} fill="#f7f5f0" stroke="#d9d4c7" />
                      <text
                        x={midX}
                        y={midY + 4}
                        textAnchor="middle"
                        fontFamily="ui-monospace, Menlo, monospace"
                        fontSize={9}
                        fill="#57534e"
                      >
                        {e.relationKind}
                      </text>
                    </g>
                  );
                })}

                {/* Authorized private nodes */}
                {graphLayout.privateNodes.length === 0 ? (
                  <g>
                    <rect x={36} y={74} width={250} height={68} rx={3} fill="#f2efe7" stroke="#b93815" strokeDasharray="4 3" />
                    <text x={161} y={102} textAnchor="middle" fontFamily="ui-monospace, Menlo, monospace" fontSize={11} fill="#b93815">
                      0 authorized private nodes
                    </text>
                    <text x={161} y={121} textAnchor="middle" fontFamily="ui-monospace, Menlo, monospace" fontSize={9.5} fill="#57534e">
                      OSP dropped: {graphLayout.droppedRowCount} rows
                    </text>
                  </g>
                ) : (
                  graphLayout.privateNodes.map((n) => (
                    <g key={n.id}>
                      <rect x={n.x} y={n.y} width={n.w} height={n.h} rx={3} fill="#fbfaf7" stroke="#161614" />
                      <text x={n.x + 10} y={n.y + 20} fontFamily="ui-monospace, Menlo, monospace" fontSize={11} fontWeight={600} fill="#161614">
                        {n.label}
                      </text>
                      <text x={n.x + 10} y={n.y + 36} fontFamily="system-ui, sans-serif" fontSize={10} fill="#57534e">
                        {n.sub}
                      </text>
                      <text x={n.x + 10} y={n.y + 49} fontFamily="ui-monospace, Menlo, monospace" fontSize={8.5} fill="#6d28d9">
                        {n.markings.length} propagated marking(s)
                      </text>
                    </g>
                  ))
                )}

                {/* Immutable public nodes */}
                {graphLayout.publicNodes.map((n) => (
                  <g key={n.id}>
                    <rect x={n.x} y={n.y} width={n.w} height={n.h} rx={3} fill="#efece4" stroke="#1d4ed8" />
                    <text x={n.x + 10} y={n.y + 22} fontFamily="system-ui, sans-serif" fontSize={11} fontWeight={600} fill="#161614">
                      {n.label}
                    </text>
                    <text x={n.x + 10} y={n.y + 40} fontFamily="ui-monospace, Menlo, monospace" fontSize={9.5} fill="#1d4ed8">
                      {n.sub}
                    </text>
                  </g>
                ))}

                <text x={36} y={graphLayout.height - 14} fontFamily="ui-monospace, Menlo, monospace" fontSize={10} fill="#b93815">
                  Aggregate OSP drop count: {graphLayout.droppedRowCount} row(s) — denied IDs/titles never rendered.
                </text>
              </svg>
            </div>
            <p className="pt-caption">
              <strong>Fig. 1.</strong> Deterministic bipartite JOIN topology. Denied private records are excluded
              prior to layout generation; only aggregate <span className="pt-code">droppedRowCount</span> crosses
              the summary boundary.
            </p>
          </section>
        ) : null}

        {/* 3. Map: Schematic Domain & Storage-Plane Topology (Zero external map APIs) */}
        {tab === 'map' ? (
          <section className="pt-panel" aria-label="Domain and storage topology">
            <h3>Public Digital-Twin Anchor Domains × Encrypted Storage Planes (Schematic)</h3>
            <div className="pt-map-grid">
              <div>
                <h4 style={{ fontFamily: 'var(--yv-serif)', fontWeight: 400, margin: '0 0 0.5rem' }}>
                  Public Anchor Domains (Zero lat/lng, Zero External Maps)
                </h4>
                {groupedDomains.map((group) => {
                  const hasActive = group.nodes.some((n) => activePublicNodeIds.has(n.domain + ':' + n.nodeId));
                  return (
                    <div
                      key={group.domain}
                      className={hasActive ? 'pt-domain-card pt-domain-card-active' : 'pt-domain-card'}
                    >
                      <div className="pt-domain-head">
                        <span className="pt-mono">{group.domain}</span>
                        <span className={hasActive ? 'pt-badge pt-badge-cobalt' : 'pt-badge'}>
                          {hasActive ? 'active local JOIN' : 'anchor idle'}
                        </span>
                      </div>
                      <div className="pt-chip-row">
                        {group.nodes.map((n) => {
                          const joined = activePublicNodeIds.has(n.domain + ':' + n.nodeId);
                          return (
                            <span
                              key={n.nodeId}
                              className={joined ? 'pt-badge pt-badge-ok' : 'pt-badge'}
                            >
                              {n.nodeId}: {n.label}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div>
                <h4 style={{ fontFamily: 'var(--yv-serif)', fontWeight: 400, margin: '0 0 0.5rem' }}>
                  Encrypted Storage Planes (B2 Only, r2Used=false)
                </h4>
                {CANONICAL_STORAGE_PROFILES.map((sp) => (
                  <div key={sp.storageId} className="pt-domain-card">
                    <div className="pt-domain-head">
                      <span className="pt-mono">{sp.formatId}</span>
                      <span className="pt-badge pt-badge-plum">{sp.plane}</span>
                    </div>
                    <p style={{ margin: '0 0 0.35rem', fontSize: '0.79rem', color: 'var(--yv-muted)' }}>
                      {sp.accessPattern} · {sp.encryptionScheme}
                    </p>
                    <p style={{ margin: 0, fontSize: '0.74rem', color: 'var(--yv-shu)' }}>
                      {sp.revocationCaveat}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </section>
        ) : null}

        {/* 4. Quiver: Analytics Chart, Encrypted Pack Storage Planner & Mikakunin Gaps */}
        {tab === 'quiver' ? (
          <div>
            <section className="pt-panel" aria-label="Principal preset comparison chart">
              <h3>Principal Preset Outcome Comparison (at nowIso: {nowIso})</h3>
              <div className="pt-plate">
                <svg viewBox="0 0 860 250" role="img" aria-label="Principal preset comparison bar chart">
                  <line x1={60} y1={196} x2={830} y2={196} stroke="#161614" strokeWidth={1} />
                  {allPresetSummaries.map((row, idx) => {
                    const groupX = 82 + idx * 150;
                    const scale = 148 / maxChartValue;
                    const hAuth = row.authorizedJoinCount * scale;
                    const hDrop = row.droppedRowCount * scale;
                    const hMask = row.maskedFieldCount * scale;
                    return (
                      <g key={row.id}>
                        <rect x={groupX} y={196 - hAuth} width={26} height={hAuth} fill="#15803d" />
                        <text x={groupX + 13} y={190 - hAuth} textAnchor="middle" fontFamily="ui-monospace, Menlo, monospace" fontSize={10} fill="#15803d">
                          {row.authorizedJoinCount}
                        </text>
                        <rect x={groupX + 30} y={196 - hDrop} width={26} height={hDrop} fill="#b93815" />
                        <text x={groupX + 43} y={190 - hDrop} textAnchor="middle" fontFamily="ui-monospace, Menlo, monospace" fontSize={10} fill="#b93815">
                          {row.droppedRowCount}
                        </text>
                        <rect x={groupX + 60} y={196 - hMask} width={26} height={hMask} fill="#b45309" />
                        <text x={groupX + 73} y={190 - hMask} textAnchor="middle" fontFamily="ui-monospace, Menlo, monospace" fontSize={10} fill="#b45309">
                          {row.maskedFieldCount}
                        </text>
                        <text x={groupX + 43} y={214} textAnchor="middle" fontFamily="ui-monospace, Menlo, monospace" fontSize={9.5} fill="#161614">
                          {row.shortLabel}
                        </text>
                        <text x={groupX + 43} y={228} textAnchor="middle" fontFamily="ui-monospace, Menlo, monospace" fontSize={8.5} fill="#57534e">
                          leaked: {row.publicSideLeakedBytes} B
                        </text>
                      </g>
                    );
                  })}
                  <g transform="translate(64, 18)">
                    <rect x={0} y={0} width={11} height={11} fill="#15803d" />
                    <text x={16} y={10} fontFamily="ui-monospace, Menlo, monospace" fontSize={10} fill="#161614">Authorized Joins</text>
                    <rect x={142} y={0} width={11} height={11} fill="#b93815" />
                    <text x={158} y={10} fontFamily="ui-monospace, Menlo, monospace" fontSize={10} fill="#161614">OSP Dropped Rows</text>
                    <rect x={286} y={0} width={11} height={11} fill="#b45309" />
                    <text x={302} y={10} fontFamily="ui-monospace, Menlo, monospace" fontSize={10} fill="#161614">PSP Masked Fields (null)</text>
                  </g>
                </svg>
              </div>
            </section>

            {/* Encrypted Pack Storage Planner Panel */}
            <section className="pt-panel" aria-label="Encrypted pack storage planner">
              <h3>Encrypted Pack Storage Planner (snapshot-v2-private-packs vs wnfs-0.3.0-carv1)</h3>
              <div className="pt-planner-grid">
                <label className="pt-planner-field">
                  Workload Kind
                  <select
                    className="pt-field-select"
                    value={workloadKind}
                    onChange={(e) => setWorkloadKind(e.target.value as StorageWorkloadKind)}
                  >
                    <option value="range-indexed-contacts">range-indexed-contacts (B2 HEAD+Range)</option>
                    <option value="private-document-tree">private-document-tree (WNFS CARv1)</option>
                    <option value="mixed-cards-and-notes">mixed-cards-and-notes (severity-routed)</option>
                  </select>
                </label>

                <label className="pt-planner-field">
                  kagitaba Custody Platform (ADR-0093)
                  <select
                    className="pt-field-select"
                    value={platform}
                    onChange={(e) => setPlatform(e.target.value as CustodyPlatform)}
                  >
                    <option value="android">android (kagitaba-android-keystore)</option>
                    <option value="macos">macos (kagitaba-macos-keychain)</option>
                    <option value="hybrid-pq">hybrid-pq (kagitaba-hybrid-pq-vault)</option>
                  </select>
                </label>

                <label className="pt-planner-field">
                  Pack Epoch
                  <input
                    className="pt-field-input"
                    value={plannerEpoch}
                    onChange={(e) => setPlannerEpoch(e.target.value)}
                    placeholder="2026-12-epoch-01"
                  />
                </label>

                <label className="pt-planner-field" style={{ justifyContent: 'center' }}>
                  <span>
                    <input
                      type="checkbox"
                      checked={hasDangoDelegates}
                      onChange={(e) => setHasDangoDelegates(e.target.checked)}
                    />{' '}
                    hasDangoDelegates (AWAI-2815)
                  </span>
                </label>
              </div>

              <div className="pt-marking-checks" style={{ marginBottom: '0.75rem' }}>
                <strong style={{ fontSize: '0.74rem', color: 'var(--yv-muted)' }}>Planner Markings:</strong>
                {CANONICAL_MARKINGS.map((m) => (
                  <label key={m.markingId}>
                    <input
                      type="checkbox"
                      checked={plannerMarkings.includes(m.markingId)}
                      onChange={() => togglePlannerMarking(m.markingId)}
                    />
                    {m.markingId}
                  </label>
                ))}
              </div>

              {storagePlan.valid ? (
                <div className="pt-table-wrap">
                  <table className="pt-table">
                    <tbody>
                      <tr>
                        <th>selectedFormat</th>
                        <td><span className="pt-badge pt-badge-cobalt">{storagePlan.selectedFormat}</span></td>
                        <th>selectedPlane</th>
                        <td><span className="pt-code">{storagePlan.selectedPlane}</span></td>
                      </tr>
                      <tr>
                        <th>accessPattern</th>
                        <td><span className="pt-code">{storagePlan.accessPattern}</span></td>
                        <th>repoRef</th>
                        <td><span className="pt-code">{storagePlan.repoRef}</span></td>
                      </tr>
                      <tr>
                        <th>encryptionScheme</th>
                        <td colSpan={3}><span className="pt-mono" style={{ fontSize: '0.75rem' }}>{storagePlan.encryptionScheme}</span></td>
                      </tr>
                      <tr>
                        <th>custodyProfileId</th>
                        <td><span className="pt-code">{storagePlan.custodyProfileId}</span></td>
                        <th>deviceKeyAccount / doubleWrapRef</th>
                        <td>
                          <span className="pt-code">{storagePlan.custodyDeviceKeyAccount}</span> ·{' '}
                          <span className="pt-code">{storagePlan.doubleWrapRef}</span>
                        </td>
                      </tr>
                      <tr>
                        <th>zeroKeyExport / r2Used</th>
                        <td>
                          <span className="pt-badge pt-badge-ok">zeroKeyExport: {String(storagePlan.zeroKeyExport)}</span>{' '}
                          <span className="pt-badge pt-badge-ok">r2Used: {String(storagePlan.r2Used)}</span>{' '}
                          <span className="pt-badge pt-badge-ok">b2BackedOnly: {String(storagePlan.b2BackedOnly)}</span>
                        </td>
                        <th>dangoDistributedRevocationLive</th>
                        <td><span className="pt-badge pt-badge-warn">false ({storagePlan.revocationCaveat})</span></td>
                      </tr>
                      <tr>
                        <th>dekKeyLabels (metadata only)</th>
                        <td colSpan={3}>
                          <div className="pt-chip-row">
                            {storagePlan.dekKeyLabels.map((lbl) => (
                              <span key={lbl} className="pt-badge">{lbl}</span>
                            ))}
                          </div>
                        </td>
                      </tr>
                      <tr>
                        <th>inputsDigest</th>
                        <td colSpan={3}><span className="pt-code">{storagePlan.inputsDigest}</span></td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="pt-error">
                  Planner failed closed: {storagePlan.reasons.join(', ')}
                </div>
              )}

              <div className="pt-table-wrap" style={{ marginTop: '0.75rem' }}>
                <table className="pt-table">
                  <thead>
                    <tr>
                      <th>KeyCustodyProfile</th>
                      <th>Provider</th>
                      <th>device-key-v1</th>
                      <th>doubleWrapRef</th>
                      <th>zeroKeyExport</th>
                      <th>jotai</th>
                    </tr>
                  </thead>
                  <tbody>
                    {CANONICAL_KEY_CUSTODY.map((k) => (
                      <tr key={k.custodyId}>
                        <td className="pt-mono">{k.custodyId}</td>
                        <td className="pt-mono">{k.provider}</td>
                        <td className="pt-mono">{k.deviceKeyAccount}</td>
                        <td className="pt-mono">{k.doubleWrapRef}</td>
                        <td><span className="pt-badge pt-badge-ok">true</span></td>
                        <td>{k.jotai}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Open Gaps (Mikakunin) */}
            <section className="pt-panel" aria-label="Open gaps Mikakunin">
              <h3>Open Integration Gaps (Mikakunin — 4 rows, zero observed)</h3>
              <div className="pt-table-wrap">
                <table className="pt-table">
                  <thead>
                    <tr>
                      <th>mikakuninId</th>
                      <th>koumoku</th>
                      <th>riyu</th>
                      <th>jotai</th>
                    </tr>
                  </thead>
                  <tbody>
                    {CANONICAL_MIKAKUNIN.map((g) => (
                      <tr key={g.mikakuninId}>
                        <td className="pt-mono">{g.mikakuninId}</td>
                        <td>{g.koumoku}</td>
                        <td>{g.riyu}</td>
                        <td><span className="pt-badge pt-badge-warn">{g.jotai}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        ) : null}

        {/* 5. Living Research Notebook SQL Cells */}
        {tab === 'notebook' ? (
          <section className="pt-panel" aria-label="Living research notebook SQL cells">
            <h3>Living Research Notebook — Live Backblaze B2 Ontology SQL</h3>
            <p className="pt-caption" style={{ marginBottom: '0.5rem' }}>
              Queries <span className="pt-code">POST /ontology/sql</span> against pinned{' '}
              <span className="pt-code">basisCid: {BASIS_CID}</span> (receiptCid:{' '}
              <span className="pt-code">{PRIVATE_TWIN_PROVENANCE.receiptCid}</span>, r2Used=false). Read-only{' '}
              <span className="pt-code">SELECT</span> only.
            </p>
            {PRIVATE_TWIN_NOTEBOOK_CELLS.map((def) => {
              const st = cells[def.id]!;
              return (
                <div key={def.id} className="pt-nb-cell">
                  <div className="pt-nb-idx">{def.idx}</div>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.3rem' }}>
                      <strong style={{ fontSize: '0.88rem' }}>{def.title}</strong>
                      <span style={{ fontSize: '0.73rem', color: 'var(--yv-muted)' }}>{def.purpose}</span>
                    </div>
                    <textarea
                      className="pt-nb-textarea"
                      value={st.sql}
                      onChange={(e) =>
                        setCells((prev) => ({
                          ...prev,
                          [def.id]: { ...prev[def.id]!, sql: e.target.value },
                        }))
                      }
                      aria-label={'SQL query ' + def.idx}
                    />
                    <div style={{ display: 'flex', gap: '0.45rem', alignItems: 'center', marginTop: '0.38rem' }}>
                      <button
                        type="button"
                        className="pt-btn"
                        disabled={st.busy}
                        onClick={() => { void runCell(def.id); }}
                      >
                        {st.busy ? 'Running...' : 'Run B2 SQL'}
                      </button>
                      <button
                        type="button"
                        className="pt-btn pt-btn-ghost"
                        onClick={() =>
                          setCells((prev) => ({
                            ...prev,
                            [def.id]: { ...prev[def.id]!, sql: def.sql, error: null },
                          }))
                        }
                      >
                        Reset
                      </button>
                      {st.elapsedMs !== null ? (
                        <span className="pt-badge pt-badge-ok">
                          {st.rows.length} rows · {st.elapsedMs} ms
                        </span>
                      ) : null}
                    </div>
                    {st.error ? <div className="pt-error">{st.error}</div> : null}
                    {st.rows.length > 0 ? (
                      <div className="pt-table-wrap" style={{ marginTop: '0.5rem' }}>
                        <table className="pt-table">
                          <thead>
                            <tr>
                              {st.columns.map((c) => (
                                <th key={c}>{c}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {st.rows.map((r, rIdx) => (
                              <tr key={rIdx}>
                                {st.columns.map((c) => (
                                  <td key={c} className="pt-mono">
                                    {r[c] === null || r[c] === undefined ? 'NULL' : String(r[c])}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </section>
        ) : null}

        <footer className="pt-footer">
          <strong>Guards:</strong> syntheticFixturesOnly=true · piiExcluded=true · caseDataHeld=false ·
          fullTextBytesHeld=0 · secretBytesHeld=0 · zeroKeyExport=true · r2Used=false · storageBackend=backblaze-b2 ·
          upstream <span className="pt-code">{PRIVATE_TWIN_PROVENANCE.repo}@{PRIVATE_TWIN_PROVENANCE.commit.slice(0, 8)}</span>{' '}
          (PR #655)
        </footer>
      </main>
    </div>
  );
}
