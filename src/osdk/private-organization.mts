// Trusted host only. Neither grants nor keys come from a SQL caller or the storage service.
import { createHash } from 'node:crypto';
import { CompactEncrypt, compactDecrypt } from 'jose';
import { encodeCarV1, parseCar } from '../car.mts';
import { rawCid } from '../cid.mts';
import { createDrivePackClient } from '../drive-packs.mts';
import { verifyReceiptInput } from '../verify-receipt.mts';
import { verifyOntologySnapshot } from '../ontology.mts';
import { executeSql } from '../ontology-sql.mts';
import { WORKER_SNAPSHOT_LIMITS as limits } from './snapshot-limits.mts';

const profile = 'yataverse.private-organization/v1';
const origin = 'https://yataverse.com';
const digest = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
const hash = (x: unknown) => digest(JSON.stringify(x));
const hex = /^[0-9a-f]{64}$/;
const identifier = /^[a-z][a-z0-9]{0,31}$/;
const deny = (): never => { throw Error('private-access-denied'); };

export type PrivateScope = {
  org: string; ontologyRid: string; basisCid: string; keyRef: string;
};
export type PrivateGrant = PrivateScope & {
  alias: string; subject: string; clientId: string; purpose: string; expiresAt: number;
  actions: ('query' | 'publish' | 'federate')[];
  // Each CAR is a single disclosure domain. There are no implicit/all-table grants.
  objectTypes: string[];
  packId?: string;
};
export type PrivateHost = {
  session: { subject: string; clientId: string; purpose: string };
  // Re-read the authenticated policy on each operation, including after asynchronous work.
  authorize: (alias: string) => PrivateGrant | undefined;
  key: (ref: string) => Promise<CryptoKey>;
  broker: Parameters<typeof createDrivePackClient>[0]['broker'];
  capability: string;
  receiptKeys: unknown;
};

function scope(g: PrivateScope) { return [profile, g.org, g.ontologyRid, g.basisCid, g.keyRef]; }
function verifySource(bytes: Uint8Array, basisCid: string) {
  if (bytes.length > limits.maxBytes) throw Error('private-car-too-large');
  return verifyOntologySnapshot(bytes, { expectedBasisCid: basisCid, limits });
}

// A compact JWE protected header is visible. Keep ALL routing data in the encrypted payload.
async function encrypt(bytes: Uint8Array, g: PrivateScope, key: CryptoKey) {
  const binding = Buffer.from(hash(scope(g)), 'hex');
  const plaintext = Buffer.concat([binding, bytes]);
  try {
    const jwe = await new CompactEncrypt(plaintext)
      .setProtectedHeader({ alg: 'dir', enc: 'A256GCM', typ: profile }).encrypt(key);
    const block = Buffer.from(jwe);
    const cid = rawCid(block);
    return encodeCarV1([cid], [{ cid, bytes: block }]);
  } finally { plaintext.fill(0); }
}

async function open(pack: Uint8Array, g: PrivateScope, key: CryptoKey) {
  const { roots, blocks } = parseCar(pack, { maxBlocks: 1 });
  if (roots.length !== 1 || blocks.length !== 1 || roots[0] !== blocks[0].cid ||
      rawCid(blocks[0].bytes) !== roots[0]) throw Error('invalid-private-pack');
  const { protectedHeader, plaintext } = await compactDecrypt(blocks[0].bytes, key, {
    keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'],
  });
  if (protectedHeader.typ !== profile ||
      Buffer.from(plaintext.subarray(0, 32)).toString('hex') !== hash(scope(g))) deny();
  return verifySource(plaintext.subarray(32), g.basisCid);
}

export function privateOrganizationClient(host: PrivateHost) {
  const client = createDrivePackClient({ origin, capability: host.capability, broker: host.broker, sha256: digest });
  function grant(alias: string, action: 'query' | 'publish') {
    const g = host.authorize(alias);
    if (!g || typeof alias !== 'string' || !identifier.test(alias) || g.alias !== alias ||
        ![g.org, g.keyRef, g.ontologyRid, g.basisCid, g.subject, g.clientId, g.purpose].every(
          v => typeof v === 'string' && v.trim() && v.length <= 256) ||
        !/^ri\.[\w.-]+\.ontology\.[\w.-]+$/.test(g.ontologyRid) ||
        g.subject !== host.session.subject || g.clientId !== host.session.clientId ||
        g.purpose !== host.session.purpose || !Number.isSafeInteger(g.expiresAt) ||
        g.expiresAt <= Date.now() || !Array.isArray(g.actions) || !g.actions.includes(action) ||
        !Array.isArray(g.objectTypes) || !g.objectTypes.length ||
        !g.objectTypes.every(t => typeof t === 'string' && /^[A-Za-z][A-Za-z0-9_]*$/.test(t)) ||
        (action === 'query' && (typeof g.packId !== 'string' || !hex.test(g.packId)))) return deny();
    return structuredClone(g);
  }
  function recheck(g: PrivateGrant, action: 'query' | 'publish') {
    if (hash(grant(g.alias, action)) !== hash(g)) deny();
  }
  async function resolveKey(g: PrivateGrant) {
    const key = await host.key(g.keyRef);
    if (key.type !== 'secret' || key.extractable !== false || key.algorithm.name !== 'AES-GCM' ||
        (key.algorithm as AesKeyAlgorithm).length !== 256) return deny();
    return key;
  }
  function prepare(alias: string, source: Uint8Array) {
    const g = grant(alias, 'publish');
    if (!(source instanceof Uint8Array) || source.length > limits.maxBytes) throw Error('private-car-too-large');
    const bytes = Uint8Array.from(source);
    const snapshot = verifySource(bytes, g.basisCid);
    // Publish the full CAR only when the writer is authorized for every object type.
    if (snapshot.registry.objectTypes.some(t => !g.objectTypes.includes(t.id))) deny();
    return { g, bytes, validation: hash([profile, 'publish', origin, g, digest(bytes)]) };
  }
  return Object.freeze({
    validateOnly(alias: string, source: Uint8Array) {
      return prepare(alias, source).validation;
    },
    async validateAndExecute(alias: string, source: Uint8Array, validation: string) {
      const p = prepare(alias, source);
      if (validation !== p.validation) throw Error('private-validation-mismatch');
      const key = await resolveKey(p.g);
      const pack = await encrypt(p.bytes, p.g, key);
      recheck(p.g, 'publish');
      let receipt: unknown;
      const packId = await client.publish(pack, async response => {
        const checked = await verifyReceiptInput(response, host.receiptKeys, { file: pack, kind: 'drive-pack' });
        if (checked.storeClass !== 'edge-gateway') throw Error('wrong-private-store-class');
        receipt = response;
      });
      // The first GET is checked by Drive. Reopen an independent fetch before advancing the catalog.
      recheck(p.g, 'publish');
      const restored = await open(await client.download(packId), p.g, key);
      recheck(p.g, 'publish');
      return { packId, basisCid: restored.basisCid, receipt };
    },
    async query(aliases: string[], sql: string) {
      if (!Array.isArray(aliases) || !aliases.length || aliases.length > 8 ||
          new Set(aliases).size !== aliases.length || typeof sql !== 'string') return deny();
      const grants = aliases.map(alias => grant(alias, 'query'));
      if (grants.length > 1 && grants.some(g => !g.actions.includes('federate'))) deny();
      for (const field of ['org', 'ontologyRid', 'keyRef'] as const) {
        if (new Set(grants.map(g => g[field])).size !== grants.length) deny();
      }
      // No storage access until the entire requested set has passed authorization.
      const tables = new Map();
      const keyHandles = new Set<CryptoKey>();
      for (const g of grants) {
        const key = await resolveKey(g);
        if (keyHandles.has(key)) deny();
        keyHandles.add(key);
        recheck(g, 'query');
        const pack = await client.download(g.packId!);
        recheck(g, 'query');
        const snap = await open(pack, g, key);
        for (const type of g.objectTypes) {
          const table = snap.tables.get(type.toLowerCase());
          const name = g.alias + '__' + type;
          if (!table || table.ontologyKind !== 'objectType' || table.name !== type ||
              tables.has(name.toLowerCase())) deny();
          // Never forward unfiltered facts, quads, registry, branches or unqualified aliases.
          tables.set(name.toLowerCase(), { ...table, name });
        }
      }
      for (const g of grants) recheck(g, 'query');
      const basisCid = rawCid(Buffer.from(JSON.stringify([profile, grants])));
      const result = executeSql({ tables, basisCid }, sql);
      for (const g of grants) recheck(g, 'query');
      return result;
    },
  });
}
