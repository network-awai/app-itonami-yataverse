// Torrent peer synchronization for Yataverse.
//
// yataverse.com (the Cloudflare Worker in worker/src/index.mts) stays the pin
// service: it stores ciphertext blocks and serves them by CID, and it never
// speaks the torrent wire protocol. A resident peer on an owned host does the
// torrent work here:
//
//   magnet or .torrent file
//     -> bencode metainfo, infohash = SHA-1(canonical encode(info))
//     -> tracker announce (HTTP/UDP) and peer_exchange
//     -> piece download, SHA-1 piece verification, SHA256 file verification
//     -> selected plaintext files are split into chunks locally
//     -> each chunk is sealed as an AES-256-GCM dag-cbor envelope block
//     -> ciphertext chunks and the manifest root are replicated to LAN CAS
//        nodes with verified storage receipts (fleet-storage.mts)
//     -> manifest ciphertext CAR is pinned to yataverse.com
//
// Plaintext never leaves the peer host. The encryption key is loaded from the
// owner's Mac keychain (security(1)) or from an explicit environment variable
// for tests, and is never sent to yataverse.com or to LAN nodes. Only
// ciphertext blocks and a public manifest root CID are pinned.
//
// Magnet links use the v1 SHA-1 infohash. v2 (btmh) magnets are rejected
// rather than half-supported, because piece hashing and file layout differ.
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { CODEC_DAG_CBOR, base32Decode, cidFor, cidFromBytes, cidToBytes, parseCid, rawCid, verifyBlock } from './cid.mts';
import { encodeCarV1 } from './car.mts';
import { checkWritableBlock } from './block.mts';
import { encodeDagCbor, decodeDagCbor } from './dag-cbor.mts';
import { makeClient } from './client.mts';
import { loadConfig } from './config.mts';
import { makeAuthorizer } from './auth.mts';
import { loadKey } from './admin.mts';
import { fetchChecked, onlyPublicWeb } from './fetch-checked.mts';
import { signV4, regionFromEndpoint, sha256Hex } from './sigv4.mts';
import {
  NodeKeyCache,
  getBlockVerifiedFromNode,
  getBlockWithFailover,
  headBlockOnNode,
  probeFleet,
  putBlockVerifiedOnNode,
  resolveNodeToken,
  selectPlacementNodes,
  type FleetConfig,
  type StoredReceiptRecord,
} from './fleet-storage.mts';

export const TORRENT_PEER_SCHEMA = 'yataverse.torrent-peer-sync/v1';
export const MANIFEST_KIND = 'yataverse-torrent-peer-manifest';
export const ENCRYPTED_CHUNK_SCHEMA = 'yataverse.torrent-peer-sync/chunk/v1';
export const WRAPPED_CHUNK_SCHEMA = 'yataverse.torrent-peer-sync/chunk-wrapped/v1';
export const WRAPPED_CHUNK_ALG = 'X25519-HKDF-SHA256+A25519-KEK';
export const DEFAULT_PIECE_LENGTH = 256 * 1024;
export const DEFAULT_CHUNK_BYTES = 1024 * 1024;
export const MAX_TORRENT_BYTES = 16 * 1024 * 1024;
export const MAX_PIECES = 200_000;
const BLOCK = 16 * 1024;
const MAX_CONNECTIONS = 24;
const MAX_REQUESTS_PER_PEER = 5;
const DEFAULT_TIMEOUT_MS = 30_000;

const sha1 = (bytes: Uint8Array) => crypto.createHash('sha1').update(bytes).digest();
const sha256 = (bytes: Uint8Array) => crypto.createHash('sha256').update(bytes).digest();
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
const fromHex = (s: string) => new Uint8Array(Buffer.from(s, 'hex'));
const utf8 = new TextDecoder('utf-8', { fatal: true });
const enc = new TextEncoder();
const peerId = (() => {
  const head = Buffer.from('-YT0001-');
  return Buffer.concat([head, crypto.randomBytes(12)]);
})();

export class TorrentPeerError extends Error {
  code: string;
  constructor(code: string, detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'TorrentPeerError';
    this.code = code;
  }
}
const bad = (code: string, detail?: string): never => { throw new TorrentPeerError(code, detail); };
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

// ── Bencode ─────────────────────────────────────────────────────────────────

type BValue = bigint | Uint8Array | BValue[] | Map<string | Uint8Array, BValue>;

class BReader {
  pos = 0;
  readonly bytes: Uint8Array;
  constructor(bytes: Uint8Array) { this.bytes = bytes; }
  byte(): number {
    if (this.pos >= this.bytes.length) bad('bencode-truncated');
    return this.bytes[this.pos++]!;
  }
  peek(): number {
    if (this.pos >= this.bytes.length) bad('bencode-truncated');
    return this.bytes[this.pos]!;
  }
  take(n: number): Uint8Array {
    if (n < 0 || this.pos + n > this.bytes.length) bad('bencode-truncated');
    const out = this.bytes.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }
  value(depth = 0): BValue {
    if (depth > 64) bad('bencode-too-deep');
    const c = this.peek();
    if (c === 0x69) { // i
      this.pos++;
      const end = this.bytes.indexOf(0x65, this.pos);
      if (end < 0) bad('bencode-unterminated-int');
      const raw = this.bytes.subarray(this.pos, end);
      this.pos = end + 1;
      const s = new TextDecoder('ascii').decode(raw);
      if (!/^-?(0|[1-9][0-9]*)$/.test(s)) bad('bencode-invalid-int', s);
      return BigInt(s);
    }
    if (c === 0x6c) { // l
      this.pos++;
      const out: BValue[] = [];
      while (this.peek() !== 0x65) out.push(this.value(depth + 1));
      this.pos++;
      return out;
    }
    if (c === 0x64) { // d
      this.pos++;
      const out = new Map<string | Uint8Array, BValue>();
      let prev: Uint8Array | null = null;
      while (this.peek() !== 0x65) {
        const key = this.value(depth + 1);
        if (!(key instanceof Uint8Array)) bad('bencode-dict-key-not-string');
        if (prev) {
          let cmp = 0;
          for (let i = 0; i < Math.min(prev.length, key.length); i++) {
            if (prev[i] !== key[i]) { cmp = prev[i]! - key[i]!; break; }
          }
          if (cmp === 0) cmp = prev.length - key.length;
          if (cmp >= 0) bad('bencode-dict-keys-not-sorted');
        }
        prev = key;
        out.set(key, this.value(depth + 1));
      }
      this.pos++;
      return out;
    }
    if (c >= 0x30 && c <= 0x39) {
      let len = 0;
      let digits = 0;
      while (true) {
        const d = this.peek();
        if (d === 0x3a) { this.pos++; break; }
        if (d < 0x30 || d > 0x39) bad('bencode-invalid-length');
        len = len * 10 + (d - 0x30);
        digits++;
        this.pos++;
        if (digits > 1 && len > this.bytes.length) bad('bencode-length-overflow');
      }
      if (digits === 0) bad('bencode-invalid-length');
      return this.take(len);
    }
    return bad('bencode-invalid-token', String(c));
  }
}

export function decodeBencode(bytes: Uint8Array): BValue {
  const r = new BReader(bytes);
  const v = r.value();
  if (r.pos !== bytes.length) bad('bencode-trailing-bytes');
  return v;
}

export function encodeBencode(value: BValue): Uint8Array {
  const parts: Uint8Array[] = [];
  const push = (b: Uint8Array) => parts.push(b);
  const encV = (v: BValue): void => {
    if (typeof v === 'bigint') { push(enc.encode(`i${v}e`)); return; }
    if (v instanceof Uint8Array) { push(enc.encode(`${v.length}:`)); push(v); return; }
    if (Array.isArray(v)) { push(enc.encode('l')); for (const x of v) encV(x); push(enc.encode('e')); return; }
    const entries: [Uint8Array, BValue][] = [];
    for (const [k, val] of v.entries()) entries.push([typeof k === 'string' ? enc.encode(k) : k, val]);
    entries.sort((a, b) => {
      for (let i = 0; i < Math.min(a[0].length, b[0].length); i++) if (a[0][i] !== b[0][i]) return a[0][i]! - b[0][i]!;
      return a[0].length - b[0].length;
    });
    push(enc.encode('d'));
    for (const [k, val] of entries) { encV(k); encV(val); }
    push(enc.encode('e'));
  };
  encV(value);
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

const bget = (m: Map<string | Uint8Array, BValue>, key: string): BValue | undefined => {
  for (const [k, v] of m.entries()) {
    if (typeof k === 'string' && k === key) return v;
    if (k instanceof Uint8Array && new TextDecoder().decode(k) === key) return v;
  }
  return undefined;
};
const bstr = (v: BValue | undefined): Uint8Array => {
  if (!(v instanceof Uint8Array)) bad('torrent-invalid-field', 'expected string');
  return v;
};
const btext = (v: BValue | undefined): string => {
  try { return utf8.decode(bstr(v)); } catch { return bad('torrent-invalid-utf8'); }
};
const bint = (v: BValue | undefined): bigint => {
  if (typeof v !== 'bigint') bad('torrent-invalid-field', 'expected integer');
  return v;
};
const bnum = (v: BValue | undefined): number => {
  const n = bint(v);
  if (n < 0n || n > BigInt(Number.MAX_SAFE_INTEGER)) bad('torrent-integer-out-of-range');
  return Number(n);
};
const safePathPart = (s: string): string => {
  const clean = s.replace(/\0/g, '').split(/[\\/]+/).filter((p) => p && p !== '.' && p !== '..').join('/');
  if (!clean || clean.startsWith('/') || /^[a-zA-Z]:/.test(clean)) bad('torrent-unsafe-path', s);
  return clean;
};

// ── Metainfo ────────────────────────────────────────────────────────────────

export interface TorrentFile { path: string; length: number; md5sum?: string }
export interface TorrentMeta {
  infoHash: Uint8Array;
  infoHashHex: string;
  name: string;
  pieceLength: number;
  pieces: Uint8Array[];
  files: TorrentFile[];
  totalLength: number;
  trackers: string[];
  webSeeds: string[];
  magnet: string;
}

export function parseMagnet(input: string): { infoHash: Uint8Array; trackers: string[] } {
  const u = new URL(input);
  if (u.protocol !== 'magnet:') bad('magnet-invalid');
  const xt = u.searchParams.get('xt') ?? '';
  const m = /^urn:btih:([0-9a-fA-F]{40}|[A-Z2-7]{32})$/i.exec(xt);
  if (!m) bad('magnet-unsupported', 'only v1 btih SHA-1 magnets are supported');
  const v = m[1]!;
  const infoHash = /^[0-9a-fA-F]{40}$/.test(v) ? fromHex(v.toLowerCase()) : base32Decode(v.toLowerCase());
  if (infoHash.length !== 20) bad('magnet-invalid-infohash');
  return { infoHash, trackers: u.searchParams.getAll('tr') };
}

export function parseTorrent(bytes: Uint8Array): TorrentMeta {
  if (bytes.length > MAX_TORRENT_BYTES) bad('torrent-too-large', String(bytes.length));
  let root: BValue;
  try { root = decodeBencode(bytes); } catch (e) {
    if (e instanceof TorrentPeerError) throw e;
    bad('torrent-invalid-bencode', e instanceof Error ? e.message : String(e));
  }
  if (!(root instanceof Map)) bad('torrent-root-not-dict');
  const info = bget(root, 'info');
  if (!(info instanceof Map)) bad('torrent-missing-info');
  const infoHash = sha1(encodeBencode(info));
  const name = safePathPart(btext(bget(info, 'name')));
  const pieceLength = bnum(bget(info, 'piece length'));
  if (!Number.isInteger(pieceLength) || pieceLength < BLOCK || pieceLength > 16 * 1024 * 1024 || (pieceLength & (pieceLength - 1)) !== 0) {
    bad('torrent-invalid-piece-length', String(pieceLength));
  }
  const piecesRaw = bstr(bget(info, 'pieces'));
  if (piecesRaw.length % 20 !== 0) bad('torrent-invalid-pieces');
  const pieces: Uint8Array[] = [];
  for (let i = 0; i < piecesRaw.length; i += 20) {
    pieces.push(piecesRaw.subarray(i, i + 20));
    if (pieces.length > MAX_PIECES) bad('torrent-too-many-pieces');
  }
  const files: TorrentFile[] = [];
  const single = bget(info, 'length');
  if (single !== undefined) {
    const md5 = bget(info, 'md5sum');
    files.push({ path: name, length: bnum(single), ...(md5 !== undefined ? { md5sum: hex(bstr(md5)) } : {}) });
  } else {
    const list = bget(info, 'files');
    if (!Array.isArray(list) || !list.length) bad('torrent-missing-files');
    for (const entry of list) {
      if (!(entry instanceof Map)) bad('torrent-invalid-file-entry');
      const parts = bget(entry, 'path.utf-8') ?? bget(entry, 'path');
      if (!Array.isArray(parts) || !parts.length) bad('torrent-invalid-file-path');
      const rel = parts.map((p) => safePathPart(btext(p))).join('/');
      const md5 = bget(entry, 'md5sum');
      files.push({ path: `${name}/${rel}`, length: bnum(bget(entry, 'length')), ...(md5 !== undefined ? { md5sum: hex(bstr(md5)) } : {}) });
    }
  }
  const totalLength = files.reduce((n, f) => n + f.length, 0);
  const expectedPieces = totalLength === 0 ? 0 : Math.ceil(totalLength / pieceLength);
  if (pieces.length !== expectedPieces) bad('torrent-piece-count-mismatch', `${pieces.length} != ${expectedPieces}`);
  const trackers: string[] = [];
  const announce = bget(root, 'announce');
  if (announce !== undefined) trackers.push(btext(announce));
  const announceList = bget(root, 'announce-list');
  if (Array.isArray(announceList)) {
    for (const tier of announceList) {
      if (Array.isArray(tier)) for (const t of tier) trackers.push(btext(t));
      else trackers.push(btext(tier));
    }
  }
  const infoHashHex = hex(infoHash);
  const webSeeds: string[] = [];
  const urlList = bget(root, 'url-list');
  if (urlList instanceof Uint8Array) webSeeds.push(btext(urlList));
  else if (Array.isArray(urlList)) {
    for (const seed of urlList) webSeeds.push(btext(seed));
  }
  return {
    infoHash,
    infoHashHex,
    name,
    pieceLength,
    pieces,
    files,
    totalLength,
    trackers: [...new Set(trackers)].filter(Boolean),
    webSeeds: [...new Set(webSeeds.map((s) => s.trim()).filter(Boolean))],
    magnet: `magnet:?xt=urn:btih:${infoHashHex}${trackers.length ? `&tr=${encodeURIComponent(trackers[0]!)}` : ''}`,
  };
}

export function verifyPiece(meta: TorrentMeta, index: number, bytes: Uint8Array): boolean {
  const expected = index === meta.pieces.length - 1 && meta.totalLength % meta.pieceLength !== 0
    ? meta.totalLength % meta.pieceLength
    : meta.pieceLength;
  if (bytes.length !== expected) return false;
  return sameBytes(sha1(bytes), meta.pieces[index]!);
}

export function verifyFile(file: TorrentFile, bytes: Uint8Array): boolean {
  if (bytes.length !== file.length) return false;
  if (file.md5sum) return crypto.createHash('md5').update(bytes).digest('hex') === file.md5sum;
  return true;
}

// ── Trackers and peers ──────────────────────────────────────────────────────

export interface PeerEndpoint { host: string; port: number }

function peersFromCompact(raw: Uint8Array): PeerEndpoint[] {
  const out: PeerEndpoint[] = [];
  for (let i = 0; i + 6 <= raw.length; i += 6) {
    const host = `${raw[i]}.${raw[i + 1]}.${raw[i + 2]}.${raw[i + 3]}`;
    const port = (raw[i + 4]! << 8) | raw[i + 5]!;
    if (port) out.push({ host, port });
  }
  return out;
}

async function httpTrackerPeers(meta: TorrentMeta, timeoutMs: number): Promise<PeerEndpoint[]> {
  const out: PeerEndpoint[] = [];
  for (const tracker of meta.trackers.filter((t) => t.startsWith('http://') || t.startsWith('https://'))) {
    try {
      const u = new URL(tracker);
      // info_hash and peer_id are raw bytes. URLSearchParams would UTF-8-encode a
      // latin1 string and corrupt bytes >= 0x80, so percent-encode byte by byte.
      const pct = (b: Uint8Array) => [...b].map((x) => `%${x.toString(16).padStart(2, '0')}`).join('');
      const sep = u.search ? '&' : '?';
      const url = `${u.origin}${u.pathname}${u.search}${sep}info_hash=${pct(meta.infoHash)}&peer_id=${pct(peerId)}&port=6881&uploaded=0&downloaded=0&left=${meta.totalLength}&compact=1&event=started&numwant=50`;
      const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' });
      if (!res.ok) continue;
      const body = new Uint8Array(await res.arrayBuffer());
      const data = decodeBencode(body);
      if (!(data instanceof Map)) continue;
      const failure = bget(data, 'failure reason');
      if (failure !== undefined) continue;
      const peers = bget(data, 'peers');
      if (peers instanceof Uint8Array) out.push(...peersFromCompact(peers));
      else if (Array.isArray(peers)) {
        for (const p of peers) {
          if (!(p instanceof Map)) continue;
          const ip = bget(p, 'ip');
          const port = bget(p, 'port');
          if (ip instanceof Uint8Array && typeof port === 'bigint') out.push({ host: utf8.decode(ip), port: Number(port) });
        }
      }
    } catch { /* try the next tracker */ }
  }
  return out;
}

function udpReadPacket(buf: Uint8Array, off: number, n: number): Uint8Array {
  if (off + n > buf.length) bad('tracker-udp-truncated');
  return buf.subarray(off, off + n);
}

async function udpTrackerPeers(meta: TorrentMeta, timeoutMs: number): Promise<PeerEndpoint[]> {
  const out: PeerEndpoint[] = [];
  for (const tracker of meta.trackers.filter((t) => t.startsWith('udp://'))) {
    let u: URL;
    try { u = new URL(tracker); } catch { continue; }
    const host = u.hostname;
    const port = Number(u.port || 80);
    const socket = net.createSocket({ type: 'udp4' });
    try {
      const connectId = 0x41727101980n;
      const tid = crypto.randomInt(0, 0xffffffff);
      const send = (buf: Uint8Array) => new Promise<void>((resolve, reject) => {
        socket.send(buf, port, host, (e) => (e ? reject(e) : resolve()));
      });
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('udp connect timeout')), timeoutMs);
        socket.once('error', (e) => { clearTimeout(timer); reject(e); });
        socket.once('message', () => { clearTimeout(timer); resolve(); });
        socket.connect(port, host);
      }).catch(() => {});
      const conn = Buffer.alloc(16);
      conn.writeBigUInt64BE(connectId, 0);
      conn.writeUInt32BE(0, 8);
      conn.writeUInt32BE(tid, 12);
      await send(conn);
      const first = await new Promise<Uint8Array>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('udp tracker timeout')), timeoutMs);
        socket.once('message', (msg) => { clearTimeout(timer); resolve(new Uint8Array(msg)); });
        socket.once('error', (e) => { clearTimeout(timer); reject(e); });
      });
      if (first.length < 20 || first.readUInt32BE(4) !== tid || first.readUInt32BE(0) !== 0) continue;
      const connId = first.subarray(8, 16);
      const tid2 = crypto.randomInt(0, 0xffffffff);
      const announce = Buffer.alloc(98);
      announce.set(connId, 0);
      announce.writeUInt32BE(1, 8);
      announce.writeUInt32BE(tid2, 12);
      announce.set(meta.infoHash, 16);
      announce.set(peerId, 36);
      announce.writeBigUInt64BE(0n, 56); // downloaded
      announce.writeBigUInt64BE(BigInt(meta.totalLength), 64); // left
      announce.writeUInt32BE(2, 72); // event started
      announce.writeUInt32BE(0, 76); // ip
      announce.writeUInt32BE(crypto.randomInt(0, 0xffffffff), 80);
      announce.writeUInt32BE(6881, 84);
      await send(announce);
      const second = await new Promise<Uint8Array>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('udp announce timeout')), timeoutMs);
        socket.once('message', (msg) => { clearTimeout(timer); resolve(new Uint8Array(msg)); });
        socket.once('error', (e) => { clearTimeout(timer); reject(e); });
      });
      if (second.length < 20 || second.readUInt32BE(4) !== tid2) continue;
      const action = second.readUInt32BE(0);
      if (action === 3) continue;
      if (action !== 1) continue;
      out.push(...peersFromCompact(second.subarray(20)));
    } catch { /* try the next tracker */ } finally {
      socket.destroy();
    }
  }
  return out;
}

export async function discoverPeers(meta: TorrentMeta, opts: { timeoutMs?: number; extraPeers?: PeerEndpoint[] } = {}): Promise<PeerEndpoint[]> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const found = [...(opts.extraPeers ?? [])];
  found.push(...await httpTrackerPeers(meta, timeoutMs));
  if (!found.length) found.push(...await udpTrackerPeers(meta, timeoutMs));
  const seen = new Set<string>();
  return found.filter((p) => {
    const k = `${p.host}:${p.port}`;
    if (seen.has(k) || !p.host || !p.port) return false;
    seen.add(k);
    return true;
  }).slice(0, 200);
}

// ── Peer wire protocol ──────────────────────────────────────────────────────

interface HandshakeResult { socket: net.Socket; rest: Uint8Array }

function connectPeer(peer: PeerEndpoint, meta: TorrentMeta, timeoutMs: number): Promise<HandshakeResult> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: peer.host, port: peer.port });
    const timer = setTimeout(() => { socket.destroy(); reject(new TorrentPeerError('peer-timeout')); }, timeoutMs);
    let buf = new Uint8Array(0);
    const onData = (chunk: Buffer) => {
      const next = new Uint8Array(buf.length + chunk.length);
      next.set(buf); next.set(chunk, buf.length); buf = next;
      if (buf.length >= 68) {
        clearTimeout(timer);
        socket.off('data', onData);
        const pstrLen = buf[0];
        const ok = pstrLen === 19 && new TextDecoder().decode(buf.subarray(1, 20)) === 'BitTorrent protocol'
          && sameBytes(buf.subarray(28, 48), meta.infoHash);
        if (!ok) { socket.destroy(); reject(new TorrentPeerError('peer-handshake-mismatch')); return; }
        socket.pause();
        resolve({ socket, rest: buf.subarray(68) });
      }
    };
    socket.once('error', (e) => { clearTimeout(timer); reject(e); });
    socket.once('connect', () => {
      const hs = Buffer.alloc(68);
      hs[0] = 19;
      hs.write('BitTorrent protocol', 1, 'ascii');
      hs.fill(0, 20, 28);
      hs.set(meta.infoHash, 28);
      hs.set(peerId, 48);
      socket.write(hs);
    });
    socket.on('data', onData);
  });
}

class PeerConnection {
  private buffer: Uint8Array;
  private waiters: ((v: Uint8Array | null) => void)[] = [];
  private closed = false;
  private bitfield: Uint8Array | null = null;
  private choked = true;
  private unchokeWaiters: Array<() => void> = [];
  private readonly socket: net.Socket;
  readonly peer: PeerEndpoint;
  private readonly outstanding = new Map<string, { index: number; begin: number; length: number; resolve: (v: Uint8Array) => void; reject: (e: Error) => void }>();
  constructor(socket: net.Socket, initial: Uint8Array, peer: PeerEndpoint) {
    this.socket = socket;
    this.peer = peer;
    this.buffer = initial;
    socket.on('data', (chunk: Buffer) => this.feed(chunk));
    socket.on('error', () => this.failAll(new TorrentPeerError('peer-socket-error')));
    socket.on('close', () => this.failAll(new TorrentPeerError('peer-closed')));
    socket.resume();
    this.drain();
    this.sendMessage(2, Buffer.alloc(0)); // interested
  }
  private feed(chunk: Uint8Array) {
    const next = new Uint8Array(this.buffer.length + chunk.length);
    next.set(this.buffer); next.set(chunk, this.buffer.length);
    this.buffer = next;
    this.drain();
  }
  private failAll(e: Error) {
    if (this.closed) return;
    this.closed = true;
    for (const [, req] of this.outstanding) req.reject(e);
    this.outstanding.clear();
    for (const w of this.waiters.splice(0)) w(null);
  }
  private drain() {
    while (this.buffer.length >= 4) {
      const len = (this.buffer[0]! << 24) | (this.buffer[1]! << 16) | (this.buffer[2]! << 8) | this.buffer[3]!;
      if (len === 0) { this.buffer = this.buffer.subarray(4); continue; }
      if (this.buffer.length < 4 + len) break;
      const msg = this.buffer.subarray(4, 4 + len);
      this.buffer = this.buffer.subarray(4 + len);
      this.handleMessage(msg);
    }
  }
  private handleMessage(msg: Uint8Array) {
    const id = msg[0]!;
    if (id === 5) { this.bitfield = msg.subarray(1); return; }
    if (id === 4) { // have
      if (!this.bitfield) this.bitfield = new Uint8Array(0);
      const idx = (msg[1]! << 24) | (msg[2]! << 16) | (msg[3]! << 8) | msg[4]!;
      const byte = Math.floor(idx / 8);
      if (byte >= this.bitfield.length) { const grown = new Uint8Array(byte + 1); grown.set(this.bitfield); this.bitfield = grown; }
      this.bitfield[byte] |= 0x80 >> (idx % 8);
      return;
    }
    if (id === 7) { // piece
      if (msg.length < 13) return;
      const index = (msg[1]! << 24) | (msg[2]! << 16) | (msg[3]! << 8) | msg[4]!;
      const begin = (msg[5]! << 24) | (msg[6]! << 16) | (msg[7]! << 8) | msg[8]!;
      const data = msg.subarray(9);
      const key = `${index}:${begin}:${data.length}`;
      const req = this.outstanding.get(key);
      if (req) { this.outstanding.delete(key); req.resolve(new Uint8Array(data)); }
      return;
    }
    if (id === 1) { this.choked = true; return; }
    if (id === 0) {
      this.choked = false;
      const waiters = this.unchokeWaiters.splice(0);
      for (const w of waiters) w();
      this.socket.resume();
      return;
    }
  }
  hasPiece(index: number): boolean {
    if (!this.bitfield) return false;
    const byte = Math.floor(index / 8);
    return byte < this.bitfield.length && (this.bitfield[byte]! & (0x80 >> (index % 8))) !== 0;
  }
  private sendMessage(id: number, payload: Uint8Array) {
    const len = 1 + payload.length;
    const out = Buffer.alloc(4 + len);
    out.writeUInt32BE(len, 0);
    out[4] = id;
    out.set(payload, 5);
    this.socket.write(out);
  }
  async request(index: number, begin: number, length: number, timeoutMs: number): Promise<Uint8Array> {
    if (this.choked) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new TorrentPeerError('peer-choked-timeout')), timeoutMs);
        this.unchokeWaiters.push(() => { clearTimeout(timer); resolve(); });
      });
    }
    const payload = Buffer.alloc(12);
    payload.writeUInt32BE(index, 0);
    payload.writeUInt32BE(begin, 4);
    payload.writeUInt32BE(length, 8);
    this.sendMessage(6, payload);
    const key = `${index}:${begin}:${length}`;
    return new Promise<Uint8Array>((resolve, reject) => {
      const timer = setTimeout(() => { this.outstanding.delete(key); reject(new TorrentPeerError('peer-request-timeout')); }, timeoutMs);
      this.outstanding.set(key, {
        index, begin, length,
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
    });
  }
  async waitBitfield(timeoutMs: number): Promise<void> {
    const started = Date.now();
    while (!this.bitfield && Date.now() - started < timeoutMs) await sleep(10);
    if (!this.closed) this.sendMessage(2, Buffer.alloc(0));
  }
  close() {
    this.closed = true;
    this.socket.destroy();
  }
}

export interface DownloadProgress { piecesDone: number; piecesTotal: number; bytesDone: number; bytesTotal: number }

/** Piece indexes overlapping the selected files, in torrent order. Empty selection means all pieces. */
export function neededPieceIndexes(meta: TorrentMeta, selectPaths?: string[]): number[] {
  if (!selectPaths?.length) return meta.pieces.map((_, i) => i);
  const wanted = new Set(selectPaths);
  const out = new Set<number>();
  let offset = 0;
  for (const file of meta.files) {
    if (wanted.has(file.path) && file.length > 0) {
      const first = Math.floor(offset / meta.pieceLength);
      const last = Math.floor((offset + file.length - 1) / meta.pieceLength);
      for (let i = first; i <= last; i++) out.add(i);
    }
    offset += file.length;
  }
  return [...out].sort((a, b) => a - b);
}

function webSeedUrl(base: string, meta: TorrentMeta, file: TorrentFile): string {
  const root = base.endsWith('/') ? base : `${base}/`;
  const rel = file.path;
  const encoded = rel.split('/').map((p) => encodeURIComponent(p)).join('/');
  return `${root}${encoded}`;
}

/** Fetch one piece range from a BEP19 web seed. The caller verifies the SHA-1 piece hash. */
export async function fetchWebSeedRange(
  meta: TorrentMeta,
  seeds: string[],
  file: TorrentFile,
  fileOffset: number,
  rangeStart: number,
  rangeLength: number,
  opts: { timeoutMs?: number; fetchFn?: typeof fetch } = {},
): Promise<Uint8Array> {
  const fetchFn = opts.fetchFn ?? fetch;
  let lastError: unknown = null;
  for (const seed of seeds) {
    try {
      const url = webSeedUrl(seed, meta, file);
      const res = await fetchChecked(url, {
        headers: { Range: `bytes=${rangeStart}-${rangeStart + rangeLength - 1}` },
        signal: AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      }, onlyPublicWeb, fetchFn);
      if (res.status !== 206 && res.status !== 200) throw new TorrentPeerError('webseed-http', `HTTP ${res.status}`);
      const body = new Uint8Array(await res.arrayBuffer());
      if (res.status === 200) {
        if (body.length !== file.length) throw new TorrentPeerError('webseed-length', `${body.length} != ${file.length}`);
        return body.subarray(rangeStart, rangeStart + rangeLength);
      }
      if (body.length !== rangeLength) throw new TorrentPeerError('webseed-short-range', `${body.length} != ${rangeLength}`);
      void fileOffset;
      return body;
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError instanceof Error ? lastError : new TorrentPeerError('webseed-unavailable');
}

export async function fetchPieceFromWebSeeds(
  meta: TorrentMeta,
  pieceIndex: number,
  opts: { timeoutMs?: number; fetchFn?: typeof fetch } = {},
): Promise<Uint8Array | null> {
  if (!meta.webSeeds.length) return null;
  const pieceStart = pieceIndex * meta.pieceLength;
  const pieceEnd = Math.min(pieceStart + meta.pieceLength, meta.totalLength);
  const size = pieceEnd - pieceStart;
  const piece = new Uint8Array(size);
  let filled = new Uint8Array(size).fill(0);
  let offset = 0;
  let global = pieceStart;
  for (const file of meta.files) {
    const fileStart = offset;
    const fileEnd = offset + file.length;
    const overlapStart = Math.max(pieceStart, fileStart);
    const overlapEnd = Math.min(pieceEnd, fileEnd);
    if (overlapEnd > overlapStart) {
      const data = await fetchWebSeedRange(meta, meta.webSeeds, file, fileStart, overlapStart - fileStart, overlapEnd - overlapStart, opts);
      piece.set(data, overlapStart - pieceStart);
      filled = filled; // presence is proven by the fetch above; zero-length overlaps skip
    }
    offset = fileEnd;
    void global;
  }
  if (!verifyPiece(meta, pieceIndex, piece)) return null;
  return piece;
}

async function downloadPiece(meta: TorrentMeta, index: number, conns: PeerConnection[], timeoutMs: number): Promise<Uint8Array> {
  const size = index === meta.pieces.length - 1 && meta.totalLength % meta.pieceLength !== 0
    ? meta.totalLength % meta.pieceLength
    : meta.pieceLength;
  const piece = new Uint8Array(size);
  let filled = 0;
  const candidates = conns.filter((c) => c.hasPiece(index));
  if (!candidates.length) bad('torrent-no-peer-has-piece', String(index));
  let cursor = 0;
  while (filled < size) {
    const conn = candidates[cursor++ % candidates.length]!;
    const length = Math.min(BLOCK, size - filled);
    const data = await conn.request(index, filled, length, timeoutMs);
    if (data.length !== length) bad('torrent-short-block', `${index}:${filled}`);
    piece.set(data, filled);
    filled += length;
  }
  if (!verifyPiece(meta, index, piece)) bad('torrent-piece-hash-mismatch', String(index));
  return piece;
}

export interface TorrentDownloader {
  download(meta: TorrentMeta, opts?: { timeoutMs?: number; extraPeers?: PeerEndpoint[]; selectPaths?: string[]; onProgress?: (p: DownloadProgress) => void }): Promise<{ files: Map<string, Uint8Array>; peersUsed: number }>;
}

export const wireTorrentDownloader: TorrentDownloader = {
  async download(meta, opts = {}) {
    const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const needed = neededPieceIndexes(meta, opts.selectPaths);
    const selected = opts.selectPaths?.length ? new Set(opts.selectPaths) : null;
    const wantedFiles = meta.files.filter((f) => !selected || selected.has(f.path));
    if (meta.webSeeds.length) {
      const files = new Map<string, Uint8Array>();
      const fileBufs = new Map<string, Uint8Array>();
      for (const f of wantedFiles) fileBufs.set(f.path, new Uint8Array(f.length));
      const offsets = new Map<string, number>();
      let acc = 0;
      for (const f of meta.files) { offsets.set(f.path, acc); acc += f.length; }
      let done = 0;
      for (const index of needed) {
        const piece = await fetchPieceFromWebSeeds(meta, index, { timeoutMs });
        if (!piece) bad('torrent-webseed-piece-failed', String(index));
        const pieceStart = index * meta.pieceLength;
        const pieceEnd = Math.min(pieceStart + meta.pieceLength, meta.totalLength);
        for (const f of wantedFiles) {
          const fs0 = offsets.get(f.path)!;
          const fe0 = fs0 + f.length;
          const os = Math.max(pieceStart, fs0);
          const oe = Math.min(pieceEnd, fe0);
          if (oe > os) fileBufs.get(f.path)!.set(piece.subarray(os - pieceStart, oe - pieceStart), os - fs0);
        }
        done += piece.length;
        opts.onProgress?.({ piecesDone: needed.indexOf(index) + 1, piecesTotal: needed.length, bytesDone: done, bytesTotal: Math.min(meta.totalLength, needed.reduce((n, i) => n + (i === meta.pieces.length - 1 && meta.totalLength % meta.pieceLength !== 0 ? meta.totalLength % meta.pieceLength : meta.pieceLength), 0)) });
      }
      for (const f of wantedFiles) {
        const data = fileBufs.get(f.path)!;
        if (!verifyFile(f, data)) bad('torrent-file-verify-failed', f.path);
        files.set(f.path, data);
      }
      return { files, peersUsed: 0 };
    }
    const peers = await discoverPeers(meta, { timeoutMs, extraPeers: opts.extraPeers });
    if (!peers.length) bad('torrent-no-peers');
    const conns: PeerConnection[] = [];
    const files = new Map<string, Uint8Array>();
    const wantedIndex = new Map(wantedFiles.map((f) => [f.path, meta.files.indexOf(f)]));
    const fileBufs = meta.files.map((f) => (selected && !wantedIndex.has(f.path) ? new Uint8Array(0) : new Uint8Array(f.length)));
    const fileOffsets: number[] = [];
    let acc = 0;
    for (const f of meta.files) { fileOffsets.push(acc); acc += f.length; }
    try {
      for (const peer of peers) {
        if (conns.length >= MAX_CONNECTIONS) break;
        try {
          const hs = await connectPeer(peer, meta, timeoutMs);
          const conn = new PeerConnection(hs.socket, hs.rest, peer);
          await conn.waitBitfield(Math.min(timeoutMs, 5000));
          conns.push(conn);
        } catch { /* next peer */ }
      }
      if (!conns.length) bad('torrent-no-usable-peers');
      let bytesDone = 0;
      for (const i of needed) {
        const piece = await downloadPiece(meta, i, conns, timeoutMs);
        bytesDone += piece.length;
        let remaining = piece;
        let consumed = 0;
        let globalOffset = i * meta.pieceLength;
        while (remaining.length) {
          let fi = fileOffsets.findIndex((off, idx) => globalOffset >= off && globalOffset < off + meta.files[idx]!.length);
          if (fi < 0) { // zero-length file boundary
            fi = meta.files.findIndex((f, idx) => f.length === 0 && fileOffsets[idx] === globalOffset);
            if (fi < 0) break;
            globalOffset += 0;
            break;
          }
          if (selected && !wantedIndex.has(meta.files[fi]!.path)) {
            const within0 = globalOffset - fileOffsets[fi]!;
            const skip = Math.min(remaining.length, meta.files[fi]!.length - within0);
            remaining = remaining.subarray(skip);
            consumed += skip;
            globalOffset += skip;
            continue;
          }
          const within = globalOffset - fileOffsets[fi]!;
          const take = Math.min(remaining.length, meta.files[fi]!.length - within);
          fileBufs[fi]!.set(remaining.subarray(0, take), within);
          remaining = remaining.subarray(take);
          consumed += take;
          globalOffset += take;
        }
        opts.onProgress?.({ piecesDone: needed.indexOf(i) + 1, piecesTotal: needed.length, bytesDone, bytesTotal: meta.totalLength });
      }
      meta.files.forEach((f, i) => { if (selected && !wantedIndex.has(f.path)) return; if (!verifyFile(f, fileBufs[i]!)) bad('torrent-file-verify-failed', f.path); files.set(f.path, fileBufs[i]!); });
      return { files, peersUsed: conns.length };
    } finally {
      for (const c of conns) c.close();
    }
  },
};

// ── Encryption envelope ─────────────────────────────────────────────────────

export interface SealedChunk {
  blockCid: string;
  bytes: Uint8Array;
  chunkIndex: number;
  plainBytes: number;
  plainSha256: string;
}

function aadFor(infoHashHex: string, chunkIndex: number, plainCid: string): Uint8Array {
  return enc.encode(`yataverse.torrent-peer-sync/chunk/v1\n${infoHashHex}\n${chunkIndex}\n${plainCid}`);
}

// ── Public-key wrapped chunks (Cloudflare Container path) ─────────────────
// The Container never receives the Mac peer key. It receives only the Mac
// X25519 public key, generates a per-chunk data key, seals the plaintext with
// that data key (same AES-256-GCM envelope as sealChunk), and wraps the data
// key with the recipient public key via ECIES: ephemeral X25519 + HKDF-SHA256
// + AES-256-GCM. Only the Mac private key can unwrap. The scheme string is
// part of every AAD, so a v1 block cannot be replayed as a wrapped block.

function hkdfSha256(ikm: Uint8Array, salt: Uint8Array, info: Uint8Array, length: number): Uint8Array {
  const prk = crypto.createHmac('sha256', salt).update(ikm).digest();
  const parts: Buffer[] = [];
  let t = Buffer.alloc(0);
  for (let i = 1; parts.reduce((n, b) => n + b.length, 0) < length; i++) {
    t = crypto.createHmac('sha256', prk).update(Buffer.concat([t, info, Buffer.from([i])])).digest();
    parts.push(t);
  }
  return new Uint8Array(Buffer.concat(parts).subarray(0, length));
}

function requireX25519PublicKey(raw: Uint8Array): Uint8Array {
  if (raw.length !== 32) bad('torrent-recipient-key-length');
  return raw;
}

function requireX25519PrivateKey(raw: Uint8Array): Uint8Array {
  if (raw.length !== 32) bad('torrent-recipient-private-key-length');
  return raw;
}

function x25519PublicKeyObject(raw: Uint8Array): crypto.KeyObject {
  return crypto.createPublicKey({ key: Buffer.concat([fromHex('302a300506032b656e032100'), Buffer.from(raw)]), format: 'der', type: 'spki' });
}

function x25519PrivateKeyObject(raw: Uint8Array): crypto.KeyObject {
  return crypto.createPrivateKey({ key: Buffer.concat([fromHex('302e020100300506032b656e04220420'), Buffer.from(raw)]), format: 'der', type: 'pkcs8' });
}

function x25519PublicRaw(keyObject: crypto.KeyObject): Uint8Array {
  const der = keyObject.export({ format: 'der', type: 'spki' }) as Buffer;
  const prefix = fromHex('302a300506032b656e032100');
  if (der.length !== 44 || !sameBytes(new Uint8Array(der.subarray(0, 12)), prefix)) bad('torrent-recipient-key-format');
  return new Uint8Array(der.subarray(12));
}

/** Generate a fresh X25519 recipient keypair for the Container path. The private key stays on the Mac. */
export function generateRecipientKeypair(): { publicKeyBytes32: Uint8Array; privateKeyBytes32: Uint8Array; publicKeyHex: string; privateKeyHex: string } {
  const pair = crypto.generateKeyPairSync('x25519');
  const publicKeyBytes32 = x25519PublicRaw(pair.publicKey);
  const der = pair.privateKey.export({ format: 'der', type: 'pkcs8' }) as Buffer;
  const prefix = fromHex('302e020100300506032b656e04220420');
  if (der.length !== 48 || !sameBytes(new Uint8Array(der.subarray(0, 16)), prefix)) bad('torrent-recipient-key-format');
  const privateKeyBytes32 = new Uint8Array(der.subarray(16));
  return { publicKeyBytes32, privateKeyBytes32, publicKeyHex: hex(publicKeyBytes32), privateKeyHex: hex(privateKeyBytes32) };
}

/** Derive the X25519 public key matching a raw 32-byte private key. */
export function recipientPublicKeyFromPrivate(privateKeyBytes32: Uint8Array): { publicKeyBytes32: Uint8Array; publicKeyHex: string } {
  const privateKey = x25519PrivateKeyObject(requireX25519PrivateKey(privateKeyBytes32));
  const publicKey = crypto.createPublicKey(privateKey);
  const publicKeyBytes32 = x25519PublicRaw(publicKey);
  return { publicKeyBytes32, publicKeyHex: hex(publicKeyBytes32) };
}

function wrapAad(infoHashHex: string, chunkIndex: number, plainCid: string, ephemeralPublic: Uint8Array): Uint8Array {
  return enc.encode(`yataverse.torrent-peer-sync/wrap/v1\n${infoHashHex}\n${chunkIndex}\n${plainCid}\n${hex(ephemeralPublic)}`);
}

function eciesUnwrap(recipientPrivate: Uint8Array, ephemeralPublic: Uint8Array, wrappedKey: Uint8Array, aad: Uint8Array): Uint8Array {
  if (wrappedKey.length !== 12 + 32 + 16) bad('torrent-wrapped-key-length');
  const privateKey = x25519PrivateKeyObject(requireX25519PrivateKey(recipientPrivate));
  const ephemeral = x25519PublicKeyObject(requireX25519PublicKey(ephemeralPublic));
  const shared = crypto.diffieHellman({ privateKey, publicKey: ephemeral });
  const kek = hkdfSha256(shared, ephemeralPublic, enc.encode('yataverse.torrent-peer-sync/wrap/v1'), 32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', kek, wrappedKey.subarray(0, 12), { authTagLength: 16 });
  decipher.setAAD(aad);
  decipher.setAuthTag(wrappedKey.subarray(wrappedKey.length - 16));
  try {
    return new Uint8Array(Buffer.concat([decipher.update(wrappedKey.subarray(12, wrappedKey.length - 16)), decipher.final()]));
  } catch { bad('torrent-wrapped-key-auth-failed'); }
}

/** Seal one chunk for a recipient public key. The peer data key is generated here and wrapped; no Mac secret is involved. */
export async function sealChunkWrapped(recipientPublicKeyBytes32: Uint8Array, meta: Pick<TorrentMeta, 'infoHashHex'>, chunkIndex: number, plaintext: Uint8Array): Promise<SealedChunk> {
  requireX25519PublicKey(recipientPublicKeyBytes32);
  const dataKey = crypto.randomBytes(32);
  const sealed = await sealChunkWithDataKey(dataKey, meta, chunkIndex, plaintext);
  const plainCid = rawCid(plaintext);
  const eph = crypto.generateKeyPairSync('x25519');
  const ephemeralPublic = x25519PublicRaw(eph.publicKey);
  const shared = crypto.diffieHellman({ privateKey: eph.privateKey, publicKey: x25519PublicKeyObject(recipientPublicKeyBytes32) });
  const kek = hkdfSha256(shared, ephemeralPublic, enc.encode('yataverse.torrent-peer-sync/wrap/v1'), 32);
  const wrapNonce = crypto.randomBytes(12);
  const wrapCipher = crypto.createCipheriv('aes-256-gcm', kek, wrapNonce, { authTagLength: 16 });
  wrapCipher.setAAD(wrapAad(meta.infoHashHex, chunkIndex, plainCid, ephemeralPublic));
  const wrappedKey = new Uint8Array(Buffer.concat([wrapNonce, wrapCipher.update(dataKey), wrapCipher.final(), wrapCipher.getAuthTag()]));
  const envelope = {
    schema: WRAPPED_CHUNK_SCHEMA,
    alg: WRAPPED_CHUNK_ALG,
    infoHash: meta.infoHashHex,
    chunkIndex: BigInt(chunkIndex),
    plainCid: plainCid,
    plainBytes: BigInt(plaintext.length),
    nonce: sealed.nonce,
    ciphertext: sealed.ciphertext,
    ephemeralPublic,
    wrappedKey,
  };
  const bytes = encodeDagCbor(envelope);
  const blockCid = cidFor(bytes, CODEC_DAG_CBOR);
  const err = checkWritableBlock(blockCid, bytes);
  if (err) bad('torrent-sealed-block-unwritable', err);
  return { blockCid, bytes: new Uint8Array(bytes), chunkIndex, plainBytes: plaintext.length, plainSha256: hex(sha256(plaintext)) };
}

/** Internal: seal with an explicit data key and return nonce/ciphertext so the wrapped envelope can reuse them. */
async function sealChunkWithDataKey(dataKey: Uint8Array, meta: Pick<TorrentMeta, 'infoHashHex'>, chunkIndex: number, plaintext: Uint8Array): Promise<{ nonce: Uint8Array; ciphertext: Uint8Array }> {
  if (dataKey.length !== 32) bad('torrent-key-length');
  const plainCid = rawCid(plaintext);
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', dataKey, nonce, { authTagLength: 16 });
  cipher.setAAD(aadFor(meta.infoHashHex, chunkIndex, plainCid));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return { nonce: new Uint8Array(nonce), ciphertext: new Uint8Array(Buffer.concat([ciphertext, cipher.getAuthTag()])) };
}

/** Open a wrapped chunk with the Mac recipient private key. Also accepts legacy v1 blocks when a peer key is given. */
export async function openSealedChunkWrapped(recipientPrivateKeyBytes32: Uint8Array, bytes: Uint8Array, expectedBlockCid?: string): Promise<Uint8Array> {
  if (expectedBlockCid && !verifyBlock(expectedBlockCid, bytes)) bad('torrent-sealed-block-cid-mismatch');
  const value = decodeDagCbor(bytes).value;
  if (!(value instanceof Map)) bad('torrent-sealed-chunk-not-map');
  if (value.get('schema') !== WRAPPED_CHUNK_SCHEMA) bad('torrent-wrapped-chunk-schema');
  if (value.get('alg') !== WRAPPED_CHUNK_ALG) bad('torrent-wrapped-chunk-alg');
  const infoHash = String(value.get('infoHash') ?? '');
  const chunkIndex = Number(value.get('chunkIndex') ?? -1);
  const plainCidRaw = value.get('plainCid');
  const plainCid = typeof plainCidRaw === 'string'
    ? plainCidRaw
    : (plainCidRaw as { cid?: Uint8Array } | undefined)?.cid ? cidFromBytes((plainCidRaw as { cid: Uint8Array }).cid) : null;
  const nonce = value.get('nonce') as Uint8Array | undefined;
  const sealed = value.get('ciphertext') as Uint8Array | undefined;
  const ephemeralPublic = value.get('ephemeralPublic') as Uint8Array | undefined;
  const wrappedKey = value.get('wrappedKey') as Uint8Array | undefined;
  if (!infoHash || !Number.isInteger(chunkIndex) || chunkIndex < 0 || !plainCid || !(nonce instanceof Uint8Array) || !(sealed instanceof Uint8Array) || sealed.length < 16 || !(ephemeralPublic instanceof Uint8Array) || !(wrappedKey instanceof Uint8Array)) bad('torrent-wrapped-chunk-fields');
  const dataKey = eciesUnwrap(recipientPrivateKeyBytes32, ephemeralPublic, wrappedKey, wrapAad(infoHash, chunkIndex, plainCid, ephemeralPublic));
  const decipher = crypto.createDecipheriv('aes-256-gcm', dataKey, nonce, { authTagLength: 16 });
  decipher.setAAD(aadFor(infoHash, chunkIndex, plainCid));
  decipher.setAuthTag(sealed.subarray(sealed.length - 16));
  let plain: Uint8Array;
  try { plain = Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()]); }
  catch { bad('torrent-sealed-chunk-auth-failed'); }
  if (!verifyBlock(plainCid, plain!) || plain!.length !== Number(value.get('plainBytes'))) bad('torrent-sealed-chunk-plain-mismatch');
  return plain!;
}

/** True when a sealed block uses the wrapped (public-key) envelope. */
export function isWrappedSealedChunk(bytes: Uint8Array): boolean {
  try {
    const value = decodeDagCbor(bytes).value;
    return value instanceof Map && value.get('schema') === WRAPPED_CHUNK_SCHEMA;
  } catch { return false; }
}

/** Seal one plaintext chunk into a dag-cbor AES-256-GCM envelope block. */
export async function sealChunk(keyBytes32: Uint8Array, meta: Pick<TorrentMeta, 'infoHashHex'>, chunkIndex: number, plaintext: Uint8Array): Promise<SealedChunk> {
  if (keyBytes32.length !== 32) bad('torrent-key-length');
  const plainCid = rawCid(plaintext);
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyBytes32, nonce, { authTagLength: 16 });
  cipher.setAAD(aadFor(meta.infoHashHex, chunkIndex, plainCid));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const envelope = {
    schema: ENCRYPTED_CHUNK_SCHEMA,
    alg: 'AES-256-GCM',
    infoHash: meta.infoHashHex,
    chunkIndex: BigInt(chunkIndex),
    plainCid: plainCid,
    plainBytes: BigInt(plaintext.length),
    nonce,
    ciphertext: Buffer.concat([ciphertext, cipher.getAuthTag()]),
  };
  const bytes = encodeDagCbor(envelope);
  const blockCid = cidFor(bytes, CODEC_DAG_CBOR);
  const err = checkWritableBlock(blockCid, bytes);
  if (err) bad('torrent-sealed-block-unwritable', err);
  return { blockCid, bytes: new Uint8Array(bytes), chunkIndex, plainBytes: plaintext.length, plainSha256: hex(sha256(plaintext)) };
}

export async function openSealedChunk(keyBytes32: Uint8Array, bytes: Uint8Array, expectedBlockCid?: string): Promise<Uint8Array> {
  if (expectedBlockCid && !verifyBlock(expectedBlockCid, bytes)) bad('torrent-sealed-block-cid-mismatch');
  const value = decodeDagCbor(bytes).value;
  if (!(value instanceof Map)) bad('torrent-sealed-chunk-not-map');
  if (value.get('schema') !== ENCRYPTED_CHUNK_SCHEMA) bad('torrent-sealed-chunk-schema');
  const infoHash = String(value.get('infoHash') ?? '');
  const chunkIndex = Number(value.get('chunkIndex') ?? -1);
  const plainCidRaw = value.get('plainCid');
  const plainCid = typeof plainCidRaw === 'string'
    ? plainCidRaw
    : (plainCidRaw as { cid?: Uint8Array } | undefined)?.cid ? cidFromBytes((plainCidRaw as { cid: Uint8Array }).cid) : null;
  const nonce = value.get('nonce') as Uint8Array | undefined;
  const sealed = value.get('ciphertext') as Uint8Array | undefined;
  if (!infoHash || !Number.isInteger(chunkIndex) || chunkIndex < 0 || !plainCid || !(nonce instanceof Uint8Array) || !(sealed instanceof Uint8Array) || sealed.length < 16) bad('torrent-sealed-chunk-fields');
  if (!plainCid) bad('torrent-sealed-chunk-plaindcid');
  const decipher = crypto.createDecipheriv('aes-256-gcm', keyBytes32, nonce, { authTagLength: 16 });
  decipher.setAAD(aadFor(infoHash, chunkIndex, plainCid));
  decipher.setAuthTag(sealed.subarray(sealed.length - 16));
  let plain: Uint8Array;
  try { plain = Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()]); }
  catch { bad('torrent-sealed-chunk-auth-failed'); }
  if (!verifyBlock(plainCid, plain!) || plain!.length !== Number(value.get('plainBytes'))) bad('torrent-sealed-chunk-plain-mismatch');
  return plain!;
}

// ── Manifest ────────────────────────────────────────────────────────────────

export interface TorrentFileManifest {
  path: string;
  length: number;
  plainSha256: string;
  chunks: Array<{ cid: string; plainBytes: number }>;
}
export interface TorrentManifestValue {
  v: 1;
  kind: typeof MANIFEST_KIND;
  infoHash: string;
  magnet: string;
  name: string;
  totalBytes: number;
  pieceLength: number;
  chunkBytes: number;
  files: TorrentFileManifest[];
  createdAt: string;
}

export function encodeTorrentManifest(manifest: TorrentManifestValue): { bytes: Uint8Array; cid: string } {
  const bytes = encodeDagCbor({
    v: 1n,
    kind: MANIFEST_KIND,
    infoHash: manifest.infoHash,
    magnet: manifest.magnet,
    name: manifest.name,
    totalBytes: BigInt(manifest.totalBytes),
    pieceLength: BigInt(manifest.pieceLength),
    chunkBytes: BigInt(manifest.chunkBytes),
    files: manifest.files.map((f) => ({
      path: f.path,
      length: BigInt(f.length),
      plainSha256: f.plainSha256,
      chunks: f.chunks.map((c) => ({ cid: { cid: cidToBytes(c.cid)! }, plainBytes: BigInt(c.plainBytes) })),
    })),
    createdAt: manifest.createdAt,
  });
  return { bytes: new Uint8Array(bytes), cid: cidFor(bytes, CODEC_DAG_CBOR) };
}

function cidText(v: unknown): string {
  const link = v as { cid?: Uint8Array } | undefined;
  if (!link?.cid) bad('torrent-manifest-chunk-cid');
  const cid = cidFromBytes(link.cid);
  if (!cid) bad('torrent-manifest-chunk-cid');
  return cid;
}

export function decodeTorrentManifest(bytes: Uint8Array): TorrentManifestValue {
  const value = decodeDagCbor(bytes).value;
  if (!(value instanceof Map)) bad('torrent-manifest-not-map');
  if (value.get('kind') !== MANIFEST_KIND) bad('torrent-manifest-kind');
  const filesRaw = value.get('files');
  if (!Array.isArray(filesRaw)) bad('torrent-manifest-files');
  const files: TorrentFileManifest[] = filesRaw.map((f) => {
    if (!(f instanceof Map)) bad('torrent-manifest-file');
    const chunksRaw = f.get('chunks');
    if (!Array.isArray(chunksRaw)) bad('torrent-manifest-chunks');
    return {
      path: String(f.get('path') ?? ''),
      length: Number(f.get('length') ?? -1),
      plainSha256: String(f.get('plainSha256') ?? ''),
      chunks: chunksRaw.map((c) => {
        if (!(c instanceof Map)) bad('torrent-manifest-chunk');
        return { cid: cidText(c.get('cid')), plainBytes: Number(c.get('plainBytes') ?? -1) };
      }),
    };
  });
  return {
    v: 1,
    kind: MANIFEST_KIND,
    infoHash: String(value.get('infoHash') ?? ''),
    magnet: String(value.get('magnet') ?? ''),
    name: String(value.get('name') ?? ''),
    totalBytes: Number(value.get('totalBytes') ?? -1),
    pieceLength: Number(value.get('pieceLength') ?? -1),
    chunkBytes: Number(value.get('chunkBytes') ?? -1),
    files,
    createdAt: String(value.get('createdAt') ?? ''),
  };
}

// ── Key handling ────────────────────────────────────────────────────────────

export async function loadPeerKey(opts: { keyHex?: string; keychainService?: string; keychainAccount?: string } = {}): Promise<Uint8Array> {
  if (opts.keyHex) {
    const raw = fromHex(opts.keyHex);
    if (raw.length !== 32) bad('torrent-key-length');
    return raw;
  }
  const envHex = process.env.YATAVERSE_TORRENT_PEER_KEY_HEX;
  if (envHex) {
    const raw = fromHex(envHex);
    if (raw.length !== 32) bad('torrent-key-length');
    return raw;
  }
  const service = opts.keychainService ?? 'yataverse-torrent-peer-sync';
  const account = opts.keychainAccount ?? os.userInfo().username;
  try {
    const out = execFileSync('security', ['find-generic-password', '-s', service, '-a', account, '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const raw = fromHex(out.trim());
    if (raw.length !== 32) bad('torrent-key-length');
    return raw;
  } catch (e) {
    if (e instanceof TorrentPeerError) throw e;
    bad('torrent-key-unavailable', 'set YATAVERSE_TORRENT_PEER_KEY_HEX or add the key to the macOS keychain');
  }
}

// ── LAN replication and yataverse.com pin ───────────────────────────────────

async function replicateBlocksToFleet(params: {
  blocks: Array<{ cid: string; bytes: Uint8Array }>;
  config: FleetConfig;
  configDir: string;
  rf: number;
  totalBytes: number;
}): Promise<{ nodeIds: string[]; receipts: StoredReceiptRecord[] }> {
  const probes = await probeFleet(params.config, params.configDir);
  const placement = selectPlacementNodes(probes, { rf: params.rf, neededBytes: params.totalBytes });
  const targetNodes = placement.selected.map((p) => p.node);
  const keyCache = new NodeKeyCache();
  const receipts: StoredReceiptRecord[] = [];
  for (const block of params.blocks) {
    for (const node of targetNodes) {
      const token = resolveNodeToken(params.config, node, params.configDir);
      receipts.push(await putBlockVerifiedOnNode({ node, token, keyCache, cid: block.cid, bytes: block.bytes }));
    }
  }
  for (const block of params.blocks) {
    for (const node of targetNodes) {
      const token = resolveNodeToken(params.config, node, params.configDir);
      const got = await getBlockVerifiedFromNode({ node, token, cid: block.cid });
      if (!sameBytes(got, block.bytes)) bad('torrent-lan-readback-mismatch', block.cid);
    }
  }
  return { nodeIds: targetNodes.map((n) => n.id), receipts };
}

export interface SyncTorrentOpts {
  magnetOrPath?: string;
  torrentBytes?: Uint8Array;
  dataDir?: string;
  selectPaths?: string[];
  chunkBytes?: number;
  rf?: number;
  fleetConfig?: FleetConfig;
  fleetConfigDir?: string;
  keyBytes32?: Uint8Array;
  keyHex?: string;
  downloader?: TorrentDownloader;
  extraPeers?: PeerEndpoint[];
  timeoutMs?: number;
  pinClient?: { putCar(bytes: Uint8Array): Promise<{ roots: string[]; receipt?: unknown; receiptCid?: string }> };
  pinTarget?: 'yataverse' | 'b2-direct';
  b2?: B2DirectOpts;
  onProgress?: (p: DownloadProgress) => void;
  manifestOut?: string;
}

export interface SyncTorrentResult {
  ok: boolean;
  infoHash: string;
  magnet: string;
  manifestCid: string;
  manifest: TorrentManifestValue;
  blocks: number;
  bytes: number;
  lanNodeIds: string[];
  lanReceipts: number;
  pin?: { roots: string[]; receiptCid?: string };
  b2?: { bucket: string; prefix: string; objects: number; manifestCid: string };
  peersUsed: number;
  files: string[];
}

export interface B2DirectOpts {
  endpoint?: string;
  bucket?: string;
  prefix?: string;
  keyId?: string;
  secret?: string;
  region?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

/** Load the gateway B2 credential from ~/.config/yataverse/gateway-key.json (0600). Values are never logged. */
export function loadB2GatewayOpts(env = process.env): B2DirectOpts {
  const dir = env.YATAVERSE_CONFIG_DIR || path.join(os.homedir(), '.config', 'yataverse');
  const file = path.join(dir, 'gateway-key.json');
  let raw: any;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { bad('b2-gateway-key-unavailable', file); }
  const endpoint = String(raw.endpoint ?? 'https://s3.us-west-004.backblazeb2.com');
  return {
    endpoint,
    bucket: String(raw.bucket ?? 'yataverse-blocks'),
    prefix: String(raw.namePrefix ?? 'ipld/'),
    keyId: String(raw.applicationKeyId ?? ''),
    secret: String(raw.applicationKey ?? ''),
    region: regionFromEndpoint(endpoint) ?? undefined,
  };
}

function b2ObjectUrl(opts: Required<Pick<B2DirectOpts, 'endpoint' | 'bucket'> & { prefix: string }>, key: string): string {
  const base = opts.endpoint.endsWith('/') ? opts.endpoint.slice(0, -1) : opts.endpoint;
  return `${base}/${opts.bucket}/${opts.prefix}${key}`;
}

/** Put one CID block directly to Backblaze B2 with SigV4, then read it back and verify. */
export async function putBlockToB2Direct(cid: string, bytes: Uint8Array, opts: B2DirectOpts = {}): Promise<{ cid: string; bytes: number; verified: true }> {
  const parsed = parseCid(cid);
  if (!parsed || parsed.version !== 1) bad('b2-invalid-cid', cid);
  const err = checkWritableBlock(cid, bytes);
  if (err) bad('b2-block-unwritable', err);
  const loaded = opts.keyId && opts.secret ? opts : { ...loadB2GatewayOpts(), ...opts };
  const endpoint = loaded.endpoint ?? 'https://s3.us-west-004.backblazeb2.com';
  const bucket = loaded.bucket ?? 'yataverse-blocks';
  const prefix = loaded.prefix ?? 'ipld/';
  const keyId = loaded.keyId ?? '';
  const secret = loaded.secret ?? '';
  const region = loaded.region ?? regionFromEndpoint(endpoint);
  if (!keyId || !secret || !region) bad('b2-credentials-incomplete');
  const fetchFn = loaded.fetchFn ?? fetch;
  const timeoutMs = loaded.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const url = b2ObjectUrl({ endpoint, bucket, prefix }, cid);
  const digestHex = sha256Hex(bytes);
  const burn = signV4({ method: 'PUT', url, headers: { 'content-type': 'application/octet-stream' }, payloadHash: digestHex, keyId, secret, region });
  const put = await fetchFn(url, { method: 'PUT', headers: burn, body: bytes, signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' });
  if (!put.ok) bad('b2-put-failed', `HTTP ${put.status}`);
  const headHeaders = signV4({ method: 'HEAD', url, headers: {}, payloadHash: sha256Hex(new Uint8Array(0)), keyId, secret, region });
  const head = await fetchFn(url, { method: 'HEAD', headers: headHeaders, signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' });
  if (!head.ok) bad('b2-head-failed', `HTTP ${head.status}`);
  const getHeaders = signV4({ method: 'GET', url, headers: {}, payloadHash: sha256Hex(new Uint8Array(0)), keyId, secret, region });
  const got = await fetchFn(url, { method: 'GET', headers: getHeaders, signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' });
  if (!got.ok) bad('b2-get-failed', `HTTP ${got.status}`);
  const back = new Uint8Array(await got.arrayBuffer());
  if (!verifyBlock(cid, back)) bad('b2-readback-mismatch', cid);
  return { cid, bytes: bytes.length, verified: true };
}

/** Replicate every sealed block plus the manifest directly to B2. No yataverse.com write and no LAN copy is implied by this path. */
export async function pinBlocksToB2Direct(blocks: Array<{ cid: string; bytes: Uint8Array }>, opts: B2DirectOpts = {}): Promise<{ bucket: string; prefix: string; objects: number }> {
  for (const b of blocks) await putBlockToB2Direct(b.cid, b.bytes, opts);
  const loaded = opts.keyId && opts.secret ? opts : { ...loadB2GatewayOpts(), ...opts };
  return { bucket: loaded.bucket ?? 'yataverse-blocks', prefix: loaded.prefix ?? 'ipld/', objects: blocks.length };
}

/** Download a torrent through a resident peer, seal selected files, replicate ciphertext to LAN CAS, and pin the manifest CAR to yataverse.com. */
export async function syncTorrentToYataverse(opts: SyncTorrentOpts): Promise<SyncTorrentResult> {
  let meta: TorrentMeta;
  if (opts.torrentBytes) meta = parseTorrent(opts.torrentBytes);
  else if (opts.magnetOrPath && opts.magnetOrPath.startsWith('magnet:?')) {
    const { infoHash, trackers } = parseMagnet(opts.magnetOrPath);
    bad('torrent-metadata-unavailable', 'magnet metadata exchange (BEP9) is not enabled in this build; supply the .torrent file or configure a metadata peer helper');
  } else if (opts.magnetOrPath) {
    const bytes = await fsp.readFile(path.resolve(expandHomePath(opts.magnetOrPath)));
    meta = parseTorrent(new Uint8Array(bytes));
  } else bad('torrent-input-required');
  if (!opts.keyBytes32 && !opts.keyHex && !process.env.YATAVERSE_TORRENT_PEER_KEY_HEX) {
    // Key is loaded lazily below so metadata-only errors surface first in tests.
  }
  const key = opts.keyBytes32 ?? await loadPeerKey({ keyHex: opts.keyHex });
  const downloader = opts.downloader ?? wireTorrentDownloader;
  const downloaded = await downloader.download(meta, { timeoutMs: opts.timeoutMs, extraPeers: opts.extraPeers, selectPaths: opts.selectPaths, onProgress: opts.onProgress });
  const selected = opts.selectPaths?.length ? new Set(opts.selectPaths) : null;
  const chunkBytes = opts.chunkBytes ?? DEFAULT_CHUNK_BYTES;
  if (!Number.isInteger(chunkBytes) || chunkBytes < 64 * 1024 || chunkBytes > 16 * 1024 * 1024) bad('torrent-invalid-chunk-bytes');
  const sealedBlocks: Array<{ cid: string; bytes: Uint8Array }> = [];
  const fileManifests: TorrentFileManifest[] = [];
  let chunkIndex = 0;
  for (const file of meta.files) {
    if (selected && !selected.has(file.path)) continue;
    const data = downloaded.files.get(file.path);
    if (!data) bad('torrent-missing-downloaded-file', file.path);
    if (!verifyFile(file, data)) bad('torrent-file-verify-failed', file.path);
    const chunks: TorrentFileManifest['chunks'] = [];
    for (let off = 0; off < data.length; off += chunkBytes) {
      const plain = data.subarray(off, Math.min(off + chunkBytes, data.length));
      const sealed = await sealChunk(key, meta, chunkIndex++, plain);
      sealedBlocks.push({ cid: sealed.blockCid, bytes: sealed.bytes });
      chunks.push({ cid: sealed.blockCid, plainBytes: plain.length });
    }
    fileManifests.push({ path: file.path, length: file.length, plainSha256: hex(sha256(data)), chunks });
  }
  const manifest: TorrentManifestValue = {
    v: 1,
    kind: MANIFEST_KIND,
    infoHash: meta.infoHashHex,
    magnet: meta.magnet,
    name: meta.name,
    totalBytes: meta.totalLength,
    pieceLength: meta.pieceLength,
    chunkBytes,
    files: fileManifests,
    createdAt: new Date().toISOString(),
  };
  const encoded = encodeTorrentManifest(manifest);
  const allBlocks = [...sealedBlocks, { cid: encoded.cid, bytes: encoded.bytes }];
  let lanNodeIds: string[] = [];
  let lanReceipts = 0;
  if (opts.fleetConfig && opts.fleetConfigDir) {
    const replicated = await replicateBlocksToFleet({
      blocks: allBlocks,
      config: opts.fleetConfig,
      configDir: opts.fleetConfigDir,
      rf: opts.rf ?? 2,
      totalBytes: allBlocks.reduce((n, b) => n + b.bytes.length, 0),
    });
    lanNodeIds = replicated.nodeIds;
    lanReceipts = replicated.receipts.length;
  }
  let pin: SyncTorrentResult['pin'];
  let b2Pin: SyncTorrentResult['b2'];
  if (opts.pinTarget === 'b2-direct') {
    const pinned = await pinBlocksToB2Direct(allBlocks, opts.b2);
    b2Pin = { ...pinned, manifestCid: encoded.cid };
  } else if (opts.pinClient) {
    // yataverse.com import accepts at most 256 blocks / 32 MiB per CAR. Pin in batches that respect both limits.
    const byBytes: Array<typeof allBlocks> = [];
    let current: typeof allBlocks = [];
    let currentBytes = 0;
    for (const block of allBlocks) {
      if (block.bytes.length > 30 * 1024 * 1024) bad('torrent-pin-block-too-large', block.cid);
      if (current.length >= 200 || (current.length && currentBytes + block.bytes.length > 28 * 1024 * 1024)) { byBytes.push(current); current = []; currentBytes = 0; }
      current.push(block); currentBytes += block.bytes.length;
    }
    if (current.length) byBytes.push(current);
    for (const part of byBytes) {
      const bytes = encodeCarV1([encoded.cid], part.map((b) => ({ cid: b.cid, bytes: b.bytes })));
      if (bytes.length > 32 * 1024 * 1024) bad('torrent-pin-car-too-large', String(bytes.length));
      const res = await opts.pinClient.putCar(bytes);
      pin = { roots: res.roots, receiptCid: (res as any).receiptCid };
    }
    if (!pin) bad('torrent-pin-empty');
  }
  if (opts.dataDir) {
    const dir = path.resolve(expandHomePath(opts.dataDir));
    await fsp.mkdir(dir, { recursive: true });
    const car = encodeCarV1([encoded.cid], allBlocks.map((b) => ({ cid: b.cid, bytes: b.bytes })));
    await fsp.writeFile(path.join(dir, `${encoded.cid}.car`), car, { mode: 0o600 });
    await fsp.writeFile(path.join(dir, `${encoded.cid}.manifest.json`), JSON.stringify({ ...manifest, manifestCid: encoded.cid, lanNodeIds, lanReceipts }, null, 2) + '\n', { mode: 0o600 });
  }
  if (opts.manifestOut) {
    const out = path.resolve(expandHomePath(opts.manifestOut));
    await fsp.mkdir(path.dirname(out), { recursive: true });
    await fsp.writeFile(out, JSON.stringify({ ...manifest, manifestCid: encoded.cid, lanNodeIds, lanReceipts, pin, b2: b2Pin }, null, 2) + '\n', { mode: 0o600 });
  }
  return {
    ok: true,
    infoHash: meta.infoHashHex,
    magnet: meta.magnet,
    manifestCid: encoded.cid,
    manifest,
    blocks: allBlocks.length,
    bytes: allBlocks.reduce((n, b) => n + b.bytes.length, 0),
    lanNodeIds,
    lanReceipts,
    pin,
    b2: b2Pin,
    peersUsed: downloaded.peersUsed,
    files: fileManifests.map((f) => f.path),
  };
}

function expandHomePath(p: string): string {
  if (p === '~') return os.homedir();
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

/** Read a pinned torrent manifest CAR locally, decrypt chunks with the owner key, and return verified plaintext files. */
export async function readTorrentFromFleetBlocks(params: {
  manifestBytes: Uint8Array;
  blocks: Map<string, Uint8Array>;
  keyBytes32?: Uint8Array;
  keyHex?: string;
  recipientPrivateKeyBytes32?: Uint8Array;
  recipientPrivateKeyHex?: string;
}): Promise<Map<string, Uint8Array>> {
  const hasWrapped = params.recipientPrivateKeyBytes32 || params.recipientPrivateKeyHex;
  const key = params.keyBytes32 ?? (hasWrapped ? undefined : await loadPeerKey({ keyHex: params.keyHex }));
  const recipientPrivate = params.recipientPrivateKeyBytes32
    ?? (params.recipientPrivateKeyHex ? fromHex(params.recipientPrivateKeyHex) : undefined);
  if (recipientPrivate && recipientPrivate.length !== 32) bad('torrent-recipient-private-key-length');
  const manifest = decodeTorrentManifest(params.manifestBytes);
  const out = new Map<string, Uint8Array>();
  for (const file of manifest.files) {
    const parts: Uint8Array[] = [];
    for (const chunk of file.chunks) {
      const bytes = params.blocks.get(chunk.cid);
      if (!bytes) bad('torrent-missing-chunk-block', chunk.cid);
      let plain: Uint8Array;
      if (isWrappedSealedChunk(bytes)) {
        if (!recipientPrivate) bad('torrent-recipient-private-key-required');
        plain = await openSealedChunkWrapped(recipientPrivate, bytes, chunk.cid);
      } else {
        if (!key) bad('torrent-key-required');
        plain = await openSealedChunk(key, bytes, chunk.cid);
      }
      if (plain.length !== chunk.plainBytes) bad('torrent-chunk-size-mismatch', chunk.cid);
      parts.push(plain);
    }
    const data = Buffer.concat(parts.map((p) => Buffer.from(p)));
    if (data.length !== file.length || hex(sha256(data)) !== file.plainSha256) bad('torrent-file-sha256-mismatch', file.path);
    out.set(file.path, new Uint8Array(data));
  }
  return out;
}

/** Default yataverse.com pin client for a peer host. Uses the same config as the yataverse CLI: CACAO from the admin key by default, or an explicit bearer token when one is supplied. */
export function defaultPinClient(opts: { url?: string; readUrl?: string; token?: string } = {}) {
  if (opts.token) {
    const url = opts.url ?? 'https://yataverse.com';
    return makeClient(
      { url, readUrl: opts.readUrl ?? url, prefix: '/ipfs/' },
      { authorize: async () => `Bearer ${opts.token}` },
    );
  }
  const cfg = loadConfig();
  const cacaoDeps = cfg.authMode === 'cacao' ? { cacaoKey: loadKey() } : {};
  return makeClient(cfg, { authorize: makeAuthorizer(cfg, cacaoDeps) });
}

export { gunzipSync };
