// The encrypted objects of one Awai volume and the bytes they take (AWAI-4117, AWAI-4205).
//
//   PUT|GET /awai-drive/v1/volumes/<volume>/objects/<sha256>   one object, named after its bytes
//   GET     /awai-drive/v1/volumes/<volume>/usage              bytes used, limit and plan
//
// Both need `Awai-Volume-Auth: <key>.<unix seconds>.<signature>` made with the volume's key.
// A commit's `root` names a manifest: {"v":1,"packs":[[<sha256>,<bytes>],...],"sealed":"..."}. The
// packs and `sealed` are ciphertext for this Worker. It learns how many packs a volume has and how
// large they are, never a file name, a file count or a key.
import { parseCid } from '../../src/cid.mts';
import { StoreError, ownsVolume, sha256Hex, verifyHex, type ReadCapped, type VolumeStore } from './volume-shared.mts';

export const VOLUME_OBJECT_PATH = /^\/awai-drive\/v1\/volumes\/([0-9a-f]{64})\/(?:objects\/([0-9a-f]{64})|(usage|plans))$/;
export const MAX_OBJECT = 12 * 1024 * 1024;
export const MAX_MANIFEST = 256 * 1024;
export const MAX_PACKS = 1024;
/** Packs that one commit may add; each costs one request to the store. */
export const MAX_NEW_PACKS = 24;
const AUTH_WINDOW_SECONDS = 300;

export const requestText = (method: string, volume: string, what: string, at: number | string) => ['awai-volume-request/v1', method, volume, what, at].join('\n');

/** null when the request is signed with the volume's key, recently. */
export function requestRefused(request: Request, volume: string, what: string, now: Date): string | null {
  const m = /^([0-9a-f]{64})\.([1-9][0-9]{0,11})\.([0-9a-f]{128})$/.exec(request.headers.get('awai-volume-auth') ?? '');
  if (!m || !ownsVolume(m[1], volume) || !verifyHex(m[1], requestText(request.method, volume, what, m[2]), m[3])) return 'volume-auth-required';
  return Math.abs(now.getTime() / 1000 - Number(m[2])) > AUTH_WINDOW_SECONDS ? 'volume-auth-expired' : null;
}

export type Manifest = { packs: Map<string, number>; used: number };
/** null when it is not well-formed. `used` counts every pack and the manifest itself. */
export function parseManifest(bytes: Uint8Array): Manifest | null {
  let m: any;
  try { m = JSON.parse(Buffer.from(bytes).toString('utf8')); } catch { return null; }
  if (!m || typeof m !== 'object' || Object.keys(m).sort().join() !== 'packs,sealed,v' || m.v !== 1 || typeof m.sealed !== 'string') return null;
  if (!Array.isArray(m.packs) || m.packs.length > MAX_PACKS) return null;
  const packs = new Map<string, number>(); let used = bytes.length;
  for (const p of m.packs) {
    if (!Array.isArray(p) || p.length !== 2 || typeof p[0] !== 'string' || !/^[0-9a-f]{64}$/.test(p[0]) || packs.has(p[0])) return null;
    if (!Number.isSafeInteger(p[1]) || p[1] < 1 || p[1] > MAX_OBJECT) return null;
    packs.set(p[0], p[1]); used += p[1];
  }
  return { packs, used };
}

const objectKey = (volume: string, id: string) => `${volume}/objects/${id}`;
export async function readObject(store: VolumeStore, readCapped: ReadCapped, volume: string, id: string, cap = MAX_OBJECT): Promise<Uint8Array | null> {
  const res = await store.getVolumeObject(objectKey(volume, id));
  if (res.status === 404) return null;
  if (res.status !== 200) throw new StoreError(`object-read-failed-${res.status}`);
  const bytes = await readCapped(res, cap);
  if (!bytes || sha256Hex(bytes) !== id) throw new StoreError('stored-object-does-not-hash-to-id');
  return bytes;
}
/** The manifest that a commit names, or null when it is missing or not one. */
export async function readManifest(store: VolumeStore, readCapped: ReadCapped, volume: string, root: string): Promise<Manifest | null> {
  const cid = parseCid(root);
  if (cid?.codec !== 0x55) return null;
  const bytes = await readObject(store, readCapped, volume, Buffer.from(cid.digest).toString('hex'), MAX_MANIFEST);
  return bytes && parseManifest(bytes);
}
/** The packs of `next` that are not stored with the size it states. Packs of `base` were checked before. */
export async function missingPacks(store: VolumeStore, volume: string, next: Manifest, base: Manifest | null): Promise<string[] | 'too-many'> {
  const fresh = [...next.packs].filter(([id, n]) => base?.packs.get(id) !== n);
  if (fresh.length > MAX_NEW_PACKS) return 'too-many';
  const missing: string[] = [];
  for (const [id, n] of fresh) {
    const res = await store.headVolumeObject(objectKey(volume, id));
    if (res.status !== 200 && res.status !== 404) throw new StoreError(`object-read-failed-${res.status}`);
    if (res.status === 404 || Number(res.headers.get('content-length')) !== n) missing.push(id);
  }
  return missing;
}

type Deps = { readCapped: ReadCapped; admitWriteRequest(r: Request, env: unknown): Promise<[number, string, Record<string, string>] | null>;
  admitWriteBytes(r: Request, env: unknown, n: number): Promise<[number, string, Record<string, string>] | null> };
/** PUT and GET of one object. The caller has checked who asks. `limit` is null for a GET. */
export async function handleObject(request: Request, volume: string, id: string, env: unknown, store: VolumeStore, limit: number | null, json: (status: number, body: unknown, extra?: Record<string, string>) => Response, deps: Deps): Promise<Response> {
  if (request.method === 'GET') {
    const bytes = await readObject(store, deps.readCapped, volume, id);
    return bytes ? new Response(bytes, { status: 200, headers: { 'content-type': 'application/octet-stream', 'content-length': String(bytes.length),
      'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } }) : json(404, { error: 'object-not-found' });
  }
  const limited = await deps.admitWriteRequest(request, env);
  if (limited) return json(limited[0], { error: limited[1] }, limited[2]);
  const bytes = await deps.readCapped(request, MAX_OBJECT);
  if (!bytes) return json(413, { error: 'too-large' });
  if (sha256Hex(bytes) !== id) return json(400, { error: 'object-does-not-hash-to-id' });
  // The commit decides about the whole volume; an object that can never fit is not stored at all.
  if (bytes.length > limit!) return json(409, { error: 'limit-reached', limit });
  const over = await deps.admitWriteBytes(request, env, bytes.length);
  if (over) return json(over[0], { error: over[1] }, over[2]);
  const put = await store.putVolumeObject(objectKey(volume, id), bytes);
  if (put.status !== 200) return json(502, { error: `store-write-failed-${put.status}` });
  const back = await readObject(store, deps.readCapped, volume, id);
  return back ? json(200, { sha256: id, bytes: bytes.length }) : json(502, { error: 'readback-mismatch' });
}
