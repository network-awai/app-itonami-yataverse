import { base64url, CompactEncrypt, compactDecrypt } from 'jose';
import { isPublicMediaReference, type PublicMediaReference } from '../../src/osdk/media-references.mts';
import type { EvalContext } from '../../src/osdk/query.mts';
import { StoreError, type PrimaryKey } from '../../src/osdk/store.mts';
import { mediaReferenceKey } from './foundry-media-uploads.mts';

const age = 5 * 60 * 1000;
const tokenType = 'yataverse-media-item-read-v1';
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

type MediaPrincipal = { ontologyRid: string; subject: string; clientId?: string; issuer: string };
type Selection = { branch?: string; scenarioRid?: string };
type Locator = Selection & {
  type: string; key: PrimaryKey; property: string;
  reference: PublicMediaReference; expires: number;
};
type Envelope = Locator & { principal: string };
type ObjectView = Pick<EvalContext['store'], 'model' | 'get'>;
type WireRow = Record<string, unknown>;

export const invalidMediaReadToken = () => new StoreError(403, 'PERMISSION_DENIED', 'InvalidMediaItemReadToken');

const record = (value: unknown): value is WireRow => value !== null && typeof value === 'object' && !Array.isArray(value);
const validKey = (value: unknown): value is PrimaryKey =>
  typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));

function resultRows(result: unknown): WireRow[] {
  const isObject = (entry: unknown): entry is WireRow => record(entry)
    && typeof (entry.__apiName ?? entry.$apiName) === 'string' && validKey(entry.__primaryKey ?? entry.$primaryKey);
  if (isObject(result)) return [result];
  if (!record(result)) return [];
  return Array.isArray(result.data) ? result.data.filter(isObject) : [];
}

export function mediaReadTokens(encodedKey: unknown, identity: MediaPrincipal, now: () => Date) {
  if (typeof encodedKey !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(encodedKey)) return undefined;
  const key = base64url.decode(encodedKey);
  if (base64url.encode(key) !== encodedKey) return undefined;
  const principal = JSON.stringify([identity.issuer, identity.ontologyRid, identity.subject, identity.clientId ?? null]);

  return {
    async open(token: string): Promise<Locator> {
      if (token.length > 8192) throw invalidMediaReadToken();
      try {
        const { plaintext, protectedHeader } = await compactDecrypt(token, key, {
          keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'],
        });
        const claims: Envelope = JSON.parse(decoder.decode(plaintext));
        if (protectedHeader.typ !== tokenType || claims.principal !== principal
            || !Number.isSafeInteger(claims.expires) || claims.expires <= now().getTime()
            || typeof claims.type !== 'string' || typeof claims.property !== 'string' || !validKey(claims.key)
            || (claims.branch !== undefined && typeof claims.branch !== 'string')
            || (claims.scenarioRid !== undefined && typeof claims.scenarioRid !== 'string')
            || !isPublicMediaReference(claims.reference)) throw invalidMediaReadToken();
        return claims;
      } catch {
        throw invalidMediaReadToken();
      }
    },
    async attach(result: unknown, selection: Selection, currentView: () => Promise<ObjectView>) {
      const rows = resultRows(result);
      if (!rows.some(row => Object.values(row).some(isPublicMediaReference))) return result;
      const store = await currentView();
      const expires = now().getTime() + age;
      const signed = new Map<WireRow, WireRow>();
      for (const row of rows) {
        const type = String(row.__apiName ?? row.$apiName);
        const primaryKey = (row.__primaryKey ?? row.$primaryKey) as PrimaryKey;
        if (!Object.hasOwn(store.model.objectTypes, type)) continue;
        const definition = store.model.objectTypes[type];
        for (const [property, reference] of Object.entries(row)) {
          if (!isPublicMediaReference(reference) || !Object.hasOwn(definition.properties, property)
              || definition.properties[property].dataType.type !== 'mediaReference') continue;
          const current = store.get(type, primaryKey)?.[property];
          if (!isPublicMediaReference(current) || mediaReferenceKey(current) !== mediaReferenceKey(reference)) continue;
          const payload = encoder.encode(JSON.stringify({
            type, key: primaryKey, property, reference, expires, principal, ...selection,
          } satisfies Envelope));
          // A long or unusual object key still has its regular ontology-backed media route.
          if (payload.length > 5500) continue;
          const token = await new CompactEncrypt(payload).setProtectedHeader({ alg: 'dir', enc: 'A256GCM', typ: tokenType }).encrypt(key);
          const output = signed.get(row) ?? { ...row };
          output[property] = { mimeType: reference.mimeType, reference: { type: 'mediaSetViewItem', mediaSetViewItem: {
            ...reference.reference.mediaSetViewItem, token,
          } } };
          signed.set(row, output);
        }
      }
      if (!signed.size || !record(result)) return result;
      return signed.get(result) ?? (Array.isArray(result.data)
        ? { ...result, data: result.data.map(row => signed.get(row) ?? row) } : result);
    },
  };
}
