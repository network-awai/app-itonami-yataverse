import { cipherChannel, validCipherChannel } from './cipher-text.mts';
import type { EvalContext } from './query.mts';
import { StoreError } from './store.mts';

const byObject = /^\/api\/v2\/ontologies\/([A-Za-z0-9_.-]+)\/objects\/([^/]+)\/([^/]+)\/ciphertexts\/([^/]+)\/encrypt$/;
const byType = /^\/api\/v2\/ontologies\/([A-Za-z0-9_.-]+)\/objectTypes\/([^/]+)\/ciphertexts\/([^/]+)\/encrypt$/;
export function matchCipherEncryption(path: string) {
  return byObject.exec(path) ?? byType.exec(path);
}

export type CipherAuthority = { fetch(url: string, init: RequestInit): Promise<Response> };
export type CipherPrincipal = { issuer: string; subject: string; clientId?: string };
const unavailable = () => new StoreError(503, 'UNAVAILABLE', 'CipherAuthorityUnavailable');
const invalid = () => new StoreError(400, 'INVALID_ARGUMENT', 'InvalidEncryptionRequest');

export async function readCipherResult(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw unavailable();
  const utf8 = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0, json = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 128 * 1024) throw unavailable();
      json += utf8.decode(value, { stream: true });
    }
    return JSON.parse(json + utf8.decode());
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

export async function encryptCipherText(
  store: EvalContext['store'], route: RegExpExecArray, url: URL, body: unknown,
  authority: CipherAuthority | undefined, principal: CipherPrincipal | undefined,
  ontologyRid: string, branch: string, signal?: AbortSignal, projected = false,
) {
  const instance = route.length === 5;
  const allowed = ['sdkPackageRid', 'sdkVersion', 'branch', 'preview', ...(instance ? ['cipherChannelStrategy'] : [])];
  for (const [name, value] of url.searchParams) {
    if (!allowed.includes(name) || !value || url.searchParams.getAll(name).length !== 1
        || (name === 'preview' && value !== 'true')) throw invalid();
  }
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 1
      || !('plaintext' in body) || typeof body.plaintext !== 'string') throw invalid();
  const strategy = url.searchParams.get('cipherChannelStrategy') ?? (instance ? 'PREFER_EXISTING' : 'DEFAULT_ONLY');
  if (!['PREFER_EXISTING', 'PREFER_DEFAULT', 'EXISTING_ONLY', 'DEFAULT_ONLY'].includes(strategy)) throw invalid();
  let parts: string[];
  try { parts = route.slice(2).map(decodeURIComponent); }
  catch { throw new StoreError(400, 'INVALID_ARGUMENT', 'InvalidPath'); }
  const type = store.type(parts[0]);
  const objectType = type.apiName, property = parts.at(-1)!;
  if (!Object.hasOwn(type.properties, property) || type.properties[property].dataType.type !== 'cipherText') {
    throw new StoreError(404, 'NOT_FOUND', 'PropertyNotFound', { objectType, property });
  }
  const primaryKey = instance ? store.primaryKey(objectType, parts[1]) : undefined;
  let existing: string | undefined;
  if (projected && primaryKey === undefined) throw new StoreError(404, 'NOT_FOUND', 'PropertyNotFound', { objectType, property });
  if (primaryKey !== undefined) {
    const row = store.get(objectType, primaryKey);
    if (!row) throw new StoreError(404, 'NOT_FOUND', 'ObjectNotFound', { objectType, primaryKey });
    // An omitted cell may be hidden by the reader's projection. Never infer
    // permission to use its default channel from an incomplete projection.
    if (projected && (!Object.hasOwn(row, property) || row[property] == null)) throw new StoreError(404, 'NOT_FOUND', 'CipherTextNotFound', { objectType, property });
    existing = cipherChannel(row[property]);
    if (row[property] != null && !existing) throw unavailable();
  }
  const configured = type.properties[property].defaultCipherChannelRid;
  if (configured !== undefined && !validCipherChannel(configured)) throw unavailable();
  const channelRid = strategy === 'EXISTING_ONLY' ? existing : strategy === 'DEFAULT_ONLY' ? configured
    : strategy === 'PREFER_DEFAULT' ? configured ?? existing : existing ?? configured;
  if (!channelRid) throw new StoreError(400, 'INVALID_ARGUMENT', 'CipherChannelNotResolvable', { objectType, property, strategy });
  if (!authority || !principal?.issuer || !principal.subject) throw unavailable();

  // Only the provisioned key holder can authorize and encrypt. Channel
  // preference is resolved once, never retried after denial.
  let response: Response;
  try {
    const timeout = AbortSignal.timeout(5000);
    response = await authority.fetch('https://cipher-authority.invalid/v1/encrypt', {
      method: 'POST', redirect: 'manual', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ issuer: principal.issuer, subject: principal.subject, clientId: principal.clientId,
        ontologyRid, objectType, primaryKey, property, branch, channelRid, plaintext: body.plaintext }),
    });
  } catch { throw unavailable(); }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 401 || response.status === 403) {
      throw new StoreError(403, 'PERMISSION_DENIED', 'UnauthorizedCipherOperation', { cipherChannel: channelRid });
    }
    if (response.status === 404) throw new StoreError(404, 'NOT_FOUND', 'CipherChannelNotFound', { cipherChannel: channelRid });
    throw unavailable();
  }
  try {
    const result = await readCipherResult(response);
    if (!result || typeof result !== 'object' || !('ciphertext' in result) || typeof result.ciphertext !== 'string'
        || cipherChannel(result.ciphertext) !== channelRid) throw unavailable();
    return { ciphertext: result.ciphertext };
  } catch { throw unavailable(); }
}
