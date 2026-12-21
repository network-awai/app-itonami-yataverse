// AWAI-4640: Yataverse ATG Ontology Observatory with client-side SQL.
// Default path: immutable snapshot CAR fetched once, mounted in a
// self-hosted Web Worker, every Orbit query runs locally (0 server SQL).
// Preserves ?cid= ?mode= ?maxNodes= ?format=svg|html and classic fallbacks.
import { useEffect, useMemo, useRef, useState } from 'react';
import { buildAtgLayout, ATG_LAYOUT_MODES, type AtgLayoutMode } from '../../../ontology/atg-layout/atg-layout.mts';
import type { AtgGraphInput } from '../../../ontology/atg-layout/atg-layout.mts';
import { AtgObservatory } from '../atg/observatory.js';
import { AtgSvgFallback } from '../atg/svg.js';
import { isWebGlAvailable } from '../atg/observatory.js';
import type { AtgLayout } from '../atg/types.mjs';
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

export function ViewerApp() {
  const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams();
  const cid = params.get('cid') ?? '';
  const modeParam = params.get('mode');
  const maxNodesRaw = params.get('maxNodes');
  const maxNodes = maxNodesRaw && Number.isInteger(Number(maxNodesRaw)) ? Math.min(500, Math.max(1, Number(maxNodesRaw))) : 64;
  const [mode, setMode] = useState<AtgLayoutMode>(modeParam === 'mean-width-relaxed' || modeParam === 'adelic-shells' || modeParam === 'layered-tensor' || modeParam === 'hilbert-3d' ? modeParam : 'hilbert-3d');
  const [customCid, setCustomCid] = useState(cid);
  const [loadedCid, setLoadedCid] = useState(cid);
  const [graph, setGraph] = useState<AtgGraphInput | null>(null);
  const [sqlGraph, setSqlGraph] = useState<AtgGraphInput | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [webGlFailed, setWebGlFailed] = useState(false);
  const [showFallbacks, setShowFallbacks] = useState(false);
  const initialPreset = catalogOrbitPresetById(params.get('preset') ?? '') ?? defaultSqlPreset();
  const [sqlText, setSqlText] = useState(initialPreset.sql);
  const [presetId, setPresetId] = useState(initialPreset.id);
  const [sourceKind, setSourceKind] = useState<'snapshot' | 'carv2-range-url'>('snapshot');
  const [rangeUrl, setRangeUrl] = useState('');
  const [allowServerFallback, setAllowServerFallback] = useState(false);
  const [telemetry, setTelemetry] = useState<SqlTelemetry | null>(null);
  const [sqlBusy, setSqlBusy] = useState(false);
  const [sqlExpanded, setSqlExpanded] = useState(false);
  const workerRef = useRef<Worker | null>(null);
  const seqRef = useRef(0);
  const basisRef = useRef<string>('');
  const carBytesRef = useRef<Uint8Array | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  // AWAI-4640 default: fetch immutable snapshot CAR once, mount in Worker, run default SQL.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const basis = loadedCid || basisRef.current;
      const target = basis || '';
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
            runSqlQuery(catalogOrbitPresetById(presetId)?.sql ?? initialPreset.sql, w);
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

  const applySqlResult = (data: Record<string, unknown>) => {
    const rows = Array.isArray(data.rows) ? (data.rows as Record<string, unknown>[]) : [];
    const columns = Array.isArray(data.columns) ? (data.columns as string[]) : [];
    const t = (data.telemetry ?? {}) as SqlTelemetry;
    setTelemetry({ ...t, basisCid: typeof data.basisCid === 'string' ? data.basisCid : t.basisCid ?? null });
    const projected = projectSqlRowsToAtgGraph({ columns, rows }, { basisCid: typeof data.basisCid === 'string' ? data.basisCid : basisRef.current, query: sqlText });
    setSqlGraph(projected as unknown as AtgGraphInput);
    setSqlBusy(false);
  };

  const runSqlQuery = (sql: string, worker?: Worker) => {
    const w = worker ?? workerRef.current;
    if (!w) return;
    const seq = ++seqRef.current;
    setSqlBusy(true);
    setError(null);
    if (sourceKind === 'carv2-range-url') {
      if (!isPublicHttpsUrl(rangeUrl)) { setError('Range URL must be a public HTTPS URL (no private/loopback/credential hosts).'); setSqlBusy(false); return; }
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
      const res = await fetch('/ontology/sql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: sql, ...(basisRef.current ? { basisCid: basisRef.current } : {}) }) });
      const body = await res.json().catch(() => ({} as Record<string, unknown>));
      if (!res.ok) throw new Error(String(body.error ?? ('server SQL failed (' + res.status + ')')));
      const result = body.result as { columns?: string[]; rows?: Record<string, unknown>[] } | undefined;
      const rows = result?.rows ?? [];
      const columns = result?.columns ?? (rows[0] ? Object.keys(rows[0]) : []);
      setTelemetry({ executionPlane: 'server-sql-fallback', serverSqlCalls: 1, elapsedMs: 0, rowCount: rows.length, bytesFetched: 0, rangeRequests: 0, cacheHits: 0, basisCid: basisRef.current || null, sourceKind: 'server-fallback' });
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

  const choosePreset = (id: string) => {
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

  const debouncedRun = (sql: string) => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => runSqlQuery(sql), 350);
  };

  const activeGraph: AtgGraphInput | null = sqlGraph ?? graph;
  const layout: AtgLayout | null = useMemo(() => {
    if (!activeGraph) return null;
    return buildAtgLayout({ graph: activeGraph, mode }) as unknown as AtgLayout;
  }, [activeGraph, mode]);
  const useSvg = webGlFailed || params.get('format') === 'svg' || (typeof window !== 'undefined' && !isWebGlAvailable());
  const submitCid = () => { setLoadedCid(customCid.trim()); setSqlGraph(null); };
  const isServerFallback = allowServerFallback && telemetry?.executionPlane === 'server-sql-fallback';
  const execBadgeText = isServerFallback
    ? 'Server SQL (fallback) - explicit opt-in - server calls: ' + String(telemetry?.serverSqlCalls ?? 1)
    : telemetry
      ? 'CLIENT SQL - Web Worker - 0 server SQL calls - ' + String(telemetry.elapsedMs ?? 0) + 'ms - ' + String(telemetry.rowCount ?? 0) + ' rows - ' + String(telemetry.bytesFetched ?? 0) + ' B (' + String(telemetry.rangeRequests ?? 0) + ' Range / ' + String(telemetry.cacheHits ?? 0) + ' cache)'
      : 'CLIENT SQL - Web Worker - 0 server SQL calls';

  const sqlBar = (
    <section data-testid="sql-query-bar" aria-label="Client SQL query bar" className="atg-sqlbar atg-glass">
      <div className="atg-sqlbar-row">
        <strong>Ontology SQL (client)</strong>
        <span data-testid="execution-plane-badge" className={isServerFallback ? 'atg-badge atg-exec-badge-server' : 'atg-badge atg-exec-badge'}>{execBadgeText}</span>
        <span className="atg-hud-muted">POST /ontology/sql has per-request limits only (no per-IP 429); client execution avoids server SQL load.</span>
      </div>
      <div className="atg-sqlbar-row">
        <label>Preset <select aria-label="SQL preset" value={presetId} onChange={(e) => choosePreset(e.target.value)}>
          {[...CATALOG_ORBIT_PRESET_QUERIES.map((p) => ({ id: p.id, label: p.label })), ...SQL_PRESET_QUERIES.map((p) => ({ id: p.id, label: p.label }))].map((p) => (<option key={p.id} value={p.id}>{p.label}</option>))}
        </select></label>
        <span data-testid="catalog-preset-chips" role="group" aria-label="1-click catalog orbit presets">
          {CATALOG_ORBIT_PRESET_QUERIES.map((p) => (<button key={p.id} type="button" data-preset={p.id} className={presetId === p.id ? 'atg-pill atg-pill-active' : 'atg-pill'} aria-pressed={presetId === p.id} onClick={() => choosePreset(p.id)}>{p.label}</button>))}
        </span>
        <label>Data Source <select aria-label="Data Source" value={sourceKind} onChange={(e) => setSourceKind(e.target.value as 'snapshot' | 'carv2-range-url')}>
          <option value="snapshot">Snapshot (Client SQL)</option>
          <option value="carv2-range-url">Public CARv2 Range URL</option>
        </select></label>
        {sourceKind === 'carv2-range-url' ? (<label>Range URL <input aria-label="Range URL" type="url" value={rangeUrl} placeholder="https://example.com/pack.carv2" onChange={(e) => setRangeUrl(e.target.value)} /></label>) : null}
        <button type="button" className="atg-pill" aria-expanded={sqlExpanded} onClick={() => setSqlExpanded((v) => !v)}>{sqlExpanded ? 'Collapse editor' : 'Expand editor'}</button>
        <button type="button" className="atg-pill" disabled={sqlBusy} onClick={() => (allowServerFallback && isServerFallback ? runServerFallback(sqlText) : runSqlQuery(sqlText))}>Run Query</button>
        <button type="button" className="atg-pill" disabled={!sqlBusy} onClick={cancelSql}>Cancel</button>
        <label><input type="checkbox" checked={allowServerFallback} onChange={(e) => setAllowServerFallback(e.target.checked)} /> Allow server SQL fallback</label>
        {allowServerFallback ? (<button type="button" className="atg-pill" onClick={() => runServerFallback(sqlText)}>Run via server fallback</button>) : null}
      </div>
      {sqlExpanded ? (<div className="atg-sqlbar-row"><textarea aria-label="SQL query" rows={4} value={sqlText} onChange={(e) => { setSqlText(e.target.value); }} onBlur={() => debouncedRun(sqlText)} /></div>) : null}
      {sqlText ? (<p data-testid="sql-preview" className="atg-hud-muted atg-mono" style={{ margin: 0, overflowWrap: 'anywhere' }}>{sqlText.length > 220 ? sqlText.slice(0, 219) + '\u2026' : sqlText}</p>) : null}
    </section>
  );

  const extraControls = (
    <>
      <form onSubmit={(e) => { e.preventDefault(); submitCid(); }} style={{ display: 'inline-flex', gap: '0.4rem', alignItems: 'center', flexWrap: 'wrap', minWidth: 0 }}>
        <input aria-label="Basis CID" type="text" value={customCid} placeholder="bafyrei..." onChange={(e) => setCustomCid(e.target.value)} />
        <button type="submit" className="atg-pill">Load CID</button>
      </form>
      <label>maxNodes <input aria-label="maxNodes" type="number" min={1} max={500} defaultValue={maxNodes} onBlur={(e) => {
        const v = Number(e.target.value);
        if (Number.isInteger(v) && v >= 1 && v <= 500) window.location.search = new URLSearchParams({ ...(loadedCid ? { cid: loadedCid } : {}), maxNodes: String(v), mode }).toString();
      }} /></label>
      <nav aria-label="Ontology views">
        <a href="/ontology/workbench">Workbench</a> {'\u00b7'} <a href="/ontology/graph">Graph JSON</a> {'\u00b7'} <a href="/ontology/position-map">Positioning Map</a>
      </nav>
    </>
  );
  if (useSvg && layout && !error) {
    return (
      <main data-testid="ontology-viewer" className="atg-page-main">
        <h1>Yataverse ATG Ontology Observatory</h1>
        <div data-testid="viewer-svg-fallback"><AtgSvgFallback layout={layout} /></div>
        {sqlBar}
        {extraControls}
        <p><a href="/ontology/viewer?format=html">Classic HTML viewer</a> {'\u00b7'} <a href="/ontology/graph">Graph JSON</a> {'\u00b7'} <a href="/ontology/workbench">Workbench</a></p>
      </main>
    );
  }
  return (
    <main data-testid="ontology-viewer" className="atg-fullpage">
      {loading ? <p data-testid="viewer-loading" className="atg-hud-muted" style={{ position: 'absolute', top: '7.5rem', left: '1rem', zIndex: 9 }}>Loading ontology graph\u2026</p> : null}
      {error ? <p data-testid="viewer-error" role="alert" style={{ position: 'absolute', top: '7.5rem', left: '1rem', zIndex: 9, color: '#fca5a5' }}>Could not load graph: {error}</p> : null}
      {layout && !error ? (
        <AtgObservatory layout={layout} onModeChange={setMode} extraControls={extraControls} viewerHref="/ontology/viewer" topExtra={sqlBar} />
      ) : null}
      <div style={{ position: 'absolute', right: '0.6rem', bottom: '4.2rem', zIndex: 7 }}>
        <button type="button" className="atg-pill atg-glass" aria-expanded={showFallbacks} onClick={() => setShowFallbacks((v) => !v)}>Classic fallbacks</button>
      </div>
      {showFallbacks ? (
        <section aria-label="Classic fallbacks" className="atg-drawer-panel atg-glass" style={{ right: '0.6rem', left: 'auto' }}>
          <h2>Classic &amp; table fallbacks</h2>
          <p>The classic Semantic HTML viewer (table, SQL/SPARQL consoles, join coverage) remains available:</p>
          <ul>
            <li><a href="/ontology/viewer?format=html">Classic HTML viewer (?format=html)</a></li>
            <li><a href="/ontology/viewer?format=svg">Server-rendered SVG (?format=svg)</a> {'\u00b7'} <a href="/ontology/position-map">Conceptual Positioning Map (/ontology/position-map)</a></li>
            <li><a href="/ontology/graph">Canonical graph JSON (/ontology/graph)</a></li>
            <li><a href="/ontology/workbench">OSDK React Workbench (/ontology/workbench)</a></li>
            <li><a href="/ontology/v1/tensor-layout">ATG tensor-layout JSON (/ontology/v1/tensor-layout)</a></li>
          </ul>
          <p className="atg-hud-muted">Modes: {ATG_LAYOUT_MODES.join(', ')}</p>
          <p className="atg-hud-muted">Client SQL runs in a Web Worker. POST /ontology/sql currently enforces per-request WORKER_SQL_LIMITS without a per-IP 429 limiter, which is why the default path avoids server SQL compute.</p>
        </section>
      ) : null}
    </main>
  );
}
