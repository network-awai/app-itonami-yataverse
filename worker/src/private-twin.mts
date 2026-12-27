// JUN-1882 (parent JUN-1843, Bot item 1629): E2EE Private-Twin x Public-Twin Local JOIN Worker route.
// Route: /ontology/private-twin (zero real PII, zero real keys, zero operator logging, inherits READ_DENY_CIDS).
import {
  PRIVATE_TWIN_PROVENANCE,
} from '../../ontology/shiteki-jinmyaku-e2ee/dataset.generated.mts';
import {
  CANONICAL_STORAGE_PROFILES,
  DEFAULT_SIMULATION_NOW_ISO,
  REVOCATION_CAVEAT,
  REVOCATION_CAVEAT_DETAIL,
  summarizeAllPresets,
} from '../../web/src/private-twin/private-twin-logic.mts';
import {
  PRIVATE_TWIN_CSS,
  PRIVATE_TWIN_HTML,
  PRIVATE_TWIN_JS,
} from '../../web/generated/private-twin-assets.generated.mts';

export const PRIVATE_TWIN_PATH = '/ontology/private-twin' as const;
export const PRIVATE_TWIN_CSP =
  "default-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://yataverse.com;";
export const PRIVATE_TWIN_HTML_CSP =
  "default-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; style-src 'unsafe-inline'; img-src 'self' data:; script-src 'none';";

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function isPrivateTwinRoute(pathname: string): boolean {
  return (
    pathname === PRIVATE_TWIN_PATH ||
    pathname === PRIVATE_TWIN_PATH + '/' ||
    pathname === PRIVATE_TWIN_PATH + '/app.js' ||
    pathname === PRIVATE_TWIN_PATH + '/app.css'
  );
}

function summaryPayload() {
  const presetSummaries = summarizeAllPresets(DEFAULT_SIMULATION_NOW_ISO);
  return {
    ok: true,
    schema: 'yataverse.shiteki-jinmyaku-e2ee.summary/v1',
    route: PRIVATE_TWIN_PATH,
    provenance: PRIVATE_TWIN_PROVENANCE,
    counts: PRIVATE_TWIN_PROVENANCE.counts,
    presetSummaries,
    storagePlanes: CANONICAL_STORAGE_PROFILES.map((s) => ({
      storageId: s.storageId,
      formatId: s.formatId,
      plane: s.plane,
      accessPattern: s.accessPattern,
      revocationCaveat: s.revocationCaveat,
    })),
    guards: {
      storageBackend: 'backblaze-b2',
      r2Used: false,
      piiExcluded: true,
      caseDataHeld: false,
      syntheticFixturesOnly: true,
      localJoinInClientMemoryOnly: true,
      zeroKeyExport: true,
      publicSideLeakedBytes: 0,
      fullTextBytesHeld: 0,
      secretBytesHeld: 0,
      filesOrContactsAnyOffice: false,
      revocationCaveat: REVOCATION_CAVEAT,
      dangoDistributedRevocationLive: false,
      proposalOnly: true,
    },
  };
}

function renderStaticMonographHtml(): string {
  const p = PRIVATE_TWIN_PROVENANCE;
  const presets = summarizeAllPresets(DEFAULT_SIMULATION_NOW_ISO);
  const presetRows = presets
    .map(
      (r) =>
        '<tr><td>' +
        esc(r.label) +
        '</td><td>' +
        esc(r.authorizedJoinCount) +
        '</td><td>' +
        esc(r.droppedRowCount) +
        '</td><td>' +
        esc(r.maskedFieldCount) +
        '</td><td>' +
        esc(r.publicSideLeakedBytes) +
        '</td></tr>',
    )
    .join('');
  const planeRows = CANONICAL_STORAGE_PROFILES.map(
    (s) =>
      '<tr><td><code>' +
      esc(s.formatId) +
      '</code></td><td>' +
      esc(s.plane) +
      '</td><td>' +
      esc(s.accessPattern) +
      '</td><td>' +
      esc(s.encryptionScheme) +
      '</td></tr>',
  ).join('');
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>E2EE Private-Twin Local JOIN (JUN-1882) - Monograph</title>' +
    '<style>body{margin:0;background:#f7f5f0;color:#161614;font-family:system-ui,-apple-system,sans-serif;line-height:1.55}' +
    'main{max-width:1040px;margin:0 auto;padding:1.5rem 1.25rem}' +
    'h1,h2{font-family:Georgia,serif;font-weight:400;border-bottom:1px solid #161614;padding-bottom:.3rem}' +
    '.note{background:#efece4;border:1px solid #d9d4c7;border-left:3px solid #b93815;padding:.6rem .85rem;font-size:.86rem}' +
    'table{width:100%;border-collapse:collapse;font-size:.86rem;margin-top:.8rem}' +
    'th,td{border-bottom:1px solid #d9d4c7;padding:.45rem;text-align:left;vertical-align:top}' +
    'th{background:#efece4;font-family:ui-monospace,Menlo,monospace;font-size:.76rem}' +
    'code{font-family:ui-monospace,Menlo,monospace;background:#efece4;padding:.06rem .28rem;border-radius:2px}' +
    'a{color:#b93815;text-decoration:none}a:hover{text-decoration:underline}</style></head>' +
    '<body><main>' +
    '<p><a href="/">Yataverse</a> &rsaquo; E2EE Private-Twin Local JOIN (<code>codex:JUN-1882</code>)</p>' +
    '<h1>E2EE Private-Twin &times; Public-Twin Local JOIN</h1>' +
    '<p>Synthetic schema &amp; contracts only (<code>piiExcluded=true</code>, <code>r2Used=false</code>, <code>syntheticFixturesOnly=true</code>, <code>zeroKeyExport=true</code>, <code>publicSideLeakedBytes=0</code>).</p>' +
    '<div class="note"><strong>' +
    esc(REVOCATION_CAVEAT) +
    ':</strong> ' +
    esc(REVOCATION_CAVEAT_DETAIL) +
    '</div>' +
    '<h2>Verified B2 Snapshot</h2>' +
    '<table><tbody>' +
    '<tr><th>basisCid</th><td><code>' +
    esc(p.basisCid) +
    '</code></td></tr>' +
    '<tr><th>receiptCid</th><td><code>' +
    esc(p.receiptCid) +
    '</code></td></tr>' +
    '<tr><th>source</th><td><code>' +
    esc(p.repo) +
    '@' +
    esc(p.commit.slice(0, 8)) +
    '</code></td></tr>' +
    '<tr><th>counts</th><td>' +
    esc(p.counts.KotobaKurasu) +
    ' classes / ' +
    esc(p.counts.instances) +
    ' synthetic instances / ' +
    esc(p.counts.KotobaZokusei) +
    ' properties / ' +
    esc(p.counts.KotobaKankei) +
    ' relations / 0 empty tables</td></tr>' +
    '</tbody></table>' +
    '<h2>5-Preset Client-Memory JOIN Outcomes (nowIso: ' +
    esc(DEFAULT_SIMULATION_NOW_ISO) +
    ')</h2>' +
    '<table><thead><tr><th>Principal Preset</th><th>Authorized Joins</th><th>OSP Dropped (count only)</th><th>PSP Masked (null)</th><th>publicSideLeakedBytes</th></tr></thead><tbody>' +
    presetRows +
    '</tbody></table>' +
    '<h2>Encrypted Storage Planes</h2>' +
    '<table><thead><tr><th>Format</th><th>Plane</th><th>Access Pattern</th><th>Encryption Scheme</th></tr></thead><tbody>' +
    planeRows +
    '</tbody></table>' +
    '<p><a href="/ontology/private-twin">Interactive Local JOIN App</a> | <a href="/ontology/private-twin?format=json">JSON Summary</a> | <a href="/wiki">Wiki</a> | <a href="/">Home</a></p>' +
    '</main></body></html>'
  );
}

export function handlePrivateTwin(request: Request, url: URL): Response | null {
  const pathname = url.pathname;
  if (!isPrivateTwinRoute(pathname)) return null;
  const head = request.method === 'HEAD';
  if (request.method !== 'GET' && !head) {
    return new Response(JSON.stringify({ ok: false, error: 'method-not-allowed' }), {
      status: 405,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'x-content-type-options': 'nosniff',
        'cache-control': 'no-store',
        allow: 'GET, HEAD',
      },
    });
  }
  if (pathname === PRIVATE_TWIN_PATH + '/app.js') {
    return new Response(head ? null : PRIVATE_TWIN_JS, {
      status: 200,
      headers: {
        'content-type': 'application/javascript; charset=utf-8',
        'x-content-type-options': 'nosniff',
        'cache-control': 'public, max-age=300',
      },
    });
  }
  if (pathname === PRIVATE_TWIN_PATH + '/app.css') {
    return new Response(head ? null : PRIVATE_TWIN_CSS, {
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
        'content-security-policy': PRIVATE_TWIN_HTML_CSP,
        'cache-control': 'public, max-age=300',
      },
    });
  }
  return new Response(head ? null : PRIVATE_TWIN_HTML, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'x-content-type-options': 'nosniff',
      'content-security-policy': PRIVATE_TWIN_CSP,
      'cache-control': 'public, max-age=300',
    },
  });
}
