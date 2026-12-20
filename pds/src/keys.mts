// P-256 repo signing keys for the Aozora PDS (codex:aozora-pds-yataverse).
//
// The private key lives in the Secure Enclave of the 21mbp host (KeyCustody, ADR-0093). This
// Worker only ever sees the public key, as an ATProto Multikey (`zDn...`, multicodec p256-pub
// 0x1200, compressed point), and verifies every signature it is handed before it uses it.
// Signatures are ATProto "compact" ECDSA: r || s, 64 bytes, low-S, over SHA-256 of the message.
import { p256 } from '@noble/curves/p256';
import { sha256 } from '@noble/hashes/sha2.js';

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const P256_PUB = [0x80, 0x24];
const N = p256.CURVE.n;

export function base58btcEncode(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = '';
  while (n > 0n) { out = B58[Number(n % 58n)] + out; n /= 58n; }
  for (const b of bytes) { if (b !== 0) break; out = '1' + out; }
  return out;
}

export function base58btcDecode(s: string): Uint8Array | null {
  let n = 0n;
  for (const c of s) { const i = B58.indexOf(c); if (i < 0) return null; n = n * 58n + BigInt(i); }
  const bytes: number[] = [];
  while (n > 0n) { bytes.unshift(Number(n & 0xffn)); n >>= 8n; }
  for (const c of s) { if (c !== '1') break; bytes.unshift(0); }
  return Uint8Array.from(bytes);
}

/** 33-byte compressed P-256 point -> `z...` Multikey. */
export function p256Multikey(pub33: Uint8Array): string {
  if (pub33.length !== 33) throw new Error('expected a compressed P-256 key');
  p256.ProjectivePoint.fromHex(pub33); // throws on a point that is not on the curve
  return 'z' + base58btcEncode(Uint8Array.from([...P256_PUB, ...pub33]));
}

/** `z...` Multikey (or `did:key:z...`) -> 33-byte compressed P-256 point, or null. */
export function multikeyToP256(mk: string): Uint8Array | null {
  const s = typeof mk === 'string' && mk.startsWith('did:key:') ? mk.slice(8) : mk;
  if (typeof s !== 'string' || !s.startsWith('z') || s.length > 80) return null;
  const b = base58btcDecode(s.slice(1));
  if (!b || b.length !== 35 || b[0] !== P256_PUB[0] || b[1] !== P256_PUB[1]) return null;
  const pub = b.subarray(2);
  try { p256.ProjectivePoint.fromHex(pub); } catch { return null; }
  return pub;
}

/** SHA-256 fingerprint of the compressed public key, hex. Recorded in KeyCustody. */
export function keyFingerprint(pub33: Uint8Array): string {
  return Array.from(sha256(pub33), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** A 64-byte r||s signature with s folded into the lower half (ATProto requires low-S). */
export function toLowS(sig64: Uint8Array): Uint8Array {
  if (sig64.length !== 64) throw new Error('expected a 64-byte signature');
  let s = 0n;
  for (const b of sig64.subarray(32)) s = (s << 8n) | BigInt(b);
  if (s <= N / 2n) return sig64;
  s = N - s;
  const out = new Uint8Array(64);
  out.set(sig64.subarray(0, 32));
  for (let i = 63; i >= 32; i--) { out[i] = Number(s & 0xffn); s >>= 8n; }
  return out;
}

/** Verify a compact low-S signature over sha256(msg). High-S signatures are refused. */
export function verifyP256(pub33: Uint8Array, msg: Uint8Array, sig64: Uint8Array): boolean {
  if (!(sig64 instanceof Uint8Array) || sig64.length !== 64) return false;
  try { return p256.verify(sig64, sha256(msg), pub33, { lowS: true, prehash: false, format: 'compact' } as never); } catch { return false; }
}

export const b64url = {
  encode(bytes: Uint8Array): string {
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },
  decode(s: string): Uint8Array | null {
    if (typeof s !== 'string' || !/^[A-Za-z0-9_-]*$/.test(s)) return null;
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  },
};

/** Domain separation for the broker's proof of key possession to the relay. */
export const BROKER_HELLO_PREFIX = 'yataverse-pds-broker-hello\n';
