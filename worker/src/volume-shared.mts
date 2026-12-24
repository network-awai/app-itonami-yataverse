// What the volume routes share (volume-commits.mts, volume-objects.mts, volume-plans.mts).
import crypto from 'node:crypto';

export type VolumeStore = { getVolumeObject(key: string): Promise<Response>; headVolumeObject(key: string): Promise<Response>; putVolumeObject(key: string, bytes: Uint8Array): Promise<Response> };
export type ReadCapped = (source: Request | Response, cap: number) => Promise<Uint8Array | null>;

export class StoreError extends Error {
  code: string; status: number;
  constructor(code: string, status = 502) { super(code); this.code = code; this.status = status; }
}
export const sha256Hex = (b: Uint8Array | string) => crypto.createHash('sha256').update(b).digest('hex');

/** An Ed25519 signature over `text`; key and signature in lower-case hex. */
export function verifyHex(key: unknown, text: string, sig: unknown): boolean {
  if (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key) || typeof sig !== 'string' || !/^[0-9a-f]{128}$/.test(sig)) return false;
  try {
    const pub = crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(key, 'hex').toString('base64url') }, format: 'jwk' });
    return crypto.verify(null, Buffer.from(text), pub, Buffer.from(sig, 'hex'));
  } catch { return false; }
}
/** <volume> is the SHA-256 of the key that signs for it, so nothing has to be registered. */
export const ownsVolume = (key: string, volume: string) => /^[0-9a-f]{64}$/.test(key) && sha256Hex(Buffer.from(key, 'hex')) === volume;
