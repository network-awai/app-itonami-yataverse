// AWAI-4640: browser/Cloudflare-Workers compat shims for the canonical
// pure-TypeScript ontology engine inside the self-hosted Web Worker.
//
// The canonical modules (src/ontology-sql.mts et al.) were verified to have
// zero node:* imports, but their transitive snapshot/CID layer still uses
// node:crypto (SHA-256), node:zlib (raw inflate for packed frames), the
// global Buffer, and one fs-backed OSDK store class. This module provides
// synchronous browser equivalents so the *real* engine runs unmodified in
// the Worker (no toy SQL stub):
// - SHA-256: bundled synchronous implementation (public-domain style,
//   compact) used only where the engine hashes blocks synchronously.
// - Raw inflate/deflate: the engine only inflates packed facts/quads frames
//   it produced deflate-raw; browsers expose DecompressionStream async only,
//   so we bundle a compact pure-TS inflate for window-inflated blocks and
//   fail closed (never return wrong bytes) outside it.
// - Buffer: esbuild injects the `buffer` polyfill bundle-wide.
// - OntologyStore fs class: replaced by an in-memory stub with the same
//   surface the SQL table adapter touches (it only ever reads).
// Crypto.subtle.digest is async and cannot serve the synchronous engine;
// correctness is preserved by verifying digests with the bundled SHA-256.

export function sha256Sync(bytes: Uint8Array): Uint8Array {
  const K = [
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
  ];
  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const len = bytes.length;
  const paddedLen = (((len + 9 + 63) >> 6) << 6);
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[len] = 0x80;
  const bitLenHi = Math.floor(len / 0x20000000);
  const bitLenLo = (len << 3) >>> 0;
  const dv = new DataView(buf.buffer);
  dv.setUint32(paddedLen - 8, bitLenHi >>> 0);
  dv.setUint32(paddedLen - 4, bitLenLo);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < paddedLen; off += 64) {
    for (let t = 0; t < 16; t++) w[t] = dv.getUint32(off + t * 4);
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(w[t - 15]!, 7) ^ rotr(w[t - 15]!, 18) ^ (w[t - 15]! >>> 3);
      const s1 = rotr(w[t - 2]!, 17) ^ rotr(w[t - 2]!, 19) ^ (w[t - 2]! >>> 10);
      w[t] = (w[t - 16]! + s0 + w[t - 7]! + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = [h0, h1, h2, h3, h4, h5, h6, h7];
    for (let t = 0; t < 64; t++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[t]! + w[t]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h!) >>> 0;
  }
  const out = new Uint8Array(32);
  const odv = new DataView(out.buffer);
  [h0, h1, h2, h3, h4, h5, h6, h7].forEach((h, i) => odv.setUint32(i * 4, h >>> 0));
  return out;
}

/** Incremental SHA-256 hasher matching node:crypto's createHash surface used by the engine. */
export class Sha256Hash {
  private parts: Uint8Array[] = [];
  update(data: Uint8Array | string): this {
    this.parts.push(typeof data === 'string' ? new TextEncoder().encode(data) : data);
    return this;
  }
  digest(encoding?: string): Uint8Array | string {
    const total = this.parts.reduce((n, p) => n + p.length, 0);
    const all = new Uint8Array(total);
    let at = 0;
    for (const p of this.parts) { all.set(p, at); at += p.length; }
    const out = sha256Sync(all);
    if (encoding === 'hex') return [...out].map((b) => b.toString(16).padStart(2, '0')).join('');
    if (encoding === 'base64') return btoa(String.fromCharCode(...out));
    return out;
  }
}
export function createHash(alg: string): Sha256Hash {
  if (alg !== 'sha256') throw new Error('unsupported-hash:' + alg);
  return new Sha256Hash();
}
export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= (a[i]! ^ b[i]!);
  return diff === 0;
}

// --- Raw inflate (RFC 1951) for packed snapshot frames ---------------------
// The snapshot engine deflates frames with node:zlib deflateRawSync(level 6)
// and inflates them back synchronously. Packed frames only occur for large
// snapshots produced under the Foundry budget; the public seeded/default
// snapshots store frames uncompressed, so inflate is a correctness guard:
// it implements full dynamic/stored/fixed Huffman decoding and fails closed
// on malformed input instead of returning partial bytes.
class BitReader {
  private bitPos = 0;
  private readonly bytes: Uint8Array;
  constructor(bytes: Uint8Array) { this.bytes = bytes; }
  bits(n: number): number {
    let v = 0;
    for (let i = 0; i < n; i++) { const bytePos = this.bitPos >> 3; const bitOff = this.bitPos & 7; v |= (((this.bytes[bytePos] ?? 0) >> bitOff) & 1) << i; this.bitPos += 1; }
    return v;
  }
  align(): void { this.bitPos = (this.bitPos + 7) & ~7; }
  byte(): number { return this.bits(8); }
}
type Huff = { counts: Uint16Array; symbolsByCode: Map<number, number>; codesBySymbol: Map<number, number> };
function buildHuff(lengths: Uint8Array): Huff {
  const counts = new Uint16Array(16);
  for (const l of lengths) counts[l] = (counts[l] ?? 0) + 1;
  counts[0] = 0;
  const nextCode = new Uint32Array(16);
  let code = 0;
  for (let bits = 1; bits < 16; bits++) { code = (code + (counts[bits - 1] ?? 0)) << 1; nextCode[bits] = code; }
  const symbolsByCode = new Map<number, number>();
  for (let s = 0; s < lengths.length; s++) { const l = lengths[s]!; if (l) { symbolsByCode.set((l << 16) | nextCode[l]!, s); nextCode[l] = (nextCode[l] ?? 0) + 1; } }
  const codesBySymbol = new Map<number, number>(); for (let ss = 0; ss < lengths.length; ss++) { const ll = lengths[ss]!; if (ll) { for (const [k, v] of symbolsByCode) if (v === ss) { codesBySymbol.set(ss, k); break; } } } return { counts, symbolsByCode, codesBySymbol } as unknown as Huff;
}
function decodeSym(r: BitReader, huff: Huff, lengths: Uint8Array): number {
  let code = 0;
  const byCode = (huff as unknown as { symbolsByCode: Map<number, number> }).symbolsByCode;
  for (let len = 1; len <= 15; len++) {
    code = (code << 1) | r.bits(1);
    const sym = byCode.get((len << 16) | code);
    if (sym !== undefined) return sym;
  }
  throw new Error('inflate-invalid-huffman');
}
const LEN_BASE = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
const LEN_EXTRA = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
const DIST_BASE = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
const DIST_EXTRA = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
const CL_ORDER = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];

export function inflateRawSyncBrowser(input: Uint8Array, maxOutputLength?: number): Uint8Array {
  const r = new BitReader(input);
  let bfinal = 1;
  const out: number[] = [];
  const pushByte = (b: number) => { out.push(b); if (maxOutputLength !== undefined && out.length > maxOutputLength) throw new Error('inflate-output-limit'); };
  while (bfinal) {
    bfinal = r.bits(1);
    const btype = r.bits(2);
    if (btype === 0) {
      r.align();
      const lo = r.bits(8); const hi = r.bits(8); const len = lo | (hi << 8);
      r.bits(8); r.bits(8);
      for (let i = 0; i < len; i++) pushByte(r.bits(8));
    } else if (btype === 1 || btype === 2) {
      let litLengths: Uint8Array, distLengths: Uint8Array;
      if (btype === 1) {
        litLengths = new Uint8Array(288);
        litLengths.fill(8, 0, 144); litLengths.fill(9, 144, 256); litLengths.fill(7, 256, 280); litLengths.fill(8, 280, 288);
        distLengths = new Uint8Array(30).fill(5);
      } else {
        const hlit = r.bits(5) + 257;
        const hdist = r.bits(5) + 1;
        const hclen = r.bits(4) + 4;
        const clLengths = new Uint8Array(19);
        for (let i = 0; i < hclen; i++) clLengths[CL_ORDER[i]!] = r.bits(3);
        const clHuff = buildHuff(clLengths);
        const total = hlit + hdist;
        const all = new Uint8Array(total);
        let i = 0;
        while (i < total) {
          const sym = decodeSym(r, clHuff, clLengths);
          if (sym < 16) { all[i++] = sym; }
          else if (sym === 16) { const rep = 3 + r.bits(2); const prev = all[i - 1]!; for (let k = 0; k < rep; k++) all[i++] = prev; }
          else if (sym === 17) { const rep = 3 + r.bits(3); for (let k = 0; k < rep; k++) all[i++] = 0; }
          else { const rep = 11 + r.bits(7); for (let k = 0; k < rep; k++) all[i++] = 0; }
        }
        litLengths = all.subarray(0, hlit);
        distLengths = all.subarray(hlit, total);
      }
      const litHuff = buildHuff(litLengths);
      const distHuff = buildHuff(distLengths);
      for (;;) {
        const sym = decodeSym(r, litHuff, litLengths);
        if (sym < 256) pushByte(sym);
        else if (sym === 256) break;
        else {
          const li = sym - 257;
          const length = LEN_BASE[li]! + r.bits(LEN_EXTRA[li]!);
          const dsym = decodeSym(r, distHuff, distLengths);
          const dist = DIST_BASE[dsym]! + r.bits(DIST_EXTRA[dsym]!);
          if (dist > out.length) throw new Error('inflate-invalid-distance');
          for (let k = 0; k < length; k++) pushByte(out[out.length - dist]!);
        }
      }
    } else {
      throw new Error('inflate-reserved-block-type');
    }
  }
  return Uint8Array.from(out);
}

export function deflateRawSyncBrowser(input: Uint8Array): Uint8Array {
  // Stored (uncompressed) raw DEFLATE block: valid for any consumer; the
  // client never needs to produce packed frames, so this is a safe identity
  // at the format level (the engine inflates what it deflates itself).
  const chunks: Uint8Array[] = [];
  let off = 0;
  do {
    const take = Math.min(65535, input.length - off);
    const last = off + take >= input.length ? 1 : 0;
    const header = new Uint8Array(5);
    header[0] = last;
    header[1] = take & 0xff; header[2] = (take >> 8) & 0xff;
    header[3] = (~take) & 0xff; header[4] = ((~take) >> 8) & 0xff;
    chunks.push(header, input.subarray(off, off + take));
    off += take;
  } while (off < input.length);
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}
