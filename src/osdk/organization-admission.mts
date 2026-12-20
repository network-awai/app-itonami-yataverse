// Strict single-root, no-caveat presentation of kotoba.dango. Reconstruct the only
// accepted kotoba.value.v1 bytes. Never interpret (or ignore) arbitrary caveats.
import { createHash } from 'node:crypto';
import { encodeDagCbor } from '../dag-cbor.mts';
import { cidFor, CODEC_DAG_CBOR } from '../cid.mts';
import { base64url } from 'jose';

export const clientId = 'network.awai.yataverse';
export const purpose = 'private-owner';
export const digest = (value: Uint8Array | string) => createHash('sha256').update(value).digest('hex');
export type Organization = {
  org: string; name: string; holder: string; recovery: {x:string; y:string};
  issuer: string; nextKey: string; before: number; signature: string; seal: string;
};
export type Directory = {organizations: Organization[]; revoked: string[]};
const did = /^did:key:z[1-9A-HJ-NP-Za-km-z]{20,110}$/;
function reject(): never { throw Error('organization-denied'); }
function decode(value:string, size:number) {
  if (typeof value !== 'string' || value.length > 100) reject();
  const bytes = base64url.decode(value);
  if (bytes.length !== size || base64url.encode(bytes) !== value) reject();
  return bytes;
}

export function ownerScope(o:Organization) {
  if (Object.keys(o).sort().join(',')!=='before,holder,issuer,name,nextKey,org,recovery,seal,signature' ||
      Object.keys(o.recovery).sort().join(',')!=='x,y') reject();
  const {x,y} = o.recovery;
  if (typeof o.org !== 'string' || !/^[a-z0-9][a-z0-9.-]{0,80}$/.test(o.org) ||
      typeof o.name !== 'string' || !o.name.trim() || o.name.length > 100 ||
      /[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(o.name) ||
      typeof o.holder !== 'string' || !did.test(o.holder) ||
      !Number.isSafeInteger(o.before) || o.before <= 0 || o.before >= 1e12) reject();
  decode(x,32); decode(y,32); decode(o.issuer,32);
  return digest(JSON.stringify(['awai.ontology.owner.v1',clientId,purpose,o.org,o.name,o.holder,o.issuer,x,y]));
}

export function presentationBytes(o:Organization) {
  const path = 'kotoba://storage/' + o.holder + '/ontology/' + ownerScope(o);
  // Ordered by encoded keyword length, then by bytes, as in dango.value/value->form.
  return encodeDagCbor([19,[
    [[5,'prev'],[0,null]],
    [[5,'grant'],[19,[
      [[5,'caps'],[18,[[16,[[5,'ontology/create'],[4,path]]]]]],
      [[5,'before'],[2,o.before]],
      [[5,'holder'],[4,o.holder]],
    ]]],
    [[5,'caveats'],[16,[]]],
    [[5,'next-key'],[7,decode(o.nextKey,32)]],
  ]]);
}

// The directory (including issuer pins and revocations) MUST come from OS policy.
export async function authorizeOwner(directory: Directory, org:string, account:string) {
  if (!Array.isArray(directory?.organizations) || directory.organizations.length > 64 ||
      !Array.isArray(directory.revoked) || !directory.revoked.every(x=>typeof x==='string')) reject();
  const matches = directory.organizations.filter(o=>o.org===org);
  if (matches.length !== 1 || matches[0].holder !== account) reject();
  const o = structuredClone(matches[0]);
  const bytes = presentationBytes(o);
  const cid = cidFor(bytes,CODEC_DAG_CBOR);
  if (directory.revoked.includes(cid) || o.issuer===o.nextKey) reject();
  for (const [key,signature] of [[o.issuer,o.signature],[o.nextKey,o.seal]]) {
    const pub = await crypto.subtle.importKey('raw',decode(key,32),'Ed25519',false,['verify']);
    if (!await crypto.subtle.verify('Ed25519',pub,decode(signature,64),bytes)) reject();
  }
  if (o.before * 1000 <= Date.now()) reject();
  // A display-name change must not open a new namespace. The signed policy still
  // commits to the exact label and recovery key shown at selection.
  const scope = digest(JSON.stringify(['awai.ontology.owner.v1',clientId,purpose,o.org,o.holder,o.issuer]));
  return {o,cid,scope};
}
