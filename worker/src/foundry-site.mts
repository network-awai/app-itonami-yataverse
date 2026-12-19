// Explicitly reserved HTTPS hosts serve static archives only. No API fallback,
// URL credentials, implicit publication or application code execution here.
import { createHash } from 'node:crypto';
import { base64url, jwtVerify } from 'jose';
import { ZipReader, Uint8ArrayReader } from '@zip.js/zip.js/lib/zip-core-native.js';
import { developerCatalog } from '../../src/osdk/developer-releases.mts';
import { validateWebsiteState, websiteFileLimit } from '../../src/osdk/website-versions.mts';
import { remoteWebsites } from './foundry-websites.mts';
import { configuredKeys } from './foundry-v2.mts';
import { staticContentType } from './names.mts';

const deploy = 'third-party-application:deploy-application-website';
const view = 'third-party-application:view-application-website';
const previewPath = '/.system/preview';
const policy = {
  'cache-control': 'private, no-store',
  'content-security-policy': "default-src 'self'; base-uri 'self'; form-action 'none'; object-src 'none'; frame-ancestors 'none'; worker-src 'none'",
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'cross-origin-resource-policy': 'same-origin',
  'cross-origin-opener-policy': 'same-origin',
};
const empty = (status: number, headers = {}) => new Response(null, { status, headers: { ...policy, ...headers } });

export function websiteHost(url: URL, raw?: string) {
  if (!raw) return;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  const candidates = raw.split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
  const matches = candidates.filter(value => host === value || host.endsWith('.' + value));
  if (!matches.length) return;
  const [site] = matches;
  const preview = host === site ? '' : host.slice(0, -(site.length + 1));
  // A dot alias, a conflicting host or a non-preview subdomain must not
  // accidentally expose the API. Keep the normal API origin separate.
  if (url.protocol !== 'https:' || url.port || url.hostname !== host || matches.length !== 1
    || site.length > 204 || !site.includes('.') || /(^|\.)(yataverse\.com|awai\.network)$/.test(site)
    || !site.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
    || (preview && !/^preview-[a-f0-9]{40}$/.test(preview))) return null;
  return { site, preview };
}

type Entry = { version: string; zip: string };
function previewLabel(rid: string, entry: Entry) {
  const digest = createHash('sha256').update(JSON.stringify([rid, entry.version]))
    .update('\0').update(entry.zip).digest('hex');
  return 'preview-' + digest.slice(0, 40);
}

function assetPath(pathname: string) {
  let path: string;
  try {
    if (/%2f/i.test(pathname)) return;
    path = decodeURIComponent(pathname.slice(1));
  } catch { return; }
  if (/[\\\x00-\x1f\x7f]/.test(path) || path.startsWith('/') || path.includes('//')
    || path.split('/').some(part => part === '.' || part === '..')) return;
  if (/^(?:api|multipass|oauth|ipfs|ontology|health|retention|awai-drive|third-party-application-service|\.well-known|\.system)(?:\/|$)/i.test(path)) return;
  return path;
}

function candidates(path: string) {
  if (!path) return ['index.html'];
  if (path.endsWith('/')) return [path + 'index.html', path.slice(0, -1) + '.html'];
  return [path, path + '.html', path + '/index.html'];
}

// Read only the selected entry of a previously checked, authenticated ZIP.
// Enforce the size while inflating, before exposing any bytes to the caller.
async function serve(request: Request, path: string, archive: Entry) {
  const reader = new ZipReader(new Uint8ArrayReader(base64url.decode(archive.zip)), { useWebWorkers: false });
  try {
    const files = new Map((await reader.getEntries()).filter(entry => !entry.directory).map(entry => [entry.filename, entry]));
    const match = candidates(path).find(name => files.has(name));
    const custom = !match && files.has('404.html');
    const name = match ?? (custom ? '404.html' : 'index.html');
    const file = files.get(name);
    if (!file || file.directory) return empty(404);
    const size = file.uncompressedSize;
    if (!Number.isSafeInteger(size) || size < 0 || size > websiteFileLimit) return empty(503);
    const bytes = new Uint8Array(size);
    let written = 0;
    await file.getData(new WritableStream<Uint8Array>({
      write(chunk) {
        bytes.set(chunk, written);
        written += chunk.byteLength;
      },
    }), { checkSignature: true, useWebWorkers: false });
    if (written !== size) return empty(503);
    const etag = '"' + createHash('sha256').update(bytes).digest('hex') + '"';
    return new Response(request.method === 'HEAD' ? null : bytes, {
      status: custom ? 404 : 200, headers: { ...policy, etag,
        'content-type': staticContentType(name), 'content-length': String(size) },
    });
  } finally { await reader.close(); }
}

type Grant = { issuer: string; subject: string; clientId: string; applicationRids: string[] };

export async function serveWebsite(request: Request, url: URL, env, fetcher: typeof fetch,
  host: { site: string; preview: string } | null) {
  if (!host) return empty(404);
  if (!['GET', 'HEAD'].includes(request.method)) return empty(405, { allow: 'GET, HEAD' });
  if (request.headers.has('service-worker') || request.headers.get('sec-fetch-dest') === 'serviceworker') return empty(403);
  const launch = url.pathname === previewPath && !host.preview;
  const path = assetPath(url.pathname);
  if (!launch && path === undefined) return empty(404);
  const authorization = request.headers.get('authorization') ?? '';
  if (!/^Bearer [\w.-]+$/i.test(authorization) || authorization.length > 8192) return empty(401);
  try {
    const keys = configuredKeys(env);
    const auth = await jwtVerify(authorization.slice(7), keys, {
      issuer: 'https://auth.awai.network', audience: 'https://yataverse.com',
      algorithms: ['ES256', 'RS256', 'EdDSA'], typ: 'at+jwt', requiredClaims: ['exp', 'iat', 'sub'],
    }).catch(() => undefined);
    if (!auth) return empty(401);
    const claims = auth.payload;
    const scopes = typeof claims.scope === 'string' ? claims.scope.split(' ') : [];
    if (claims.client_mode !== undefined || scopes.some(scope => scope.startsWith('api:use-'))
      || ![deploy, view].some(scope => scopes.includes(scope)) || !claims.sub
      || typeof claims.client_id !== 'string' || !claims.client_id) return empty(403);
    const config = JSON.parse(env.FOUNDRY_DEVELOPER_RELEASES);
    developerCatalog(config);
    const sites = config.websites?.filter(site => site.subdomains.some((name: string) => name.toLowerCase() === host.site));
    if (sites?.length !== 1 || !sites[0].managed) return empty(404);
    const rid = sites[0].applicationRid;
    const granted = (grants?: Grant[]) => Array.isArray(grants) && grants.some(grant =>
      grant?.issuer === claims.iss && grant.subject === claims.sub && grant.clientId === claims.client_id
      && Array.isArray(grant.applicationRids) && grant.applicationRids.includes(rid));
    if (!granted(config.websiteViewers)) return empty(403);
    if ((launch || host.preview) && (!scopes.includes(deploy) || !granted(config.websitePreviewers))) return empty(403);
    const current = await remoteWebsites(env, fetcher).get(rid);
    if (!current) return empty(404);
    const { state } = current;
    validateWebsiteState(state);
    if (launch) {
      const params = url.searchParams;
      const version = params.get('previewVersion');
      if (!version || params.getAll('previewVersion').length !== 1 || params.size !== 1) return empty(400);
      const entry = state.versions.find(item => item.version === version);
      if (!entry) return empty(404);
      // Derive an isolated origin from the application, version and actual bytes.
      // The preview URL is not a grant. Recheck the identity at that host.
      const location = 'https://' + previewLabel(rid, entry) + '.' + host.site + '/';
      return empty(302, { location });
    }
    const archive = host.preview
      ? state.versions.find(item => previewLabel(rid, item) === host.preview)
      : state.versions.find(item => item.version === state.deployedVersion);
    if (!archive) return empty(404);
    return await serve(request, path!, archive);
  } catch { return empty(503); }
}
