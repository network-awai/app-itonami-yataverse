import { readCipherResult, type CipherAuthority, type CipherPrincipal } from './cipher-encryption.mts';
import { cipherChannel } from './cipher-text.mts';
import type { EvalContext } from './query.mts';
import { StoreError } from './store.mts';

export const CIPHER_TEXT_ROUTE = /^\/api\/v2\/ontologies\/([A-Za-z0-9_.-]+)\/objects\/([^/]+)\/([^/]+)\/ciphertexts\/([^/]+)\/decrypt$/;

type Principal = CipherPrincipal & { ontologyRid: string };

const authorityEndpoint = 'https://cipher-authority.invalid/v1/decrypt';
const denied = () => new StoreError(403, 'PERMISSION_DENIED', 'DecryptCipherTextPermissionDenied');
const unavailable = () => new StoreError(503, 'UNAVAILABLE', 'CipherAuthorityUnavailable');

export async function decryptCipherText(
  store: EvalContext['store'], route: RegExpExecArray, authority: CipherAuthority | undefined,
  principal: Principal | undefined, branch: string, signal?: AbortSignal,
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
  if (!authority || !principal?.issuer || !principal.subject) throw unavailable();

  let response: Response;
  try {
    response = await authority.fetch(authorityEndpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      // A private service binding grants transport access. The key holder must
      // still authorize this principal for each channel, operation and cell.
      body: JSON.stringify({ issuer: principal.issuer, subject: principal.subject, clientId: principal.clientId,
        ontologyRid: principal.ontologyRid, channelRid, ciphertext, objectType: type.apiName, primaryKey, property, branch }),
      redirect: 'manual',
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(5000)]) : AbortSignal.timeout(5000),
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
    const result = await readCipherResult(response);
    if (!result || typeof result !== 'object' || !('plaintext' in result) || typeof result.plaintext !== 'string') throw unavailable();
    return { plaintext: result.plaintext };
  } catch {
    throw unavailable();
  }
}
