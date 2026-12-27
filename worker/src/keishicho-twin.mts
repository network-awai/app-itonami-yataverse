// JUN-1879: Keishicho Sosa Twin interactive digital-twin Worker route (/ontology/keishicho).
// Isolated, read-only, zero operator logging, inherits READ_DENY_CIDS fail-closed from ontology.mts.
import {
  KEISHICHO_TWIN_DATA,
  KEISHICHO_TWIN_PROVENANCE,
} from '../../ontology/keishicho-sosa-twin/dataset.generated.mts';
import {
  HOMEN_SCHEMATIC_TILES,
  computeKeishichoStats,
} from '../../web/src/keishicho/twin-logic.mts';
import {
  KEISHICHO_CSS,
  KEISHICHO_HTML,
  KEISHICHO_JS,
} from '../../web/generated/keishicho-assets.generated.mts';

export const KEISHICHO_TWIN_PATH = '/ontology/keishicho' as const;
export const KEISHICHO_CSP =
  "default-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://yataverse.com;";
export const KEISHICHO_HTML_CSP =
  "default-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; style-src 'unsafe-inline'; img-src 'self' data:; script-src 'none';";

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function isKeishichoTwinRoute(pathname: string): boolean {
  return pathname === KEISHICHO_TWIN_PATH
    || pathname === KEISHICHO_TWIN_PATH + '/'
    || pathname === KEISHICHO_TWIN_PATH + '/app.js'
    || pathname === KEISHICHO_TWIN_PATH + '/app.css';
}

function summaryPayload() {
  const stats = computeKeishichoStats(KEISHICHO_TWIN_DATA);
  return {
    ok: true,
    schema: 'yataverse.keishicho-sosa-twin.summary/v1',
    route: KEISHICHO_TWIN_PATH,
    provenance: KEISHICHO_TWIN_PROVENANCE,
    counts: {
      stations: stats.stations,
      busho: stats.busho,
      edges: stats.edges,
      bunya: stats.bunya,
      shutten: stats.shutten,
      shuttenObserved: stats.shuttenObservedCount,
      mikakunin: stats.mikakunin,
    },
    stationsByHomen: stats.stationsByHomen,
    guards: {
      storageBackend: 'backblaze-b2',
      r2Used: false,
      piiExcluded: true,
      caseDataHeld: false,
      fullTextBytesHeld: 0,
      secretBytesHeld: 0,
      filesOrContactsAnyOffice: false,
      privatePersonRequestsMlaDirectly: false,
      nonLegalAdvice: true,
      proposalOnly: true,
    },
    reorganizationsHonored: [
      '令7条例111（警視庁 組織犯罪対策部を廃止・刑事部へ統合）',
      '令8公委規則8（2026-10-01施行、旧41条 捜査共助課を40条の2 国際犯罪対策課へ統合・機動捜査隊を第一/第二の2隊体制化）',
    ],
  };
}

function renderStaticMonographHtml(): string {
  const stats = computeKeishichoStats(KEISHICHO_TWIN_DATA);
  const p = KEISHICHO_TWIN_PROVENANCE;
  const rows = HOMEN_SCHEMATIC_TILES.map((t) => {
    const n = stats.stationsByHomen[t.homenId] ?? 0;
    return '<tr><td><code>' + esc(t.homenId) + '</code> ' + esc(t.shortName) + '</td><td>' + esc(n) + '</td><td>' + esc(t.prosecutorLabel) + '</td><td>' + esc(t.areaSummary) + '</td></tr>';
  }).join('');
  return '<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
    + '<title>Keishicho Sosa Twin (JUN-1879) - Monograph</title>'
    + '<style>body{margin:0;background:#f7f5f0;color:#161614;font-family:system-ui,-apple-system,sans-serif;line-height:1.55}'
    + 'main{max-width:1040px;margin:0 auto;padding:1.5rem 1.25rem}'
    + 'h1,h2{font-family:Georgia,serif;font-weight:400;border-bottom:1px solid #161614;padding-bottom:.3rem}'
    + '.note{background:#efece4;border:1px solid #d9d4c7;border-left:3px solid #b93815;padding:.6rem .85rem;font-size:.86rem}'
    + 'table{width:100%;border-collapse:collapse;font-size:.86rem;margin-top:.8rem}'
    + 'th,td{border-bottom:1px solid #d9d4c7;padding:.45rem;text-align:left;vertical-align:top}'
    + 'th{background:#efece4;font-family:ui-monospace,Menlo,monospace;font-size:.76rem}'
    + 'code{font-family:ui-monospace,Menlo,monospace;background:#efece4;padding:.06rem .28rem;border-radius:2px}'
    + 'a{color:#b93815;text-decoration:none}a:hover{text-decoration:underline}</style></head>'
    + '<body><main>'
    + '<p><a href="/">Yataverse</a> &rsaquo; Keishicho Sosa Twin (<code>codex:JUN-1879</code>)</p>'
    + '<h1>警視庁・捜査機関デジタルツイン</h1>'
    + '<p>Official institutional directory persisted to owned Backblaze B2 Ontology SQL (<code>r2Used=false</code>, <code>piiExcluded=true</code>, <code>caseDataHeld=false</code>, <code>fullTextBytesHeld=0</code>).</p>'
    + '<div class="note"><strong>組織改編反映:</strong> 令7条例111（組織犯罪対策部→刑事部統合）および令8公委規則8（2026-10-01施行、旧41条 捜査共助課→40条の2 国際犯罪対策課統合・機動捜査隊2隊体制）を反映。民間人による国際捜査共助（MLA）直接請求は不可。</div>'
    + '<h2>Verified B2 Snapshot</h2>'
    + '<table><tbody>'
    + '<tr><th>basisCid</th><td><code>' + esc(p.basisCid) + '</code></td></tr>'
    + '<tr><th>receiptCid</th><td><code>' + esc(p.receiptCid) + '</code></td></tr>'
    + '<tr><th>source</th><td><code>' + esc(p.repo) + '@' + esc(p.commit.slice(0, 8)) + '</code></td></tr>'
    + '<tr><th>counts</th><td>Keisatsusho ' + esc(stats.stations) + ' / SoshikiBusho ' + esc(stats.busho) + ' / TetsuzukiEdge ' + esc(stats.edges) + ' / JikenBunya ' + esc(stats.bunya) + ' / Shutten ' + esc(stats.shutten) + ' (' + esc(stats.shuttenObservedCount) + ' observed) / Mikakunin ' + esc(stats.mikakunin) + '</td></tr>'
    + '</tbody></table>'
    + '<h2>10方面本部 管轄署数（合計 ' + esc(stats.stations) + ' 署・模式図）</h2>'
    + '<table><thead><tr><th>方面本部</th><th>署数</th><th>対応検察</th><th>担当区域</th></tr></thead><tbody>' + rows + '</tbody></table>'
    + '<p><a href="/ontology/keishicho">Interactive Twin App</a> | <a href="/ontology/keishicho?format=json">JSON Summary</a> | <a href="/wiki">Wiki</a> | <a href="/">Home</a></p>'
    + '</main></body></html>';
}

export function handleKeishichoTwin(request: Request, url: URL): Response | null {
  const pathname = url.pathname;
  if (!isKeishichoTwinRoute(pathname)) return null;
  const head = request.method === 'HEAD';
  if (request.method !== 'GET' && !head) {
    return new Response(
      JSON.stringify({ ok: false, error: 'method-not-allowed' }),
      {
        status: 405,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'x-content-type-options': 'nosniff',
          'cache-control': 'no-store',
          allow: 'GET, HEAD',
        },
      },
    );
  }
  if (pathname === KEISHICHO_TWIN_PATH + '/app.js') {
    return new Response(head ? null : KEISHICHO_JS, {
      status: 200,
      headers: {
        'content-type': 'application/javascript; charset=utf-8',
        'x-content-type-options': 'nosniff',
        'cache-control': 'public, max-age=300',
      },
    });
  }
  if (pathname === KEISHICHO_TWIN_PATH + '/app.css') {
    return new Response(head ? null : KEISHICHO_CSS, {
      status: 200,
      headers: {
        'content-type': 'text/css; charset=utf-8',
        'x-content-type-options': 'nosniff',
        'cache-control': 'public, max-age=300',
      },
    });
  }
  const format = url.searchParams.get('format');
  const accept = (request.headers.get('accept') ?? '').toLowerCase();
  if (format === 'json' || (!format && accept.includes('application/json') && !accept.includes('text/html'))) {
    const body = JSON.stringify(summaryPayload());
    return new Response(head ? null : body, {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'x-content-type-options': 'nosniff',
        'cache-control': 'public, max-age=300',
      },
    });
  }
  if (format === 'html') {
    return new Response(head ? null : renderStaticMonographHtml(), {
      status: 200,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'x-content-type-options': 'nosniff',
        'content-security-policy': KEISHICHO_HTML_CSP,
        'cache-control': 'public, max-age=300',
      },
    });
  }
  return new Response(head ? null : KEISHICHO_HTML, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'x-content-type-options': 'nosniff',
      'content-security-policy': KEISHICHO_CSP,
      'cache-control': 'public, max-age=300',
    },
  });
}
