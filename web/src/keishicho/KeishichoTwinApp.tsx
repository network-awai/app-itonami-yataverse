// JUN-1879 / JUN-1880 / JUN-1893: Keishicho Sosa Twin interactive digital twin (/ontology/keishicho).
// All 6 sections rendered in Sumi & Washi academic monograph style (osdk.v2):
//   1. Object Explorer / Object View (102 stations, 78 busho, 21 statutory roles [zero personal names], 22 official phones)
//   2. Vertex (43 TetsuzukiEdge directed SVG graph + What-if routing)
//   3. Map (Schematic 10-Homen jurisdiction overview + link to L0 3D _GlobeView)
//   4. Quiver (Analysis SVG charts + Shutten 46/46 observed + Mikakunin 11 gaps)
//   5. Living Research Notebook SQL Cells ([01]-[05]) — live B2 /ontology/sql or Client Web Worker
//   6. Power Dynamics & Reorg Timeline (21 roles x 44 KengenLink + 4 ReorgSnapshot observed vs hypothesis)
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  KEISHICHO_TWIN_DATA,
  KEISHICHO_TWIN_PROVENANCE,
  type KeishichoBushoRow,
  type KeishichoEdgeRow,
  type KeishichoKengenLinkRow,
  type KeishichoMadoguchiDenwaRow,
  type KeishichoReorgSnapshotRow,
  type KeishichoStationRow,
  type KeishichoTwinDataset,
  type KeishichoYakuwariShokuRow,
} from '../../../ontology/keishicho-sosa-twin/dataset.generated.mts';
import { readStoredTheme, writeStoredTheme, type YataverseTheme } from '../atg/theme.mts';
import {
  EDGE_KINDS,
  HOMEN_ORDER,
  HOMEN_SCHEMATIC_TILES,
  KEISHICHO_NOTEBOOK_CELLS,
  KENGEN_STRENGTHS,
  POWER_CATEGORIES,
  asBool,
  assertReadOnlySelectSql,
  computeKeishichoStats,
  computeKengenGraphLayout,
  computeReorgSummary,
  computeVertexGraphLayout,
  edgeKindColor,
  evaluatePowerDynamics,
  filterBusho,
  filterPhones,
  filterRoles,
  filterStations,
  findShuttenMap,
  kengenStrengthColor,
  normalizeSqlRows,
  simulateMpdRouting,
  splitCsvList,
} from './twin-logic.mts';

type TwinTab = 'explorer' | 'vertex' | 'map' | 'quiver' | 'notebook' | 'power';
type ExplorerKind = 'stations' | 'busho' | 'roles' | 'phones';
type SqlEngineMode = 'live-b2' | 'client-worker';

interface CellState {
  sql: string;
  busy: boolean;
  error: string | null;
  columns: string[];
  rows: Record<string, unknown>[];
  elapsedMs: number | null;
  plane: string | null;
}

const BASIS_CID = KEISHICHO_TWIN_PROVENANCE.basisCid;

async function runLiveB2Sql(query: string): Promise<{ columns: string[]; rows: Record<string, unknown>[]; elapsedMs: number }> {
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
  const target = (body?.result && typeof body.result === 'object' ? body.result : body) as Record<string, unknown>;
  const columns = Array.isArray(target?.columns)
    ? target.columns.map((c) => (typeof c === 'string' ? c : String((c as Record<string, unknown>)?.name ?? '')))
    : rows.length > 0
      ? Object.keys(rows[0]!)
      : [];
  return { columns, rows, elapsedMs: Math.round(performance.now() - t0) };
}

function formatCellValue(v: unknown): string {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

export function KeishichoTwinApp() {
  const [theme, setTheme] = useState<YataverseTheme>(() => readStoredTheme());
  const [tab, setTab] = useState<TwinTab>('explorer');
  const [data, setData] = useState<KeishichoTwinDataset>(KEISHICHO_TWIN_DATA);
  const [dataSource, setDataSource] = useState<'fallback' | 'live'>('fallback');
  const [liveLoadMs, setLiveLoadMs] = useState<number | null>(null);

  // Explorer state
  const [explorerKind, setExplorerKind] = useState<ExplorerKind>('stations');
  const [homenFilter, setHomenFilter] = useState('');
  const [wardFilter, setWardFilter] = useState('');
  const [stationQuery, setStationQuery] = useState('');
  const [tierFilter, setTierFilter] = useState('');
  const [agencyFilter, setAgencyFilter] = useState('');
  const [publicFilingOnly, setPublicFilingOnly] = useState(false);
  const [bushoQuery, setBushoQuery] = useState('');
  const [selectedStationId, setSelectedStationId] = useState<string>('akasaka');
  const [selectedBushoId, setSelectedBushoId] = useState<string>('mpd-kokusai-hanzai-ka');
  const [powerCategoryFilter, setPowerCategoryFilter] = useState('');
  const [roleQuery, setRoleQuery] = useState('');
  const [selectedRoleId, setSelectedRoleId] = useState<string>('mpd-superintendent-general');
  const [phoneQuery, setPhoneQuery] = useState('');
  const [selectedPhoneId, setSelectedPhoneId] = useState<string>('mpd-hq-main');
  const [includeHypothesisKengen, setIncludeHypothesisKengen] = useState<boolean>(true);
  const [selectedKengenRoleId, setSelectedKengenRoleId] = useState<string | null>('mpd-superintendent-general');
  const [selectedKengenLink, setSelectedKengenLink] = useState<KeishichoKengenLinkRow | null>(null);

  // Vertex & What-if state
  const [simDomainId, setSimDomainId] = useState('cyber-crypto-unauthorized-access');
  const [simStationId, setSimStationId] = useState('akasaka');
  const [simCrossBorder, setSimCrossBorder] = useState(true);
  const [simCorporate, setSimCorporate] = useState(true);
  const [simArt79, setSimArt79] = useState(false);
  const [simShinsakai, setSimShinsakai] = useState(false);
  const [enabledEdgeKinds, setEnabledEdgeKinds] = useState<Set<string>>(() => new Set(EDGE_KINDS));
  const [selectedVertexNodeId, setSelectedVertexNodeId] = useState<string | null>('mpd-kokusai-hanzai-ka');
  const [selectedVertexEdge, setSelectedVertexEdge] = useState<KeishichoEdgeRow | null>(null);

  // Map state
  const [selectedHomenId, setSelectedHomenId] = useState<string>('homen-1');

  // Notebook state
  const [sqlEngine, setSqlEngine] = useState<SqlEngineMode>('live-b2');
  const [cells, setCells] = useState<Record<string, CellState>>(() =>
    Object.fromEntries(
      KEISHICHO_NOTEBOOK_CELLS.map((c) => [
        c.id,
        { sql: c.sql, busy: false, error: null, columns: [], rows: [], elapsedMs: null, plane: null },
      ]),
    ),
  );
  const workerRef = useRef<Worker | null>(null);
  const workerMountedRef = useRef<boolean>(false);
  const workerSeqRef = useRef(0);
  const workerPendingRef = useRef<Map<number, { resolve: (r: { columns: string[]; rows: Record<string, unknown>[]; elapsedMs: number }) => void; reject: (e: Error) => void }>>(new Map());

  useEffect(() => {
    writeStoredTheme(theme);
  }, [theme]);

  // Live B2 Ontology SQL hydration on mount (falls back cleanly to verified readback dataset if offline).
  useEffect(() => {
    let cancelled = false;
    const t0 = performance.now();
    void (async () => {
      try {
        const [
          stationsRes,
          bushoRes,
          edgesRes,
          bunyaRes,
          shuttenRes,
          mikakuninRes,
          rolesRes,
          kengenRes,
          phonesRes,
          reorgRes,
        ] = await Promise.all([
          runLiveB2Sql('SELECT stationId, meisho, homenId, shozaichiKu, address, phone, url, shuttenIds, jotai, meishoKana FROM Keisatsusho ORDER BY stationId'),
          runLiveB2Sql('SELECT bushoId, meisho, meishoEn, tier, agencyGroup, yakuwari, acceptsPublicFiling, url, shuttenIds, jotai, parentId FROM SoshikiBusho ORDER BY bushoId'),
          runLiveB2Sql('SELECT edgeId, fromId, toId, edgeKind, setsumei, legalBasis, shuttenIds, jotai FROM TetsuzukiEdge ORDER BY edgeId'),
          runLiveB2Sql('SELECT bunyaId, meisho, meishoEn, setsumei, leadBushoIds, prosecutorIds, legalBasis, shuttenIds, jotai FROM JikenBunya ORDER BY bunyaId'),
          runLiveB2Sql('SELECT shuttenId, shiryoMei, hakkoKikan, url, shubetsu, kansokuBi, jotai, joubun, kijunBan FROM Shutten ORDER BY shuttenId'),
          runLiveB2Sql('SELECT mikakuninId, koumoku, riyu, kanrenIds, shuttenIds, jotai FROM Mikakunin ORDER BY mikakuninId'),
          runLiveB2Sql('SELECT shokuId, meisho, meishoEn, bushoId, appointedById, consentOrApprovalId, statutoryBasis, termSummary, powerCategory, shuttenIds, jotai FROM YakuwariShoku ORDER BY shokuId'),
          runLiveB2Sql('SELECT kengenId, fromId, toId, powerKind, strength, statutoryBasis, reversibility, feedbackDelayTier, setsumei, shuttenIds, jotai FROM KengenLink ORDER BY kengenId'),
          runLiveB2Sql('SELECT denwaId, bushoId, meisho, phone, hoursSummary, purpose, url, shuttenIds, jotai FROM MadoguchiDenwa ORDER BY denwaId'),
          runLiveB2Sql('SELECT reorgId, meisho, legalInstrument, effectiveDate, beforeSummary, afterSummary, bureauCountDelta, unitCountDelta, hopDelta, concentrationShift, observedEffects, hypothesisEffects, affectedBushoIds, shuttenIds, jotai FROM ReorgSnapshot ORDER BY effectiveDate, reorgId'),
        ]);
        if (cancelled) return;
        if (
          stationsRes.rows.length === 102
          && bushoRes.rows.length === 78
          && rolesRes.rows.length === 21
          && kengenRes.rows.length === 44
        ) {
          setData({
            keisatsusho: stationsRes.rows as unknown as KeishichoStationRow[],
            soshikiBusho: bushoRes.rows as unknown as KeishichoBushoRow[],
            tetsuzukiEdge: edgesRes.rows as unknown as KeishichoEdgeRow[],
            jikenBunya: bunyaRes.rows as unknown as KeishichoTwinDataset['jikenBunya'],
            shutten: shuttenRes.rows as unknown as KeishichoTwinDataset['shutten'],
            mikakunin: mikakuninRes.rows as unknown as KeishichoTwinDataset['mikakunin'],
            yakuwariShoku: rolesRes.rows as unknown as KeishichoYakuwariShokuRow[],
            kengenLink: kengenRes.rows as unknown as KeishichoKengenLinkRow[],
            madoguchiDenwa: phonesRes.rows as unknown as KeishichoMadoguchiDenwaRow[],
            reorgSnapshot: reorgRes.rows as unknown as KeishichoReorgSnapshotRow[],
          });
          setDataSource('live');
          setLiveLoadMs(Math.round(performance.now() - t0));
        }
      } catch {
        // Offline or local test context: keep verified fallback dataset from B2 readback.
      }
    })();
    return () => {
      cancelled = true;
      try { workerRef.current?.terminate(); } catch { /* ignore */ }
    };
  }, []);

  const stats = useMemo(() => computeKeishichoStats(data), [data]);
  const shuttenMap = useMemo(() => findShuttenMap(data.shutten), [data.shutten]);
  const bushoMap = useMemo(() => new Map(data.soshikiBusho.map((b) => [b.bushoId, b])), [data.soshikiBusho]);

  const filteredStations = useMemo(
    () => filterStations(data.keisatsusho, { homenId: homenFilter, wardOrCity: wardFilter, query: stationQuery }),
    [data.keisatsusho, homenFilter, wardFilter, stationQuery],
  );
  const filteredBusho = useMemo(
    () => filterBusho(data.soshikiBusho, { tier: tierFilter, agencyGroup: agencyFilter, publicFilingOnly, query: bushoQuery }),
    [data.soshikiBusho, tierFilter, agencyFilter, publicFilingOnly, bushoQuery],
  );
  const filteredRoles = useMemo(
    () => filterRoles(data.yakuwariShoku, { powerCategory: powerCategoryFilter, query: roleQuery }),
    [data.yakuwariShoku, powerCategoryFilter, roleQuery],
  );
  const filteredPhones = useMemo(
    () => filterPhones(data.madoguchiDenwa, { query: phoneQuery }),
    [data.madoguchiDenwa, phoneQuery],
  );
  const roleMap = useMemo(() => new Map(data.yakuwariShoku.map((r) => [r.shokuId, r])), [data.yakuwariShoku]);

  const selectedStation = useMemo(
    () => data.keisatsusho.find((s) => s.stationId === selectedStationId) ?? filteredStations[0] ?? data.keisatsusho[0] ?? null,
    [data.keisatsusho, selectedStationId, filteredStations],
  );
  const selectedBusho = useMemo(
    () => bushoMap.get(selectedBushoId) ?? filteredBusho[0] ?? data.soshikiBusho[0] ?? null,
    [bushoMap, selectedBushoId, filteredBusho, data.soshikiBusho],
  );
  const selectedRole = useMemo(
    () => roleMap.get(selectedRoleId) ?? filteredRoles[0] ?? data.yakuwariShoku[0] ?? null,
    [roleMap, selectedRoleId, filteredRoles, data.yakuwariShoku],
  );
  const selectedPhone = useMemo(
    () => data.madoguchiDenwa.find((p) => p.denwaId === selectedPhoneId) ?? filteredPhones[0] ?? data.madoguchiDenwa[0] ?? null,
    [data.madoguchiDenwa, selectedPhoneId, filteredPhones],
  );
  const powerDynamics = useMemo(
    () => evaluatePowerDynamics(data, { includeHypothesisEdges: includeHypothesisKengen, focusRoleId: selectedKengenRoleId ?? undefined }),
    [data, includeHypothesisKengen, selectedKengenRoleId],
  );
  const kengenLayout = useMemo(
    () => computeKengenGraphLayout(data, includeHypothesisKengen),
    [data, includeHypothesisKengen],
  );
  const reorgSummary = useMemo(
    () => computeReorgSummary(data.reorgSnapshot),
    [data.reorgSnapshot],
  );

  const sim = useMemo(
    () =>
      simulateMpdRouting(data, {
        domainId: simDomainId,
        stationId: simStationId || undefined,
        hasCrossBorderElement: simCrossBorder,
        isCorporate: simCorporate,
        art79Complaint: simArt79,
        shinsakaiReview: simShinsakai,
      }),
    [data, simDomainId, simStationId, simCrossBorder, simCorporate, simArt79, simShinsakai],
  );

  const vertexLayout = useMemo(() => computeVertexGraphLayout(data), [data]);
  const activeNodeSet = useMemo(() => new Set(sim.activeNodeIds), [sim.activeNodeIds]);
  const activeEdgeSet = useMemo(() => new Set(sim.activeEdgeIds), [sim.activeEdgeIds]);

  const selectedHomenTile = useMemo(
    () => HOMEN_SCHEMATIC_TILES.find((t) => t.homenId === selectedHomenId) ?? HOMEN_SCHEMATIC_TILES[0]!,
    [selectedHomenId],
  );
  const selectedHomenStations = useMemo(
    () => data.keisatsusho.filter((s) => s.homenId === selectedHomenId),
    [data.keisatsusho, selectedHomenId],
  );

  async function ensureWorkerMounted(): Promise<Worker> {
    if (workerRef.current && workerMountedRef.current) return workerRef.current;
    const res = await fetch('/ontology/v1/snapshot-car?cid=' + encodeURIComponent(BASIS_CID), {
      headers: { accept: 'application/vnd.ipld.car' },
    });
    if (!res.ok) throw new Error('Failed to fetch snapshot CAR (' + res.status + ')');
    const carBytes = new Uint8Array(await res.arrayBuffer());
    const w = new Worker('/ontology/viewer/sql-worker.js', { type: 'module' });
    workerRef.current = w;
    await new Promise<void>((resolve, reject) => {
      const onMsg = (ev: MessageEvent) => {
        const msg = ev.data as Record<string, unknown>;
        if (msg.type === 'mounted') {
          workerMountedRef.current = true;
          w.removeEventListener('message', onMsg);
          resolve();
        } else if (msg.type === 'error' && msg.seq === undefined) {
          w.removeEventListener('message', onMsg);
          reject(new Error(String(msg.detail ?? msg.code ?? 'worker mount failed')));
        }
      };
      w.addEventListener('message', onMsg);
      w.addEventListener('message', (ev: MessageEvent) => {
        const msg = ev.data as Record<string, unknown>;
        if (typeof msg.seq !== 'number') return;
        const pending = workerPendingRef.current.get(msg.seq);
        if (!pending) return;
        workerPendingRef.current.delete(msg.seq);
        if (msg.type === 'result') {
          const tel = (msg.telemetry ?? {}) as Record<string, unknown>;
          pending.resolve({
            columns: Array.isArray(msg.columns) ? (msg.columns as string[]) : [],
            rows: Array.isArray(msg.rows) ? (msg.rows as Record<string, unknown>[]) : [],
            elapsedMs: Number(tel.elapsedMs ?? 0),
          });
        } else {
          pending.reject(new Error(String(msg.detail ?? msg.code ?? 'worker query error')));
        }
      });
      w.postMessage({ type: 'mount-snapshot', carBytes, basisCid: BASIS_CID }, [carBytes.buffer]);
    });
    return w;
  }

  async function runNotebookCell(cellId: string) {
    const current = cells[cellId];
    if (!current) return;
    setCells((prev) => ({
      ...prev,
      [cellId]: { ...prev[cellId]!, busy: true, error: null },
    }));
    try {
      const checked = assertReadOnlySelectSql(current.sql);
      if (sqlEngine === 'client-worker') {
        const w = await ensureWorkerMounted();
        const seq = ++workerSeqRef.current;
        const res = await new Promise<{ columns: string[]; rows: Record<string, unknown>[]; elapsedMs: number }>((resolve, reject) => {
          workerPendingRef.current.set(seq, { resolve, reject });
          w.postMessage({ type: 'query', seq, sql: checked });
        });
        setCells((prev) => ({
          ...prev,
          [cellId]: { ...prev[cellId]!, busy: false, error: null, columns: res.columns, rows: res.rows, elapsedMs: res.elapsedMs, plane: 'client-web-worker (0 server SQL)' },
        }));
      } else {
        const res = await runLiveB2Sql(checked);
        setCells((prev) => ({
          ...prev,
          [cellId]: { ...prev[cellId]!, busy: false, error: null, columns: res.columns, rows: res.rows, elapsedMs: res.elapsedMs, plane: 'live B2 /ontology/sql' },
        }));
      }
    } catch (err) {
      setCells((prev) => ({
        ...prev,
        [cellId]: { ...prev[cellId]!, busy: false, error: err instanceof Error ? err.message : String(err) },
      }));
    }
  }

  const toggleEdgeKind = (kind: string) => {
    setEnabledEdgeKinds((prev) => {
      const next = new Set(prev);
      if (next.has(kind)) next.delete(kind); else next.add(kind);
      return next;
    });
  };

  const renderBarChart = (
    items: readonly { label: string; value: number; color: string; sub?: string }[],
    title: string,
  ) => {
    const W = 540;
    const rowH = 26;
    const H = Math.max(120, items.length * rowH + 34);
    const labelW = 148;
    const barMaxW = W - labelW - 58;
    const maxVal = Math.max(1, ...items.map((x) => x.value));
    const ink = theme === 'night' ? '#f3f4f6' : '#161614';
    const muted = theme === 'night' ? '#9ca3af' : '#57534e';
    const track = theme === 'night' ? '#1e2433' : '#efece4';
    return (
      <svg viewBox={'0 0 ' + W + ' ' + H} role="img" aria-label={title}>
        {items.map((item, idx) => {
          const y = 14 + idx * rowH;
          const bw = Math.max(2, (item.value / maxVal) * barMaxW);
          return (
            <g key={item.label}>
              <text x={labelW - 8} y={y + 14} textAnchor="end" fontFamily="ui-monospace, Menlo, monospace" fontSize="11" fill={ink}>
                {item.label}
              </text>
              <rect x={labelW} y={y + 3} width={barMaxW} height={15} rx="1" fill={track} />
              <rect x={labelW} y={y + 3} width={bw} height={15} rx="1" fill={item.color} />
              <text x={labelW + bw + 6} y={y + 14} fontFamily="ui-monospace, Menlo, monospace" fontSize="11" fill={muted}>
                {item.value}{item.sub ? ' ' + item.sub : ''}
              </text>
            </g>
          );
        })}
      </svg>
    );
  };

  const selectedVertexBusho = selectedVertexNodeId ? bushoMap.get(selectedVertexNodeId) ?? null : null;

  return (
    <div className="kt-page" data-theme={theme}>
      <header className="kt-topbar">
        <div className="kt-topbar-left">
          <a className="kt-brand" href="/">Yataverse</a>
          <nav className="kt-nav" aria-label="Yataverse navigation">
            <a href="/ontology/viewer?preset=catalog-bridges">Observatory</a>
            <a href="/wiki">Wiki</a>
            <a href="/ontology/keishicho" className="kt-nav-active" aria-current="page">Keishicho Twin</a>
            <a href="/ontology/private-twin">Private Twin</a>
            <a href="/ontology/map?layer=domains&domain=keishicho-sosa-twin">L0 Globe</a>
            <a href="/ontology/position-map">Position Map</a>
            <a href="/ontology/workbench">Workbench</a>
          </nav>
        </div>
        <div className="kt-topbar-right">
          <span className={'kt-source-pill' + (dataSource === 'live' ? ' kt-live' : '')}>
            {dataSource === 'live'
              ? 'Live B2 SQL' + (liveLoadMs !== null ? ' (' + liveLoadMs + 'ms)' : '')
              : 'Verified Readback Schema'}
          </span>
          <button
            type="button"
            className="kt-theme-btn"
            aria-label="Toggle Paper and Night Ink theme"
            onClick={() => setTheme((prev) => (prev === 'paper' ? 'night' : 'paper'))}
          >
            {theme === 'paper' ? 'Paper' : 'Night'}
          </button>
        </div>
      </header>

      <main className="kt-main">
        <section className="kt-hero">
          <p className="kt-kicker">codex:JUN-1880 / JUN-1893 · parent JUN-1843 · keishicho-sosa-twin osdk.v2</p>
          <h1>警視庁・捜査機関デジタルツイン</h1>
          <p className="kt-sub">
            東京都公安委員会・警察庁・警視庁（10方面本部・102公式警察署）・検察庁・検察審査会の公開制度構造と法定権限ダイナミクス（21法定役職・個人名ゼロ／44 KengenLink／22公式電話窓口／4組織改編スナップショット）を、所有 Backblaze B2 Ontology SQL 上で検証可能に永続化したリサーチ用デジタルツイン。
          </p>
          <div className="kt-reform-bar">
            <strong>2025-2026 組織改編反映済み (4件):</strong> 令7条例111（組織犯罪対策部→刑事部統合）／令7訓令甲31（匿名・流動型犯罪グループ対策本部新設）／令8公委規則2（人身安全対策課整理）／令8公委規則8（2026-10-01施行、旧41条 捜査共助課→40条の2 国際犯罪対策課統合・機動捜査隊2隊体制）。公開文書目録の更新ラグは <code>Mikakunin</code>（{stats.mikakunin}件）に正直に記録。
          </div>
          <div className="kt-kpi-strip" aria-label="Verified twin counts">
            <div className="kt-kpi"><b>{stats.stations}</b><span>Keisatsusho</span></div>
            <div className="kt-kpi"><b>{stats.busho}</b><span>SoshikiBusho</span></div>
            <div className="kt-kpi"><b>{stats.edges}</b><span>TetsuzukiEdge</span></div>
            <div className="kt-kpi"><b>{stats.roles}</b><span>YakuwariShoku</span></div>
            <div className="kt-kpi"><b>{stats.kengenLinks}</b><span>KengenLink</span></div>
            <div className="kt-kpi"><b>{stats.publicPhones}</b><span>MadoguchiDenwa</span></div>
            <div className="kt-kpi"><b>{stats.reorgSnapshots}</b><span>ReorgSnapshot</span></div>
            <div className="kt-kpi"><b>{stats.shuttenObservedCount}/{stats.shutten}</b><span>Shutten obs</span></div>
            <div className="kt-kpi"><b>{stats.mikakunin}</b><span>Mikakunin</span></div>
          </div>
          <div className="kt-provenance">
            <span>basisCid: <code>{BASIS_CID}</code></span>
            <span>receiptCid: <code>{KEISHICHO_TWIN_PROVENANCE.receiptCid}</code></span>
            <span>source: <code>{KEISHICHO_TWIN_PROVENANCE.repo}@{KEISHICHO_TWIN_PROVENANCE.commit.slice(0, 8)}</code></span>
            <span>r2Used=<code>false</code></span>
            <span>piiExcluded=<code>true</code></span>
            <span>caseDataHeld=<code>false</code></span>
            <span>fullTextBytesHeld=<code>0</code></span>
            <span>privatePersonRequestsMlaDirectly=<code>false</code></span>
          </div>
        </section>

        <nav className="kt-tabs" role="tablist" aria-label="Digital twin patterns">
          {([
            ['explorer', '01', 'Object Explorer'],
            ['vertex', '02', 'Vertex Graph & What-if'],
            ['map', '03', '10-Homen Map'],
            ['quiver', '04', 'Quiver Charts'],
            ['notebook', '05', 'SQL Notebook'],
            ['power', '06', 'Power & Reorg (v2)'],
          ] as const).map(([id, num, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={tab === id ? 'kt-tab kt-tab-active' : 'kt-tab'}
              onClick={() => setTab(id)}
            >
              <span className="kt-tab-num">{num}</span>{label}
            </button>
          ))}
        </nav>

        {/* 1. OBJECT EXPLORER / OBJECT VIEW */}
        {tab === 'explorer' ? (
          <section aria-label="Object Explorer">
            <div className="kt-controls">
              <button
                type="button"
                className={explorerKind === 'stations' ? 'kt-btn kt-btn-active' : 'kt-btn'}
                onClick={() => setExplorerKind('stations')}
              >
                警察署 ({stats.stations})
              </button>
              <button
                type="button"
                className={explorerKind === 'busho' ? 'kt-btn kt-btn-active' : 'kt-btn'}
                onClick={() => setExplorerKind('busho')}
              >
                組織部署 ({stats.busho})
              </button>
              <button
                type="button"
                className={explorerKind === 'roles' ? 'kt-btn kt-btn-active' : 'kt-btn'}
                onClick={() => setExplorerKind('roles')}
              >
                法定役職 ({stats.roles})
              </button>
              <button
                type="button"
                className={explorerKind === 'phones' ? 'kt-btn kt-btn-active' : 'kt-btn'}
                onClick={() => setExplorerKind('phones')}
              >
                公式電話 ({stats.publicPhones})
              </button>
              {explorerKind === 'stations' ? (
                <>
                  <select aria-label="Filter by homen" value={homenFilter} onChange={(e) => setHomenFilter(e.target.value)}>
                    <option value="">全方面本部 (102)</option>
                    {HOMEN_ORDER.map((h) => (
                      <option key={h} value={h}>{h} ({stats.stationsByHomen[h] ?? 0})</option>
                    ))}
                  </select>
                  <select aria-label="Filter by ward or city" value={wardFilter} onChange={(e) => setWardFilter(e.target.value)}>
                    <option value="">全区市町村</option>
                    {stats.wardsWithCounts.map((w) => (
                      <option key={w.ward} value={w.ward}>{w.ward} ({w.count})</option>
                    ))}
                  </select>
                  <input
                    type="search"
                    aria-label="Search stations"
                    value={stationQuery}
                    onChange={(e) => setStationQuery(e.target.value)}
                    placeholder="署名・カナ・住所・slug（例: 赤坂 / akasaka）"
                  />
                  <span className="kt-chip">{filteredStations.length} / {stats.stations}</span>
                </>
              ) : explorerKind === 'busho' ? (
                <>
                  <select aria-label="Filter by tier" value={tierFilter} onChange={(e) => setTierFilter(e.target.value)}>
                    <option value="">全階層 ({stats.busho})</option>
                    {stats.bushoByTier.map((t) => (
                      <option key={t.key} value={t.key}>{t.key} ({t.count})</option>
                    ))}
                  </select>
                  <select aria-label="Filter by agency" value={agencyFilter} onChange={(e) => setAgencyFilter(e.target.value)}>
                    <option value="">全機関区分</option>
                    {stats.bushoByAgencyGroup.map((a) => (
                      <option key={a.key} value={a.key}>{a.key} ({a.count})</option>
                    ))}
                  </select>
                  <label>
                    <input type="checkbox" checked={publicFilingOnly} onChange={(e) => setPublicFilingOnly(e.target.checked)} />
                    直接窓口あり
                  </label>
                  <input
                    type="search"
                    aria-label="Search busho"
                    value={bushoQuery}
                    onChange={(e) => setBushoQuery(e.target.value)}
                    placeholder="部署名・英語名・所掌（例: 国際犯罪 / cyber）"
                  />
                  <span className="kt-chip">{filteredBusho.length} / {stats.busho}</span>
                </>
              ) : explorerKind === 'roles' ? (
                <>
                  <select aria-label="Filter by power category" value={powerCategoryFilter} onChange={(e) => setPowerCategoryFilter(e.target.value)}>
                    <option value="">全権限区分 ({stats.roles})</option>
                    {POWER_CATEGORIES.map((pc) => (
                      <option key={pc} value={pc}>{pc}</option>
                    ))}
                  </select>
                  <input
                    type="search"
                    aria-label="Search statutory roles"
                    value={roleQuery}
                    onChange={(e) => setRoleQuery(e.target.value)}
                    placeholder="役職名・根拠法令・bushoId（個人名ゼロ）"
                  />
                  <span className="kt-chip kt-chip-ok">role slot only · zero personal names</span>
                  <span className="kt-chip">{filteredRoles.length} / {stats.roles}</span>
                </>
              ) : (
                <>
                  <input
                    type="search"
                    aria-label="Search official phone directory"
                    value={phoneQuery}
                    onChange={(e) => setPhoneQuery(e.target.value)}
                    placeholder="窓口名・電話番号・用途（例: #9110 / 相談）"
                  />
                  <span className="kt-chip">{filteredPhones.length} / {stats.publicPhones}</span>
                </>
              )}
            </div>

            <div className="kt-explorer-grid">
              <div className="kt-table-wrap">
                {explorerKind === 'stations' ? (
                  <table className="kt-table">
                    <thead>
                      <tr><th>stationId</th><th>警察署</th><th>カナ</th><th>方面</th><th>区市町村</th><th>代表電話</th></tr>
                    </thead>
                    <tbody>
                      {filteredStations.map((s) => (
                        <tr
                          key={s.stationId}
                          className={'kt-row-clickable' + (selectedStation?.stationId === s.stationId ? ' kt-row-selected' : '')}
                          onClick={() => setSelectedStationId(s.stationId)}
                        >
                          <td className="kt-mono">{s.stationId}</td>
                          <td><strong>{s.meisho}</strong></td>
                          <td className="kt-muted">{s.meishoKana ?? 'NULL'}</td>
                          <td className="kt-mono">{s.homenId}</td>
                          <td>{s.shozaichiKu}</td>
                          <td className="kt-mono">{s.phone}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : explorerKind === 'busho' ? (
                  <table className="kt-table">
                    <thead>
                      <tr><th>bushoId</th><th>組織名称</th><th>tier</th><th>agency</th><th>直接受付</th></tr>
                    </thead>
                    <tbody>
                      {filteredBusho.map((b) => (
                        <tr
                          key={b.bushoId}
                          className={'kt-row-clickable' + (selectedBusho?.bushoId === b.bushoId ? ' kt-row-selected' : '')}
                          onClick={() => setSelectedBushoId(b.bushoId)}
                        >
                          <td className="kt-mono">{b.bushoId}</td>
                          <td><strong>{b.meisho}</strong><br /><span className="kt-muted">{b.meishoEn}</span></td>
                          <td className="kt-mono">{b.tier}</td>
                          <td className="kt-mono">{b.agencyGroup}</td>
                          <td>{asBool(b.acceptsPublicFiling) ? <span className="kt-chip kt-chip-ok">yes</span> : <span className="kt-chip">no</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : explorerKind === 'roles' ? (
                  <table className="kt-table">
                    <thead>
                      <tr><th>shokuId</th><th>法定役職（個人名なし）</th><th>所属</th><th>区分</th><th>状態</th></tr>
                    </thead>
                    <tbody>
                      {filteredRoles.map((r) => (
                        <tr
                          key={r.shokuId}
                          className={'kt-row-clickable' + (selectedRole?.shokuId === r.shokuId ? ' kt-row-selected' : '')}
                          onClick={() => setSelectedRoleId(r.shokuId)}
                        >
                          <td className="kt-mono">{r.shokuId}</td>
                          <td><strong>{r.meisho}</strong><br /><span className="kt-muted">{r.meishoEn}</span></td>
                          <td className="kt-mono">{r.bushoId}</td>
                          <td className="kt-mono">{r.powerCategory}</td>
                          <td><span className="kt-chip kt-chip-ok">{r.jotai}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <table className="kt-table">
                    <thead>
                      <tr><th>denwaId</th><th>公式窓口名</th><th>番号</th><th>所属部署</th><th>受付時間</th></tr>
                    </thead>
                    <tbody>
                      {filteredPhones.map((ph) => (
                        <tr
                          key={ph.denwaId}
                          className={'kt-row-clickable' + (selectedPhone?.denwaId === ph.denwaId ? ' kt-row-selected' : '')}
                          onClick={() => setSelectedPhoneId(ph.denwaId)}
                        >
                          <td className="kt-mono">{ph.denwaId}</td>
                          <td><strong>{ph.meisho}</strong></td>
                          <td className="kt-mono">{ph.phone}</td>
                          <td className="kt-mono">{ph.bushoId}</td>
                          <td className="kt-muted">{ph.hoursSummary}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              <aside className="kt-infobox" aria-label="Object View Inspector">
                {explorerKind === 'roles' && selectedRole ? (
                  <>
                    <h2>{selectedRole.meisho}</h2>
                    <p className="kt-muted">{selectedRole.meishoEn} · <span className="kt-chip kt-chip-ok">statutory slot only</span></p>
                    <table>
                      <tbody>
                        <tr><th>shokuId</th><td className="kt-mono">{selectedRole.shokuId}</td></tr>
                        <tr><th>所属部署</th><td className="kt-mono">{selectedRole.bushoId}</td></tr>
                        <tr><th>区分</th><td className="kt-mono">{selectedRole.powerCategory}</td></tr>
                        <tr><th>任免・選任</th><td className="kt-mono">{selectedRole.appointedById}</td></tr>
                        <tr><th>同意・承認</th><td className="kt-mono">{selectedRole.consentOrApprovalId ?? 'NULL'}</td></tr>
                        <tr><th>任期・要件</th><td>{selectedRole.termSummary}</td></tr>
                        <tr><th>根拠法令</th><td>{selectedRole.statutoryBasis}</td></tr>
                      </tbody>
                    </table>
                    <h3>接続 KengenLink</h3>
                    <ul>
                      {data.kengenLink
                        .filter((k) => k.fromId === selectedRole.shokuId || k.toId === selectedRole.shokuId)
                        .map((k) => (
                          <li key={k.kengenId}>
                            <span className="kt-mono">{k.strength}</span> · {k.powerKind}: {k.fromId} → {k.toId}
                          </li>
                        ))}
                    </ul>
                    <button
                      type="button"
                      className="kt-btn kt-btn-primary"
                      style={{ marginTop: '0.6rem' }}
                      onClick={() => { setSelectedKengenRoleId(selectedRole.shokuId); setTab('power'); }}
                    >
                      Inspect in Power &amp; Reorg →
                    </button>
                  </>
                ) : explorerKind === 'phones' && selectedPhone ? (
                  <>
                    <h2>{selectedPhone.meisho}</h2>
                    <p className="kt-mono">{selectedPhone.phone}</p>
                    <table>
                      <tbody>
                        <tr><th>denwaId</th><td className="kt-mono">{selectedPhone.denwaId}</td></tr>
                        <tr><th>所属部署</th><td className="kt-mono">{selectedPhone.bushoId}</td></tr>
                        <tr><th>受付時間</th><td>{selectedPhone.hoursSummary}</td></tr>
                        <tr><th>用途</th><td>{selectedPhone.purpose}</td></tr>
                        <tr><th>jotai</th><td><span className="kt-chip kt-chip-ok">{selectedPhone.jotai}</span></td></tr>
                        <tr><th>公式URL</th><td><a href={selectedPhone.url} target="_blank" rel="noreferrer">{selectedPhone.url}</a></td></tr>
                      </tbody>
                    </table>
                  </>
                ) : explorerKind === 'stations' && selectedStation ? (
                  <>
                    <h2>{selectedStation.meisho}</h2>
                    <p className="kt-muted">{selectedStation.meishoKana ?? ''} · <code>{selectedStation.stationId}</code></p>
                    <table>
                      <tbody>
                        <tr><th>方面本部</th><td>
                          <button type="button" className="kt-chip kt-chip-btn" onClick={() => { setExplorerKind('busho'); setSelectedBushoId(selectedStation.homenId); }}>
                            {bushoMap.get(selectedStation.homenId)?.meisho ?? selectedStation.homenId}
                          </button>
                        </td></tr>
                        <tr><th>区市町村</th><td>{selectedStation.shozaichiKu}</td></tr>
                        <tr><th>所在地</th><td>{selectedStation.address}</td></tr>
                        <tr><th>代表電話</th><td className="kt-mono">{selectedStation.phone}</td></tr>
                        <tr><th>jotai</th><td><span className="kt-chip kt-chip-ok">{selectedStation.jotai}</span></td></tr>
                        <tr><th>公式URL</th><td><a href={selectedStation.url} target="_blank" rel="noreferrer">{selectedStation.url}</a></td></tr>
                      </tbody>
                    </table>
                    <h3>Actions (read-only simulation)</h3>
                    <button
                      type="button"
                      className="kt-btn kt-btn-primary"
                      onClick={() => { setSimStationId(selectedStation.stationId); setTab('vertex'); }}
                    >
                      What-if routing from {selectedStation.meisho} →
                    </button>
                    <h3>出典 (Shutten)</h3>
                    <ul>
                      {splitCsvList(selectedStation.shuttenIds).map((sid) => {
                        const sh = shuttenMap.get(sid);
                        return (
                          <li key={sid}>
                            {sh ? <a href={sh.url} target="_blank" rel="noreferrer">{sh.shiryoMei}</a> : <code>{sid}</code>}
                          </li>
                        );
                      })}
                    </ul>
                  </>
                ) : selectedBusho ? (
                  <>
                    <h2>{selectedBusho.meisho}</h2>
                    <p className="kt-muted">{selectedBusho.meishoEn}</p>
                    <table>
                      <tbody>
                        <tr><th>bushoId</th><td className="kt-mono">{selectedBusho.bushoId}</td></tr>
                        <tr><th>tier</th><td className="kt-mono">{selectedBusho.tier}</td></tr>
                        <tr><th>agency</th><td className="kt-mono">{selectedBusho.agencyGroup}</td></tr>
                        <tr><th>parentId</th><td>{selectedBusho.parentId ? (
                          <button type="button" className="kt-chip kt-chip-btn" onClick={() => setSelectedBushoId(selectedBusho.parentId!)}>
                            {selectedBusho.parentId}
                          </button>
                        ) : 'NULL'}</td></tr>
                        <tr><th>直接窓口</th><td>{asBool(selectedBusho.acceptsPublicFiling) ? 'yes (public filing/complaint)' : 'no (internal / relay)'}</td></tr>
                        <tr><th>jotai</th><td><span className="kt-chip kt-chip-ok">{selectedBusho.jotai}</span></td></tr>
                        <tr><th>公式URL</th><td><a href={selectedBusho.url} target="_blank" rel="noreferrer">{selectedBusho.url}</a></td></tr>
                      </tbody>
                    </table>
                    <h3>所掌・役割 (yakuwari)</h3>
                    <ul>
                      {splitCsvList(selectedBusho.yakuwari).map((y, i) => <li key={i}>{y}</li>)}
                    </ul>
                    <h3>接続エッジ (TetsuzukiEdge)</h3>
                    <ul>
                      {data.tetsuzukiEdge
                        .filter((e) => e.fromId === selectedBusho.bushoId || e.toId === selectedBusho.bushoId)
                        .map((e) => (
                          <li key={e.edgeId}>
                            <span className="kt-mono">{e.edgeKind}</span>: {e.fromId} → {e.toId}
                          </li>
                        ))}
                    </ul>
                  </>
                ) : null}
              </aside>
            </div>
          </section>
        ) : null}

        {/* 2. VERTEX (SYSTEM GRAPH / WHAT-IF ROUTING) */}
        {tab === 'vertex' ? (
          <section aria-label="Vertex System Graph and What-if Routing">
            <div className="kt-vertex-grid">
              <aside className="kt-panel">
                <h2>What-if Routing Twin</h2>
                <div className="kt-field">
                  <label htmlFor="kt-sim-domain">事件分野 (JikenBunya)</label>
                  <select id="kt-sim-domain" value={simDomainId} onChange={(e) => setSimDomainId(e.target.value)}>
                    {data.jikenBunya.map((d) => (
                      <option key={d.bunyaId} value={d.bunyaId}>{d.meisho}</option>
                    ))}
                  </select>
                </div>
                <div className="kt-field">
                  <label htmlFor="kt-sim-station">初動管轄署 (Keisatsusho)</label>
                  <select id="kt-sim-station" value={simStationId} onChange={(e) => setSimStationId(e.target.value)}>
                    <option value="">指定なし（本部レベル）</option>
                    {data.keisatsusho.map((s) => (
                      <option key={s.stationId} value={s.stationId}>{s.meisho}（{s.shozaichiKu} / {s.homenId}）</option>
                    ))}
                  </select>
                </div>
                <div className="kt-toggle-list">
                  <label><input type="checkbox" checked={simCrossBorder} onChange={(e) => setSimCrossBorder(e.target.checked)} /> 越境・国際要素（MLA中継）</label>
                  <label><input type="checkbox" checked={simCorporate} onChange={(e) => setSimCorporate(e.target.checked)} /> 法人被害・企業事案</label>
                  <label><input type="checkbox" checked={simArt79} onChange={(e) => setSimArt79(e.target.checked)} /> 警察法79条 苦情申出（都公安委）</label>
                  <label><input type="checkbox" checked={simShinsakai} onChange={(e) => setSimShinsakai(e.target.checked)} /> 不起訴審査（検察審査会）</label>
                </div>
                <div className="kt-chip kt-chip-shu">privatePersonRequestsMlaDirectly: false</div>
                <h3 style={{ fontFamily: 'var(--yv-mono)', fontSize: '0.7rem', color: 'var(--yv-gutter)', margin: '0.8rem 0 0.25rem' }}>
                  ルーティング連鎖 ({sim.chain.length} nodes / {sim.activeEdgeIds.length} active edges)
                </h3>
                <ol className="kt-chain-list">
                  {sim.chain.map((step, i) => (
                    <li key={step.stage + '-' + step.nodeId + '-' + i} className="kt-chain-step">
                      <span className="kt-chain-stage">{step.stage}</span>
                      <strong>{step.meisho}</strong>
                      <div className="kt-muted">{step.role}</div>
                    </li>
                  ))}
                </ol>
                <h3 style={{ fontFamily: 'var(--yv-mono)', fontSize: '0.7rem', color: 'var(--yv-gutter)', margin: '0.8rem 0 0.3rem' }}>
                  根拠法令・犯罪捜査規範
                </h3>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.28rem' }}>
                  {sim.legalBasis.map((lb) => <span key={lb} className="kt-chip">{lb}</span>)}
                </div>
                {sim.mikakunin.length > 0 ? (
                  <>
                    <h3 style={{ fontFamily: 'var(--yv-mono)', fontSize: '0.7rem', color: 'var(--yv-ochre)', margin: '0.8rem 0 0.25rem' }}>
                      関連する未確認事項 ({sim.mikakunin.length})
                    </h3>
                    <ul style={{ margin: 0, paddingLeft: '1rem', fontSize: '0.74rem' }}>
                      {sim.mikakunin.map((m) => (
                        <li key={m.mikakuninId}><span className="kt-mono">{m.jotai}</span>: {m.koumoku}</li>
                      ))}
                    </ul>
                  </>
                ) : null}
              </aside>

              <div>
                <div className="kt-edge-filters" aria-label="Edge kind filters">
                  {EDGE_KINDS.map((kind) => {
                    const active = enabledEdgeKinds.has(kind);
                    const color = edgeKindColor(kind, theme);
                    const count = data.tetsuzukiEdge.filter((e) => e.edgeKind === kind).length;
                    return (
                      <button
                        key={kind}
                        type="button"
                        className={'kt-chip kt-chip-btn' + (active ? ' kt-on' : '')}
                        onClick={() => toggleEdgeKind(kind)}
                      >
                        <i style={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%', background: color }} />
                        {kind} ({count})
                      </button>
                    );
                  })}
                </div>

                <div className="kt-svg-plate">
                  <svg viewBox={'0 0 ' + vertexLayout.width + ' ' + vertexLayout.height} role="img" aria-label="Keishicho TetsuzukiEdge directed system graph">
                    <defs>
                      {EDGE_KINDS.map((k) => (
                        <marker
                          key={k}
                          id={'kt-arrow-' + k}
                          viewBox="0 0 10 10"
                          refX="9"
                          refY="5"
                          markerWidth="6"
                          markerHeight="6"
                          orient="auto-start-reverse"
                        >
                          <path d="M 0 0 L 10 5 L 0 10 z" fill={edgeKindColor(k, theme)} />
                        </marker>
                      ))}
                    </defs>
                    {vertexLayout.lanes.map((lane) => (
                      <g key={lane.id}>
                        <line x1={12} y1={lane.y - 46} x2={vertexLayout.width - 12} y2={lane.y - 46} stroke={theme === 'night' ? '#282e3d' : '#d9d4c7'} strokeDasharray="3 4" />
                        <text x={16} y={lane.y + 4} fontFamily="ui-monospace, Menlo, monospace" fontSize="10.5" fill={theme === 'night' ? '#9ca3af' : '#57534e'}>
                          {lane.label}
                        </text>
                      </g>
                    ))}
                    {vertexLayout.edges.map((ve) => {
                      if (!enabledEdgeKinds.has(ve.edge.edgeKind)) return null;
                      const isHi = activeEdgeSet.has(ve.edge.edgeId);
                      const isSel = selectedVertexEdge?.edgeId === ve.edge.edgeId;
                      const color = edgeKindColor(ve.edge.edgeKind, theme);
                      const d = 'M ' + ve.x1 + ' ' + ve.y1 + ' Q ' + ve.cx + ' ' + ve.cy + ' ' + ve.x2 + ' ' + ve.y2;
                      return (
                        <path
                          key={ve.edge.edgeId}
                          d={d}
                          fill="none"
                          stroke={color}
                          strokeWidth={isSel ? 3.2 : isHi ? 2.4 : 1.1}
                          strokeOpacity={isSel ? 1 : isHi ? 0.95 : 0.25}
                          markerEnd={'url(#kt-arrow-' + ve.edge.edgeKind + ')'}
                          style={{ cursor: 'pointer' }}
                          onClick={() => { setSelectedVertexEdge(ve.edge); setSelectedVertexNodeId(null); }}
                        >
                          <title>{ve.edge.edgeKind}: {ve.edge.fromId} -&gt; {ve.edge.toId} ({ve.edge.legalBasis})</title>
                        </path>
                      );
                    })}
                    {vertexLayout.nodes.map((vn) => {
                      const isHi = activeNodeSet.has(vn.id);
                      const isSel = selectedVertexNodeId === vn.id;
                      const bg = isSel ? (theme === 'night' ? '#3b2416' : '#fce8e2') : isHi ? (theme === 'night' ? '#1c2435' : '#fbfaf7') : (theme === 'night' ? '#12151c' : '#efece4');
                      const stroke = isSel || isHi ? (theme === 'night' ? '#f97316' : '#b93815') : (theme === 'night' ? '#282e3d' : '#c9c3b5');
                      const ink = theme === 'night' ? '#f3f4f6' : '#161614';
                      return (
                        <g key={vn.id} style={{ cursor: 'pointer' }} onClick={() => { setSelectedVertexNodeId(vn.id); setSelectedVertexEdge(null); }}>
                          <title>{vn.busho.meisho} ({vn.id})</title>
                          <rect x={vn.x} y={vn.y} width={vn.w} height={vn.h} rx="3" fill={bg} stroke={stroke} strokeWidth={isSel ? 2.2 : isHi ? 1.8 : 1} opacity={isHi || isSel ? 1 : 0.72} />
                          <text x={vn.x + vn.w / 2} y={vn.y + 16} textAnchor="middle" fontFamily="system-ui, sans-serif" fontSize="9.8" fontWeight={isHi ? 700 : 500} fill={ink}>
                            {vn.label}
                          </text>
                          <text x={vn.x + vn.w / 2} y={vn.y + 29} textAnchor="middle" fontFamily="ui-monospace, Menlo, monospace" fontSize="8" fill={theme === 'night' ? '#9ca3af' : '#57534e'}>
                            {vn.id.replace(/^mpd-/, '').slice(0, 15)}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                </div>

                <div className="kt-panel" style={{ marginTop: '0.85rem' }}>
                  {selectedVertexEdge ? (
                    <>
                      <h2>{selectedVertexEdge.edgeId} <span className="kt-chip">{selectedVertexEdge.edgeKind}</span></h2>
                      <p className="kt-muted">{selectedVertexEdge.fromId} → {selectedVertexEdge.toId}</p>
                      <p style={{ fontSize: '0.84rem', margin: '0.35rem 0' }}>{selectedVertexEdge.setsumei}</p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem' }}>
                        {splitCsvList(selectedVertexEdge.legalBasis).map((lb) => <span key={lb} className="kt-chip">{lb}</span>)}
                      </div>
                    </>
                  ) : selectedVertexBusho ? (
                    <>
                      <h2>{selectedVertexBusho.meisho} <span className="kt-chip">{selectedVertexBusho.tier}</span></h2>
                      <p className="kt-muted">{selectedVertexBusho.meishoEn} · <code>{selectedVertexBusho.bushoId}</code></p>
                      <ul style={{ margin: '0.3rem 0', paddingLeft: '1.1rem', fontSize: '0.82rem' }}>
                        {splitCsvList(selectedVertexBusho.yakuwari).map((y, i) => <li key={i}>{y}</li>)}
                      </ul>
                    </>
                  ) : (
                    <p className="kt-muted">グラフ上のノードまたはエッジをクリックして根拠法令と役割を表示。</p>
                  )}
                  <ul style={{ margin: '0.6rem 0 0', paddingLeft: '1.1rem', fontSize: '0.75rem', color: 'var(--yv-muted)' }}>
                    {sim.notes.map((n, i) => <li key={i}>{n}</li>)}
                  </ul>
                </div>
              </div>
            </div>
          </section>
        ) : null}

        {/* 3. MAP (10-HOMEN SCHEMATIC JURISDICTION OVERVIEW — ZERO FABRICATED LAT/LNG) */}
        {tab === 'map' ? (
          <section aria-label="10-Homen Jurisdiction Overview">
            <div className="kt-map-grid">
              <div>
                <div className="kt-svg-plate">
                  <svg viewBox="0 0 690 380" role="img" aria-label="Schematic 10-Homen jurisdiction overview (no lat/lng)">
                    <rect width="690" height="380" fill={theme === 'night' ? '#0b0d12' : '#f2efe7'} />
                    <text x="20" y="20" fontFamily="ui-monospace, Menlo, monospace" fontSize="10.5" fill={theme === 'night' ? '#9ca3af' : '#57534e'}>
                      Schematic topological grid (警視庁組織規則 別表第7) · ZERO fabricated lat/lng
                    </text>
                    <rect x="16" y="106" width="292" height="170" rx="3" fill="none" stroke={theme === 'night' ? '#60a5fa' : '#1d4ed8'} strokeDasharray="4 3" />
                    <text x="24" y="294" fontFamily="ui-monospace, Menlo, monospace" fontSize="9.5" fill={theme === 'night' ? '#60a5fa' : '#1d4ed8'}>
                      多摩地域 (20署) → 東京地検 立川支部
                    </text>
                    <text x="318" y="370" fontFamily="ui-monospace, Menlo, monospace" fontSize="9.5" fill={theme === 'night' ? '#f97316' : '#b93815'}>
                      23区・島部5署 (82署) → 東京地検 本庁（合計 102署）
                    </text>
                    {HOMEN_SCHEMATIC_TILES.map((t) => {
                      const count = stats.stationsByHomen[t.homenId] ?? 0;
                      const isSel = selectedHomenId === t.homenId;
                      const isTachikawa = t.prosecutorId === 'tokyo-chiken-tachikawa';
                      const fill = isSel
                        ? (theme === 'night' ? '#3b2416' : '#fce8e2')
                        : isTachikawa
                          ? (theme === 'night' ? '#162033' : '#e8eef9')
                          : (theme === 'night' ? '#161a24' : '#fbfaf7');
                      const stroke = isSel
                        ? (theme === 'night' ? '#f97316' : '#b93815')
                        : (theme === 'night' ? '#282e3d' : '#c9c3b5');
                      const ink = theme === 'night' ? '#f3f4f6' : '#161614';
                      return (
                        <g key={t.homenId} style={{ cursor: 'pointer' }} onClick={() => setSelectedHomenId(t.homenId)}>
                          <rect x={t.gx} y={t.gy} width={t.gw} height={t.gh} rx="3" fill={fill} stroke={stroke} strokeWidth={isSel ? 2.2 : 1.2} />
                          <text x={t.gx + 10} y={t.gy + 22} fontFamily="Georgia, serif" fontSize="13.5" fill={ink}>{t.shortName}</text>
                          <text x={t.gx + t.gw - 10} y={t.gy + 24} textAnchor="end" fontFamily="Georgia, serif" fontSize="17" fontWeight="700" fill={theme === 'night' ? '#f97316' : '#b93815'}>{count}</text>
                          <text x={t.gx + 10} y={t.gy + 40} fontFamily="ui-monospace, Menlo, monospace" fontSize="9.5" fill={theme === 'night' ? '#9ca3af' : '#57534e'}>{t.homenId} · {count}署</text>
                          {t.note ? (
                            <text x={t.gx + 10} y={t.gy + t.gh - 10} fontFamily="system-ui, sans-serif" fontSize="9.5" fill={theme === 'night' ? '#9ca3af' : '#57534e'}>{t.note}</text>
                          ) : null}
                        </g>
                      );
                    })}
                  </svg>
                </div>

                <div className="kt-homen-cards">
                  {HOMEN_ORDER.map((hid) => {
                    const tile = HOMEN_SCHEMATIC_TILES.find((t) => t.homenId === hid)!;
                    const count = stats.stationsByHomen[hid] ?? 0;
                    return (
                      <button
                        key={hid}
                        type="button"
                        className={'kt-homen-card' + (selectedHomenId === hid ? ' kt-selected' : '')}
                        onClick={() => setSelectedHomenId(hid)}
                      >
                        <b>{tile.shortName}: {count}署</b>
                        <small>{tile.prosecutorLabel} · {tile.areaSummary}</small>
                      </button>
                    );
                  })}
                </div>
              </div>

              <aside className="kt-panel">
                <h2>{selectedHomenTile.shortName} ({selectedHomenStations.length}署)</h2>
                <p className="kt-muted">{selectedHomenTile.areaSummary}</p>
                <p style={{ fontSize: '0.8rem', margin: '0.35rem 0 0.7rem' }}>
                  対応検察: <span className="kt-chip">{selectedHomenTile.prosecutorLabel}</span>
                </p>
                <button
                  type="button"
                  className="kt-btn kt-btn-primary"
                  style={{ marginBottom: '0.75rem' }}
                  onClick={() => { setExplorerKind('stations'); setHomenFilter(selectedHomenId); setWardFilter(''); setTab('explorer'); }}
                >
                  Open {selectedHomenId} in Explorer →
                </button>{' '}
                <a className="kt-btn" href="/ontology/map?layer=domains&domain=keishicho-sosa-twin">
                  Open in L0 3D Globe →
                </a>
                <div className="kt-table-wrap" style={{ maxHeight: 460 }}>
                  <table className="kt-table">
                    <thead><tr><th>署名</th><th>区市町村</th><th>電話</th></tr></thead>
                    <tbody>
                      {selectedHomenStations.map((s) => (
                        <tr
                          key={s.stationId}
                          className="kt-row-clickable"
                          onClick={() => { setExplorerKind('stations'); setSelectedStationId(s.stationId); setTab('explorer'); }}
                        >
                          <td><strong>{s.meisho}</strong></td>
                          <td>{s.shozaichiKu}</td>
                          <td className="kt-mono">{s.phone}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </aside>
            </div>
          </section>
        ) : null}

        {/* 4. QUIVER (ANALYSIS CHARTS) */}
        {tab === 'quiver' ? (
          <section aria-label="Quiver Analysis Charts">
            <div className="kt-quiver-grid">
              <article className="kt-chart-card">
                <h2>Stations per Homen (合計 {stats.stations})</h2>
                <p className="kt-chart-cap">19, 9, 9, 9, 7, 11, 9, 11, 9, 9 = 102 official stations</p>
                {renderBarChart(
                  HOMEN_ORDER.map((h) => ({
                    label: h,
                    value: stats.stationsByHomen[h] ?? 0,
                    color: h === 'homen-8' || h === 'homen-9' ? (theme === 'night' ? '#60a5fa' : '#1d4ed8') : (theme === 'night' ? '#f97316' : '#b93815'),
                  })),
                  'Stations per Homen bar chart',
                )}
              </article>

              <article className="kt-chart-card">
                <h2>SoshikiBusho Tier Distribution ({stats.busho})</h2>
                <p className="kt-chart-cap">By organizational tier across NPA, PSC, MPD, Prosecutors, Shinsakai</p>
                {renderBarChart(
                  stats.bushoByTier.map((t) => ({
                    label: t.key,
                    value: t.count,
                    color: theme === 'night' ? '#2dd4bf' : '#0f766e',
                  })),
                  'SoshikiBusho tier distribution chart',
                )}
              </article>

              <article className="kt-chart-card">
                <h2>TetsuzukiEdge Kind Breakdown ({stats.edges})</h2>
                <p className="kt-chart-cap">Directed institutional links with statutory citations</p>
                {renderBarChart(
                  stats.edgesByKind.map((e) => ({
                    label: e.key,
                    value: e.count,
                    color: edgeKindColor(e.key, theme),
                  })),
                  'TetsuzukiEdge kind breakdown chart',
                )}
              </article>

              <article className="kt-chart-card">
                <h2>Verification Status: Shutten ({stats.shuttenObservedCount}/{stats.shutten}) &amp; Mikakunin ({stats.mikakunin})</h2>
                <p className="kt-chart-cap">Zero observed Mikakunin; all {stats.shutten} primary HTTPS sources observed</p>
                {renderBarChart(
                  [
                    { label: 'shutten:observed', value: stats.shuttenObservedCount, color: theme === 'night' ? '#34d399' : '#15803d' },
                    ...stats.mikakuninByJotai.map((m) => ({
                      label: 'mikakunin:' + m.key,
                      value: m.count,
                      color: m.key === 'refuted' ? (theme === 'night' ? '#f97316' : '#b93815') : (theme === 'night' ? '#fbbf24' : '#b45309'),
                    })),
                  ],
                  'Shutten and Mikakunin verification status chart',
                )}
              </article>

              <article className="kt-chart-card">
                <h2>KengenLink Strength Breakdown ({stats.kengenLinks})</h2>
                <p className="kt-chart-cap">{stats.observedKengenCount} observed statutory edges + {stats.hypothesisKengenCount} hypothesis interpretations</p>
                {renderBarChart(
                  stats.kengenByStrength.map((k) => ({
                    label: k.key,
                    value: k.count,
                    color: kengenStrengthColor(k.key, theme),
                  })),
                  'KengenLink strength breakdown chart',
                )}
              </article>
            </div>

            <div className="kt-panel" style={{ marginBottom: '1rem' }}>
              <h2>未確認・制度移行ラグ (Mikakunin: {stats.mikakunin}件)</h2>
              <div className="kt-table-wrap" style={{ maxHeight: 340 }}>
                <table className="kt-table">
                  <thead><tr><th>jotai</th><th>項目</th><th>理由・備考</th><th>関連ID</th></tr></thead>
                  <tbody>
                    {data.mikakunin.map((m) => (
                      <tr key={m.mikakuninId}>
                        <td><span className={m.jotai === 'refuted' ? 'kt-chip kt-chip-shu' : 'kt-chip kt-chip-warn'}>{m.jotai}</span></td>
                        <td><strong>{m.koumoku}</strong></td>
                        <td>{m.riyu}</td>
                        <td className="kt-mono">{m.kanrenIds}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="kt-panel">
              <h2>公式一次出典一覧 (Shutten: {stats.shuttenObservedCount}/{stats.shutten} observed)</h2>
              <div className="kt-table-wrap" style={{ maxHeight: 360 }}>
                <table className="kt-table">
                  <thead><tr><th>shuttenId</th><th>資料名</th><th>発行機関</th><th>種別</th><th>観測日</th><th>状態</th></tr></thead>
                  <tbody>
                    {data.shutten.map((s) => (
                      <tr key={s.shuttenId}>
                        <td className="kt-mono">{s.shuttenId}</td>
                        <td><a href={s.url} target="_blank" rel="noreferrer">{s.shiryoMei}</a></td>
                        <td>{s.hakkoKikan}</td>
                        <td className="kt-mono">{s.shubetsu}</td>
                        <td className="kt-mono">{s.kansokuBi}</td>
                        <td><span className="kt-chip kt-chip-ok">{s.jotai}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        ) : null}

        {/* 5. LIVING RESEARCH NOTEBOOK SQL CELLS ([01][02][03]) */}
        {tab === 'notebook' ? (
          <section aria-label="Living Research Notebook SQL Cells">
            <div className="kt-controls">
              <strong style={{ fontSize: '0.82rem' }}>SQL Execution Plane:</strong>
              <button
                type="button"
                className={sqlEngine === 'live-b2' ? 'kt-btn kt-btn-active' : 'kt-btn'}
                onClick={() => setSqlEngine('live-b2')}
              >
                Live B2 /ontology/sql
              </button>
              <button
                type="button"
                className={sqlEngine === 'client-worker' ? 'kt-btn kt-btn-active' : 'kt-btn'}
                onClick={() => setSqlEngine('client-worker')}
              >
                Client Web Worker (0 server SQL)
              </button>
              <span className="kt-chip">cid: {BASIS_CID.slice(0, 18)}...</span>
              <span className="kt-chip kt-chip-ok">read-only SELECT only</span>
            </div>

            {KEISHICHO_NOTEBOOK_CELLS.map((cell) => {
              const st = cells[cell.id]!;
              return (
                <article key={cell.id} className="kt-nb-cell">
                  <div className="kt-nb-idx">{cell.indexLabel}</div>
                  <div>
                    <div className="kt-nb-head">
                      <h2>{cell.title}</h2>
                      <span className="kt-muted">{cell.caption}</span>
                    </div>
                    <textarea
                      className="kt-nb-sql"
                      aria-label={'SQL query ' + cell.indexLabel}
                      value={st.sql}
                      onChange={(e) => {
                        const val = e.target.value;
                        setCells((prev) => ({ ...prev, [cell.id]: { ...prev[cell.id]!, sql: val } }));
                      }}
                    />
                    <div className="kt-nb-actions">
                      <button
                        type="button"
                        className="kt-btn kt-btn-primary"
                        disabled={st.busy}
                        onClick={() => void runNotebookCell(cell.id)}
                      >
                        {st.busy ? 'Running...' : 'Run SQL ▷'}
                      </button>
                      <button
                        type="button"
                        className="kt-btn"
                        onClick={() => setCells((prev) => ({ ...prev, [cell.id]: { ...prev[cell.id]!, sql: cell.sql } }))}
                      >
                        Reset
                      </button>
                      {st.elapsedMs !== null ? (
                        <span>{st.rows.length} rows · {st.elapsedMs}ms · {st.plane}</span>
                      ) : null}
                    </div>
                    {st.error ? <div className="kt-error" role="alert">{st.error}</div> : null}
                    {st.rows.length > 0 ? (
                      <div className="kt-table-wrap" style={{ maxHeight: 360 }}>
                        <table className="kt-table">
                          <thead>
                            <tr>{st.columns.map((c) => <th key={c}>{c}</th>)}</tr>
                          </thead>
                          <tbody>
                            {st.rows.slice(0, 200).map((r, rIdx) => (
                              <tr key={rIdx}>
                                {st.columns.map((c) => <td key={c} className="kt-mono">{formatCellValue(r[c])}</td>)}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </section>
        ) : null}

        {/* 6. POWER DYNAMICS & REORG TIMELINE (osdk.v2, JUN-1880 / JUN-1893) */}
        {tab === 'power' ? (
          <section aria-label="Power Dynamics and Reorganization Timeline">
            <div className="kt-controls">
              <label>
                <input
                  type="checkbox"
                  checked={includeHypothesisKengen}
                  onChange={(e) => setIncludeHypothesisKengen(e.target.checked)}
                />
                Include hypothesis KengenLink edges ({stats.hypothesisKengenCount})
              </label>
              <span className="kt-chip kt-chip-ok">
                active: {powerDynamics.activeKengenLinkCount} / {stats.kengenLinks} (excluded hyp: {powerDynamics.excludedHypothesisLinkCount})
              </span>
              <span className="kt-chip kt-chip-ok">21 statutory roles · zero personal names</span>
              <span className="kt-chip kt-chip-shu">privatePersonRequestsMlaDirectly: false</span>
            </div>

            <div className="kt-edge-filters" aria-label="Kengen strength legend">
              {KENGEN_STRENGTHS.map((s) => (
                <span key={s} className="kt-chip">
                  <i style={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%', background: kengenStrengthColor(s, theme) }} />
                  {s} ({data.kengenLink.filter((k) => k.strength === s).length})
                </span>
              ))}
            </div>

            <div className="kt-svg-plate">
              <svg viewBox={'0 0 ' + kengenLayout.width + ' ' + kengenLayout.height} role="img" aria-label="Keishicho YakuwariShoku and KengenLink power dynamics graph">
                <defs>
                  {KENGEN_STRENGTHS.map((s) => (
                    <marker
                      key={s}
                      id={'kt-karrow-' + s}
                      viewBox="0 0 10 10"
                      refX="9"
                      refY="5"
                      markerWidth="6"
                      markerHeight="6"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 0 L 10 5 L 0 10 z" fill={kengenStrengthColor(s, theme)} />
                    </marker>
                  ))}
                </defs>
                {kengenLayout.lanes.map((lane) => (
                  <g key={lane.id}>
                    <line x1={12} y1={lane.y - 48} x2={kengenLayout.width - 12} y2={lane.y - 48} stroke={theme === 'night' ? '#282e3d' : '#d9d4c7'} strokeDasharray="3 4" />
                    <text x={16} y={lane.y + 4} fontFamily="ui-monospace, Menlo, monospace" fontSize="10.2" fill={theme === 'night' ? '#9ca3af' : '#57534e'}>
                      {lane.label}
                    </text>
                  </g>
                ))}
                {kengenLayout.edges.map((ve) => {
                  const isSel = selectedKengenLink?.kengenId === ve.link.kengenId;
                  const isIncident = selectedKengenRoleId !== null && (ve.link.fromId === selectedKengenRoleId || ve.link.toId === selectedKengenRoleId);
                  const color = kengenStrengthColor(ve.link.strength, theme);
                  const d = 'M ' + ve.x1 + ' ' + ve.y1 + ' Q ' + ve.cx + ' ' + ve.cy + ' ' + ve.x2 + ' ' + ve.y2;
                  return (
                    <path
                      key={ve.link.kengenId}
                      d={d}
                      fill="none"
                      stroke={color}
                      strokeDasharray={ve.link.jotai === 'hypothesis' ? '4 3' : undefined}
                      strokeWidth={isSel ? 3.2 : isIncident ? 2.4 : ve.link.strength === 'hard-veto' ? 1.9 : 1.1}
                      strokeOpacity={isSel ? 1 : isIncident ? 0.95 : 0.34}
                      markerEnd={'url(#kt-karrow-' + ve.link.strength + ')'}
                      style={{ cursor: 'pointer' }}
                      onClick={() => { setSelectedKengenLink(ve.link); setSelectedKengenRoleId(null); }}
                    >
                      <title>{ve.link.kengenId} ({ve.link.strength}/{ve.link.powerKind}): {ve.link.fromId} -&gt; {ve.link.toId}</title>
                    </path>
                  );
                })}
                {kengenLayout.nodes.map((vn) => {
                  const isSel = selectedKengenRoleId === vn.id;
                  const bg = isSel ? (theme === 'night' ? '#3b2416' : '#fce8e2') : (theme === 'night' ? '#161a24' : '#fbfaf7');
                  const stroke = isSel ? (theme === 'night' ? '#f97316' : '#b93815') : (theme === 'night' ? '#282e3d' : '#c9c3b5');
                  const ink = theme === 'night' ? '#f3f4f6' : '#161614';
                  return (
                    <g key={vn.id} style={{ cursor: 'pointer' }} onClick={() => { setSelectedKengenRoleId(vn.id); setSelectedKengenLink(null); }}>
                      <title>{vn.role.meisho} ({vn.id})</title>
                      <rect x={vn.x} y={vn.y} width={vn.w} height={vn.h} rx="3" fill={bg} stroke={stroke} strokeWidth={isSel ? 2.2 : 1.1} />
                      <text x={vn.x + vn.w / 2} y={vn.y + 17} textAnchor="middle" fontFamily="system-ui, sans-serif" fontSize="9.8" fontWeight={isSel ? 700 : 500} fill={ink}>
                        {vn.label}
                      </text>
                      <text x={vn.x + vn.w / 2} y={vn.y + 32} textAnchor="middle" fontFamily="ui-monospace, Menlo, monospace" fontSize="7.8" fill={theme === 'night' ? '#9ca3af' : '#57534e'}>
                        {vn.role.powerCategory}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            <div className="kt-panel" style={{ marginTop: '0.85rem' }}>
              {selectedKengenLink ? (
                <>
                  <h2>{selectedKengenLink.kengenId} <span className="kt-chip">{selectedKengenLink.strength}</span> <span className={selectedKengenLink.jotai === 'hypothesis' ? 'kt-chip kt-chip-warn' : 'kt-chip kt-chip-ok'}>{selectedKengenLink.jotai}</span></h2>
                  <p className="kt-muted">{selectedKengenLink.fromId} → {selectedKengenLink.toId} · {selectedKengenLink.powerKind} · {selectedKengenLink.reversibility} · delay={selectedKengenLink.feedbackDelayTier}</p>
                  <p style={{ fontSize: '0.84rem', margin: '0.35rem 0' }}>{selectedKengenLink.setsumei ?? ''}</p>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.28rem' }}>
                    {splitCsvList(selectedKengenLink.statutoryBasis).map((lb) => <span key={lb} className="kt-chip">{lb}</span>)}
                  </div>
                </>
              ) : powerDynamics.focusedRole ? (
                <>
                  <h2>{powerDynamics.focusedRole.meisho} <span className="kt-chip">{powerDynamics.focusedRole.powerCategory}</span></h2>
                  <p className="kt-muted">
                    centrality={powerDynamics.focusedRole.normalizedCentrality} · in={powerDynamics.focusedRole.kengenInDegree} / out={powerDynamics.focusedRole.kengenOutDegree} · hard-veto out={powerDynamics.focusedRole.hardVetoOutCount}
                  </p>
                  <p className="kt-muted">statutory basis: {roleMap.get(powerDynamics.focusedRole.shokuId)?.statutoryBasis ?? ''}</p>
                </>
              ) : (
                <p className="kt-muted">ノードまたはエッジをクリックして権限根拠・可逆性・遅延階層を表示。</p>
              )}
            </div>

            <div className="kt-quiver-grid" style={{ marginTop: '0.95rem' }}>
              <article className="kt-chart-card">
                <h2>Top Role Centrality ({powerDynamics.roleMetrics.length} Statutory Slots)</h2>
                <p className="kt-chart-cap">raw = kengenIn + kengenOut + weightedOut(hard-veto=4, binding=3, gate=2) + bushoEdges</p>
                {renderBarChart(
                  powerDynamics.roleMetrics.slice(0, 10).map((r) => ({
                    label: r.shokuId.slice(0, 20),
                    value: r.rawWeightedScore,
                    color: r.hardVetoOutCount > 0 ? (theme === 'night' ? '#f97316' : '#b93815') : (theme === 'night' ? '#60a5fa' : '#1d4ed8'),
                    sub: r.hardVetoOutCount > 0 ? `(hv:${r.hardVetoOutCount})` : undefined,
                  })),
                  'Top role centrality bar chart',
                )}
              </article>

              <div className="kt-panel">
                <h2>Hard-Veto Roles ({powerDynamics.topHardVetoRoles.length})</h2>
                <div className="kt-table-wrap" style={{ maxHeight: 300 }}>
                  <table className="kt-table">
                    <thead><tr><th>shokuId</th><th>区分</th><th>hard-veto out</th><th>centrality</th></tr></thead>
                    <tbody>
                      {powerDynamics.topHardVetoRoles.map((r) => (
                        <tr
                          key={r.shokuId}
                          className="kt-row-clickable"
                          onClick={() => { setSelectedKengenRoleId(r.shokuId); setSelectedKengenLink(null); }}
                        >
                          <td className="kt-mono">{r.shokuId}</td>
                          <td className="kt-mono">{r.powerCategory}</td>
                          <td className="kt-mono">{r.hardVetoOutCount}</td>
                          <td className="kt-mono">{r.normalizedCentrality.toFixed(4)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <h2 style={{ fontFamily: 'var(--yv-serif)', fontWeight: 400, marginTop: '1.25rem' }}>Serial Bottleneck Chains (4 Observed Statutory Chains)</h2>
            <div className="kt-bottleneck-grid">
              {powerDynamics.serialBottleneckChains.map((c) => (
                <article key={c.chainId} className="kt-bottleneck-card">
                  <h3>{c.title}</h3>
                  <div className="kt-reorg-meta">
                    <span className="kt-chip">{c.hopCount} hops</span>
                    <span className="kt-chip kt-chip-warn">{c.feedbackDelayTier}</span>
                    <span className="kt-chip kt-chip-shu">MLA direct: false</span>
                  </div>
                  <div className="kt-steps-row">
                    {c.steps.map((step, i) => (
                      <span key={step} className="kt-step-pill">{i > 0 ? '→ ' : ''}{step}</span>
                    ))}
                  </div>
                  <p className="kt-muted" style={{ margin: '0.3rem 0 0' }}>{c.note}</p>
                </article>
              ))}
            </div>

            <h2 style={{ fontFamily: 'var(--yv-serif)', fontWeight: 400, marginTop: '1.35rem' }}>
              2025-2026 Reorganization Timeline ({reorgSummary.count} Snapshots · net bureau {reorgSummary.totalBureauCountDelta} / unit {reorgSummary.totalUnitCountDelta} / hop {reorgSummary.totalHopDelta})
            </h2>
            <div className="kt-reorg-grid">
              {reorgSummary.items.map((item) => (
                <article key={item.reorgId} className="kt-reorg-card">
                  <div className="kt-reorg-meta">
                    <span className="kt-chip kt-chip-ok">{item.effectiveDate}</span>
                    <span className="kt-chip">{item.legalInstrument}</span>
                    <span className="kt-chip">{item.concentrationShift}</span>
                    <span>bureau {item.bureauCountDelta} · unit {item.unitCountDelta} · hop {item.hopDelta}</span>
                  </div>
                  <h3>{item.meisho}</h3>
                  <p style={{ fontSize: '0.8rem', margin: '0.25rem 0' }}><strong>Before:</strong> {item.beforeSummary}</p>
                  <p style={{ fontSize: '0.8rem', margin: '0.25rem 0' }}><strong>After:</strong> {item.afterSummary}</p>
                  <div className="kt-epistemic-box kt-obs">
                    <strong>Observed statutory effects</strong>
                    <ul>{item.observedEffects.map((ef) => <li key={ef}>{ef}</li>)}</ul>
                  </div>
                  <div className="kt-epistemic-box kt-hyp">
                    <strong>Hypothesis interpretations (unproven)</strong>
                    <ul>{item.hypothesisEffects.map((ef) => <li key={ef}>{ef}</li>)}</ul>
                  </div>
                </article>
              ))}
            </div>
          </section>
        ) : null}

        <footer className="kt-footer">
          <span>proposalOnly=true · nonLegalAdvice=true · filesOrContactsAnyOffice=false · piiExcluded=true · caseDataHeld=false · r2Used=false</span>
          <span>
            <a href="/ontology/keishicho?format=html">Static HTML</a> ·{' '}
            <a href="/ontology/keishicho?format=json">JSON Summary</a> ·{' '}
            <a href="/ontology/private-twin">Private Twin</a> ·{' '}
            <a href="/ontology/map?layer=domains&domain=keishicho-sosa-twin">L0 3D Globe</a> ·{' '}
            <a href={'https://github.com/network-awai/network-awai-apex/commit/' + KEISHICHO_TWIN_PROVENANCE.commit} target="_blank" rel="noreferrer">apex@{KEISHICHO_TWIN_PROVENANCE.commit.slice(0, 8)}</a>
          </span>
        </footer>
      </main>
    </div>
  );
}
