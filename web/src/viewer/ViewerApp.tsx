// AWAI-4640 + AWAI-4700: Yataverse ATG Ontology Observatory with client-side SQL.
// Single 42px top bar (controls portaled into SpaShellContext), 85%+ unobstructed
// Washi drafting canvas, collapsed bottom-center SQL capsule (`SQL ⌘J`), and
// expandable Living Research Notebook SQL + Geometric Delta drawer.
// Default path: immutable snapshot CAR fetched once, mounted in a self-hosted
// Web Worker, every Orbit query runs locally (0 server SQL calls).
import { useEffect, useMemo, useRef, useState } from 'react';
import { buildAtgLayout, ATG_LAYOUT_MODES, type AtgLayoutMode } from '../../../ontology/atg-layout/atg-layout.mts';
import type { AtgGraphInput } from '../../../ontology/atg-layout/atg-layout.mts';
import { AtgObservatory, isWebGlAvailable } from '../atg/observatory.js';
import { AtgSvgFallback } from '../atg/svg.js';
import { computeGeometricDelta, type GeometricSnapshotMetrics } from '../atg/theme.mjs';
import type { AtgLayout } from '../atg/types.mjs';
import { useSpaShell } from '../spa/shell-context.js';
import { projectSqlRowsToAtgGraph, SQL_PRESET_QUERIES, defaultSqlPreset, CATALOG_ORBIT_PRESET_QUERIES, catalogOrbitPresetById } from '../../../ontology/atg-layout/sql-projection.mts';

type GraphResponse = { ok?: boolean; basisCid?: string; result?: AtgGraphInput & { graphCid?: string } };
type SqlTelemetry = { executionPlane?: string; serverSqlCalls?: number; elapsedMs?: number; rowCount?: number; bytesFetched?: number; rangeRequests?: number; cacheHits?: number; sourceKind?: string; basisCid?: string | null };

function isPublicHttpsUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password) return false;
    const h = u.hostname.toLowerCase();
    if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return false;
    if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h)) return false;
    if (h === '::1' || h === '[::1]' || h === '0.0.0.0' || h === '169.254.169.254') return false;
    return true;
  } catch { return false; }
}

function metricsOf(layout: AtgLayout | null): GeometricSnapshotMetrics | null {
  if (!layout) return null;
  return {
    siteCount: layout.stats.siteCount,
    factorCount: layout.stats.factorCount,
    totalMeanWidth: layout.stats.totalMeanWidth,
    maxFactorMeanWidth: layout.stats.maxFactorMeanWidth,
  };
}

export function ViewerApp() {
  const shell = useSpaShell();
  const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams();
  const cid = params.get('cid') ?? '';
  const modeParam = params.get('mode');
  const maxNodesRaw = params.get('maxNodes');
  const maxNodes = maxNodesRaw && Number.isInteger(Number(maxNodesRaw)) ? Math.min(500, Math.max(1, Number(maxNodesRaw))) : 64;
  const [mode, setMode] = useState<AtgLayoutMode>(
    modeParam === 'mean-width-relaxed' || modeParam === 'adelic-shells' || modeParam === 'layered-tensor' || modeParam === 'hilbert-3d'
      ? modeParam
      : 'hilbert-3d',
  );
  const [customCid, setCustomCid] = useState(cid);
  const [loadedCid, setLoadedCid] = useState(cid);
  const [graph, setGraph] = useState<AtgGraphInput | null>(null);
  const [sqlGraph, setSqlGraph] = useState<AtgGraphInput | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [webGlFailed, setWebGlFailed] = useState(false);

  const initialPreset = catalogOrbitPresetById(params.get('preset') ?? '') ?? defaultSqlPreset();
  const [sqlText, setSqlText] = useState(initialPreset.sql);
  const [presetId, setPresetId] = useState(initialPreset.id);
  const [sourceKind, setSourceKind] = useState<'snapshot' | 'carv2-range-url'>('snapshot');
  const [rangeUrl, setRangeUrl] = useState('');
  const [allowServerFallback, setAllowServerFallback] = useState(false);
  const [telemetry, setTelemetry] = useState<SqlTelemetry | null>(null);
  const [sqlBusy, setSqlBusy] = useState(false);
  const [sqlDrawerOpen, setSqlDrawerOpen] = useState(false);
  const [prevMetrics, setPrevMetrics] = useState<GeometricSnapshotMetrics | null>(null);

  const workerRef = useRef<Worker | null>(null);
  const seqRef = useRef(0);
  const basisRef = useRef<string>('');
  const carBytesRef = useRef<Uint8Array | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastMetricsRef = useRef<GeometricSnapshotMetrics | null>(null);
  const presetIdRef = useRef(presetId);
  const sqlTextRef = useRef(sqlText);
  presetIdRef.current = presetId;
  sqlTextRef.current = sqlText;

  // ⌘J / Ctrl+J toggles the Observable SQL Cell drawer; Escape collapses it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setSqlDrawerOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setSqlDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const spawnWorker = () => {
    try { workerRef.current?.terminate(); } catch { /* respawn below */ }
    const w = new Worker('/ontology/viewer/sql-worker.js', { type: 'module' });
    workerRef.current = w;
    return w;
  };

  // Initial graph (classic path, kept for SSR/SVG parity and fallback).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true); setError(null);
      try {
        const qs = new URLSearchParams();
        if (loadedCid) qs.set('cid', loadedCid);
        qs.set('maxNodes', String(maxNodes));
        const res = await fetch('/ontology/graph?' + qs.toString(), { headers: { accept: 'application/json' } });
        if (!res.ok) {
          const body = await res.json().catch(() => ({} as Record<string, unknown>));
          throw new Error('graph request failed (' + res.status + ')' + (body.error ? ': ' + String(body.error) : ''));
        }
        const body = await res.json() as GraphResponse;
        const result = body.result;
        if (!result || !Array.isArray(result.nodes)) throw new Error('unexpected graph response shape');
        if (!cancelled) { setGraph(result); setLoading(false); basisRef.current = body.basisCid ?? result.basisCid ?? ''; }
      } catch (e) {
        if (!cancelled) { setError(e instanceof Error ? e.message : String(e)); setLoading(false); }
      }
    })();
    return () => { cancelled = true; };
  }, [loadedCid, maxNodes]);

  const applySqlResult = (data: Record<string, unknown>) => {
    const rows = Array.isArray(data.rows) ? (data.rows as Record<string, unknown>[]) : [];
    const columns = Array.isArray(data.columns) ? (data.columns as string[]) : [];
    const t = (data.telemetry ?? {}) as SqlTelemetry;
    if (lastMetricsRef.current !== null) {
      setPrevMetrics(lastMetricsRef.current);
    }
    setTelemetry({ ...t, basisCid: typeof data.basisCid === 'string' ? data.basisCid : t.basisCid ?? null });
    const projected = projectSqlRowsToAtgGraph({ columns, rows }, { basisCid: typeof data.basisCid === 'string' ? data.basisCid : basisRef.current, query: sqlTextRef.current });
    setSqlGraph(projected as unknown as AtgGraphInput);
    setSqlBusy(false);
  };

  // AWAI-4640 default: fetch immutable snapshot CAR once, mount in Worker, run active SQL preset.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const target = loadedCid || basisRef.current || '';
      try {
        const qs = new URLSearchParams();
        if (target) qs.set('cid', target);
        const res = await fetch('/ontology/v1/snapshot-car?' + qs.toString(), { headers: { accept: 'application/vnd.ipld.car' } });
        if (!res.ok) return;
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (cancelled) return;
        carBytesRef.current = bytes;
        const w = spawnWorker();
        const onMsg = (event: MessageEvent) => {
          const data = event.data as Record<string, unknown>;
          if (data.type === 'mounted' && typeof data.basisCid === 'string') {
            basisRef.current = data.basisCid;
            runSqlQuery(catalogOrbitPresetById(presetIdRef.current)?.sql ?? initialPreset.sql, w);
          }
          if (data.type === 'result') {
            applySqlResult(data);
          }
          if (data.type === 'error') {
            setError(String(data.detail ?? data.code ?? 'client SQL error'));
            setSqlBusy(false);
          }
        };
        w.addEventListener('message', onMsg);
        w.postMessage({ type: 'mount-snapshot', carBytes: bytes, basisCid: target || undefined });
      } catch { /* classic graph remains the visible fallback */ }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadedCid]);

  const runSqlQuery = (sql: string, worker?: Worker) => {
    const w = worker ?? workerRef.current;
    if (!w) return;
    const seq = ++seqRef.current;
    setSqlBusy(true);
    setError(null);
    if (sourceKind === 'carv2-range-url') {
      if (!isPublicHttpsUrl(rangeUrl)) {
        setError('Range URL must be a public HTTPS URL (no private/loopback/credential hosts).');
        setSqlBusy(false);
        return;
      }
      void fetch(rangeUrl, { method: 'HEAD', credentials: 'omit' }).then(async (head) => {
        const size = Number(head.headers.get('content-length') ?? '0');
        w.postMessage({ type: 'query', seq, sql, sourceKind: 'carv2-range-url', rangeUrl, rangeSize: size });
      }).catch(() => w.postMessage({ type: 'query', seq, sql, sourceKind: 'carv2-range-url', rangeUrl, rangeSize: 0 }));
      return;
    }
    w.postMessage({ type: 'query', seq, sql });
  };

  const runServerFallback = async (sql: string) => {
    setSqlBusy(true);
    try {
      if (lastMetricsRef.current !== null) setPrevMetrics(lastMetricsRef.current);
      const res = await fetch('/ontology/sql', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: sql, ...(basisRef.current ? { basisCid: basisRef.current } : {}) }),
      });
      const body = await res.json().catch(() => ({} as Record<string, unknown>));
      if (!res.ok) throw new Error(String(body.error ?? ('server SQL failed (' + res.status + ')')));
      const result = body.result as { columns?: string[]; rows?: Record<string, unknown>[] } | undefined;
      const rows = result?.rows ?? [];
      const columns = result?.columns ?? (rows[0] ? Object.keys(rows[0]) : []);
      setTelemetry({
        executionPlane: 'server-sql-fallback',
        serverSqlCalls: 1,
        elapsedMs: 0,
        rowCount: rows.length,
        bytesFetched: 0,
        rangeRequests: 0,
        cacheHits: 0,
        basisCid: basisRef.current || null,
        sourceKind: 'server-fallback',
      });
      setSqlGraph(projectSqlRowsToAtgGraph({ columns, rows }, { basisCid: basisRef.current, query: sql }) as unknown as AtgGraphInput);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setSqlBusy(false);
  };

  const cancelSql = () => {
    seqRef.current += 1;
    setSqlBusy(false);
    if (carBytesRef.current) {
      const w = spawnWorker();
      w.postMessage({ type: 'mount-snapshot', carBytes: carBytesRef.current, basisCid: basisRef.current || undefined });
      const onOnce = (event: MessageEvent) => {
        if ((event.data as Record<string, unknown>)?.type === 'mounted') w.removeEventListener('message', onOnce);
      };
      w.addEventListener('message', onOnce);
    }
  };

  const debouncedRun = (sql: string) => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => runSqlQuery(sql), 260);
  };

  const choosePreset = (id: string) => {
    if (id === '__custom_cid__') {
      setSqlDrawerOpen(true);
      return;
    }
    const p = [...CATALOG_ORBIT_PRESET_QUERIES, ...SQL_PRESET_QUERIES].find((x) => x.id === id);
    if (!p) return;
    setPresetId(p.id);
    setSqlText(p.sql);
    try {
      const url = new URL(window.location.href);
      if (catalogOrbitPresetById(p.id)) url.searchParams.set('preset', p.id); else url.searchParams.delete('preset');
      window.history.replaceState(null, '', url.toString());
    } catch { /* replaceState is best-effort */ }
    debouncedRun(p.sql);
  };

  const activeGraph: AtgGraphInput | null = sqlGraph ?? graph;
  const layout: AtgLayout | null = useMemo(() => {
    if (!activeGraph) return null;
    return buildAtgLayout({ graph: activeGraph, mode }) as unknown as AtgLayout;
  }, [activeGraph, mode]);

  useEffect(() => {
    const m = metricsOf(layout);
    if (m) lastMetricsRef.current = m;
  }, [layout]);

  const currentMetrics = metricsOf(layout);
  const delta = useMemo(
    () => (currentMetrics ? computeGeometricDelta(currentMetrics, prevMetrics) : null),
    [currentMetrics, prevMetrics],
  );

  const useSvg = webGlFailed || params.get('format') === 'svg' || (typeof window !== 'undefined' && !isWebGlAvailable());
  const submitCid = () => { setLoadedCid(customCid.trim()); setSqlGraph(null); };
  const isServerFallback = allowServerFallback && telemetry?.executionPlane === 'server-sql-fallback';
  const activePresetLabel = [...CATALOG_ORBIT_PRESET_QUERIES, ...SQL_PRESET_QUERIES].find((p) => p.id === presetId)?.label ?? 'Custom SQL';

  const headerControls = (
    <>
      <select
        aria-label="Dataset preset"
        data-testid="dataset-select"
        value={CATALOG_ORBIT_PRESET_QUERIES.some((p) => p.id === presetId) ? presetId : '__snapshot__'}
        onChange={(e) => {
          if (e.target.value === '__snapshot__') setSqlDrawerOpen(true);
          else choosePreset(e.target.value);
        }}
      >
        {CATALOG_ORBIT_PRESET_QUERIES.map((p) => (
          <option key={p.id} value={p.id}>{p.label}</option>
        ))}
        {!CATALOG_ORBIT_PRESET_QUERIES.some((p) => p.id === presetId) ? (
          <option value="__snapshot__">{activePresetLabel}</option>
        ) : null}
        <option value="__custom_cid__">Custom CID…</option>
      </select>
      <span
        data-testid="execution-plane-badge"
        className={isServerFallback ? 'atg-plane-status atg-plane-status-server' : 'atg-plane-status'}
        title="Client Web Worker executes SQL locally with 0 server SQL calls"
      >
        <i className="atg-plane-dot" aria-hidden="true" />
        {isServerFallback ? 'SERVER SQL FALLBACK' : 'CLIENT SQL · 0 server calls'}
      </span>
    </>
  );

  const bottomCenter = !sqlDrawerOpen && layout ? (
    <button
      type="button"
      className="atg-sql-capsule"
      data-testid="sql-capsule-toggle"
      aria-expanded={false}
      onClick={() => setSqlDrawerOpen(true)}
    >
      <span>{activePresetLabel}</span>
      <span className="atg-capsule-sep">|</span>
      <span className="atg-capsule-cmd">SQL ⌘J</span>
      <span className="atg-capsule-sep">|</span>
      <span data-testid="atg-telemetry">
        {layout.stats.siteCount} sites · {layout.stats.factorCount} factors · w = {layout.stats.totalMeanWidth.toFixed(1)}
        {delta && delta.deltaMeanWidth !== null ? ' (Δw ' + delta.formattedDeltaWidth + ')' : ''}
      </span>
    </button>
  ) : null;

  const sqlDrawer = sqlDrawerOpen ? (
    <section data-testid="sql-query-bar" aria-label="Client SQL query cell" className="atg-sql-drawer">
      <div className="atg-sql-nb-grid">
        <div className="atg-sql-nb-left">
          <div className="atg-cell-head">
            <span>[SQL CELL · CLIENT WEB WORKER · {isServerFallback ? 'SERVER FALLBACK' : '0 server SQL calls'}]</span>
            {sqlBusy ? <span>Running…</span> : null}
          </div>
          <div className="atg-preset-strip">
            <span data-testid="catalog-preset-chips" role="group" aria-label="1-click catalog orbit presets" style={{ display: 'inline-flex', flexWrap: 'wrap', gap: '0.28rem' }}>
              {CATALOG_ORBIT_PRESET_QUERIES.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  data-preset={p.id}
                  className={presetId === p.id ? 'atg-pill atg-pill-active' : 'atg-pill'}
                  aria-pressed={presetId === p.id}
                  onClick={() => choosePreset(p.id)}
                >
                  {p.label}
                </button>
              ))}
            </span>
            <select
              aria-label="SQL preset"
              value={presetId}
              onChange={(e) => choosePreset(e.target.value)}
              style={{ marginLeft: 'auto', fontSize: '0.72rem', padding: '0.18rem 0.4rem', border: '1px solid var(--yv-rule, #d9d4c7)', borderRadius: '2px', background: 'var(--yv-surface, #fbfaf7)', color: 'var(--yv-ink, #161614)' }}
            >
              {[...CATALOG_ORBIT_PRESET_QUERIES, ...SQL_PRESET_QUERIES].map((p) => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </select>
          </div>
          <textarea
            aria-label="SQL query"
            rows={3}
            value={sqlText}
            onChange={(e) => setSqlText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                if (allowServerFallback && isServerFallback) void runServerFallback(sqlText);
                else runSqlQuery(sqlText);
              }
            }}
          />
          <div className="atg-sql-controls">
            <button
              type="button"
              className="atg-btn-sumi"
              disabled={sqlBusy}
              onClick={() => (allowServerFallback && isServerFallback ? void runServerFallback(sqlText) : runSqlQuery(sqlText))}
            >
              Run ▷
            </button>
            <button type="button" className="atg-pill" disabled={!sqlBusy} onClick={cancelSql}>Cancel</button>
            <select aria-label="Data Source" value={sourceKind} onChange={(e) => setSourceKind(e.target.value as 'snapshot' | 'carv2-range-url')}>
              <option value="snapshot">Snapshot (Client SQL)</option>
              <option value="carv2-range-url">CARv2 Range URL</option>
            </select>
            {sourceKind === 'carv2-range-url' ? (
              <input aria-label="Range URL" type="url" value={rangeUrl} placeholder="https://example.com/pack.carv2" onChange={(e) => setRangeUrl(e.target.value)} />
            ) : null}
            <form onSubmit={(e) => { e.preventDefault(); submitCid(); }} style={{ display: 'inline-flex', gap: '0.3rem', alignItems: 'center' }}>
              <input aria-label="Basis CID" type="text" value={customCid} placeholder="bafyrei..." onChange={(e) => setCustomCid(e.target.value)} style={{ width: 132 }} />
              <button type="submit" className="atg-pill">Load CID</button>
            </form>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.72rem', color: 'var(--yv-muted, #57534e)' }}>
              <input type="checkbox" checked={allowServerFallback} onChange={(e) => setAllowServerFallback(e.target.checked)} />
              Allow server SQL fallback
            </label>
            {allowServerFallback ? (
              <button type="button" className="atg-pill" onClick={() => void runServerFallback(sqlText)}>Run via server</button>
            ) : null}
          </div>
        </div>
        <div className="atg-sql-nb-right">
          <div className="atg-cell-head">
            <span>[GEOMETRIC DELTA]</span>
            <button type="button" className="atg-icon-close" aria-label="Close SQL drawer" onClick={() => setSqlDrawerOpen(false)}>× Esc</button>
          </div>
          <div className="atg-delta-grid" data-testid="geometric-delta">
            <div className="atg-delta-cell">
              <span>sites</span>
              <b>{layout?.stats.siteCount ?? 0}</b>
              {delta && delta.deltaSites !== null && delta.deltaSites !== 0 ? (
                <em>{delta.deltaSites > 0 ? '+' + delta.deltaSites : String(delta.deltaSites)}</em>
              ) : null}
            </div>
            <div className="atg-delta-cell">
              <span>factors</span>
              <b>{layout?.stats.factorCount ?? 0}</b>
              {delta && delta.deltaFactors !== null && delta.deltaFactors !== 0 ? (
                <em>{delta.deltaFactors > 0 ? '+' + delta.deltaFactors : String(delta.deltaFactors)}</em>
              ) : null}
            </div>
            <div className="atg-delta-cell">
              <span>w(conv(S))</span>
              <b>{layout ? layout.stats.totalMeanWidth.toFixed(1) : '0.0'}</b>
            </div>
            <div className="atg-delta-cell">
              <span>Δw vs previous</span>
              <b style={{ color: delta && delta.deltaMeanWidth !== null ? 'var(--yv-shu, #b93815)' : undefined }}>
                {delta ? delta.formattedDeltaWidth : 'baseline'}
              </b>
            </div>
          </div>
          <div style={{ marginTop: 'auto', paddingTop: '0.45rem', borderTop: '1px solid var(--yv-rule, #d9d4c7)', fontFamily: 'ui-monospace, Menlo, monospace', fontSize: '0.7rem', color: 'var(--yv-muted, #57534e)', display: 'flex', flexWrap: 'wrap', gap: '0.3rem 0.7rem' }}>
            <span>{telemetry?.elapsedMs ?? 0} ms</span>
            <span>{telemetry?.rowCount ?? 0} rows</span>
            <span>{telemetry?.bytesFetched ?? 0} B</span>
            <span style={{ color: isServerFallback ? 'var(--yv-shu, #b93815)' : 'var(--yv-ok, #15803d)', fontWeight: 700 }}>
              {isServerFallback ? '1 server SQL call' : '0 server SQL calls'}
            </span>
          </div>
        </div>
      </div>
    </section>
  ) : null;

  const extraMenuItems = (
    <div className="atg-popover-links">
      <p className="atg-popover-label">Classic &amp; Export</p>
      <a href="/ontology/map">Earth Map</a>
      <a href="/ontology/viewer?format=html">Classic HTML viewer (?format=html)</a>
      <a href="/ontology/viewer?format=svg">Server SVG (?format=svg)</a>
      <a href="/ontology/graph">Canonical Graph JSON</a>
      <a href="/ontology/v1/tensor-layout">ATG tensor-layout JSON</a>
      <a href="/ontology/kinyu-hojin-map">Financial &amp; Corporate World Map</a>
      <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginTop: '0.35rem', fontSize: '0.72rem', color: 'var(--yv-muted, #57534e)' }}>
        maxNodes
        <input
          aria-label="maxNodes"
          type="number"
          min={1}
          max={500}
          defaultValue={maxNodes}
          style={{ width: 64, padding: '0.15rem 0.3rem', border: '1px solid var(--yv-rule, #d9d4c7)', borderRadius: '2px', background: 'var(--yv-surface, #fbfaf7)', color: 'var(--yv-ink, #161614)' }}
          onBlur={(e) => {
            const v = Number(e.target.value);
            if (Number.isInteger(v) && v >= 1 && v <= 500) {
              window.location.search = new URLSearchParams({ ...(loadedCid ? { cid: loadedCid } : {}), maxNodes: String(v), mode }).toString();
            }
          }}
        />
      </label>
      <span className="atg-hud-muted" style={{ fontSize: '0.67rem', marginTop: '0.2rem' }}>Modes: {ATG_LAYOUT_MODES.join(', ')}</span>
    </div>
  );

  if (useSvg && layout && !error) {
    return (
      <main data-testid="ontology-viewer" className="atg-page-main">
        <h1>Yataverse ATG Ontology Observatory</h1>
        <div data-testid="viewer-svg-fallback"><AtgSvgFallback layout={layout} theme={shell.theme} /></div>
        {sqlDrawer}
        <div style={{ marginTop: '0.8rem', display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center' }}>
          {headerControls}
          <button type="button" className="atg-btn-sumi" onClick={() => setSqlDrawerOpen((v) => !v)}>Toggle SQL Cell</button>
        </div>
        <p style={{ marginTop: '0.8rem', fontSize: '0.84rem' }}>
          <a href="/ontology/map">Earth Map</a> · <a href="/ontology/viewer?format=html">Classic HTML viewer</a> · <a href="/ontology/graph">Graph JSON</a> · <a href="/ontology/workbench">Workbench</a> · <a href="/ontology/kinyu-hojin-map">World Map</a>
        </p>
      </main>
    );
  }

  return (
    <main data-testid="ontology-viewer" className="atg-fullpage">
      {loading ? <p data-testid="viewer-loading" className="atg-hud-muted" style={{ position: 'absolute', top: '1rem', left: '1rem', zIndex: 15 }}>Loading ontology graph…</p> : null}
      {error ? <p data-testid="viewer-error" role="alert" style={{ position: 'absolute', top: '1rem', left: '1rem', zIndex: 15, color: 'var(--yv-shu, #b93815)', background: 'var(--yv-paper-alpha, rgba(247,245,240,0.95))', padding: '0.35rem 0.65rem', border: '1px solid var(--yv-shu, #b93815)', borderRadius: '2px', fontSize: '0.8rem' }}>Could not load graph: {error}</p> : null}
      {layout && !error ? (
        <AtgObservatory
          layout={layout}
          onModeChange={setMode}
          headerControls={headerControls}
          bottomCenter={bottomCenter}
          extraMenuItems={extraMenuItems}
          viewerHref="/ontology/viewer"
        />
      ) : null}
      {sqlDrawer}
    </main>
  );
}
