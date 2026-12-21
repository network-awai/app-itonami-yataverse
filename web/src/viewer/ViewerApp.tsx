// AWAI-4615 polish: Yataverse ATG Ontology Observatory on /ontology/viewer.
// Full-viewport dark surface; deck.gl canvas owns the whole frame.
// Preserves ?cid= and ?maxNodes=, classic fallback at ?format=html.
import { useEffect, useMemo, useState } from 'react';
import { buildAtgLayout, ATG_LAYOUT_MODES, type AtgLayoutMode } from '../../../ontology/atg-layout/atg-layout.mts';
import type { AtgGraphInput } from '../../../ontology/atg-layout/atg-layout.mts';
import { AtgObservatory } from '../atg/observatory.js';
import { AtgSvgFallback } from '../atg/svg.js';
import { isWebGlAvailable } from '../atg/observatory.js';
import type { AtgLayout } from '../atg/types.mjs';

type GraphResponse = { ok?: boolean; basisCid?: string; result?: AtgGraphInput & { graphCid?: string } };

export function ViewerApp() {
  const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams();
  const cid = params.get('cid') ?? '';
  const maxNodesRaw = params.get('maxNodes');
  const maxNodes = maxNodesRaw && Number.isInteger(Number(maxNodesRaw)) ? Math.min(500, Math.max(1, Number(maxNodesRaw))) : 64;
  const initialMode = params.get('mode');
  const [mode, setMode] = useState<AtgLayoutMode>(initialMode === 'hilbert-3d' || initialMode === 'mean-width-relaxed' || initialMode === 'adelic-shells' || initialMode === 'layered-tensor' ? initialMode : 'hilbert-3d');
  const [customCid, setCustomCid] = useState(cid);
  const [loadedCid, setLoadedCid] = useState(cid);
  const [graph, setGraph] = useState<AtgGraphInput | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [webGlFailed, setWebGlFailed] = useState(false);
  const [showFallbacks, setShowFallbacks] = useState(false);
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
        if (!cancelled) { setGraph(result); setLoading(false); }
      } catch (e) {
        if (!cancelled) { setError(e instanceof Error ? e.message : String(e)); setLoading(false); }
      }
    })();
    return () => { cancelled = true; };
  }, [loadedCid, maxNodes]);
  const layout: AtgLayout | null = useMemo(() => {
    if (!graph) return null;
    return buildAtgLayout({ graph, mode }) as unknown as AtgLayout;
  }, [graph, mode]);
  const useSvg = webGlFailed || params.get('format') === 'svg' || (typeof window !== 'undefined' && !isWebGlAvailable());
  const submitCid = () => { setLoadedCid(customCid.trim()); };
  const extraControls = (
    <>
      <form onSubmit={(e) => { e.preventDefault(); submitCid(); }} style={{ display: 'inline-flex', gap: '0.4rem', alignItems: 'center' }}>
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
        {extraControls}
        <p><a href="/ontology/viewer?format=html">Classic HTML viewer</a> {'\u00b7'} <a href="/ontology/graph">Graph JSON</a> {'\u00b7'} <a href="/ontology/workbench">Workbench</a></p>
      </main>
    );
  }
  return (
    <main data-testid="ontology-viewer" className="atg-fullpage">
      {loading ? <p data-testid="viewer-loading" className="atg-hud-muted" style={{ position: 'absolute', top: '4.5rem', left: '1rem', zIndex: 9 }}>Loading ontology graph\u2026</p> : null}
      {error ? <p data-testid="viewer-error" role="alert" style={{ position: 'absolute', top: '4.5rem', left: '1rem', zIndex: 9, color: '#fca5a5' }}>Could not load graph: {error}</p> : null}
      {layout && !error ? (
        <AtgObservatory layout={layout} onModeChange={setMode} extraControls={extraControls} viewerHref="/ontology/viewer" />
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
        </section>
      ) : null}
    </main>
  );
}

