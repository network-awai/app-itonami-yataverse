import { base64url, compactDecrypt, CompactEncrypt } from 'jose';
import { verifyOntologySnapshot } from '../ontology.mts';

const contentType = 'yataverse-foundry-ontology-car+jwe';
type SnapshotOptions = NonNullable<Parameters<typeof verifyOntologySnapshot>[1]>;
type Limits = SnapshotOptions['limits'];

function encryptionKey(encoded: unknown): Uint8Array {
  if (typeof encoded !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(encoded)) {
    throw new Error('Invalid private Ontology CAR key');
  }
  const key = base64url.decode(encoded);
  if (key.length !== 32 || base64url.encode(key) !== encoded) throw new Error('Invalid private Ontology CAR key');
  return key;
}

export async function sealPrivateOntologyCar(car: Uint8Array, ontologyRid: string, encodedKey: unknown, limits?: Limits) {
  if (!/^ri\.[\w.-]+\.ontology\.[\w.-]+$/.test(ontologyRid)) throw new Error('Invalid Ontology RID');
  const key = encryptionKey(encodedKey);
  const { basisCid } = verifyOntologySnapshot(car, { limits });
  const envelope = await new CompactEncrypt(car).setProtectedHeader({
    alg: 'dir', enc: 'A256GCM', typ: contentType, ontologyRid, basisCid,
  }).encrypt(key);
  return { basisCid, envelope };
}

export async function openPrivateOntologyCar(envelope: Uint8Array, ontologyRid: string, basisCid: string,
  encodedKey: unknown, limits: Limits,
) {
  const { plaintext, protectedHeader } = await compactDecrypt(envelope, encryptionKey(encodedKey), {
    keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'],
  });
  if (protectedHeader.typ !== contentType || protectedHeader.ontologyRid !== ontologyRid || protectedHeader.basisCid !== basisCid) {
    throw new Error('Private Ontology CAR identity mismatch');
  }
  return verifyOntologySnapshot(plaintext, {
    expectedBasisCid: basisCid, limits, reuseVerifiedQuads: Boolean(limits?.objectPayload),
  });
}
