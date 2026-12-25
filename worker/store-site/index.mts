// store-site: serves store.itonami.app from the site root named in this Worker's own config (AWAI-4412).
//
// The name plane (../src/names.mts) takes the root from the _dnslink TXT record. Changing that record needs a
// Cloudflare token with Zone:DNS:Edit, which we do not hold; attaching a Worker route does not. This Worker runs the
// same code with SITE_ROOT in place of the DNS answer. Its route `store.itonami.app/*` is more specific than the
// wildcard of the name plane, so deleting the route gives the name back to the DNSLink record.
//
// Blocks come from the public bytes plane and are used only when they hash to their CID. No secret, no state.
import { verifyBlock } from '../../src/cid.mts';
import { handleName } from '../src/names.mts';

export const HOST = 'store.itonami.app';
export const READ_ORIGIN = 'https://yataverse.com';
export const MAX_BLOCK_BYTES = 8 * 1024 * 1024;
const TIMEOUT_MS = 15_000;

type Env = { SITE_ROOT: string; NAME_PLANE_MAX_FILE_BLOCKS?: string };
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** The bytes plane's answer in the form `handleName` reads: bytes, absent, or an error; never unchecked bytes. */
export async function readBlock(cid: string, fetchImpl: Fetch) {
  let res: Response;
  try {
    res = await fetchImpl(`${READ_ORIGIN}/ipfs/${cid}`, { headers: { accept: 'application/vnd.ipld.raw' }, redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.status === 404) { await res.body?.cancel(); return { absent: true }; }
    if (res.status !== 200 || Number(res.headers.get('content-length') ?? 0) > MAX_BLOCK_BYTES) {
      await res.body?.cancel();
      return { error: [502, `block-read-failed-${res.status}`] };
    }
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > MAX_BLOCK_BYTES || !verifyBlock(cid, bytes)) return { error: [502, 'block-does-not-match-cid'] };
    return { bytes };
  } catch { return { error: [504, 'block-read-timeout'] }; }
}

export async function handle(request: Request, env: Env, fetchImpl: Fetch): Promise<Response> {
  const url = new URL(request.url);
  url.hostname = HOST; // also under the workers.dev address used to look at a root before the route points here
  url.port = '';
  const answer = { Status: 0, Answer: [{ type: 16, data: `"dnslink=/ipfs/${env.SITE_ROOT}"` }] };
  const deps = { now: () => new Date(), fetchImpl: async () => Response.json(answer) };
  return handleName(request, url, env, deps, (cid: string) => readBlock(cid, fetchImpl));
}

export default { fetch: (request: Request, env: Env) => handle(request, env, (u, i) => fetch(u, i)) };
