// Repository writes of the Aozora PDS: createRecord, putRecord, deleteRecord, applyWrites and
// uploadBlob (codex:aozora-pds-yataverse).
//
// A write is: read the current head from the relay, apply the operations to the full key list,
// rebuild the MST (mst.mts), sign the new commit through the relay with the account's Secure
// Enclave key and verify that signature here, import the new blocks (records, changed MST nodes,
// commit) into the bytes plane as one CAR (Backblaze B2; every block CID-checked there and read
// back), and only then move the head with compare and swap. The head never names a block that is
// not stored. A concurrent write loses the swap and is retried from the new head.
import { cidFromBytes, cidToBytes, normalizeCid, parseCid, rawCid, CODEC_DAG_CBOR } from '../../src/cid.mts';
import { encodeCarV1 } from '../../src/car.mts';
import { decodeDagCbor } from '../../src/dag-cbor.mts';
import { b64url, multikeyToP256, toLowS, verifyP256 } from './keys.mts';
import { buildMst, dagCborBlock, nextTid, signedCommitBlock, unsignedCommitBytes, type Block } from './mst.mts';
import { BlockStore, XrpcError, checkCollection, checkRkey, readCommit, walkMst, type BlockSource, type HostedRepo } from './repo.mts';
import type { Relay } from './oauth.mts';

export const IMPORT_CAR_LXM = 'com.yataverse.importCar';
export const BYTES_AUD = 'did:web:yataverse.com';

// ---- Lexicon JSON -> DAG-CBOR -----------------------------------------------------------------
export function lexToCbor(v: unknown, depth = 0): unknown {
  if (depth > 32) throw new XrpcError(400, 'InvalidRecord', 'record nests too deeply');
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return v;
  if (typeof v === 'number') {
    if (!Number.isSafeInteger(v)) throw new XrpcError(400, 'InvalidRecord', 'records may hold integers only, not floats');
    return v;
  }
  if (Array.isArray(v)) return v.map((x) => lexToCbor(x, depth + 1));
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o);
    if (keys.length === 1 && keys[0] === '$link') {
      const c = normalizeCid(o.$link);
      if (!c) throw new XrpcError(400, 'InvalidRecord', 'bad $link');
      return { cid: cidToBytes(c) };
    }
    if (keys.length === 1 && keys[0] === '$bytes') {
      const b = typeof o.$bytes === 'string' ? Uint8Array.from(atob(o.$bytes), (c) => c.charCodeAt(0)) : null;
      if (!b) throw new XrpcError(400, 'InvalidRecord', 'bad $bytes');
      return b;
    }
    const m = new Map<string, unknown>();
    for (const k of keys) if (o[k] !== undefined) m.set(k, lexToCbor(o[k], depth + 1));
    return m;
  }
  throw new XrpcError(400, 'InvalidRecord', 'unsupported value in record');
}

export type WriteOp =
  | { action: 'create'; collection: string; rkey?: string; value: unknown }
  | { action: 'update'; collection: string; rkey: string; value: unknown; swapRecord?: string | null }
  | { action: 'delete'; collection: string; rkey: string; swapRecord?: string | null };

export type WriteResult = { uri: string; cid?: string; action: WriteOp['action'] };

export type WriteContext = {
  relay: Relay;
  source: BlockSource;
  /** Store a CAR of new blocks rooted at `root` in the bytes plane; throws on failure. */
  importCar(car: Uint8Array, repo: HostedRepo): Promise<void>;
  maxRecords: number;
  maxFetches: number;
};

type State = { head: string | null; rev: string | null; entries: Map<string, string>; nodes: Set<string> };

async function loadState(ctx: WriteContext, repo: HostedRepo): Promise<State> {
  const live = await ctx.relay.getHead(repo.did);
  const head = live?.head ?? repo.head;
  const entries = new Map<string, string>();
  const nodes = new Set<string>();
  if (!head) return { head: null, rev: null, entries, nodes };
  const store = new BlockStore(ctx.source, ctx.maxFetches);
  await store.prefetch(head);
  const commit = await readCommit(store, { ...repo, head });
  const nodeList: string[] = [];
  for await (const { key, cid } of walkMst(store, commit.data, nodeList)) {
    entries.set(key, cid);
    if (entries.size > ctx.maxRecords) throw new XrpcError(413, 'RepoTooLarge', `this PDS writes repos of at most ${ctx.maxRecords} records`);
  }
  for (const n of nodeList) nodes.add(n);
  return { head, rev: commit.rev, entries, nodes };
}

function recordBlock(collection: string, value: unknown): Block {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new XrpcError(400, 'InvalidRecord', 'record must be an object');
  const t = (value as { $type?: unknown }).$type;
  if (t !== collection) throw new XrpcError(400, 'InvalidRecord', `record $type must be ${collection}`);
  return dagCborBlock(lexToCbor(value));
}

/** Apply ops as one commit. Returns the per-op results and the new commit. */
export async function commitWrites(ctx: WriteContext, repo: HostedRepo, ops: WriteOp[], swapCommit: string | null = null): Promise<{ results: WriteResult[]; commit: { cid: string; rev: string } }> {
  if (!repo.signingKey) throw new XrpcError(403, 'RepoNotWritable', 'this repository has no signing key here');
  if (!ops.length || ops.length > 200) throw new XrpcError(400, 'InvalidRequest', 'between 1 and 200 writes per commit');
  const pub = multikeyToP256(repo.signingKey)!;
  for (let attempt = 0; attempt < 3; attempt++) {
    const st = await loadState(ctx, repo);
    if (swapCommit && normalizeCid(swapCommit) !== st.head) throw new XrpcError(400, 'InvalidSwap', 'swapCommit does not match the current head');
    const entries = new Map(st.entries);
    const newRecords: Block[] = [];
    const results: WriteResult[] = [];
    const rkeyClock = st.rev;
    for (const op of ops) {
      const collection = checkCollection(op.collection);
      const rkey = op.action === 'create' && !op.rkey ? nextTid(rkeyClock) : checkRkey(op.rkey ?? null);
      const key = `${collection}/${rkey}`;
      const uri = `at://${repo.did}/${key}`;
      const existing = entries.get(key) ?? null;
      if (op.action !== 'create' && op.swapRecord !== undefined && (op.swapRecord === null ? existing !== null : normalizeCid(op.swapRecord) !== existing)) {
        throw new XrpcError(400, 'InvalidSwap', `swapRecord does not match ${uri}`);
      }
      if (op.action === 'delete') {
        if (!existing) throw new XrpcError(400, 'RecordNotFound', `Could not locate record: ${uri}`);
        entries.delete(key);
        results.push({ uri, action: 'delete' });
        continue;
      }
      if (op.action === 'create' && existing) throw new XrpcError(400, 'InvalidRequest', `record already exists: ${uri}`);
      const b = recordBlock(collection, op.value);
      newRecords.push(b);
      entries.set(key, b.cid);
      results.push({ uri, cid: b.cid, action: op.action });
    }
    if (entries.size > ctx.maxRecords) throw new XrpcError(413, 'RepoTooLarge', `this PDS writes repos of at most ${ctx.maxRecords} records`);
    const mst = buildMst([...entries].map(([key, cid]) => ({ key, cid })));
    const rev = nextTid(st.rev);
    const unsigned = { did: repo.did, rev, data: mst.root };
    const msg = unsignedCommitBytes(unsigned);
    let sig: Uint8Array | null;
    try { sig = b64url.decode(await ctx.relay.sign(repo.signingKey, 'commit', b64url.encode(msg))); }
    catch (e) { throw new XrpcError(503, 'SigningUnavailable', `commit signing failed: ${String((e as Error).message ?? e).slice(0, 120)}`); }
    if (!sig || !verifyP256(pub, msg, toLowS(sig))) throw new XrpcError(502, 'SigningFailed', 'commit signature does not verify under the account key');
    const commit = signedCommitBlock(unsigned, toLowS(sig));
    const blocks = new Map<string, Uint8Array>();
    for (const b of [commit, ...mst.blocks.filter((n) => !st.nodes.has(n.cid)), ...newRecords]) blocks.set(b.cid, b.bytes);
    await ctx.importCar(encodeCarV1([commit.cid], [...blocks].map(([cid, bytes]) => ({ cid, bytes }))), repo);
    const swapped = await ctx.relay.casHead(repo.did, st.head, { head: commit.cid, rev });
    if (swapped.ok) return { results, commit: { cid: commit.cid, rev } };
    if (swapCommit) throw new XrpcError(400, 'InvalidSwap', 'the head moved during this write');
  }
  throw new XrpcError(409, 'ConcurrentWrite', 'the repository changed during this write; retry');
}

// ---- XRPC bodies ------------------------------------------------------------------------------
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

export function opsFromCreate(b): WriteOp[] { return [{ action: 'create', collection: b?.collection, rkey: str(b?.rkey), value: b?.record }]; }
export function opsFromPut(b): WriteOp[] { return [{ action: 'update', collection: b?.collection, rkey: b?.rkey, value: b?.record, swapRecord: b?.swapRecord }]; }
export function opsFromDelete(b): WriteOp[] { return [{ action: 'delete', collection: b?.collection, rkey: b?.rkey, swapRecord: b?.swapRecord }]; }

export function opsFromApplyWrites(b): WriteOp[] {
  if (!Array.isArray(b?.writes)) throw new XrpcError(400, 'InvalidRequest', 'writes must be an array');
  return b.writes.map((w) => {
    const t = w?.$type;
    if (t === 'com.atproto.repo.applyWrites#create') return { action: 'create', collection: w.collection, rkey: str(w.rkey), value: w.value };
    if (t === 'com.atproto.repo.applyWrites#update') return { action: 'update', collection: w.collection, rkey: w.rkey, value: w.value };
    if (t === 'com.atproto.repo.applyWrites#delete') return { action: 'delete', collection: w.collection, rkey: w.rkey };
    throw new XrpcError(400, 'InvalidRequest', 'unknown write $type');
  });
}

/** uploadBlob: one raw block, imported as a single-block CAR. */
export async function uploadBlob(ctx: WriteContext, repo: HostedRepo, bytes: Uint8Array, mimeType: string, maxBytes: number) {
  if (!repo.signingKey) throw new XrpcError(403, 'RepoNotWritable', 'this repository has no signing key here');
  if (!bytes.length) throw new XrpcError(400, 'InvalidRequest', 'empty blob');
  if (bytes.length > maxBytes) throw new XrpcError(413, 'BlobTooLarge', `blobs are at most ${maxBytes} bytes`);
  if (!/^[a-z]+\/[A-Za-z0-9.+-]{1,100}$/.test(mimeType)) throw new XrpcError(400, 'InvalidRequest', 'content-type required');
  const cid = rawCid(bytes);
  await ctx.importCar(encodeCarV1([cid], [{ cid, bytes }]), repo);
  return { blob: { $type: 'blob', ref: { $link: cid }, mimeType, size: bytes.length } };
}

// ---- Bytes plane CAR import with a PDS-attested service-auth token ----------------------------
const tokenCache = new Map<string, { token: string; exp: number }>();
const TOKEN_LIFETIME_S = 240;

/** Checks a getServiceAuth query. Only CAR import on the bytes plane is attested; everything else is refused. */
export function serviceAuthGrant(q: URLSearchParams, nowS = Math.floor(Date.now() / 1000)): { exp?: number } {
  if (q.get('aud') !== BYTES_AUD || q.get('lxm') !== IMPORT_CAR_LXM) throw new XrpcError(400, 'InvalidRequest', `this PDS attests only aud=${BYTES_AUD} with lxm=${IMPORT_CAR_LXM}`);
  const raw = q.get('exp');
  if (raw === null) return {};
  const exp = /^\d{1,12}$/.test(raw) ? Number(raw) : 0;
  if (exp <= nowS || exp > nowS + TOKEN_LIFETIME_S) throw new XrpcError(400, 'BadExpiration', `exp must be within ${TOKEN_LIFETIME_S} seconds from now`);
  return { exp };
}

/**
 * ES256 JWT {iss: PDS service DID, sub: repo DID, aud: did:web:yataverse.com, lxm: importCar},
 * signed through the broker with `attesterKey`, the service account's key the bytes plane pins.
 */
export async function importCarToken(relay: Relay, serviceDid: string, repo: HostedRepo, attesterKey: string = repo.signingKey!, nowS = Math.floor(Date.now() / 1000), wantedExp?: number): Promise<string> {
  const k = `${serviceDid}|${repo.did}|${attesterKey}`;
  const hit = wantedExp === undefined ? tokenCache.get(k) : undefined;
  if (hit && hit.exp - 30 > nowS) return hit.token;
  const enc = (o: unknown) => b64url.encode(new TextEncoder().encode(JSON.stringify(o)));
  const exp = wantedExp ?? nowS + TOKEN_LIFETIME_S;
  const input = `${enc({ typ: 'JWT', alg: 'ES256' })}.${enc({ iss: serviceDid, sub: repo.did, aud: BYTES_AUD, lxm: IMPORT_CAR_LXM, iat: nowS, exp })}`;
  const msg = new TextEncoder().encode(input);
  const sig = b64url.decode(await relay.sign(attesterKey, 'service-auth', b64url.encode(msg)));
  if (!sig || !verifyP256(multikeyToP256(attesterKey)!, msg, toLowS(sig))) throw new XrpcError(502, 'SigningFailed', 'service-auth signature does not verify');
  const token = `${input}.${b64url.encode(toLowS(sig))}`;
  if (wantedExp === undefined) tokenCache.set(k, { token, exp });
  return token;
}

/** For tests and readback: the record bytes decoded from a block. */
export function decodeRecord(bytes: Uint8Array): unknown { return decodeDagCbor(bytes).value; }
export { cidFromBytes, parseCid, CODEC_DAG_CBOR };
