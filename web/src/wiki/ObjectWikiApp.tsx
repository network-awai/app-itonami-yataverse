import { useEffect, useMemo, useRef, useState } from 'react';
import { DOMAIN_CATALOG, CROSS_DOMAIN_BRIDGES } from '../../../ontology/catalog/domain-catalog.mts';
import type { DomainCatalogEntry } from '../../../ontology/catalog/domain-catalog.mts';
import type { WikiObjectCard, WikiLink, WikiSearchHit } from '../../../ontology/wiki/object-wiki.mts';

type CatalogResponse = { ok: boolean; domains?: DomainCatalogEntry[] };
type CardResponse = { ok: boolean; card?: WikiObjectCard; error?: string; detail?: string };
type SearchResponse = { ok: boolean; hits?: WikiSearchHit[]; total?: number; error?: string; detail?: string };

function chipClassFor(domainId: string): string {
  if (domainId === 'medical') return 'wiki-chip wiki-chip-medical';
  if (domainId === 'legal' || domainId === 'government') return 'wiki-chip wiki-chip-legal';
  if (domainId === 'corporate' || domainId === 'crypto-sanctions' || domainId === 'value-chain') return 'wiki-chip wiki-chip-amber';
  if (domainId === 'geospatial' || domainId === 'aviation' || domainId === 'sekai') return 'wiki-chip wiki-chip-geo';
  if (domainId === 'mathematics' || domainId === 'position-map' || domainId === 'partitioned-index') return 'wiki-chip wiki-chip-schema';
  return 'wiki-chip';
}

function queryabilityLabel(q: string): string {
  if (q === 'live-indexed') return 'Live Index';
  if (q === 'live-snapshot') return 'Live Snapshot';
  if (q === 'live-full') return 'Live Full';
  return 'Metadata + Bridges';
}

function parseWikiPath(pathname: string): { domain: string; objectType: string; pk: string } | null {
  const match = /^\/(?:objects|wiki\/objects)\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(pathname);
  if (!match) return null;
  try {
    return { domain: decodeURIComponent(match[1]!), objectType: decodeURIComponent(match[2]!), pk: decodeURIComponent(match[3]!) };
  } catch {
    return null;
  }
}

function defaultWikiPath(): string {
  return '/objects/mathematics/Msc2020Code/00A05';
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  const body = await res.json().catch(() => ({} as Record<string, unknown>)) as T & Record<string, unknown>;
  if (!res.ok) {
    const message = typeof body.error === 'string' ? body.error : 'request failed (' + res.status + ')';
    throw new Error(message);
  }
  return body as T;
}

export function ObjectWikiApp() {
  const [catalog, setCatalog] = useState<DomainCatalogEntry[]>([]);
  const [card, setCard] = useState<WikiObjectCard | null>(null);
  const [cardError, setCardError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<WikiSearchHit[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [domainFilter, setDomainFilter] = useState<string | null>(null);
  const searchTimer = useRef<number | null>(null);

  const navigate = (href: string) => {
    window.history.pushState(null, '', href);
    void loadCardFromPath(href);
  };

  const loadCardFromPath = async (path: string) => {
    const parsed = parseWikiPath(path);
    if (!parsed) {
      setCard(null);
      setCardError('No object selected. Pick a domain on the left or open ' + defaultWikiPath() + '.');
      return;
    }
    setCardError(null);
    try {
      const apiPath = '/ontology/v1/wiki/objects/' + encodeURIComponent(parsed.domain) + '/' + encodeURIComponent(parsed.objectType) + '/' + encodeURIComponent(parsed.pk);
      const body = await fetchJson<CardResponse>(apiPath);
      if (!body.card) throw new Error('empty object card');
      setCard(body.card);
    } catch (e) {
      setCard(null);
      setCardError(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const body = await fetchJson<CatalogResponse>('/ontology/v1/catalog');
        if (!cancelled && Array.isArray(body.domains)) setCatalog(body.domains);
      } catch {
        if (!cancelled) setCatalog([...DOMAIN_CATALOG]);
      }
    })();
    const path = window.location.pathname;
    const parsed = parseWikiPath(path);
    if (!parsed) {
      window.history.replaceState(null, '', defaultWikiPath());
      void loadCardFromPath(defaultWikiPath());
    } else {
      void loadCardFromPath(path);
    }
    const onPop = () => { void loadCardFromPath(window.location.pathname); };
    window.addEventListener('popstate', onPop);
    return () => { cancelled = true; window.removeEventListener('popstate', onPop); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || (e.target instanceof HTMLInputElement) || (e.target instanceof HTMLTextAreaElement)) return;
      e.preventDefault();
      document.getElementById('wiki-search-input')?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const runSearch = (value: string) => {
    setQuery(value);
    if (searchTimer.current !== null) window.clearTimeout(searchTimer.current);
    const trimmed = value.trim();
    if (trimmed.length === 0) { setHits([]); setSearchError(null); return; }
    searchTimer.current = window.setTimeout(() => {
      void (async () => {
        try {
          const params = new URLSearchParams({ q: trimmed, limit: '20' });
          if (domainFilter) params.set('domain', domainFilter);
          const body = await fetchJson<SearchResponse>('/ontology/v1/wiki/search?' + params.toString());
          setHits(Array.isArray(body.hits) ? body.hits : []);
          setSearchError(null);
        } catch (e) {
          setHits([]);
          setSearchError(e instanceof Error ? e.message : String(e));
        }
      })();
    }, 220);
  };

  const domains = useMemo(() => (catalog.length > 0 ? catalog : [...DOMAIN_CATALOG]), [catalog]);
  const filteredDomains = domainFilter ? domains.filter((d) => d.domainId === domainFilter) : domains;

  const openDomainRoot = (d: DomainCatalogEntry) => {
    const first = d.objectTypes[0]!;
    navigate('/objects/' + encodeURIComponent(d.domainId) + '/' + encodeURIComponent(first.apiName) + '/' + encodeURIComponent(first.apiName.toLowerCase() + '-root'));
  };

  const neighborhood = useMemo(() => {
    if (!card) return [] as WikiLink[];
    return [...card.outboundLinks, ...card.inboundLinks];
  }, [card]);

  const renderSvgGraph = (allLinks: WikiLink[]) => {
    const width = 640; const height = 260; const cx = width / 2; const cy = height / 2;
    const nodes = allLinks.slice(0, 8);
    return (
      <svg className="wiki-graph" viewBox={'0 0 ' + width + ' ' + height} role="img" aria-label="Cross-domain bridge graph">
        <circle cx={cx} cy={cy} r={26} fill="#0ea5e9"><title>{card ? card.title : 'Wiki'}</title></circle>
        <text x={cx} y={cy + 4} textAnchor="middle" fontSize="11" fill="#082f49">Wiki</text>
        {nodes.map((link, i) => {
          const angle = (2 * Math.PI * i) / Math.max(1, nodes.length);
          const x = cx + Math.cos(angle) * 190;
          const y = cy + Math.sin(angle) * 84;
          const fill = link.crossDomain ? '#fbbf24' : '#38bdf8';
          return (
            <g key={link.targetHref + '-' + i} className="wiki-graph-node" onClick={() => navigate(link.targetHref)}>
              <title>{link.targetTitle}</title>
              <line x1={cx} y1={cy} x2={x} y2={y} stroke={link.crossDomain ? '#f59e0b' : '#334155'} strokeWidth="1.5" />
              <circle cx={x} cy={y} r={16} fill={fill} />
              <text x={x} y={y + 4} textAnchor="middle" fontSize="10" fill="#0f172a">{link.targetDomain}</text>
            </g>
          );
        })}
      </svg>
    );
  };

  const renderLinkGroup = (title: string, links: WikiLink[]) => (
    <section>
      <h2>{title}</h2>
      {links.length === 0 ? <p className="wiki-muted">No links recorded for this object yet.</p> : (
        <p>
          {links.map((link) => (
            <a key={link.targetHref + link.linkType} className={'wiki-link-chip' + (link.crossDomain ? ' wiki-link-chip-cross' : '')} href={link.targetHref} onClick={(e) => { e.preventDefault(); navigate(link.targetHref); }}>
              {'[[' + link.targetTitle + ']]'} {link.crossDomain ? <span className="wiki-chip">{link.targetDomain}</span> : null}
            </a>
          ))}
        </p>
      )}
    </section>
  );

  return (
    <div className="wiki-page">
      <header className="wiki-topbar">
        <span className="wiki-brand">Yataverse Wiki</span>
        <nav aria-label="Wiki views">
          <a href="/ontology/viewer">ATG 3D Orbit</a>
          <a href="/ontology/position-map">Position Map</a>
          <a href="/ontology/workbench">Workbench</a>
          <a href="/">Home</a>
        </nav>
        <form className="wiki-search" onSubmit={(e) => e.preventDefault()}>
          <label htmlFor="wiki-search-input">Search (press /)</label>
          <input id="wiki-search-input" type="search" value={query} placeholder="Try msc, kotoba, corporate" onChange={(e) => runSearch(e.target.value)} />
        </form>
      </header>

      {hits.length > 0 || searchError ? (
        <section style={{ maxWidth: 1440, margin: '0 auto', padding: '0 1rem' }} aria-label="Search results">
          {searchError ? <p className="wiki-error">{searchError}</p> : (
            <ul>
              {hits.map((hit) => (
                <li key={hit.href}>
                  <a href={hit.href} onClick={(e) => { e.preventDefault(); navigate(hit.href); }}>{hit.title}</a>{' '}
                  <span className="wiki-muted">{hit.domainId} / {hit.objectType} / {hit.primaryKey} ({hit.kind})</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      <div className="wiki-layout">
        <aside className="wiki-sidebar" aria-label="Domain catalog">
          <h2>Domain Catalog</h2>
          <p>
            <button type="button" className="wiki-chip" onClick={() => setDomainFilter(null)}>All domains</button>
            {[...new Map(CROSS_DOMAIN_BRIDGES.slice(0, 3).map((b) => [b.fromDomain, b.fromDomain] as const)).values()].map((domainId) => (
              <button key={domainId} type="button" className="wiki-chip" onClick={() => setDomainFilter(domainId)}>{domainId} + bridges</button>
            ))}
          </p>
          {filteredDomains.map((d) => (
            <div key={d.domainId} className="wiki-domain" onClick={() => openDomainRoot(d)} role="button" tabIndex={0}>
              <div><span className={chipClassFor(d.domainId)}>{d.domainId}</span><strong>{d.displayName}</strong></div>
              <div className="wiki-muted">{d.entityCount === null ? 'entity count not published' : d.entityCount.toLocaleString() + ' entities'}{d.shardCount ? ' | ' + d.shardCount + ' shards' : ''}</div>
              <div><span className="wiki-chip">{queryabilityLabel(d.queryability)}</span></div>
            </div>
          ))}
          <p className="wiki-muted">Private and encrypted packs are excluded.</p>
        </aside>

        <main className="wiki-main">
          {cardError ? <p className="wiki-error" role="alert">{cardError}</p> : null}
          {!card && !cardError ? <p>Loading Wiki object...</p> : null}
          {card ? (
            <>
              <p className="wiki-crumb">Yataverse Wiki &rsaquo; {card.domainId} &rsaquo; {card.objectType} &rsaquo; {card.title}</p>
              <h1 className="wiki-title">{card.title}</h1>
              <p>
                <span className={'wiki-pill wiki-pill-' + card.status}>{card.status}</span>
                <span className="wiki-chip">{queryabilityLabel(card.queryability)}</span>
              </p>
              <div className="wiki-identity">
                <div>rid: {card.rid}</div>
                <div>basisCid: {card.provenance.basisCid ?? 'not pinned for this domain'}</div>
              </div>
              <div className="wiki-article-grid">
                <article>
                  <p>{card.summary}</p>
                  <p className="wiki-muted">{card.queryabilityReason}</p>
                  <div className="wiki-actions">
                    <a href={card.orbitHref}>Inspect in ATG 3D Orbit</a>
                    <a href="/ontology/workbench">Open in Workbench</a>
                    <a href="/ontology/graph">Open Client SQL Query</a>
                  </div>
                  <h2>Client SQL</h2>
                  <pre className="wiki-sql">{card.sqlQuery}</pre>
                  {renderLinkGroup('Outbound Links', card.outboundLinks)}
                  {renderLinkGroup('What Links Here', card.inboundLinks)}
                  <section>
                    <h2>Cross-Domain Bridge Graph</h2>
                    {renderSvgGraph(neighborhood)}
                    <p className="wiki-muted">Click a node to navigate without a full-page reload.</p>
                  </section>
                </article>
                <aside className="wiki-infobox" aria-label="Infobox">
                  <h2>Infobox</h2>
                  <table>
                    <tbody>
                      {card.properties.map((p) => (
                        <tr key={p.name}><th>{p.name}</th><td>{p.value}</td></tr>
                      ))}
                      <tr><th>source</th><td>{card.provenance.sourceRepo}<br />{card.provenance.sourceRef}</td></tr>
                      <tr><th>license</th><td>{card.provenance.license}</td></tr>
                      <tr><th>observedAt</th><td>{card.provenance.observedAt}</td></tr>
                      <tr><th>storagePlane</th><td>{card.provenance.executionPlane}</td></tr>
                      <tr><th>commercialOk</th><td>true</td></tr>
                    </tbody>
                  </table>
                </aside>
              </div>
            </>
          ) : null}
        </main>
      </div>
    </div>
  );
}

