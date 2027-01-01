import { useEffect, useMemo, useRef, useState } from 'react';
import { DOMAIN_CATALOG, CROSS_DOMAIN_BRIDGES } from '../../../ontology/catalog/domain-catalog.mts';
import type { DomainCatalogEntry } from '../../../ontology/catalog/domain-catalog.mts';
import { REALTIME_WIKI_FEATURED_ANCHORS } from '../../../ontology/realtime/realtime-telemetry-ontology.mts';
import { TOKYO_STATION_WIKI_FEATURED_ANCHORS } from '../../../ontology/sub-earth/tokyo-station-ontology.mts';
import { SEAMLESS_MOBILITY_WIKI_FEATURED_ANCHORS } from '../../../ontology/sub-earth/seamless-mobility-ontology.mts';
import { BUILDING_BIM_WIKI_FEATURED_ANCHORS } from '../../../ontology/sub-earth/building-bim-lifecycle-ontology.mts';
import { GLOBAL_BUILDING_WIKI_FEATURED_ANCHORS } from '../../../ontology/sub-earth/global-building-twin-ontology.mts';
import type { WikiObjectCard, WikiLink, WikiSearchHit } from '../../../ontology/wiki/object-wiki.mts';
import { resolveWikiBuildingDeepLink } from '../earth-map/building-bim-loader.mts';
import { resolveGlobalWikiDeepLink } from '../earth-map/global-region-loader.mts';
import { jewelColorForSite, readStoredTheme, writeStoredTheme, type YataverseTheme } from '../atg/theme.mjs';

type CatalogResponse = { ok: boolean; domains?: DomainCatalogEntry[] };
type CardResponse = { ok: boolean; card?: WikiObjectCard; error?: string; detail?: string };
type SearchResponse = { ok: boolean; hits?: WikiSearchHit[]; total?: number; error?: string; detail?: string };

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
  const [theme, setTheme] = useState<YataverseTheme>(() => readStoredTheme());
  const [catalog, setCatalog] = useState<DomainCatalogEntry[]>([]);
  const [card, setCard] = useState<WikiObjectCard | null>(null);
  const [cardError, setCardError] = useState<string | null>(null);
  const [query, setQuery] = useState(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('q') ?? '';
  });
  const [hits, setHits] = useState<WikiSearchHit[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [domainFilter, setDomainFilter] = useState<string | null>(null);
  const [deepLinkNotice, setDeepLinkNotice] = useState<string | null>(null);
  const searchTimer = useRef<number | null>(null);

  useEffect(() => {
    writeStoredTheme(theme);
  }, [theme]);

  const navigate = (href: string) => {
    setDeepLinkNotice(null);
    window.history.pushState(null, '', href);
    void loadCardFromPath(href);
  };

  const loadCardFromPath = async (path: string, fallbackRootPath?: string, requestedId?: string) => {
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
      if (fallbackRootPath) {
        setDeepLinkNotice(
          requestedId
            ? 'Live telemetry ID "' + requestedId + '" is not in the pinned Wiki anchor set; showing schema page.'
            : null,
        );
        try {
          const fbParsed = parseWikiPath(fallbackRootPath);
          if (fbParsed) {
            const fbApi = '/ontology/v1/wiki/objects/' + encodeURIComponent(fbParsed.domain) + '/' + encodeURIComponent(fbParsed.objectType) + '/' + encodeURIComponent(fbParsed.pk);
            const fbBody = await fetchJson<CardResponse>(fbApi);
            if (fbBody.card) {
              setCard(fbBody.card);
              setCardError(null);
              return;
            }
          }
        } catch { /* fall through to error */ }
      }
      setCard(null);
      setCardError(e instanceof Error ? e.message : String(e));
    }
  };

  const executeSearch = async (trimmed: string, filterDomain: string | null) => {
    if (!trimmed) { setHits([]); setSearchError(null); return; }
    try {
      const params = new URLSearchParams({ q: trimmed, limit: '20' });
      if (filterDomain) params.set('domain', filterDomain);
      const body = await fetchJson<SearchResponse>('/ontology/v1/wiki/search?' + params.toString());
      setHits(Array.isArray(body.hits) ? body.hits : []);
      setSearchError(null);
    } catch (e) {
      setHits([]);
      setSearchError(e instanceof Error ? e.message : String(e));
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
    const params = new URLSearchParams(window.location.search);
    const initialQ = params.get('q')?.trim() ?? '';
    const initialDomain = params.get('domain')?.trim().toLowerCase() ?? '';
    const initialTypeRaw = params.get('type')?.trim() ?? '';
    const initialId = params.get('id')?.trim() ?? '';
    const parsed = parseWikiPath(path);
    if (!parsed) {
      if (initialDomain) {
        const domainEntry = DOMAIN_CATALOG.find((d) => d.domainId === initialDomain);
        setDomainFilter(initialDomain);
        if (initialDomain === 'realtime-telemetry') {
          const normalizedType = initialTypeRaw.replace(/^:realtime\//, '') || '';
          if (normalizedType && initialId) {
            const targetPath = '/objects/realtime-telemetry/' + encodeURIComponent(normalizedType) + '/' + encodeURIComponent(initialId);
            const fallbackPath = '/objects/realtime-telemetry/' + encodeURIComponent(normalizedType) + '/' + encodeURIComponent(normalizedType.toLowerCase() + '-root');
            void loadCardFromPath(targetPath, fallbackPath, initialId);
          } else {
            void loadCardFromPath('/objects/realtime-telemetry/OrbitalStation/iss-25544');
          }
        } else if (initialDomain === 'tokyo-station-twin') {
          const initialRid = params.get('rid')?.trim() ?? '';
          const ridMatch = initialRid
            ? TOKYO_STATION_WIKI_FEATURED_ANCHORS.find((a) => a.semanticRid === initialRid)
            : undefined;
          const normalizedType = initialTypeRaw.replace(/^:(?:geo|kensetsu|supply|unspsc|legal|gyosei)\//, '') || '';
          if (ridMatch) {
            const targetPath = '/objects/tokyo-station-twin/' + encodeURIComponent(ridMatch.objectType) + '/' + encodeURIComponent(ridMatch.primaryKey);
            window.history.replaceState(null, '', targetPath);
            void loadCardFromPath(targetPath);
          } else if (normalizedType && initialId) {
            const targetPath = '/objects/tokyo-station-twin/' + encodeURIComponent(normalizedType) + '/' + encodeURIComponent(initialId);
            const fallbackPath = '/objects/tokyo-station-twin/ConstructionSite/yaesu-2-mid-redev';
            void loadCardFromPath(targetPath, fallbackPath, initialId);
          } else {
            const defaultTokyoPath = '/objects/tokyo-station-twin/ConstructionSite/yaesu-2-mid-redev';
            window.history.replaceState(null, '', defaultTokyoPath);
            void loadCardFromPath(defaultTokyoPath);
          }
        } else if (initialDomain === 'tokyo-dynamic-mobility') {
          const initialRid = params.get('rid')?.trim() ?? '';
          const ridMatch = initialRid
            ? SEAMLESS_MOBILITY_WIKI_FEATURED_ANCHORS.find((a) => a.semanticRid === initialRid)
            : undefined;
          const normalizedType = initialTypeRaw.replace(/^:(?:weather|flow|geo|mobility|legal|vehicle|event|traffic)\//, '') || '';
          if (ridMatch) {
            const targetPath = '/objects/tokyo-dynamic-mobility/' + encodeURIComponent(ridMatch.objectType) + '/' + encodeURIComponent(ridMatch.primaryKey);
            window.history.replaceState(null, '', targetPath);
            void loadCardFromPath(targetPath);
          } else if (normalizedType && initialId) {
            const targetPath = '/objects/tokyo-dynamic-mobility/' + encodeURIComponent(normalizedType) + '/' + encodeURIComponent(initialId);
            const fallbackPath = '/objects/tokyo-dynamic-mobility/TransitVehicle/toei-bus-to05-hino-hev';
            void loadCardFromPath(targetPath, fallbackPath, initialId);
          } else {
            const defaultMobPath = '/objects/tokyo-dynamic-mobility/TransitVehicle/toei-bus-to05-hino-hev';
            window.history.replaceState(null, '', defaultMobPath);
            void loadCardFromPath(defaultMobPath);
          }
        } else if (initialDomain === 'tatemono-bim-fudosan') {
          const initialRid = params.get('rid')?.trim() ?? '';
          const initialBuilding = params.get('building')?.trim() ?? '';
          const ridMatch = initialRid
            ? BUILDING_BIM_WIKI_FEATURED_ANCHORS.find((a) => a.semanticRid === initialRid)
            : undefined;
          const bldgMatch = initialBuilding
            ? BUILDING_BIM_WIKI_FEATURED_ANCHORS.find((a) => a.primaryKey === initialBuilding + '-bim')
            : undefined;
          const normalizedType = initialTypeRaw.replace(/^:(?:bim|setsubi|kenchiku|tochi|fudosan|kanri|hozen|tenant|keiyaku|hoken|risk|esg|legal)\//, '') || '';
          if (ridMatch) {
            const targetPath = '/objects/tatemono-bim-fudosan/' + encodeURIComponent(ridMatch.objectType) + '/' + encodeURIComponent(ridMatch.primaryKey);
            window.history.replaceState(null, '', targetPath);
            void loadCardFromPath(targetPath);
          } else if (bldgMatch) {
            const targetPath = '/objects/tatemono-bim-fudosan/' + encodeURIComponent(bldgMatch.objectType) + '/' + encodeURIComponent(bldgMatch.primaryKey);
            window.history.replaceState(null, '', targetPath);
            void loadCardFromPath(targetPath);
          } else if (normalizedType && initialId) {
            const targetPath = '/objects/tatemono-bim-fudosan/' + encodeURIComponent(normalizedType) + '/' + encodeURIComponent(initialId);
            const fallbackPath = '/objects/tatemono-bim-fudosan/BuildingBim/marunouchi-building-bim';
            void loadCardFromPath(targetPath, fallbackPath, initialId);
          } else {
            const defaultBimPath = '/objects/tatemono-bim-fudosan/BuildingBim/marunouchi-building-bim';
            window.history.replaceState(null, '', defaultBimPath);
            void loadCardFromPath(defaultBimPath);
          }
        } else if (initialDomain === 'sekai-tatemono-bim') {
          const initialRid = params.get('rid')?.trim() ?? '';
          const initialBuilding = params.get('building')?.trim() ?? '';
          const ridMatch = initialRid
            ? GLOBAL_BUILDING_WIKI_FEATURED_ANCHORS.find((a) => a.semanticRid === initialRid)
            : undefined;
          const bldgMatch = initialBuilding
            ? GLOBAL_BUILDING_WIKI_FEATURED_ANCHORS.find((a) => a.primaryKey === initialBuilding + '-bim' || a.primaryKey === initialBuilding)
            : undefined;
          const normalizedType = initialTypeRaw.replace(/^:(?:sekai-bim|weather)\//, '') || '';
          if (ridMatch) {
            const targetPath = '/objects/sekai-tatemono-bim/' + encodeURIComponent(ridMatch.objectType) + '/' + encodeURIComponent(ridMatch.primaryKey);
            window.history.replaceState(null, '', targetPath);
            void loadCardFromPath(targetPath);
          } else if (bldgMatch) {
            const targetPath = '/objects/sekai-tatemono-bim/' + encodeURIComponent(bldgMatch.objectType) + '/' + encodeURIComponent(bldgMatch.primaryKey);
            window.history.replaceState(null, '', targetPath);
            void loadCardFromPath(targetPath);
          } else if (normalizedType && initialId) {
            const targetPath = '/objects/sekai-tatemono-bim/' + encodeURIComponent(normalizedType) + '/' + encodeURIComponent(initialId);
            const fallbackPath = '/objects/sekai-tatemono-bim/GlobalBuildingBim/one-world-trade-center-bim';
            void loadCardFromPath(targetPath, fallbackPath, initialId);
          } else {
            const defaultGlobalPath = '/objects/sekai-tatemono-bim/GlobalBuildingBim/one-world-trade-center-bim';
            window.history.replaceState(null, '', defaultGlobalPath);
            void loadCardFromPath(defaultGlobalPath);
          }
        } else if (domainEntry) {
          const first = domainEntry.objectTypes[0]!;
          const targetPath = '/objects/' + encodeURIComponent(domainEntry.domainId) + '/' + encodeURIComponent(first.apiName) + '/' + encodeURIComponent(first.apiName.toLowerCase() + '-root');
          void loadCardFromPath(targetPath);
        } else {
          void loadCardFromPath(defaultWikiPath());
        }
        if (initialQ) void executeSearch(initialQ, domainEntry ? domainEntry.domainId : null);
      } else {
        if (initialQ) {
          void executeSearch(initialQ, null);
        } else {
          window.history.replaceState(null, '', defaultWikiPath());
        }
        void loadCardFromPath(defaultWikiPath());
      }
    } else {
      void loadCardFromPath(path);
      if (initialQ) void executeSearch(initialQ, null);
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
      void executeSearch(trimmed, domainFilter);
    }, 220);
  };

  const domains = useMemo(() => (catalog.length > 0 ? catalog : [...DOMAIN_CATALOG]), [catalog]);
  const filteredDomains = domainFilter ? domains.filter((d) => d.domainId === domainFilter) : domains;

  const openDomainRoot = (d: DomainCatalogEntry) => {
    if (d.domainId === 'tokyo-station-twin') {
      navigate('/objects/tokyo-station-twin/ConstructionSite/yaesu-2-mid-redev');
      return;
    }
    if (d.domainId === 'tokyo-dynamic-mobility') {
      navigate('/objects/tokyo-dynamic-mobility/TransitVehicle/toei-bus-to05-hino-hev');
      return;
    }
    if (d.domainId === 'tatemono-bim-fudosan') {
      navigate('/objects/tatemono-bim-fudosan/BuildingBim/marunouchi-building-bim');
      return;
    }
    if (d.domainId === 'sekai-tatemono-bim') {
      navigate('/objects/sekai-tatemono-bim/GlobalBuildingBim/one-world-trade-center-bim');
      return;
    }
    const first = d.objectTypes[0]!;
    navigate('/objects/' + encodeURIComponent(d.domainId) + '/' + encodeURIComponent(first.apiName) + '/' + encodeURIComponent(first.apiName.toLowerCase() + '-root'));
  };

  const neighborhood = useMemo(() => {
    if (!card) return [] as WikiLink[];
    return [...card.outboundLinks, ...card.inboundLinks];
  }, [card]);

  const isNight = theme === 'night';

  const renderSvgGraph = (allLinks: WikiLink[]) => {
    const width = 640; const height = 250; const cx = width / 2; const cy = height / 2;
    const nodes = allLinks.slice(0, 8);
    const bg = isNight ? '#0b0d12' : '#f2efe7';
    const border = isNight ? '#282e3d' : '#d9d4c7';
    const ink = isNight ? '#f3f4f6' : '#161614';
    const nodeStroke = isNight ? '#0b0d12' : '#f7f5f0';
    const accent = isNight ? '#f97316' : '#b93815';
    const centerColor = card ? jewelColorForSite({ id: card.domainId }, theme).hex : '#b93815';
    return (
      <svg className="wiki-graph" viewBox={'0 0 ' + width + ' ' + height} role="img" aria-label="Cross-domain bridge graph">
        <rect width={width} height={height} fill={bg} stroke={border} rx="2" />
        <ellipse cx={cx} cy={cy} rx={205} ry={88} fill="none" stroke={isNight ? '#282e3d' : '#cfc9bb'} strokeDasharray="3 4" />
        {nodes.map((link, i) => {
          const angle = (2 * Math.PI * i) / Math.max(1, nodes.length);
          const x = cx + Math.cos(angle) * 205;
          const y = cy + Math.sin(angle) * 86;
          const fill = jewelColorForSite({ id: link.targetDomain }, theme).hex;
          return (
            <g key={link.targetHref + '-' + i} className="wiki-graph-node" onClick={() => navigate(link.targetHref)}>
              <title>{link.targetTitle}</title>
              <line x1={cx} y1={cy} x2={x} y2={y} stroke={link.crossDomain ? accent : '#8c8578'} strokeWidth={link.crossDomain ? 1.5 : 1.1} strokeDasharray={link.crossDomain ? undefined : '3 3'} />
              <circle cx={x} cy={y} r={9} fill={fill} stroke={nodeStroke} strokeWidth="1.4" />
              <text x={x} y={y + (Math.sin(angle) >= 0 ? 22 : -14)} textAnchor="middle" fontSize="10" fontFamily="ui-monospace, Menlo, monospace" fill={ink}>{link.targetDomain}</text>
            </g>
          );
        })}
        <circle cx={cx} cy={cy} r={16} fill={centerColor} stroke={nodeStroke} strokeWidth="2"><title>{card ? card.title : 'Wiki'}</title></circle>
        <text x={cx} y={cy + 30} textAnchor="middle" fontSize="10.5" fontFamily="Georgia, serif" fill={ink}>{card ? card.objectType : 'Wiki'}</text>
      </svg>
    );
  };

  const renderLinkGroup = (title: string, links: WikiLink[]) => (
    <section className="wiki-section">
      <h2>{title}</h2>
      {links.length === 0 ? <p className="wiki-muted">No links recorded for this object yet.</p> : (
        <div className="wiki-link-list">
          {links.map((link) => {
            const dot = jewelColorForSite({ id: link.targetDomain }, theme).hex;
            return (
              <a
                key={link.targetHref + link.linkType}
                className={'wiki-link-chip' + (link.crossDomain ? ' wiki-link-chip-cross' : '')}
                href={link.targetHref}
                onClick={(e) => { e.preventDefault(); navigate(link.targetHref); }}
              >
                <i className="wiki-dot" style={{ background: dot }} aria-hidden="true" />
                {'[[' + link.targetTitle + ']]'}
                {link.crossDomain ? <span className="wiki-chip-inline">{link.targetDomain}</span> : null}
              </a>
            );
          })}
        </div>
      )}
    </section>
  );

  return (
    <div className="wiki-page" data-theme={theme}>
      <header className="wiki-topbar">
        <div className="wiki-topbar-left">
          <a className="wiki-brand" href="/">Yataverse</a>
          <nav aria-label="Wiki views">
            <a href="/ontology/map">Earth Map</a>
            <a href="/ontology/viewer?preset=catalog-bridges">Observatory</a>
            <a href="/ontology/position-map">Position Map</a>
            <a href="/wiki" className="wiki-nav-active" aria-current="page">Wiki</a>
            <a href="/ontology/keishicho">Keishicho Twin</a>
            <a href="/ontology/private-twin">Private Twin</a>
            <a href="/ontology/workbench">Workbench</a>
            <a href="/app">App</a>
          </nav>
        </div>
        <div className="wiki-topbar-right">
          <form className="wiki-search" onSubmit={(e) => { e.preventDefault(); void executeSearch(query.trim(), domainFilter); }}>
            <label htmlFor="wiki-search-input" className="wiki-sr-only">Search (press /)</label>
            <input id="wiki-search-input" type="search" value={query} placeholder="Search catalog (press /)" onChange={(e) => runSearch(e.target.value)} />
          </form>
          <button
            type="button"
            className="wiki-theme-btn"
            aria-label="Toggle Paper and Night Ink theme"
            onClick={() => setTheme((prev) => (prev === 'paper' ? 'night' : 'paper'))}
          >
            {theme === 'paper' ? 'Paper' : 'Night'}
          </button>
        </div>
      </header>

      {hits.length > 0 || searchError ? (
        <section className="wiki-search-results" aria-label="Search results">
          {searchError ? <p className="wiki-error">{searchError}</p> : (
            <ul>
              {hits.map((hit) => (
                <li key={hit.href}>
                  <i className="wiki-dot" style={{ background: jewelColorForSite({ id: hit.domainId }, theme).hex }} aria-hidden="true" />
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
          <h2>Domain Catalog ({domains.length})</h2>
          <div className="wiki-filter-row">
            <button type="button" className={domainFilter === null ? 'wiki-chip wiki-chip-active' : 'wiki-chip'} onClick={() => setDomainFilter(null)}>All</button>
            {[...new Map(CROSS_DOMAIN_BRIDGES.slice(0, 3).map((b) => [b.fromDomain, b.fromDomain] as const)).values()].map((domainId) => (
              <button key={domainId} type="button" className={domainFilter === domainId ? 'wiki-chip wiki-chip-active' : 'wiki-chip'} onClick={() => setDomainFilter(domainId)}>{domainId} + bridges</button>
            ))}
          </div>
          {filteredDomains.map((d) => {
            const dot = jewelColorForSite({ id: d.domainId }, theme).hex;
            const active = card?.domainId === d.domainId;
            return (
              <div
                key={d.domainId}
                className={active ? 'wiki-domain wiki-domain-active' : 'wiki-domain'}
                onClick={() => openDomainRoot(d)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDomainRoot(d); } }}
              >
                <div className="wiki-domain-head">
                  <i className="wiki-dot" style={{ background: dot }} aria-hidden="true" />
                  <strong>{d.displayName}</strong>
                </div>
                <div className="wiki-domain-meta">
                  <span>{d.domainId}</span>
                  <span>{d.entityCount === null ? 'schema' : d.entityCount.toLocaleString()}</span>
                </div>
                <div className="wiki-domain-q">{queryabilityLabel(d.queryability)}</div>
              </div>
            );
          })}
          <p className="wiki-muted" style={{ fontSize: '0.74rem', marginTop: '0.75rem' }}>Private and encrypted packs are excluded (privatePacksExcluded=true).</p>
        </aside>

        <main className="wiki-main">
          {cardError ? <p className="wiki-error" role="alert">{cardError}</p> : null}
          {!card && !cardError ? <p className="wiki-muted">Loading Wiki object…</p> : null}
          {card ? (
            <>
              <p className="wiki-crumb">
                <i className="wiki-dot" style={{ background: jewelColorForSite({ id: card.domainId }, theme).hex }} aria-hidden="true" />
                Yataverse Wiki › {card.domainId} › {card.objectType} › {card.title}
              </p>
              <h1 className="wiki-title">{card.title}</h1>
              <p className="wiki-status-row">
                <span className={'wiki-status wiki-status-' + card.status}>{card.status}</span>
                <span className="wiki-status">{queryabilityLabel(card.queryability)}</span>
              </p>
              <div className="wiki-identity">
                <div><span>rid</span> <code>{card.rid}</code></div>
                <div><span>basisCid</span> <code>{card.provenance.basisCid ?? 'not pinned for this domain'}</code></div>
              </div>
              {deepLinkNotice ? (
                <p className="wiki-muted" data-testid="wiki-deeplink-notice" style={{ fontSize: '0.8rem', margin: '0.4rem 0 0.6rem' }}>
                  {deepLinkNotice}
                </p>
              ) : null}
              {card.domainId === 'realtime-telemetry' ? (
                <div className="wiki-filter-row" data-testid="wiki-realtime-anchors" style={{ margin: '0.5rem 0 0.8rem', flexWrap: 'wrap' }}>
                  {REALTIME_WIKI_FEATURED_ANCHORS.map((anchor) => {
                    const href = '/objects/realtime-telemetry/' + encodeURIComponent(anchor.objectType) + '/' + encodeURIComponent(anchor.primaryKey);
                    const active = card.objectType === anchor.objectType && card.primaryKey === anchor.primaryKey;
                    return (
                      <button
                        key={anchor.objectType + ':' + anchor.primaryKey}
                        type="button"
                        className={active ? 'wiki-chip wiki-chip-active' : 'wiki-chip'}
                        onClick={() => navigate(href)}
                      >
                        {anchor.objectType + ': ' + anchor.primaryKey}
                      </button>
                    );
                  })}
                </div>
              ) : null}
              {card.domainId === 'tokyo-station-twin' ? (
                <div className="wiki-filter-row" data-testid="wiki-tokyo-station-anchors" style={{ margin: '0.5rem 0 0.8rem', flexWrap: 'wrap' }}>
                  {TOKYO_STATION_WIKI_FEATURED_ANCHORS.map((anchor) => {
                    const href = '/objects/tokyo-station-twin/' + encodeURIComponent(anchor.objectType) + '/' + encodeURIComponent(anchor.primaryKey);
                    const active = card.objectType === anchor.objectType && card.primaryKey === anchor.primaryKey;
                    const shortLabel = anchor.status === 'hypothesis'
                      ? `${anchor.objectType}: ${anchor.primaryKey} [hyp]`
                      : `${anchor.objectType}: ${anchor.primaryKey}`;
                    return (
                      <button
                        key={anchor.objectType + ':' + anchor.primaryKey}
                        type="button"
                        className={active ? 'wiki-chip wiki-chip-active' : 'wiki-chip'}
                        onClick={() => navigate(href)}
                      >
                        {shortLabel}
                      </button>
                    );
                  })}
                </div>
              ) : null}
              {card.domainId === 'tokyo-dynamic-mobility' ? (
                <div className="wiki-filter-row" data-testid="wiki-dynamic-mobility-anchors" style={{ margin: '0.5rem 0 0.8rem', flexWrap: 'wrap' }}>
                  {SEAMLESS_MOBILITY_WIKI_FEATURED_ANCHORS.map((anchor) => {
                    const href = '/objects/tokyo-dynamic-mobility/' + encodeURIComponent(anchor.objectType) + '/' + encodeURIComponent(anchor.primaryKey);
                    const active = card.objectType === anchor.objectType && card.primaryKey === anchor.primaryKey;
                    return (
                      <button
                        key={anchor.objectType + ':' + anchor.primaryKey}
                        type="button"
                        className={active ? 'wiki-chip wiki-chip-active' : 'wiki-chip'}
                        onClick={() => navigate(href)}
                      >
                        {`${anchor.objectType}: ${anchor.primaryKey}`}
                      </button>
                    );
                  })}
                </div>
              ) : null}
              {card.domainId === 'tatemono-bim-fudosan' ? (
                <div className="wiki-filter-row" data-testid="wiki-building-bim-anchors" style={{ margin: '0.5rem 0 0.8rem', flexWrap: 'wrap' }}>
                  {BUILDING_BIM_WIKI_FEATURED_ANCHORS.map((anchor) => {
                    const href = '/objects/tatemono-bim-fudosan/' + encodeURIComponent(anchor.objectType) + '/' + encodeURIComponent(anchor.primaryKey);
                    const active = card.objectType === anchor.objectType && card.primaryKey === anchor.primaryKey;
                    return (
                      <button
                        key={anchor.objectType + ':' + anchor.primaryKey}
                        type="button"
                        className={active ? 'wiki-chip wiki-chip-active' : 'wiki-chip'}
                        onClick={() => navigate(href)}
                      >
                        {`${anchor.objectType}: ${anchor.primaryKey}`}
                      </button>
                    );
                  })}
                </div>
              ) : null}
              {card.domainId === 'sekai-tatemono-bim' ? (
                <div className="wiki-filter-row" data-testid="wiki-global-building-bim-anchors" style={{ margin: '0.5rem 0 0.8rem', flexWrap: 'wrap' }}>
                  {GLOBAL_BUILDING_WIKI_FEATURED_ANCHORS.map((anchor) => {
                    const href = '/objects/sekai-tatemono-bim/' + encodeURIComponent(anchor.objectType) + '/' + encodeURIComponent(anchor.primaryKey);
                    const active = card.objectType === anchor.objectType && card.primaryKey === anchor.primaryKey;
                    return (
                      <button
                        key={anchor.objectType + ':' + anchor.primaryKey}
                        type="button"
                        className={active ? 'wiki-chip wiki-chip-active' : 'wiki-chip'}
                        onClick={() => navigate(href)}
                      >
                        {`${anchor.objectType}: ${anchor.primaryKey}`}
                      </button>
                    );
                  })}
                </div>
              ) : null}
              <div className="wiki-article-grid">
                <article>
                  <p className="wiki-lead">{card.summary}</p>
                  <p className="wiki-muted">{card.queryabilityReason}</p>
                  <div className="wiki-actions">
                    <a
                      className="wiki-btn-sumi"
                      href={(() => {
                        if (card.domainId === 'sekai-tatemono-bim') {
                          return resolveGlobalWikiDeepLink(card.primaryKey);
                        }
                        if (card.domainId === 'tatemono-bim-fudosan') {
                          return resolveWikiBuildingDeepLink(card.primaryKey);
                        }
                        if (card.domainId === 'tokyo-dynamic-mobility') {
                          const anchor = SEAMLESS_MOBILITY_WIKI_FEATURED_ANCHORS.find(
                            (a) => a.objectType === card.objectType && a.primaryKey === card.primaryKey,
                          );
                          if (anchor) {
                            return '/ontology/map?scale=L-2.5&focus=' + encodeURIComponent(anchor.semanticRid);
                          }
                          return '/ontology/map?scale=L-2.5';
                        }
                        if (card.domainId === 'tokyo-station-twin') {
                          const anchor = TOKYO_STATION_WIKI_FEATURED_ANCHORS.find(
                            (a) => a.objectType === card.objectType && a.primaryKey === card.primaryKey,
                          );
                          if (anchor) {
                            return '/ontology/map?scale=L-3&focus=' + encodeURIComponent(anchor.semanticRid);
                          }
                          return '/ontology/map?scale=L-2';
                        }
                        return card.orbitHref;
                      })()}
                    >
                      Inspect in 3D Space →
                    </a>
                    <a className="wiki-btn-hair" href="/ontology/workbench">Open in Workbench</a>
                    <a className="wiki-btn-hair" href="/ontology/viewer?preset=catalog-bridges">Run Client SQL ▷</a>
                  </div>
                  <h2 className="wiki-h2-rule">Client SQL</h2>
                  <pre className="wiki-sql">{card.sqlQuery}</pre>
                  {renderLinkGroup('Outbound Links', card.outboundLinks)}
                  {renderLinkGroup('What Links Here', card.inboundLinks)}
                  <section className="wiki-section">
                    <h2>Cross-Domain Bridge Graph</h2>
                    {renderSvgGraph(neighborhood)}
                    <p className="wiki-muted" style={{ fontSize: '0.78rem' }}>Click any node to traverse without a full-page reload.</p>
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
