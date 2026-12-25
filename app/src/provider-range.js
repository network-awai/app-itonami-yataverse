// The range a provider signs for the node on the same computer (AWAI-3131). The rules are those of
// network-awai/network-awai-apex ontology/otehon/provider-range.mts; the node checks everything again.
export const NODE = 'http://127.0.0.1:17431';
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function base58(bytes) {
  let n = bytes.reduce((x, b) => x * 256n + BigInt(b), 0n), out = '';
  for (; n > 0n; n /= 58n) out = B58[Number(n % 58n)] + out;
  return '1'.repeat([...bytes].findIndex((b) => b !== 0)) + out;
}
export const didOf = (publicKey) => 'did:key:z' + base58(Uint8Array.of(0xed, 1, ...publicKey));
export function canonicalJson(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
  return JSON.stringify(value);
}
export const payloadOf = (range) => new TextEncoder().encode('awai.supply.range.v1\n' + canonicalJson(range));
const base64url = (bytes) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

/** The key never leaves the browser's own store: it was made so that it cannot be read out, only used. */
export async function ownerOf(pair) { return { did: didOf(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))), pair }; }
export const makePair = () => crypto.subtle.generateKey({ name: 'Ed25519' }, false, ['sign', 'verify']);
export async function signRange(owner, range) {
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, owner.pair.privateKey, payloadOf(range)));
  return { body: range, sigs: [{ did: owner.did, sig: base64url(sig) }] };
}
export const minutes = (clock) => { const [h, m] = clock.split(':').map(Number); return h * 60 + m; };
export const clock = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export async function ask(method, body = {}, fetcher = fetch) {
  const res = await fetcher(`${NODE}/rpc/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(3000) });
  return res.json();
}
