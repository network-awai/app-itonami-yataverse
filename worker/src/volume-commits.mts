// The commit chain of one Awai volume (AWAI-4133, docs/volume-commits.md).
//
//   POST /awai-drive/v1/volumes/<volume>/commits          add the commit after `baseEpoch`
//   GET  /awai-drive/v1/volumes/<volume>/commits/head     the newest commit
//   GET  /awai-drive/v1/volumes/<volume>/commits/<epoch>  one commit
//
// Every commit is one object that is never replaced: <B2_PREFIX>volume-commits/<volume>/<epoch>.
// Its epoch is its base plus one, and it names the digest of its base, so the epoch only grows and
// a client can check that a newer head descends from the one it remembers. B2 has no atomic create,
// so the right to write an epoch is taken from the reservation service first (reservation.mts).
// There is no Durable Object, KV, D1 or R2 here (ADR 0031 D1).
//
// The stored object also says how many bytes the volume holds with that commit (`used`), counted
// here from the manifest. The write that moves the head moves the count, so two writers cannot both
// pass the limit (AWAI-4205). A volume above its limit still gives out everything it holds.
//
// <volume> is the SHA-256 of the Ed25519 public key that signs the commits, so nothing has to be
// registered to know who may write. VOLUME_COMMIT_ALLOWLIST names the volumes that are served;
// empty, the default, serves none.
import { parseCid } from '../../src/cid.mts';
import type { Reservation } from './reservation.mts';
import { plansOf, planStore, MAX_EVENT } from './volume-plans.mts';
import { handleObject, missingPacks, readManifest, requestRefused } from './volume-objects.mts';
import { StoreError, ownsVolume, sha256Hex, verifyHex, type VolumeStore } from './volume-shared.mts';

export const VOLUME_COMMIT_PATH = /^\/awai-drive\/v1\/volumes\/([0-9a-f]{64})\/commits(?:\/(head|0|[1-9][0-9]{0,14}))?$/;
const MAX_BODY = 4096;
const HEX64 = /^[0-9a-f]{64}$/;
const FIELDS = ['base', 'baseEpoch', 'epoch', 'key', 'root', 'sig', 'v', 'volume'];
/** How long an epoch stays with a writer that went silent. */
export const COMMIT_TTL_SECONDS = 600;
/** A writer does not start its PUT later than this; four attempts of 30 s still end before the TTL. */
const START_WITHIN_MS = 120_000;
/** Commits read past the hint in one request. */
export const MAX_WALK = 64;

export type Commit = { v: 1; volume: string; epoch: number; baseEpoch: number; base: string | null; root: string; key: string; sig: string };
/** What is stored: the commit as it was sent, and what this Worker counted. */
type Stored = { commit: Commit; used: number };
type Deps = {
  now(): Date;
  readCapped(source: Request | Response, cap: number): Promise<Uint8Array | null>;
  admitWriteRequest(request: Request, env: unknown): Promise<[number, string, Record<string, string>] | null>;
  admitWriteBytes(request: Request, env: unknown, length: number): Promise<[number, string, Record<string, string>] | null>;
  /** null when no reservation service or signing key is configured. */
  reserve: ((ask: { key: string; holder: string; ttlSeconds: number }) => Promise<Reservation>) | null;
};

/** The bytes that are signed: every field but the signature, in a fixed order. */
export const commitText = (c: Omit<Commit, 'sig'>): string =>
  ['awai-volume-commit/v1', c.volume, c.epoch, c.baseEpoch, c.base ?? '-', c.root, c.key].join('\n');
/** What the next commit names as its base. The signature is not part of it. */
export const commitDigest = (c: Omit<Commit, 'sig'>): string => sha256Hex(commitText(c));

/** The commit, or null when it is not well-formed, not this volume's, or not signed by its key. */
export function parseCommit(bytes: Uint8Array, volume: string): Commit | null {
  let c: any;
  try { c = JSON.parse(Buffer.from(bytes).toString('utf8')); } catch { return null; }
  if (!c || typeof c !== 'object' || Array.isArray(c) || Object.keys(c).sort().join() !== FIELDS.join()) return null;
  if (c.v !== 1 || c.volume !== volume || !Number.isSafeInteger(c.epoch) || c.epoch < 1 || c.baseEpoch !== c.epoch - 1) return null;
  if (c.epoch === 1 ? c.base !== null : typeof c.base !== 'string' || !HEX64.test(c.base)) return null;
  if (typeof c.root !== 'string' || c.root.length > 128 || parseCid(c.root)?.version !== 1) return null;
  return typeof c.key === 'string' && ownsVolume(c.key, volume) && verifyHex(c.key, commitText(c), c.sig) ? c : null;
}

const json = (status: number, body: unknown, extra: Record<string, string> = {}) => new Response(JSON.stringify(body), { status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra } });

export function volumeServed(env: Record<string, unknown>, volume: string): boolean {
  return String(env.VOLUME_COMMIT_ALLOWLIST ?? '').split(',').map((s) => s.trim()).includes(volume);
}

export async function handleVolumeCommits(request: Request, volume: string, which: string | undefined, env: Record<string, unknown>, store: VolumeStore | null, deps: Deps): Promise<Response> {
  const allow = which === undefined ? 'POST' : 'GET';
  if (request.method !== allow) return json(405, { error: 'method-not-allowed' }, { allow });
  if (!volumeServed(env, volume)) return json(404, { error: 'volume-not-served' });
  if (!store) return json(503, { error: 'store-not-configured' });

  const read = async (epoch: number): Promise<Stored | null> => {
    const res = await store.getVolumeObject(`${volume}/${epoch}`);
    if (res.status === 404) return null;
    if (res.status !== 200) throw new StoreError(`commit-read-failed-${res.status}`);
    const bytes = await deps.readCapped(res, MAX_BODY);
    let used: unknown, c: Commit | null = null;
    try { const o = JSON.parse(Buffer.from(bytes ?? []).toString('utf8')); used = o.used; c = parseCommit(Buffer.from(JSON.stringify(o.commit)), volume); } catch { /* reported below */ }
    if (!c || c.epoch !== epoch || !Number.isSafeInteger(used)) throw new StoreError('stored-commit-unreadable');
    return { commit: c, used: used as number };
  };
  const moveHint = async (epoch: number) => { try { await store.putVolumeObject(`${volume}/hint`, Buffer.from(String(epoch))); } catch { /* the next reader walks further */ } };
  /** The newest commit. The hint only says where to start; it can be behind, never ahead. */
  const head = async (): Promise<Stored | null> => {
    const res = await store.getVolumeObject(`${volume}/hint`);
    if (res.status !== 200 && res.status !== 404) throw new StoreError(`commit-read-failed-${res.status}`);
    const hint = res.status === 200 ? Number(Buffer.from(await deps.readCapped(res, 32) ?? []).toString('utf8')) : 0;
    let at = Number.isSafeInteger(hint) && hint > 0 ? await read(hint) : null;
    if (!at && hint) throw new StoreError('hinted-commit-missing');
    for (let i = 0; i < MAX_WALK; i++) {
      const next = await read((at?.commit.epoch ?? 0) + 1);
      if (!next) return at;
      if (next.commit.base !== (at ? commitDigest(at.commit) : null)) throw new StoreError('stored-chain-broken');
      at = next;
    }
    // Far behind: leave the hint where this request got to, so the next one ends.
    await moveHint(at!.commit.epoch);
    throw new StoreError('commit-hint-behind', 503);
  };
  const answer = (s: Stored) => ({ commit: s.commit, digest: commitDigest(s.commit) });

  try {
    if (which === 'usage') {
      const at = await head(); const plans = plansOf(env);
      if (!plans) return json(503, { error: 'plans-not-configured' });
      return json(200, { epoch: at?.commit.epoch ?? 0, used: at?.used ?? 0, ...await planStore(volume, env, store, deps.readCapped).current(plans, deps.now()) });
    }
    if (which !== undefined) {
      const c = which === 'head' ? await head() : await read(Number(which));
      return c ? json(200, answer(c)) : json(404, { error: 'commit-not-found' });
    }
    const limited = await deps.admitWriteRequest(request, env);
    if (limited) return json(limited[0], { error: limited[1] }, limited[2]);
    const body = await deps.readCapped(request, MAX_BODY);
    if (!body) return json(413, { error: 'too-large' });
    const c = parseCommit(body, volume);
    if (!c) return json(400, { error: 'commit-not-accepted' });
    const digest = commitDigest(c);

    /** null when the epoch is free. The same commit again is a success; anything else is refused. */
    const settled = async (at: Stored | null): Promise<Response | null> => {
      const newest = at?.commit.epoch ?? 0;
      if (c.baseEpoch > newest) return json(409, { error: 'base-epoch-unknown', headEpoch: newest });
      const same = c.epoch === newest ? at : c.epoch < newest ? await read(c.epoch) : null;
      if (same && commitDigest(same.commit) === digest) return json(200, { ...answer(same), repeated: true });
      if (c.baseEpoch < newest) return json(409, { error: 'base-epoch-stale', headEpoch: newest, headDigest: commitDigest(at!.commit) });
      return c.base === (at ? commitDigest(at.commit) : null) ? null : json(409, { error: 'base-mismatch', headEpoch: newest });
    };
    const base = await head();
    const before = await settled(base);
    if (before) return before;
    const plans = plansOf(env);
    if (!plans) return json(503, { error: 'plans-not-configured' });
    const next = await readManifest(store, deps.readCapped, volume, c.root);
    if (!next) return json(409, { error: 'manifest-missing' });
    const missing = await missingPacks(store, volume, next, base && await readManifest(store, deps.readCapped, volume, base.commit.root));
    if (missing === 'too-many') return json(409, { error: 'too-many-new-packs' });
    if (missing.length) return json(409, { error: 'objects-missing', missing });
    // A volume above its limit may still become smaller.
    const { limit, plan } = await planStore(volume, env, store, deps.readCapped).current(plans, deps.now());
    if (next.used > limit && next.used > (base?.used ?? 0)) return json(409, { error: 'limit-reached', used: base?.used ?? 0, needed: next.used, limit, plan });
    if (!deps.reserve) return json(503, { error: 'reservation-not-configured' });
    const started = deps.now().getTime();
    const r = await deps.reserve({ key: sha256Hex(`awai-volume-commit/v1:${volume}:${c.epoch}`), holder: digest, ttlSeconds: COMMIT_TTL_SECONDS });
    if ('error' in r) return json(r.error[0], { error: r.error[1] });
    if ('held' in r) return json(409, { error: 'commit-in-progress' }, { 'retry-after': '5' });
    // Another writer may have finished between the first look and the reservation.
    const after = await settled(await head());
    if (after) return after;
    if (deps.now().getTime() - started > START_WITHIN_MS) return json(503, { error: 'commit-took-too-long' }, { 'retry-after': '5' });
    const put = await store.putVolumeObject(`${volume}/${c.epoch}`, Buffer.from(JSON.stringify({ commit: c, used: next.used })));
    if (put.status !== 200) return json(502, { error: `store-write-failed-${put.status}` });
    const back = await read(c.epoch);
    if (!back || commitDigest(back.commit) !== digest || back.used !== next.used) return json(502, { error: 'readback-mismatch' });
    await moveHint(c.epoch);
    return json(201, { ...answer(back), used: back.used, limit });
  } catch (e) {
    if (e instanceof StoreError) return json(e.status, { error: e.code }, e.status === 503 ? { 'retry-after': '1' } : {});
    throw e;
  }
}

/** The routes beside the chain: one object, the usage, one plan event. */
export async function handleVolumeParts(request: Request, volume: string, object: string | undefined, part: string | undefined, env: Record<string, unknown>, store: VolumeStore | null, deps: Deps): Promise<Response> {
  const allow = part === 'plans' ? ['POST'] : part === 'usage' ? ['GET'] : ['GET', 'PUT'];
  if (!allow.includes(request.method)) return json(405, { error: 'method-not-allowed' }, { allow: allow.join(', ') });
  if (!volumeServed(env, volume)) return json(404, { error: 'volume-not-served' });
  if (!store) return json(503, { error: 'store-not-configured' });
  try {
    if (part !== 'plans') {
      const no = requestRefused(request, volume, object ?? 'usage', deps.now());
      if (no) return json(401, { error: no });
      if (part === 'usage') return await handleVolumeCommits(request, volume, 'usage', env, store, deps);
      if (request.method === 'GET') return await handleObject(request, volume, object!, env, store, null, json, deps);
    }
    const plans = plansOf(env);
    if (!plans) return json(503, { error: 'plans-not-configured' });
    const events = planStore(volume, env, store, deps.readCapped);
    if (object) return await handleObject(request, volume, object, env, store, (await events.current(plans, deps.now())).limit, json, deps);
    const limited = await deps.admitWriteRequest(request, env);
    if (limited) return json(limited[0], { error: limited[1] }, limited[2]);
    const body = await deps.readCapped(request, MAX_EVENT);
    return body ? json(...await events.add(body, plans)) : json(413, { error: 'too-large' });
  } catch (e) {
    if (e instanceof StoreError) return json(e.status, { error: e.code }, e.status === 503 ? { 'retry-after': '1' } : {});
    throw e;
  }
}
