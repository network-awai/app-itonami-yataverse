// Read-only ATProto repositories from content-addressed blocks (IPLD dag-cbor).
//
// A hosted repository is pinned by its DID and its head commit CID (PDS_REPOS). Blocks come from
// the Yataverse bytes plane (Backblaze B2 behind yataverse.com): first the whole DAG as one CAR,
// and per block if the CAR is not available. Every block is checked against its CID before it is
// decoded, so the bytes plane cannot change a record without changing its CID.
//
// Repository format: https://atproto.com/specs/repository (commit v3, MST nodes {l, e: [{p, k, v, t}]}).
import { decodeDagCbor } from '../../src/dag-cbor.mts';
import { cidFromBytes, normalizeCid, parseCid, verifyBlock, CODEC_DAG_CBOR } from '../../src/cid.mts';
import { parseCar, encodeCarV1 } from '../../src/car.mts';
import { multikeyToP256 } from './keys.mts';

export class XrpcError extends Error {
  status: number; error: string;
  constructor(status: number, error: string, message: string) { super(message); this.status = status; this.error = error; }
}

/**
 * A hosted repository. `head` is the pinned commit (reads only, or the start of a writable repo);
 * `signingKey` is the account's P-256 Multikey whose private half is in the 21mbp Secure Enclave.
 * Writable repos have a signingKey; their current head is kept by the relay.
 */
export type HostedRepo = { did: string; handle: string; head: string | null; signingKey: string | null };

const DID_PATTERN = /^did:(?:plc:[a-z2-7]{24}|web:[a-z0-9.-]+(?::[A-Za-z0-9._%-]+)*)$/;
const HANDLE_PATTERN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** PDS_REPOS: a JSON array of {did, handle, head}. Anything malformed fails closed (no repos). */
export function hostedRepos(env): { repos: HostedRepo[]; invalid: boolean } {
  const raw = env?.PDS_REPOS;
  if (raw == null || raw === '') return { repos: [], invalid: false };
  let list;
  try { list = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return { repos: [], invalid: true }; }
  if (!Array.isArray(list)) return { repos: [], invalid: true };
  const repos: HostedRepo[] = [];
  for (const r of list) {
    const head = r?.head == null ? null : normalizeCid(r.head);
    const signingKey = r?.signingKey == null ? null : String(r.signingKey);
    if (!DID_PATTERN.test(String(r?.did)) || !HANDLE_PATTERN.test(String(r?.handle))
      || (r?.head != null && (!head || parseCid(head)?.codec !== CODEC_DAG_CBOR))
      || (signingKey !== null && !multikeyToP256(signingKey))
      || (head === null && signingKey === null)) {
      return { repos: [], invalid: true };
    }
    repos.push({ did: r.did, handle: r.handle, head, signingKey });
  }
  return { repos, invalid: false };
}

export function findRepo(repos: HostedRepo[], repo: string | null): HostedRepo {
  if (!repo) throw new XrpcError(400, 'InvalidRequest', 'repo is required');
  const want = repo.toLowerCase();
  const hit = repos.find((r) => r.did === repo || r.handle === want);
  if (!hit) throw new XrpcError(400, 'RepoNotFound', `Could not find repo: ${repo}`);
  return hit;
}

export type BlockSource = {
  /** Whole DAG under cid as CAR bytes, or null when the source cannot export it. */
  car(cid: string): Promise<Uint8Array | null>;
  /** One block's bytes, or null when absent. */
  block(cid: string): Promise<Uint8Array | null>;
};

/** Verified block reads for one request, with a bound on per-block fetches. */
export class BlockStore {
  private blocks = new Map<string, Uint8Array>();
  private fetches = 0;
  private source: BlockSource;
  private maxFetches: number;
  constructor(source: BlockSource, maxFetches: number) { this.source = source; this.maxFetches = maxFetches; }

  /** Prefetch the DAG under root as one CAR. Blocks that do not match their CID are dropped. */
  async prefetch(root: string): Promise<void> {
    let bytes: Uint8Array | null = null;
    try { bytes = await this.source.car(root); } catch { bytes = null; }
    if (!bytes) return;
    let car;
    try { car = parseCar(bytes, { maxBlocks: 100_000 }); } catch { return; }
    for (const { cid, bytes: b } of car.blocks) {
      const c = normalizeCid(cid);
      if (c && verifyBlock(c, b)) this.blocks.set(c, b);
    }
  }

  async get(cid: string): Promise<Uint8Array> {
    const have = this.blocks.get(cid);
    if (have) return have;
    if (++this.fetches > this.maxFetches) throw new XrpcError(502, 'UpstreamFailure', 'repository is larger than this PDS reads per request');
    let bytes: Uint8Array | null;
    try { bytes = await this.source.block(cid); } catch { throw new XrpcError(502, 'UpstreamFailure', 'block source unavailable'); }
    if (!bytes) throw new XrpcError(404, 'BlockNotFound', `block not found: ${cid}`);
    if (!verifyBlock(cid, bytes)) throw new XrpcError(502, 'UpstreamFailure', `block does not match its CID: ${cid}`);
    this.blocks.set(cid, bytes);
    return bytes;
  }

  async node(cid: string): Promise<Map<string, unknown>> {
    if (parseCid(cid)?.codec !== CODEC_DAG_CBOR) throw new XrpcError(502, 'UpstreamFailure', `not a dag-cbor block: ${cid}`);
    let v;
    try { v = decodeDagCbor(await this.get(cid)).value; } catch (e) { if (e instanceof XrpcError) throw e; throw new XrpcError(502, 'UpstreamFailure', `block is not valid dag-cbor: ${cid}`); }
    if (!(v instanceof Map)) throw new XrpcError(502, 'UpstreamFailure', `block is not a map: ${cid}`);
    return v;
  }
}

function linkCid(v: unknown): string | null {
  const b = (v as { cid?: unknown })?.cid;
  return b instanceof Uint8Array ? cidFromBytes(b) : null;
}

export type Commit = { cid: string; did: string; rev: string; data: string; version: number };

export async function readCommit(store: BlockStore, repo: HostedRepo): Promise<Commit> {
  if (!repo.head) throw new XrpcError(400, 'RepoNotFound', `Repo has no commits yet: ${repo.did}`);
  const c = await store.node(repo.head);
  const version = Number(c.get('version'));
  const data = linkCid(c.get('data'));
  const rev = c.get('rev');
  if (c.get('did') !== repo.did || (version !== 2 && version !== 3) || !data || typeof rev !== 'string') {
    throw new XrpcError(502, 'UpstreamFailure', 'head is not a commit of this repository');
  }
  return { cid: repo.head, did: repo.did, rev, data, version };
}

const utf8 = new TextDecoder('utf-8', { fatal: true });

/** Every (key, value CID) of the MST under root, in key order. MST node CIDs go to `nodes`. */
export async function* walkMst(store: BlockStore, root: string, nodes?: string[]): AsyncGenerator<{ key: string; cid: string }> {
  const node = await store.node(root);
  nodes?.push(root);
  const left = node.get('l');
  if (left != null) {
    const l = linkCid(left);
    if (!l) throw new XrpcError(502, 'UpstreamFailure', 'bad MST link');
    yield* walkMst(store, l, nodes);
  }
  const entries = node.get('e');
  if (!Array.isArray(entries)) throw new XrpcError(502, 'UpstreamFailure', 'bad MST node');
  let prev = new Uint8Array(0);
  for (const e of entries) {
    if (!(e instanceof Map)) throw new XrpcError(502, 'UpstreamFailure', 'bad MST entry');
    const p = Number(e.get('p')), k = e.get('k'), v = linkCid(e.get('v'));
    if (!Number.isInteger(p) || p < 0 || p > prev.length || !(k instanceof Uint8Array) || !v) throw new XrpcError(502, 'UpstreamFailure', 'bad MST entry');
    const key = new Uint8Array(p + k.length);
    key.set(prev.subarray(0, p)); key.set(k, p);
    prev = key;
    yield { key: utf8.decode(key), cid: v };
    const t = e.get('t');
    if (t != null) {
      const tc = linkCid(t);
      if (!tc) throw new XrpcError(502, 'UpstreamFailure', 'bad MST link');
      yield* walkMst(store, tc, nodes);
    }
  }
}

/** The ATProto JSON form of a decoded dag-cbor value. */
export function lexJson(v: unknown): unknown {
  if (typeof v === 'bigint') return Number(v);
  if (v instanceof Uint8Array) return { $bytes: Buffer.from(v).toString('base64').replace(/=+$/, '') };
  if (Array.isArray(v)) return v.map(lexJson);
  if (v instanceof Map) return Object.fromEntries([...v].map(([k, x]) => [k, lexJson(x)]));
  if (v && typeof v === 'object' && (v as { cid?: unknown }).cid instanceof Uint8Array) return { $link: linkCid(v) };
  return v;
}

const NSID = /^[a-zA-Z](?:[a-zA-Z0-9-]{0,62})(?:\.[a-zA-Z0-9-]{1,63}){2,}$/;
const RKEY = /^[A-Za-z0-9._:~-]{1,512}$/;

export function checkCollection(c: string | null): string {
  if (!c || !NSID.test(c)) throw new XrpcError(400, 'InvalidRequest', 'collection must be an NSID');
  return c;
}
export function checkRkey(r: string | null): string {
  if (!r || !RKEY.test(r) || r === '.' || r === '..') throw new XrpcError(400, 'InvalidRequest', 'invalid rkey');
  return r;
}

export async function collections(store: BlockStore, commit: Commit): Promise<string[]> {
  const out = new Set<string>();
  for await (const { key } of walkMst(store, commit.data)) out.add(key.slice(0, key.indexOf('/')));
  return [...out];
}

export async function getRecord(store: BlockStore, repo: HostedRepo, commit: Commit, collection: string, rkey: string, wantCid: string | null) {
  const target = `${collection}/${rkey}`;
  for await (const { key, cid } of walkMst(store, commit.data)) {
    if (key !== target) continue;
    if (wantCid && normalizeCid(wantCid) !== cid) break;
    const value = lexJson(await store.node(cid));
    return { uri: `at://${repo.did}/${target}`, cid, value };
  }
  throw new XrpcError(400, 'RecordNotFound', `Could not locate record: at://${repo.did}/${target}`);
}

export async function listRecords(store: BlockStore, repo: HostedRepo, commit: Commit, collection: string, opts: { limit: number; cursor: string | null; reverse: boolean }) {
  const prefix = `${collection}/`;
  const keys: { key: string; cid: string }[] = [];
  for await (const e of walkMst(store, commit.data)) if (e.key.startsWith(prefix)) keys.push(e);
  if (opts.reverse) keys.reverse();
  let start = 0;
  if (opts.cursor) {
    const ck = prefix + opts.cursor;
    start = keys.findIndex((k) => (opts.reverse ? k.key < ck : k.key > ck));
    if (start < 0) start = keys.length;
  }
  const page = keys.slice(start, start + opts.limit);
  const records = [];
  for (const { key, cid } of page) records.push({ uri: `at://${repo.did}/${key}`, cid, value: lexJson(await store.node(cid)) });
  const more = start + opts.limit < keys.length;
  return { records, ...(more && page.length ? { cursor: page[page.length - 1].key.slice(prefix.length) } : {}) };
}

/** CARv1 of commit, MST nodes and records (no blobs), rooted at the commit. */
export async function exportRepoCar(store: BlockStore, commit: Commit): Promise<Uint8Array> {
  const nodes: string[] = [];
  const records: string[] = [];
  for await (const { cid } of walkMst(store, commit.data, nodes)) records.push(cid);
  const order = [commit.cid, ...nodes, ...records];
  const seen = new Set<string>();
  const blocks = [];
  for (const cid of order) {
    if (seen.has(cid)) continue;
    seen.add(cid);
    blocks.push({ cid, bytes: await store.get(cid) });
  }
  return encodeCarV1([commit.cid], blocks);
}
