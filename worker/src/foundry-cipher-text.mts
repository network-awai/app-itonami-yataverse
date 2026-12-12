import { cipherChannel } from '../../src/osdk/cipher-text.mts';
import type { EvalContext } from '../../src/osdk/query.mts';
import { StoreError } from '../../src/osdk/store.mts';

export const CIPHER_TEXT_ROUTE = /^\/api\/v2\/ontologies\/([A-Za-z0-9_.-]+)\/objects\/([^/]+)\/([^/]+)\/ciphertexts\/([^/]+)\/decrypt$/;

type CipherAuthority = { fetch(url: string, init: RequestInit): Promise<Response> };
type Principal = { ontologyRid: string; issuer: string; subject: string; clientId?: string };
type ReadBody = (response: Response, limit: number) => Promise<Uint8Array | null>;

const authorityEndpoint = 'https://cipher-authority.invalid/v1/decrypt';
const denied = () => new StoreError(403, 'PERMISSION_DENIED', 'DecryptCipherTextPermissionDenied');
const unavailable = () => new StoreError(503, 'UNAVAILABLE', 'CipherAuthorityUnavailable');

export async function decryptCipherText(
  store: EvalContext['store'], route: RegExpExecArray, authority: CipherAuthority | undefined,
  principal: Principal, branch: string, read: ReadBody, signal: AbortSignal,
) {
  let typeName: string, key: string, property: string;
  try {
    [typeName, key, property] = route.slice(2).map(decodeURIComponent);
  } catch {
    throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPath');
  }
  const type = store.type(typeName);
  const primaryKey = store.primaryKey(type.apiName, key);
  const row = store.get(type.apiName, primaryKey);
  if (!row) throw new StoreError(404, 'NOT_FOUND', 'ObjectNotFound', { objectType: type.apiName, primaryKey });
  if (!Object.hasOwn(type.properties, property) || type.properties[property].dataType.type !== 'cipherText') {
    throw new StoreError(404, 'NOT_FOUND', 'PropertyNotFound', { objectType: type.apiName, property });
  }
  const ciphertext = Object.hasOwn(row, property) ? row[property] : undefined;
  const channelRid = cipherChannel(ciphertext);
  if (!channelRid) throw new StoreError(404, 'NOT_FOUND', 'CipherTextNotFound', { objectType: type.apiName, property });
  if (!authority) throw unavailable();

  let response: Response;
  try {
    response = await authority.fetch(authorityEndpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      // A private service binding grants transport access. The key holder must
      // still authorize this principal for each channel, operation and cell.
      body: JSON.stringify({ ...principal, channelRid, ciphertext, objectType: type.apiName, primaryKey, property, branch }),
      redirect: 'manual',
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    });
  } catch {
    throw unavailable();
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 401 || response.status === 403 || response.status === 404) throw denied();
    throw unavailable();
  }

  try {
    const data = await read(response, 128 * 1024);
    if (!data) throw unavailable();
    const result: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
    if (!result || typeof result !== 'object' || !('plaintext' in result) || typeof result.plaintext !== 'string') throw unavailable();
    return { plaintext: result.plaintext };
  } catch {
    throw unavailable();
  }
}
