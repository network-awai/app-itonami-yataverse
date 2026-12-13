// Strict DAG-CBOR (https://ipld.io/specs/codecs/dag-cbor/spec/): a decoder that refuses every
// non-canonical spelling, so that a dag-cbor CID names one data model value with one byte
// form. Used to validate stored blocks, to read CAR headers and to find CID links.
//
// Rules enforced: one top-level item and no trailing bytes; definite lengths only; every
// integer and length in its shortest form; text is valid UTF-8; map keys are text strings,
// unique, sorted length-first then bytewise; the only tag is 42 (a CID link: a byte string
// of 0x00 followed by a binary CID); floats are 64-bit and finite; the only simple values
// are false, true and null; nesting is bounded.
//
// Decoded values: integers are BigInt, byte strings Uint8Array, maps Map (text keys),
// arrays Array, links { cid: Uint8Array } (the binary CID without the 0x00 prefix).

export const MAX_DEPTH = 256;
const utf8 = new TextDecoder('utf-8', { fatal: true });
const utf8Enc = new TextEncoder();

const KEY_CACHE_MAX = 4096;
const keyBytesCache = new Map();

function encodeKeyBytes(k) {
  if (k.length <= 256) {
    let b = keyBytesCache.get(k);
    if (b !== undefined) return b;
    b = utf8Enc.encode(k);
    if (keyBytesCache.size >= KEY_CACHE_MAX) keyBytesCache.clear();
    keyBytesCache.set(k, b);
    return b;
  }
  return utf8Enc.encode(k);
}

function utf8ByteLength(s) {
  let len = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) len += 1;
    else if (c < 0x800) len += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const next = s.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        len += 4;
        i += 1;
      } else {
        len += 3;
      }
    } else {
      len += 3;
    }
  }
  return len;
}

export class DagCborError extends Error { constructor(code) { super(code); this.code = code; } }
const bad = (code) => { throw new DagCborError(code); };

function readUvarint(bytes, i) {
  let value = 0n;
  for (let n = 0; n < 9; n++) {
    if (i >= bytes.length) bad('cid-link-truncated');
    const b = bytes[i++];
    value |= BigInt(b & 0x7f) << BigInt(7 * n);
    if ((b & 0x80) === 0) {
      if (n > 0 && b === 0) bad('cid-link-varint-not-minimal');
      return [value, i];
    }
  }
  return bad('cid-link-varint-too-long');
}

/** Validate raw binary CID bytes (CIDv1 or 34-byte CIDv0 multihash). */
function checkCidBytes(cid) {
  if (cid.length < 1) bad('cid-link-missing-identity-prefix');
  if (cid[0] === 0x12 && cid[1] === 0x20) {
    if (cid.length !== 34) bad('cid-link-bad-cidv0');
    return cid;
  }
  let i = 0, version, mhLen;
  [version, i] = readUvarint(cid, i);
  if (version !== 1n) bad('cid-link-unsupported-version');
  [, i] = readUvarint(cid, i);          // codec: any value is a valid link target
  [, i] = readUvarint(cid, i);          // multihash code
  [mhLen, i] = readUvarint(cid, i);
  if (BigInt(cid.length - i) !== mhLen) bad('cid-link-bad-multihash-length');
  return cid;
}

/** A tag-42 payload: 0x00 then a binary CIDv1, or a 34-byte CIDv0 multihash. Returns the CID bytes. */
function checkCidLink(b) {
  if (b.length < 2 || b[0] !== 0x00) bad('cid-link-missing-identity-prefix');
  return checkCidBytes(b.subarray(1));
}

function compareKeys(a, b) {
  if (a.length !== b.length) return a.length - b.length;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

function compareKeyedEntries(a, b) {
  return compareKeys(a[0], b[0]);
}

/** Consume one root map field row by row. The returned map retains an empty
 * array for that field. Discard all emitted rows if decoding later fails. */
export type ArrayVisitor = {
  field: string;
  checkLength: (length: number) => void;
  visit: (value: unknown, start: number, end: number) => void;
};

type ChunkSource = { size: number; next: () => Uint8Array; maxValueBytes: number; rejectLinks?: boolean };

function decodeInternal(input, offset, whole, links, visitor?: ArrayVisitor, source?: ChunkSource) {
  let bytes: Uint8Array = input instanceof Uint8Array ? input : new Uint8Array(input);
  let view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = offset;
  let base = 0;
  const size = source?.size ?? bytes.length;
  let limit = source?.maxValueBytes ?? size;
  let remainder: Uint8Array | undefined;
  function more(): Uint8Array {
    if (!source) return bad('truncated');
    const chunk = remainder ?? source.next();
    remainder = undefined;
    if (!chunk.length) return bad('truncated');
    return chunk;
  }

  // Keep only the active frame. A scalar crossing frames needs contiguous
  // bytes (including split UTF-8 and numeric arguments), never the entire DAG.
  function need(n: number) {
    if (source && base + pos + n > limit) bad('value-too-large');
    if (pos + n <= bytes.length) return;
    if (!source || base + pos + n > size) return bad('truncated');
    base += pos;
    let tail = bytes.subarray(pos);
    pos = 0;
    if (!tail.length) tail = more();
    if (tail.length >= n) {
      bytes = tail;
    } else {
      bytes = new Uint8Array(n);
      bytes.set(tail);
      for (let filled = tail.length; filled < n;) {
        const next = more();
        const used = Math.min(n - filled, next.length);
        bytes.set(next.subarray(0, used), filled);
        if (used < next.length) remainder = next.subarray(used);
        filled += used;
      }
    }
    view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  function argument(info) {
    if (info < 24) return BigInt(info);
    if (info === 24) { need(1); const v = bytes[pos]; pos += 1; if (v < 24) bad('integer-not-minimal'); return BigInt(v); }
    if (info === 25) { need(2); const v = view.getUint16(pos); pos += 2; if (v <= 0xff) bad('integer-not-minimal'); return BigInt(v); }
    if (info === 26) { need(4); const v = view.getUint32(pos); pos += 4; if (v <= 0xffff) bad('integer-not-minimal'); return BigInt(v); }
    if (info === 27) { need(8); const v = view.getBigUint64(pos); pos += 8; if (v <= 0xffffffffn) bad('integer-not-minimal'); return v; }
    if (info === 31) bad('indefinite-length');
    return bad('reserved-additional-info');
  }

  function length(info) {
    const n = argument(info);
    if (n > BigInt(size - base - pos)) bad('length-exceeds-block');
    need(Number(n));
    return Number(n);
  }

  function textValue(raw: Uint8Array) {
    try { return utf8.decode(raw); } catch { bad('text-not-utf8'); }
  }

  function item(depth, field?: unknown) {
    if (depth > MAX_DEPTH) bad('too-deep');
    need(1);
    const ib = bytes[pos++];
    const major = ib >> 5, info = ib & 0x1f;
    switch (major) {
      case 0: return argument(info);
      case 1: return -1n - argument(info);
      case 2: { const n = length(info); const v = bytes.subarray(pos, pos + n); pos += n; return v; }
      case 3: {
        const n = length(info);
        const s = textValue(bytes.subarray(pos, pos + n));
        pos += n; return s;
      }
      case 4: {
        const n = argument(info);
        if (n > BigInt(size - base - pos)) bad('length-exceeds-block');   // each element is >= 1 byte
        const len = Number(n);
        if (visitor && depth === 1 && field === visitor.field) {
          visitor.checkLength(len);
          // Bound each visited row independently. The bytes outside the
          // array share one budget, even when the field is in the middle.
          const start = base + pos;
          const previous = limit;
          for (let i = 0; i < len; i++) {
            if (source) limit = base + pos + source.maxValueBytes;
            const rowStart = base + pos;
            const value = item(depth + 1);
            visitor.visit(value, rowStart, base + pos);
          }
          limit = previous + base + pos - start;
          return [];
        }
        if (source && len > limit - base - pos) bad('value-too-large');
        const out = new Array(len);
        for (let i = 0; i < len; i++) out[i] = item(depth + 1);
        return out;
      }
      case 5: {
        const n = argument(info);
        if (n * 2n > BigInt(size - base - pos)) bad('length-exceeds-block');
        const out = new Map(); let prev = null;
        for (let i = 0n; i < n; i++) {
          need(1);
          if (bytes[pos] >> 5 !== 3) bad('map-key-not-text');
          if (depth === MAX_DEPTH) bad('too-deep');
          // Minimal text headers preserve length-first order. Compare the
          // payload bytes directly so a key can span a frame boundary.
          const keyLength = length(bytes[pos++] & 0x1f);
          const raw = bytes.subarray(pos, pos + keyLength);
          pos += keyLength;
          const key = textValue(raw);
          if (prev) {
            const c = compareKeys(prev, raw);
            if (c === 0) bad('map-key-duplicate');
            if (c > 0) bad('map-keys-not-sorted');
          }
          prev = raw;
          out.set(key, item(depth + 1, key));
        }
        return out;
      }
      case 6: {
        if (source?.rejectLinks) bad('unexpected-link');
        const tag = argument(info);
        if (tag !== 42n) bad('tag-not-42');
        need(1);
        if (bytes[pos] >> 5 !== 2) bad('cid-link-not-bytes');
        const cid = checkCidLink(item(depth + 1));
        if (links !== null) links.push(cid);
        return { cid };
      }
      default: {
        if (info === 20) return false;
        if (info === 21) return true;
        if (info === 22) return null;
        if (info === 27) {
          need(8); const f = view.getFloat64(pos); pos += 8;
          if (!Number.isFinite(f)) bad('float-not-finite');
          return f;
        }
        if (info === 25 || info === 26) bad('float-not-64-bit');
        if (info === 31) bad('unexpected-break');
        return bad('simple-value-not-allowed');
      }
    }
  }

  if (pos >= bytes.length) bad('empty');
  const value = item(0);
  if (whole && (base + pos !== size || pos !== bytes.length || remainder)) bad('trailing-bytes');
  pos += base;
  return links !== null ? { value, links, end: pos } : { value, end: pos };
}

/**
 * Decode one strict DAG-CBOR item starting at `offset`. With `whole` (the default) the item
 * must end exactly at the end of `bytes`. Returns { value, end }. Throws DagCborError.
 */
export function decodeDagCbor(input, { offset = 0, whole = true } = {}) {
  return decodeInternal(input, offset, whole, null);
}

/**
 * Single-pass strict canonical DAG-CBOR decode that also collects every tag-42 binary CID link
 * in encounter order. Returns { value, links, end }. Throws DagCborError.
 */
export function decodeDagCborWithLinks(input, { offset = 0, whole = true, visitor }: {
  offset?: number; whole?: boolean; visitor?: ArrayVisitor;
} = {}) {
  return decodeInternal(input, offset, whole, [], visitor);
}

/** Demand-driven strict decode. Chunks must be immutable and total exactly
 * size bytes. All visitor output is provisional until verification succeeds. */
export function decodeDagCborChunks(source: ChunkSource, visitor: ArrayVisitor) {
  const first = source.next();
  if (!first.length || first.length > source.size) bad('invalid-frame-size');
  return decodeInternal(first, 0, true, [], visitor, source);
}

/** -> null when `bytes` is one canonical DAG-CBOR item, else an error code. */
export function validateDagCbor(bytes) {
  try { decodeDagCbor(bytes); return null; } catch (e) { if (e instanceof DagCborError) return e.code; throw e; }
}

/** Every CID link (binary CID bytes) in a decoded value, in encounter order. */
export function linksIn(value, out = []) {
  if (value instanceof Map) { for (const v of value.values()) linksIn(v, out); }
  else if (Array.isArray(value)) { for (const v of value) linksIn(v, out); }
  else if (value && typeof value === 'object' && value.cid instanceof Uint8Array) out.push(value.cid);
  return out;
}

/**
 * Canonical DAG-CBOR bytes of a value: null, booleans, safe integers or BigInts (64-bit range),
 * strings, Uint8Array (bytes), arrays, Maps or plain objects with string keys (sorted
 * length-first, then bytewise), and CID links as { cid: <binary CID Uint8Array> } (the shape
 * decodeDagCbor returns). Floats and undefined are refused, so integers never become floats.
 * Writes directly into a growable Uint8Array with canonical invariants enforced inline.
 */
export function encodeDagCbor(value) {
  return encodeInternal(value);
}

type ChunkSink = {
  write: (bytes: Uint8Array) => void;
  array: Iterable<unknown> & { readonly length: number };
  prepare: (row: unknown) => unknown;
  maxRowBytes?: number;
};

/** Write one canonical item, preparing a large source array one row at
 * a time. The sink must consume or copy each chunk before returning. */
export function encodeDagCborChunks(value: unknown, sink: ChunkSink): void {
  encodeInternal(value, sink);
}

function encodeInternal(value: unknown, sink?: ChunkSink) {
  let emitted = 0;
  let buf = new Uint8Array(sink ? 64 * 1024 : 256);
  let pos = 0;

  function ensure(n) {
    const needed = pos + n;
    if (needed <= buf.length) return;
    if (sink) {
      if (pos) sink.write(buf.subarray(0, pos));
      emitted += pos;
      pos = 0;
      if (n > buf.length) buf = new Uint8Array(n);
      return;
    }
    let cap = buf.length * 2;
    while (cap < needed) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(buf.subarray(0, pos));
    buf = next;
  }

  function writeHeadNum(major, n) {
    const m = major << 5;
    if (n < 24) {
      ensure(1);
      buf[pos++] = m | n;
    } else if (n < 0x100) {
      ensure(2);
      buf[pos++] = m | 24;
      buf[pos++] = n;
    } else if (n < 0x10000) {
      ensure(3);
      buf[pos++] = m | 25;
      buf[pos++] = n >>> 8;
      buf[pos++] = n & 0xff;
    } else if (n < 0x100000000) {
      ensure(5);
      buf[pos++] = m | 26;
      buf[pos++] = n >>> 24;
      buf[pos++] = (n >>> 16) & 0xff;
      buf[pos++] = (n >>> 8) & 0xff;
      buf[pos++] = n & 0xff;
    } else {
      ensure(9);
      buf[pos++] = m | 27;
      const hi = Math.floor(n / 0x100000000);
      const lo = n >>> 0;
      buf[pos++] = hi >>> 24;
      buf[pos++] = (hi >>> 16) & 0xff;
      buf[pos++] = (hi >>> 8) & 0xff;
      buf[pos++] = hi & 0xff;
      buf[pos++] = lo >>> 24;
      buf[pos++] = (lo >>> 16) & 0xff;
      buf[pos++] = (lo >>> 8) & 0xff;
      buf[pos++] = lo & 0xff;
    }
  }

  function writeHeadBig(major, v) {
    if (v < 0x100000000n) {
      writeHeadNum(major, Number(v));
    } else if (v < 0x10000000000000000n) {
      ensure(9);
      buf[pos++] = (major << 5) | 27;
      const hi = Number(v >> 32n);
      const lo = Number(v & 0xffffffffn);
      buf[pos++] = hi >>> 24;
      buf[pos++] = (hi >>> 16) & 0xff;
      buf[pos++] = (hi >>> 8) & 0xff;
      buf[pos++] = hi & 0xff;
      buf[pos++] = lo >>> 24;
      buf[pos++] = (lo >>> 16) & 0xff;
      buf[pos++] = (lo >>> 8) & 0xff;
      buf[pos++] = lo & 0xff;
    } else {
      bad('integer-out-of-range');
    }
  }

  function writeBytes(b) {
    const len = b.length;
    ensure(len);
    buf.set(b, pos);
    pos += len;
  }

  function writeString(s) {
    const byteLen = utf8ByteLength(s);
    writeHeadNum(3, byteLen);
    ensure(byteLen);
    if (byteLen === s.length) {
      for (let i = 0; i < byteLen; i++) buf[pos++] = s.charCodeAt(i);
    } else {
      const res = utf8Enc.encodeInto(s, buf.subarray(pos, pos + byteLen));
      pos += res.written;
    }
  }

  function writeKeyedEntries(keyed, depth) {
    const n = keyed.length;
    if (n > 1) {
      keyed.sort(compareKeyedEntries);
      for (let i = 1; i < n; i++) {
        if (compareKeys(keyed[i - 1][0], keyed[i][0]) === 0) bad('map-key-duplicate');
      }
    }
    writeHeadNum(5, n);
    for (let i = 0; i < n; i++) {
      const kb = keyed[i][0];
      writeHeadNum(3, kb.length);
      writeBytes(kb);
      item(keyed[i][1], depth + 1);
    }
  }

  function item(v, depth) {
    if (depth > MAX_DEPTH) bad('too-deep');
    if (v === null) { ensure(1); buf[pos++] = 0xf6; return; }
    if (v === true || v === false) { ensure(1); buf[pos++] = v ? 0xf5 : 0xf4; return; }
    if (typeof v === 'number') {
      if (!Number.isSafeInteger(v)) bad('number-not-a-safe-integer');
      if (v >= 0) writeHeadNum(0, v);
      else writeHeadNum(1, -1 - v);
      return;
    }
    if (typeof v === 'bigint') {
      if (v >= 0n) writeHeadBig(0, v);
      else writeHeadBig(1, -1n - v);
      return;
    }
    if (typeof v === 'string') { writeString(v); return; }
    if (v instanceof Uint8Array) { writeHeadNum(2, v.length); writeBytes(v); return; }
    if (sink && v === sink.array) {
      const len = sink.array.length;
      if (!Number.isSafeInteger(len) || len < 0) bad('invalid-array-length');
      writeHeadNum(4, len);
      let count = 0;
      for (const row of sink.array) {
        if (++count > len) bad('invalid-array-length');
        const start = emitted + pos;
        item(sink.prepare(row), depth + 1);
        if (sink.maxRowBytes !== undefined && emitted + pos - start > sink.maxRowBytes) bad('value-too-large');
      }
      if (count !== len) bad('invalid-array-length');
      return;
    }
    if (Array.isArray(v)) {
      const len = v.length;
      writeHeadNum(4, len);
      for (let i = 0; i < len; i++) item(v[i], depth + 1);
      return;
    }
    if (v && typeof v === 'object') {
      if (v instanceof Map) {
        const n = v.size;
        if (n === 0) { ensure(1); buf[pos++] = 0xa0; return; }
        const keyed = new Array(n);
        let idx = 0;
        for (const [k, x] of v.entries()) {
          if (typeof k !== 'string') bad('map-key-not-text');
          keyed[idx++] = [encodeKeyBytes(k), x];
        }
        writeKeyedEntries(keyed, depth);
        return;
      }
      const keys = Object.keys(v);
      if (keys.length === 1 && keys[0] === 'cid' && v.cid instanceof Uint8Array) {
        checkCidBytes(v.cid);
        ensure(2);
        buf[pos++] = 0xd8;
        buf[pos++] = 0x2a;
        writeHeadNum(2, v.cid.length + 1);
        ensure(v.cid.length + 1);
        buf[pos++] = 0x00;
        buf.set(v.cid, pos);
        pos += v.cid.length;
        return;
      }
      if (Object.getPrototypeOf(v) === Object.prototype) {
        const n = keys.length;
        if (n === 0) { ensure(1); buf[pos++] = 0xa0; return; }
        if (n === 1) {
          const k = keys[0];
          const kb = encodeKeyBytes(k);
          ensure(1);
          buf[pos++] = 0xa1;
          writeHeadNum(3, kb.length);
          writeBytes(kb);
          item(v[k], depth + 1);
          return;
        }
        const keyed = new Array(n);
        for (let i = 0; i < n; i++) {
          const k = keys[i];
          keyed[i] = [encodeKeyBytes(k), v[k]];
        }
        writeKeyedEntries(keyed, depth);
        return;
      }
    }
    bad('value-not-encodable');
  }

  item(value, 0);
  if (sink && pos) sink.write(buf.subarray(0, pos));
  return buf.slice(0, sink ? 0 : pos);
}
