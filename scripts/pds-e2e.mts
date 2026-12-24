// End-to-end check of the Aozora PDS write path (codex:aozora-pds-yataverse), as an ATProto OAuth
// client would do it: PAR with DPoP and PKCE, authorize (approved by the signing broker on the
// 21mbp host), token, then createRecord, putRecord, applyWrites, uploadBlob, deleteRecord, and a
// readback of every step (getRecord, listRecords, sync.getRepo with the commit signature checked
// against the account key in the DID document, sync.getLatestCommit, and the blocks from the bytes
// plane by CID).
//
//   node scripts/pds-e2e.mts <pds origin> [--handle <handle>] [--out <json>]
//
// Never run against https://pds.yataverse.com: production live writes stay off. The client ID is
// Aozora's (https://yataverse.com/oauth/client-metadata.json); the code is taken from the
// authorize status poll, the same redirect a browser would follow.
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { sha256 } from '@noble/hashes/sha2.js';
import { encodeCarV1, parseCar } from '../src/car.mts';
import { decodeDagCbor, encodeDagCbor } from '../src/dag-cbor.mts';
import { rawCid, verifyBlock } from '../src/cid.mts';
import { b64url, multikeyToP256, verifyP256 } from '../pds/src/keys.mts';

export const CLIENT_ID = 'https://yataverse.com/oauth/client-metadata.json';
export const REDIRECT_URI = 'https://yataverse.com/oauth/callback';
const enc = new TextEncoder();

export type Client = {
  origin: string; fetch: typeof fetch; key: CryptoKeyPair; jwk: JsonWebKey;
  asNonce?: string; accessToken?: string; refreshToken?: string; did?: string;
};

export async function newClient(origin: string, fetchImpl: typeof fetch = fetch): Promise<Client> {
  const key = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
  const { kty, crv, x, y } = await crypto.subtle.exportKey('jwk', key.publicKey);
  return { origin, fetch: fetchImpl, key, jwk: { kty, crv, x, y } };
}

async function dpopProof(c: Client, htm: string, htu: string, extra: Record<string, string> = {}): Promise<string> {
  const e = (o: unknown) => b64url.encode(enc.encode(JSON.stringify(o)));
  const input = `${e({ typ: 'dpop+jwt', alg: 'ES256', jwk: c.jwk })}.${e({ jti: b64url.encode(crypto.getRandomValues(new Uint8Array(16))), htm, htu, iat: Math.floor(Date.now() / 1000), ...extra })}`;
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, c.key.privateKey, enc.encode(input)));
  return `${input}.${b64url.encode(sig)}`;
}

async function asPost(c: Client, path: string, form: Record<string, string>) {
  const url = `${c.origin}${path}`;
  for (let i = 0; i < 2; i++) {
    const r = await c.fetch(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', dpop: await dpopProof(c, 'POST', url, c.asNonce ? { nonce: c.asNonce } : {}) }, body: new URLSearchParams(form).toString() });
    const n = r.headers.get('dpop-nonce');
    if (n) c.asNonce = n;
    const b = await r.json();
    if (r.status === 400 && b.error === 'use_dpop_nonce' && i === 0) continue;
    return { status: r.status, body: b };
  }
  throw new Error('nonce retry exhausted');
}

/** PAR -> authorize -> wait for the broker's approval -> token. */
export async function signIn(c: Client, loginHint: string, log: (m: string) => void = () => {}): Promise<void> {
  const verifier = b64url.encode(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url.encode(sha256(enc.encode(verifier)));
  const state = b64url.encode(crypto.getRandomValues(new Uint8Array(12)));
  const p = await asPost(c, '/oauth/par', { client_id: CLIENT_ID, response_type: 'code', redirect_uri: REDIRECT_URI, scope: 'atproto transition:generic', state, code_challenge: challenge, code_challenge_method: 'S256', login_hint: loginHint });
  if (p.status !== 201) throw new Error(`PAR ${p.status} ${JSON.stringify(p.body)}`);
  const authUrl = `${c.origin}/oauth/authorize?client_id=${encodeURIComponent(CLIENT_ID)}&request_uri=${encodeURIComponent(p.body.request_uri)}`;
  const page = await c.fetch(authUrl);
  const html = await page.text();
  const code = /<code>([A-Z-]+)<\/code>/.exec(html)?.[1];
  if (page.status !== 200 || !code) throw new Error(`authorize ${page.status}: ${html.slice(0, 200)}`);
  log(`authorize page shows user code ${code}; waiting for host-confirm on the broker`);
  let redirect: string | undefined;
  for (let i = 0; i < 120 && !redirect; i++) {
    const s = await (await c.fetch(`${c.origin}/oauth/authorize/status?request_uri=${encodeURIComponent(p.body.request_uri)}`)).json();
    if (s.redirect) redirect = s.redirect;
    else if (s.status !== 'pending') throw new Error(`authorize status ${s.status}`);
    else await new Promise((r) => setTimeout(r, 1000));
  }
  if (!redirect) throw new Error('no approval within 120 s');
  const back = new URL(redirect);
  if (back.searchParams.get('error')) throw new Error(`denied: ${back.searchParams.get('error')}`);
  if (back.searchParams.get('state') !== state || back.searchParams.get('iss') !== c.origin) throw new Error('state or iss mismatch');
  const t = await asPost(c, '/oauth/token', { grant_type: 'authorization_code', code: back.searchParams.get('code')!, redirect_uri: REDIRECT_URI, client_id: CLIENT_ID, code_verifier: verifier });
  if (t.status !== 200 || t.body.token_type !== 'DPoP') throw new Error(`token ${t.status} ${JSON.stringify(t.body)}`);
  c.accessToken = t.body.access_token; c.refreshToken = t.body.refresh_token; c.did = t.body.sub;
}

export async function refresh(c: Client): Promise<void> {
  const t = await asPost(c, '/oauth/token', { grant_type: 'refresh_token', refresh_token: c.refreshToken!, client_id: CLIENT_ID });
  if (t.status !== 200) throw new Error(`refresh ${t.status} ${JSON.stringify(t.body)}`);
  c.accessToken = t.body.access_token; c.refreshToken = t.body.refresh_token;
}

export async function xrpc(c: Client, method: string, body?: unknown, opts: { raw?: Uint8Array; contentType?: string; query?: Record<string, string> } = {}) {
  const url = `${c.origin}/xrpc/${method}`;
  const isPost = body !== undefined || opts.raw !== undefined;
  const ath = b64url.encode(sha256(enc.encode(c.accessToken!)));
  const r = await c.fetch(opts.query ? `${url}?${new URLSearchParams(opts.query)}` : url, { method: isPost ? 'POST' : 'GET', headers: {
    authorization: `DPoP ${c.accessToken}`, dpop: await dpopProof(c, isPost ? 'POST' : 'GET', url, { ath }),
    ...(isPost ? { 'content-type': opts.contentType ?? 'application/json' } : {}),
  }, body: opts.raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  return { status: r.status, body: await r.json() };
}

export async function get(c: Client, method: string, q: Record<string, string>) {
  const r = await c.fetch(`${c.origin}/xrpc/${method}?${new URLSearchParams(q)}`);
  return r.headers.get('content-type')?.includes('car') ? { status: r.status, car: new Uint8Array(await r.arrayBuffer()) } : { status: r.status, body: await r.json() };
}

/** Readback: the repo CAR's commit verifies under the #atproto key in the account's DID document. */
export async function verifyRepo(c: Client, did: string): Promise<{ commit: string; rev: string; blocks: number; records: number }> {
  const doc = await (await c.fetch(did.startsWith('did:web:') ? `https://${did.slice(8)}/.well-known/did.json` : `${c.origin}/.well-known/did.json`)).json();
  const vm = (doc.verificationMethod ?? []).find((v) => v.id === `${did}#atproto` || v.id === '#atproto');
  const pub = vm ? multikeyToP256(vm.publicKeyMultibase) : null;
  if (!pub) throw new Error('DID document has no P-256 #atproto key');
  const r = await get(c, 'com.atproto.sync.getRepo', { did });
  if (r.status !== 200 || !('car' in r)) throw new Error(`getRepo ${r.status}`);
  const car = parseCar(r.car, { maxBlocks: 10_000 });
  for (const b of car.blocks) if (!verifyBlock(b.cid, b.bytes)) throw new Error(`block does not match CID ${b.cid}`);
  const root = car.roots[0];
  const commit = decodeDagCbor(car.blocks.find((b) => b.cid === root)!.bytes).value as Map<string, unknown>;
  const sig = commit.get('sig') as Uint8Array;
  const unsigned = new Map([...commit].filter(([k]) => k !== 'sig'));
  if (!verifyP256(pub, encodeDagCbor(unsigned), sig)) throw new Error('commit signature does not verify');
  return { commit: root, rev: String(commit.get('rev')), blocks: car.blocks.length, records: car.blocks.length };
}

type Step = { step: string; ok: boolean; detail?: unknown };

export async function runE2e(origin: string, handle: string, fetchImpl: typeof fetch = fetch, log: (m: string) => void = console.error): Promise<{ ok: boolean; steps: Step[] }> {
  const steps: Step[] = [];
  const check = (step: string, ok: boolean, detail?: unknown) => { steps.push({ step, ok, ...(detail === undefined ? {} : { detail }) }); if (!ok) throw new Error(`${step} failed: ${JSON.stringify(detail)}`); };
  try {
    const c = await newClient(origin, fetchImpl);
    const blocked = await xrpc({ ...c, accessToken: 'x'.repeat(43) }, 'com.atproto.repo.createRecord', { repo: handle, collection: 'app.bsky.feed.post', record: {} });
    check('write-without-valid-token-refused', blocked.status === 401, blocked.status);
    await signIn(c, handle, log);
    check('oauth-signin', !!c.did, { did: c.did });
    const did = c.did!;
    const sess = await xrpc(c, 'com.atproto.server.getSession');
    check('getSession', sess.status === 200 && sess.body.did === did, sess.body);
    const now = new Date().toISOString();
    const post = await xrpc(c, 'com.atproto.repo.createRecord', { repo: did, collection: 'app.bsky.feed.post', record: { $type: 'app.bsky.feed.post', text: `yataverse PDS e2e ${now}`, createdAt: now } });
    check('createRecord', post.status === 200 && post.body.uri?.startsWith(`at://${did}/app.bsky.feed.post/`), post.body);
    const rkey = post.body.uri.split('/').pop();
    const read = await get(c, 'com.atproto.repo.getRecord', { repo: did, collection: 'app.bsky.feed.post', rkey });
    check('getRecord-after-create', read.status === 200 && read.body.cid === post.body.cid && read.body.value.text.startsWith('yataverse PDS e2e'), read.body);
    const block = await fetchImpl(`https://yataverse.com/ipfs/${post.body.cid}?format=raw`);
    check('record-block-on-bytes-plane', block.ok && verifyBlock(post.body.cid, new Uint8Array(await block.arrayBuffer())), block.status);
    const prof = await xrpc(c, 'com.atproto.repo.putRecord', { repo: did, collection: 'app.bsky.actor.profile', rkey: 'self', record: { $type: 'app.bsky.actor.profile', displayName: 'Yataverse e2e' } });
    check('putRecord', prof.status === 200 && prof.body.uri === `at://${did}/app.bsky.actor.profile/self`, prof.body);
    const blob = await xrpc(c, 'com.atproto.repo.uploadBlob', undefined, { raw: enc.encode(`e2e blob ${now}`), contentType: 'text/plain' });
    check('uploadBlob', blob.status === 200 && blob.body.blob?.ref?.$link?.startsWith('bafkrei'), blob.body);
    // An outside app stores its own file with the token of the signed-in account (AWAI-3370).
    const sa = await xrpc(c, 'com.atproto.server.getServiceAuth', undefined, { query: { aud: 'did:web:yataverse.com', lxm: 'com.yataverse.importCar' } });
    check('getServiceAuth', sa.status === 200 && sa.body.token?.split('.').length === 3, sa.status);
    const file = enc.encode(`e2e service auth ${now}`), cid = rawCid(file);
    const put = await fetchImpl('https://yataverse.com/ipfs/', { method: 'POST', headers: { 'content-type': 'application/vnd.ipld.car', authorization: `Bearer ${sa.body.token}` }, body: encodeCarV1([cid], [{ cid, bytes: file }]) });
    check('service-auth-import', put.status === 201 || put.status === 200, put.status);
    const other = await xrpc(c, 'com.atproto.server.getServiceAuth', undefined, { query: { aud: 'did:web:yataverse.com', lxm: 'com.atproto.repo.createRecord' } });
    check('getServiceAuth-refuses-other-methods', other.status === 400, other.status);
    const like = { $type: 'app.bsky.feed.like', subject: { uri: post.body.uri, cid: post.body.cid }, createdAt: now };
    const aw = await xrpc(c, 'com.atproto.repo.applyWrites', { repo: did, writes: [
      { $type: 'com.atproto.repo.applyWrites#create', collection: 'app.bsky.feed.like', value: like },
      { $type: 'com.atproto.repo.applyWrites#create', collection: 'app.bsky.feed.repost', value: { ...like, $type: 'app.bsky.feed.repost' } },
    ] });
    check('applyWrites', aw.status === 200 && aw.body.results?.length === 2, aw.body);
    const likes = await get(c, 'com.atproto.repo.listRecords', { repo: did, collection: 'app.bsky.feed.like' });
    check('listRecords-after-applyWrites', likes.status === 200 && likes.body.records.some((r) => r.uri === aw.body.results[0].uri), likes.body);
    const likeRkey = aw.body.results[0].uri.split('/').pop();
    const del = await xrpc(c, 'com.atproto.repo.deleteRecord', { repo: did, collection: 'app.bsky.feed.like', rkey: likeRkey });
    check('deleteRecord', del.status === 200 && !!del.body.commit?.cid, del.body);
    const gone = await get(c, 'com.atproto.repo.getRecord', { repo: did, collection: 'app.bsky.feed.like', rkey: likeRkey });
    check('getRecord-after-delete', gone.status === 400 && gone.body.error === 'RecordNotFound', gone.body);
    const latest = await get(c, 'com.atproto.sync.getLatestCommit', { did });
    check('getLatestCommit', latest.status === 200 && latest.body.cid === del.body.commit.cid, latest.body);
    const v = await verifyRepo(c, did);
    check('getRepo-signature-verifies', v.commit === del.body.commit.cid, v);
    await refresh(c);
    const after = await xrpc(c, 'com.atproto.server.getSession');
    check('refresh-token-rotation', after.status === 200, after.status);
    return { ok: true, steps };
  } catch (e) {
    if (!steps.length || steps[steps.length - 1].ok) steps.push({ step: 'error', ok: false, detail: String((e as Error).message ?? e) });
    return { ok: false, steps };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [origin, ...rest] = process.argv.slice(2);
  const opt = (n: string) => { const i = rest.indexOf(n); return i >= 0 ? rest[i + 1] : undefined; };
  if (!origin || new URL(origin).hostname === 'pds.yataverse.com') { console.error('usage: node scripts/pds-e2e.mts <staging origin> [--handle h] [--out file] (never production)'); process.exit(2); }
  const res = await runE2e(origin, opt('--handle') ?? new URL(origin).hostname);
  const out = { origin, at: new Date().toISOString(), ...res };
  if (opt('--out')) writeFileSync(opt('--out')!, JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
  process.exit(res.ok ? 0 : 1);
}
