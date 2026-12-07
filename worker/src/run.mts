// Execution path: run a UnixFS directory as a page in an opaque origin (item 845, option 1,
// owner #844/e13766; docs/item-845/f-opaque-sandbox.md).
//
//   GET|HEAD /run/<cid>/<path>
//
// /ipfs/<cid> is unchanged: raw bytes as an attachment. /run is a separate, explicit mode:
//   - the root must be a CIDv1 sha2-256 dag-pb UnixFS directory; a path names a file in it, and
//     a directory answers with its index.html. Relative URLs in a page resolve under
//     /run/<cid>/, so a page and its assets stay inside one CID.
//   - every response, errors included, carries `Content-Security-Policy: sandbox allow-scripts …`
//     without allow-same-origin. The page runs in an opaque origin: no cookies, no storage, no
//     Service Worker, no access to yataverse.com or to another CID.
//   - nothing here reads a cookie, an Authorization header or any other credential, and nothing
//     sets a cookie or asks for HTTP authentication. CORS is `*` without credentials, so module
//     scripts and fetches from the opaque page work and can never be credentialed.
//
// Off unless RUN_EXECUTION is "on". RUN_FRAME_ANCESTORS (space-separated CSP sources) sets who
// may embed a page; the default is 'self'.
import { parseCid, SHA2_256, CODEC_DAG_PB } from '../../src/cid.mts';
import { resolvePath, readFile, UnixfsError } from '../../src/unixfs.mts';
import { typeOf, segmentsOf, checkChunks, LoadError, DEFAULT_NAME_MAX_FILE_BLOCKS, DEFAULT_NAME_MAX_FILE_BYTES } from './names.mts';

export const RUN_PREFIX = '/run/';
export const RUN_SANDBOX = 'sandbox allow-scripts allow-forms allow-modals allow-popups allow-downloads';
const FRAME_SOURCE = /^(?:'self'|'none'|https:\/\/[a-z0-9.-]+(?::\d{1,5})?|http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?)$/;

export const runEnabled = (env) => env.RUN_EXECUTION === 'on';

export function runFrameAncestors(env) {
  const raw = String(env.RUN_FRAME_ANCESTORS ?? "'self'").trim().split(/\s+/).filter(Boolean);
  return raw.length && raw.every((s) => FRAME_SOURCE.test(s)) ? raw.join(' ') : "'self'";
}

/** Headers on every /run response. */
export function runHeaders(env) {
  return {
    'content-security-policy': `${RUN_SANDBOX}; frame-ancestors ${runFrameAncestors(env)}; object-src 'none'`,
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'permissions-policy': 'camera=(), microphone=(), geolocation=(), usb=(), serial=(), hid=(), bluetooth=(), payment=(), publickey-credentials-get=(), publickey-credentials-create=()',
    'access-control-allow-origin': '*',
    'cross-origin-resource-policy': 'cross-origin',
  };
}

const intVar = (v, dflt) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : dflt; };

function fail(env, status, error, extra = {}) {
  return new Response(JSON.stringify({ error }), { status, headers: {
    ...runHeaders(env), 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra } });
}

/**
 * Answer GET|HEAD /run/<cid>/... `readBlock(cid)` is the bytes plane's verified public read
 * (read deny list applied): -> { bytes } | { absent: true } | { error: [status, code] }.
 */
export async function handleRun(request, url, env, readBlock, denied = null) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return fail(env, 405, 'method-not-allowed', { allow: 'GET, HEAD' });
  const rest = url.pathname.slice(RUN_PREFIX.length);
  const slash = rest.indexOf('/');
  const root = slash < 0 ? rest : rest.slice(0, slash);
  const parsed = parseCid(root);
  if (!parsed || parsed.version !== 1 || parsed.hashCode !== SHA2_256) return fail(env, 400, 'bad-cid');
  if (parsed.codec !== CODEC_DAG_PB) return fail(env, 400, 'run-needs-a-unixfs-directory');
  // The page's base URL must end in "/" so relative URLs resolve under the CID.
  if (slash < 0) return new Response(null, { status: 301, headers: { ...runHeaders(env), location: `${RUN_PREFIX}${root}/${url.search}`, 'cache-control': 'public, max-age=300' } });
  const segments = segmentsOf('/' + rest.slice(slash + 1));
  if (!segments) return fail(env, 400, 'bad-path');
  const load = async (cid) => {
    const r = await readBlock(cid);
    if (r.error) throw new LoadError(...r.error);
    return r.absent ? null : r.bytes;
  };
  try {
    const top = await resolvePath(root, [], load);
    if (top.node.type !== 'directory') return fail(env, 400, 'run-needs-a-unixfs-directory');
    let at = segments.length ? await resolvePath(root, segments, load) : top;
    if (!at) return fail(env, 404, 'not-found');
    let name = segments[segments.length - 1] ?? '';
    if (at.node.type === 'directory') {
      if (!url.pathname.endsWith('/')) {
        return new Response(null, { status: 301, headers: { ...runHeaders(env), location: `${url.pathname}/${url.search}`, 'cache-control': 'public, max-age=300' } });
      }
      const index = at.node.entries.find((e) => e.name === 'index.html');
      if (!index) return fail(env, 404, 'no-index');
      at = await resolvePath(index.cid, [], load);
      name = 'index.html';
    }
    if (denied) await checkChunks(at.node, load, denied);
    const headers = {
      ...runHeaders(env),
      'content-type': typeOf(name), 'content-length': String(at.node.size), etag: `"${at.cid}"`,
      'cache-control': 'public, max-age=300',
      'x-ipfs-path': `/ipfs/${root}${segments.map((s) => `/${encodeURIComponent(s)}`).join('')}`,
      'x-ipfs-roots': root,
    };
    const inm = request.headers.get('if-none-match');
    if (inm && inm.split(',').some((t) => t.trim().replace(/^W\//, '') === headers.etag)) {
      const { 'content-type': _t, 'content-length': _l, ...rest304 } = headers;
      return new Response(null, { status: 304, headers: rest304 });
    }
    if (request.method === 'HEAD') return new Response(null, { status: 200, headers });
    const bytes = await readFile(at.node, load, {
      maxBlocks: intVar(env.NAME_PLANE_MAX_FILE_BLOCKS, DEFAULT_NAME_MAX_FILE_BLOCKS),
      maxBytes: intVar(env.NAME_PLANE_MAX_FILE_BYTES, DEFAULT_NAME_MAX_FILE_BYTES),
    });
    return new Response(bytes, { status: 200, headers });
  } catch (e) {
    if (e instanceof LoadError) return fail(env, e.status, e.code);
    if (e instanceof UnixfsError) {
      if (e.code === 'file-too-large' || e.code === 'file-has-too-many-blocks') return fail(env, 413, e.code);
      if (e.code === 'block-not-found') return fail(env, 404, 'block-not-found');
      return fail(env, 502, `run-${e.code}`);
    }
    throw e;
  }
}
