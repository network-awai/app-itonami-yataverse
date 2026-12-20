// Merkle Search Tree construction and repository commits (https://atproto.com/specs/repository).
//
// The tree is rebuilt from the full sorted key list on every commit. The MST is deterministic
// (its shape depends only on the keys), so the rebuilt root is the same as an incremental update
// would produce, and every node that did not change keeps its CID. Only nodes that are new are
// written. This costs O(records) per commit and is bounded by PDS_MAX_REPO_RECORDS.
import { encodeDagCbor } from '../../src/dag-cbor.mts';
import { cidFor, cidToBytes, CODEC_DAG_CBOR } from '../../src/cid.mts';
import { sha256 } from '@noble/hashes/sha2.js';

const enc = new TextEncoder();
const link = (cid: string) => ({ cid: cidToBytes(cid) });

export type Block = { cid: string; bytes: Uint8Array };

export function dagCborBlock(value: unknown): Block {
  const bytes = encodeDagCbor(value);
  return { cid: cidFor(bytes, CODEC_DAG_CBOR), bytes };
}

/** MST layer of a key: leading zero bits of SHA-256(key), counted in 2-bit chunks (fanout 4). */
export function keyLayer(key: string): number {
  const h = sha256(enc.encode(key));
  let n = 0;
  for (const b of h) {
    if (b < 64) n++;
    if (b < 16) n++;
    if (b < 4) n++;
    if (b === 0) n++; else break;
  }
  return n;
}

const KEY = /^[a-zA-Z0-9.-]+\/[A-Za-z0-9._:~-]{1,512}$/;

export function checkMstKey(key: string): void {
  if (!KEY.test(key) || key.length > 1024) throw new Error(`invalid MST key: ${key}`);
}

type Entry = { key: string; cid: string; layer: number };

/** Build the MST over entries (any order) and return its root CID and every node block. */
export function buildMst(entries: { key: string; cid: string }[]): { root: string; blocks: Block[] } {
  const sorted = entries.map((e) => { checkMstKey(e.key); return { ...e, layer: keyLayer(e.key) }; })
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  for (let i = 1; i < sorted.length; i++) if (sorted[i].key === sorted[i - 1].key) throw new Error(`duplicate MST key: ${sorted[i].key}`);
  const blocks: Block[] = [];
  const top = sorted.reduce((m, e) => Math.max(m, e.layer), 0);
  const root = buildNode(sorted, top, blocks);
  return { root, blocks };
}

function buildNode(entries: Entry[], layer: number, blocks: Block[]): string {
  let left: string | null = null;
  const out: { key: string; cid: string; tree: string | null }[] = [];
  let pending: Entry[] = [];
  const flush = () => {
    if (!pending.length) return;
    const sub = buildNode(pending, layer - 1, blocks);
    if (out.length === 0) left = sub; else out[out.length - 1].tree = sub;
    pending = [];
  };
  for (const e of entries) {
    if (e.layer === layer) { flush(); out.push({ key: e.key, cid: e.cid, tree: null }); }
    else pending.push(e);
  }
  flush();
  let prev = new Uint8Array(0);
  const e = out.map((x) => {
    const k = enc.encode(x.key);
    let p = 0;
    while (p < prev.length && p < k.length && prev[p] === k[p]) p++;
    prev = k;
    return new Map<string, unknown>([['k', k.subarray(p)], ['p', p], ['t', x.tree ? link(x.tree) : null], ['v', link(x.cid)]]);
  });
  const b = dagCborBlock(new Map<string, unknown>([['e', e], ['l', left ? link(left) : null]]));
  blocks.push(b);
  return b.cid;
}

// ---- TIDs (https://atproto.com/specs/tid) -----------------------------------------------------
const S32 = '234567abcdefghijklmnopqrstuvwxyz';
let lastMicros = 0;

export function tidFromMicros(micros: number, clockId: number): string {
  let n = (BigInt(micros) << 10n) | BigInt(clockId & 0x3ff);
  let s = '';
  for (let i = 0; i < 13; i++) { s = S32[Number(n & 31n)] + s; n >>= 5n; }
  return s;
}

/** A TID strictly greater than `after` (a previous rev), from the current clock. */
export function nextTid(after: string | null = null, nowMs = Date.now()): string {
  let micros = Math.max(nowMs * 1000, lastMicros + 1);
  if (after && /^[234567a-z]{13}$/.test(after)) {
    let n = 0n;
    for (const c of after) n = (n << 5n) | BigInt(S32.indexOf(c));
    micros = Math.max(micros, Number(n >> 10n) + 1);
  }
  lastMicros = micros;
  return tidFromMicros(micros, 0);
}

// ---- Commits ----------------------------------------------------------------------------------
export type UnsignedCommit = { did: string; rev: string; data: string };

/** DAG-CBOR bytes of the unsigned commit: what the repo key signs. */
export function unsignedCommitBytes(c: UnsignedCommit): Uint8Array {
  return encodeDagCbor(new Map<string, unknown>([['did', c.did], ['version', 3], ['data', link(c.data)], ['rev', c.rev], ['prev', null]]));
}

export function signedCommitBlock(c: UnsignedCommit, sig64: Uint8Array): Block {
  return dagCborBlock(new Map<string, unknown>([['did', c.did], ['version', 3], ['data', link(c.data)], ['rev', c.rev], ['prev', null], ['sig', sig64]]));
}
