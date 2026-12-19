// kiken-saito-latest/v1 (AWAI-4497): the mutable pointer to the newest kiken-saito-delta/v1.
//
//   GET|HEAD /ontology/v2/kiken-saito/latest   Public read of the pointer (no auth).
//   PUT      /ontology/v2/kiken-saito/latest   Authenticated publish (CACAO naming the delta CID,
//                                              or the gateway write token).
//
// The delta itself is an ordinary raw block at /ipfs/<deltaCid> (written by
// cloud-itonami/itonami scripts/compile-kiken-saito-delta-b2.mts). This pointer is what lets a
// client (Awai OS KikenSaitoDeltaStore) learn that CID.
//
// Storage: one JSON object on Backblaze B2 at <B2_PREFIX>kiken-saito-latest/v1.json, replaced with
// an ETag compare-and-swap (If-Match / If-None-Match: *) where the store supports it. Backblaze B2
// answers 501 to conditional PutObject, so there the write is check-then-write with a read-back
// (a lost race is a 409). No R2, no Durable Object.
//
// A publish is refused unless the delta block is already on B2, hashes to its CID, and its
// deltaId / deltaSha256 / baseSnapshotSha256 / targetSnapshotSha256 equal the pointer's. The RPZ
// policy and zone blocks must be on B2 too. publishedAt may not move backwards.
//
// Optional baseSnapshotCid: the raw block of the full kiken-saito-snapshot/v1 the delta starts
// from (cloud-itonami/itonami scripts/publish-kiken-saito-base-snapshot-b2.mts). A device with no
// snapshot yet bootstraps from it, then applies the delta. When present it must be on B2, be a
// commercial kiken-saito-snapshot/v1 and declare snapshotSha256 = baseSnapshotSha256.

import { isCacao, verifyCacao } from './cacao-auth.mts';

export const KIKEN_SAITO_LATEST_PATH = '/ontology/v2/kiken-saito/latest';
export const KIKEN_SAITO_LATEST_SCHEMA = 'kiken-saito-latest/v1';
export const KIKEN_SAITO_DELTA_SCHEMA = 'kiken-saito-delta/v1';
export const KIKEN_SAITO_SNAPSHOT_SCHEMA = 'kiken-saito-snapshot/v1';
export const KIKEN_SAITO_LATEST_OBJECT_KEY = 'kiken-saito-latest/v1.json';
/** CACAO resource a publisher signs: binds the authorization to one delta CID. */
export const kikenSaitoLatestResource = (deltaCid: string): string => `yataverse:kiken-saito:latest:${deltaCid}`;

const MAX_POINTER_BYTES = 4096;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const HEX_64 = /^[0-9a-f]{64}$/;
// CIDv1, raw codec (0x55), sha2-256, base32 lower: what encodeRawBlock emits ("bafkrei" + 52).
const RAW_CID = /^bafkrei[a-z2-7]{52}$/;
const DELTA_ID = /^[a-z0-9][a-z0-9-]{2,95}$/;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

const POINTER_KEYS = [
  'schemaVersion',
  'deltaId',
  'deltaCid',
  'deltaSha256',
  'baseSnapshotSha256',
  'targetSnapshotSha256',
  'rpzPolicyCid',
  'rpzZoneCid',
  'publishedAt',
  'storageBackend',
  'r2Used',
] as const;
/** Optional fields, in canonical order after POINTER_KEYS; absent ones are not encoded. */
const OPTIONAL_POINTER_KEYS = ['baseSnapshotCid'] as const;

export interface KikenSaitoLatestPointer {
  readonly schemaVersion: typeof KIKEN_SAITO_LATEST_SCHEMA;
  readonly deltaId: string;
  readonly deltaCid: string;
  readonly deltaSha256: string;
  readonly baseSnapshotSha256: string;
  readonly targetSnapshotSha256: string;
  readonly rpzPolicyCid: string;
  readonly rpzZoneCid: string;
  readonly publishedAt: string;
  readonly storageBackend: 'backblaze-b2';
  readonly r2Used: false;
  /** Raw block of the full base snapshot, for devices that have none yet. */
  readonly baseSnapshotCid?: string;
}

interface StoredBlockRead {
  bytes?: Uint8Array;
  absent?: boolean;
  error?: [number, string];
  source?: string;
}

export interface KikenSaitoLatestStore {
  getAyatoriObject(key: string): Promise<Response>;
  putAyatoriObject(
    key: string,
    bytes: Uint8Array,
    options?: { contentType?: string; ifNoneMatch?: string; ifMatch?: string },
  ): Promise<Response>;
}

export interface KikenSaitoLatestHelpers {
  readCapped(source: Request | Response, cap: number): Promise<Uint8Array | null>;
  admitWriteRequest(request: Request, env: Record<string, unknown>): Promise<[number, string, Record<string, string>?] | null>;
  writeAuthFailure(request: Request, env: Record<string, unknown>): Response | null;
  /** Reads a block from B2 and verifies it hashes to its CID (index.mts readBlock). */
  readStoredBlock(cid: string): Promise<StoredBlockRead>;
}

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'x-content-type-options': 'nosniff' };

function jsonRes(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...extra } });
}

function failRes(status: number, error: string, detail?: string, extra: Record<string, string> = {}): Response {
  return jsonRes(status, detail ? { ok: false, error, detail } : { ok: false, error }, { 'cache-control': 'no-store', ...extra });
}

async function drain(res: Response): Promise<void> {
  try {
    if (res.body) await res.body.cancel();
  } catch {
    // Already consumed.
  }
}

/**
 * Strict pointer validation: exactly the documented keys, every field in its shape.
 * -> the pointer, or a string naming the first problem.
 */
export function validateKikenSaitoLatestPointer(value: unknown): KikenSaitoLatestPointer | string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'pointer-not-object';
  const v = value as Record<string, unknown>;
  const keys = Object.keys(v);
  for (const k of keys) {
    if (!(POINTER_KEYS as readonly string[]).includes(k) && !(OPTIONAL_POINTER_KEYS as readonly string[]).includes(k)) {
      return `unknown-field-${k}`;
    }
  }
  for (const k of POINTER_KEYS) {
    if (!(k in v)) return `missing-${k}`;
  }
  if (v.schemaVersion !== KIKEN_SAITO_LATEST_SCHEMA) return 'invalid-schemaVersion';
  if (typeof v.deltaId !== 'string' || !DELTA_ID.test(v.deltaId)) return 'invalid-deltaId';
  for (const k of ['deltaCid', 'rpzPolicyCid', 'rpzZoneCid'] as const) {
    if (typeof v[k] !== 'string' || !RAW_CID.test(v[k] as string)) return `invalid-${k}`;
  }
  for (const k of ['deltaSha256', 'baseSnapshotSha256', 'targetSnapshotSha256'] as const) {
    if (typeof v[k] !== 'string' || !HEX_64.test(v[k] as string)) return `invalid-${k}`;
  }
  if (v.baseSnapshotSha256 === v.targetSnapshotSha256) return 'base-equals-target';
  if (typeof v.publishedAt !== 'string' || !ISO_INSTANT.test(v.publishedAt) || Number.isNaN(Date.parse(v.publishedAt))) {
    return 'invalid-publishedAt';
  }
  if (v.storageBackend !== 'backblaze-b2') return 'storageBackend-must-be-backblaze-b2';
  if (v.r2Used !== false) return 'r2Used-must-be-false';
  if ('baseSnapshotCid' in v) {
    if (typeof v.baseSnapshotCid !== 'string' || !RAW_CID.test(v.baseSnapshotCid)) return 'invalid-baseSnapshotCid';
    for (const k of ['deltaCid', 'rpzPolicyCid', 'rpzZoneCid'] as const) {
      if (v.baseSnapshotCid === v[k]) return `baseSnapshotCid-equals-${k}`;
    }
  }
  return v as unknown as KikenSaitoLatestPointer;
}

/** Canonical stored bytes: fixed key order, so equal pointers are byte-equal. */
export function encodeKikenSaitoLatestPointer(p: KikenSaitoLatestPointer): Uint8Array {
  const ordered: Record<string, unknown> = {};
  for (const k of POINTER_KEYS) ordered[k] = p[k];
  for (const k of OPTIONAL_POINTER_KEYS) if (p[k] !== undefined) ordered[k] = p[k];
  return new TextEncoder().encode(`${JSON.stringify(ordered)}\n`);
}

async function readCurrent(
  store: KikenSaitoLatestStore,
): Promise<{ pointer: KikenSaitoLatestPointer | null; etag: string | null; error?: [number, string] }> {
  const res = await store.getAyatoriObject(KIKEN_SAITO_LATEST_OBJECT_KEY);
  if (res.status === 404) {
    await drain(res);
    return { pointer: null, etag: null };
  }
  if (res.status !== 200) {
    await drain(res);
    return { pointer: null, etag: null, error: [502, `store-read-failed-${res.status}`] };
  }
  const etag = res.headers.get('etag');
  const raw = new Uint8Array(await res.arrayBuffer());
  if (raw.byteLength > MAX_POINTER_BYTES) return { pointer: null, etag, error: [502, 'stored-pointer-too-large'] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
  } catch {
    return { pointer: null, etag, error: [502, 'stored-pointer-not-json'] };
  }
  const pointer = validateKikenSaitoLatestPointer(parsed);
  if (typeof pointer === 'string') return { pointer: null, etag, error: [502, `stored-pointer-invalid:${pointer}`] };
  return { pointer, etag };
}

function pointerBody(p: KikenSaitoLatestPointer): Record<string, unknown> {
  return { ok: true, ...p };
}

async function handleGet(request: Request, store: KikenSaitoLatestStore): Promise<Response> {
  const current = await readCurrent(store);
  if (current.error) return failRes(current.error[0], current.error[1]);
  if (!current.pointer) return failRes(404, 'no-kiken-saito-delta-published');
  // Short shared cache: a new delta is visible within a minute; clients still verify everything.
  const headers = { 'cache-control': 'public, max-age=60' };
  if (request.method === 'HEAD') {
    return new Response(null, { status: 200, headers: { ...JSON_HEADERS, ...headers } });
  }
  return jsonRes(200, pointerBody(current.pointer), headers);
}

async function requireStoredBlock(
  helpers: KikenSaitoLatestHelpers,
  cid: string,
  label: string,
): Promise<{ bytes?: Uint8Array; response?: Response }> {
  const r = await helpers.readStoredBlock(cid);
  if (r.error) return { response: failRes(r.error[0], `${label}-${r.error[1]}`) };
  if (r.absent || !r.bytes) return { response: failRes(409, `${label}-block-not-on-b2`, cid) };
  // B2 only: a copy served by READ_FALLBACK_URL is not proof the block is on B2.
  if (r.source !== 'store') return { response: failRes(409, `${label}-block-not-on-b2`, cid) };
  return { bytes: r.bytes };
}

async function handlePut(
  request: Request,
  env: Record<string, unknown>,
  deps: Record<string, unknown>,
  store: KikenSaitoLatestStore,
  helpers: KikenSaitoLatestHelpers,
): Promise<Response> {
  const ct = (request.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  if (ct !== 'application/json') return failRes(415, 'content-type-must-be-json');
  const raw = await helpers.readCapped(request, MAX_POINTER_BYTES);
  if (!raw) return failRes(413, 'body-too-large');
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
  } catch {
    return failRes(400, 'body-not-json');
  }
  // Authentication needs the delta CID (the CACAO resource), so shape-check the CID field first;
  // nothing else in the body is looked at before authentication.
  const claimedCid = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>).deltaCid : undefined;
  if (typeof claimedCid !== 'string' || !RAW_CID.test(claimedCid)) return failRes(400, 'invalid-deltaCid');

  const authorization = request.headers.get('authorization');
  if (isCacao(authorization)) {
    const v = verifyCacao(authorization, kikenSaitoLatestResource(claimedCid), env, deps) as { error?: [number, string] };
    if (v.error) {
      return failRes(v.error[0], v.error[1], undefined, v.error[0] === 401 ? { 'www-authenticate': 'CACAO' } : {});
    }
  } else {
    const denied = helpers.writeAuthFailure(request, env);
    if (denied) return denied;
  }
  const limited = await helpers.admitWriteRequest(request, env);
  if (limited) return failRes(limited[0], limited[1], undefined, limited[2] ?? {});

  const pointer = validateKikenSaitoLatestPointer(parsed);
  if (typeof pointer === 'string') return failRes(400, 'invalid-pointer', pointer);

  const now = typeof deps.now === 'function' ? (deps.now as () => Date)().getTime() : Date.now();
  if (Date.parse(pointer.publishedAt) > now + MAX_FUTURE_SKEW_MS) return failRes(400, 'publishedAt-in-the-future');

  // The delta must already be on B2 and say exactly what the pointer says.
  const delta = await requireStoredBlock(helpers, pointer.deltaCid, 'delta');
  if (delta.response) return delta.response;
  let deltaJson: Record<string, unknown>;
  try {
    const d = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(delta.bytes));
    if (!d || typeof d !== 'object' || Array.isArray(d)) throw new Error('not-object');
    deltaJson = d as Record<string, unknown>;
  } catch {
    return failRes(422, 'delta-block-not-json');
  }
  if (deltaJson.schemaVersion !== KIKEN_SAITO_DELTA_SCHEMA) return failRes(422, 'delta-schema-mismatch');
  for (const k of ['deltaId', 'deltaSha256', 'baseSnapshotSha256', 'targetSnapshotSha256'] as const) {
    if (deltaJson[k] !== pointer[k]) return failRes(422, `delta-${k}-mismatch`);
  }
  for (const [cid, label] of [[pointer.rpzPolicyCid, 'rpz-policy'], [pointer.rpzZoneCid, 'rpz-zone']] as const) {
    const b = await requireStoredBlock(helpers, cid, label);
    if (b.response) return b.response;
  }
  if (pointer.baseSnapshotCid !== undefined) {
    // The bootstrap snapshot must be on B2 and be the commercial snapshot the delta starts from.
    // Devices recompute the canonical snapshotSha256 and run the FeedLicensePolicy themselves.
    const base = await requireStoredBlock(helpers, pointer.baseSnapshotCid, 'base-snapshot');
    if (base.response) return base.response;
    let snap: Record<string, unknown>;
    try {
      const d = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(base.bytes));
      if (!d || typeof d !== 'object' || Array.isArray(d)) throw new Error('not-object');
      snap = d as Record<string, unknown>;
    } catch {
      return failRes(422, 'base-snapshot-block-not-json');
    }
    if (snap.schemaVersion !== KIKEN_SAITO_SNAPSHOT_SCHEMA) return failRes(422, 'base-snapshot-schema-mismatch');
    if (snap.deploymentMode !== 'commercial') return failRes(422, 'base-snapshot-not-commercial');
    if (snap.snapshotSha256 !== pointer.baseSnapshotSha256) return failRes(422, 'base-snapshot-sha256-mismatch');
  }

  const current = await readCurrent(store);
  if (current.error) return failRes(current.error[0], current.error[1]);
  const bytes = encodeKikenSaitoLatestPointer(pointer);
  if (current.pointer) {
    const same = new TextDecoder().decode(encodeKikenSaitoLatestPointer(current.pointer)) === new TextDecoder().decode(bytes);
    if (same) return jsonRes(200, { ...pointerBody(pointer), unchanged: true }, { 'cache-control': 'no-store' });
    if (Date.parse(pointer.publishedAt) <= Date.parse(current.pointer.publishedAt)) {
      return failRes(409, 'stale-publishedAt', `current pointer was published at ${current.pointer.publishedAt}`);
    }
  }
  if (current.pointer && !current.etag) return failRes(502, 'store-etag-missing');
  let put = await store.putAyatoriObject(KIKEN_SAITO_LATEST_OBJECT_KEY, bytes, {
    contentType: 'application/json',
    ...(current.pointer ? { ifMatch: current.etag! } : { ifNoneMatch: '*' }),
  });
  await drain(put);
  let casBackend = 'b2-conditional-cas';
  if (put.status === 501) {
    // Backblaze B2's S3 API answers 501 to If-Match / If-None-Match on PutObject. Fall back to
    // check-then-write: re-read, require the same pointer this request validated against, write
    // unconditionally, and let the read-back below detect a concurrent writer.
    const recheck = await readCurrent(store);
    if (recheck.error) return failRes(recheck.error[0], recheck.error[1]);
    const before = current.pointer ? new TextDecoder().decode(encodeKikenSaitoLatestPointer(current.pointer)) : null;
    const now2 = recheck.pointer ? new TextDecoder().decode(encodeKikenSaitoLatestPointer(recheck.pointer)) : null;
    if (before !== now2) return failRes(409, 'pointer-cas-conflict', 'the pointer changed during this publish; retry');
    put = await store.putAyatoriObject(KIKEN_SAITO_LATEST_OBJECT_KEY, bytes, { contentType: 'application/json' });
    await drain(put);
    casBackend = 'b2-check-then-write';
  }
  if (put.status === 412) return failRes(409, 'pointer-cas-conflict', 'the pointer changed during this publish; retry');
  if (put.status < 200 || put.status >= 300) return failRes(502, `store-write-failed-${put.status}`);

  // Read back what B2 now holds; the publish succeeds only if it is this pointer.
  const after = await readCurrent(store);
  if (after.error) return failRes(502, 'pointer-readback-failed');
  if (!after.pointer
    || new TextDecoder().decode(encodeKikenSaitoLatestPointer(after.pointer)) !== new TextDecoder().decode(bytes)) {
    return failRes(409, 'pointer-cas-conflict', 'another publish replaced the pointer; retry');
  }
  return jsonRes(current.pointer ? 200 : 201, {
    ...pointerBody(pointer),
    previousDeltaCid: current.pointer?.deltaCid ?? null,
    headCasBackend: casBackend,
    b2BackedOnly: true,
  }, { 'cache-control': 'no-store' });
}

export function isKikenSaitoLatestRoute(pathname: string): boolean {
  return pathname === KIKEN_SAITO_LATEST_PATH;
}

export async function handleKikenSaitoLatest(
  request: Request,
  env: Record<string, unknown>,
  deps: Record<string, unknown>,
  store: KikenSaitoLatestStore | null,
  helpers: KikenSaitoLatestHelpers,
): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD' && request.method !== 'PUT') {
    return failRes(405, 'method-not-allowed', undefined, { allow: 'GET, HEAD, PUT' });
  }
  if (!store) return failRes(503, 'store-not-configured');
  return request.method === 'PUT'
    ? await handlePut(request, env, deps, store, helpers)
    : await handleGet(request, store);
}
