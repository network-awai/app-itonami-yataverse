// Owner bootstrap. The host supplies a fresh account proof, managed configuration,
// an app-vault wrapping handle and an atomic create-only catalog.
import { CompactEncrypt, compactDecrypt } from 'jose';
import { buildOntologySnapshot, verifyOntologySnapshot } from '../ontology.mts';
import { encodeCarV1, parseCar } from '../car.mts';
import { rawCid } from '../cid.mts';
import { createDrivePackClient } from '../drive-packs.mts';
import { verifyReceiptInput } from '../verify-receipt.mts';
import { WORKER_SNAPSHOT_LIMITS as limits } from './snapshot-limits.mts';
import { privateOrganizationClient, type PrivateHost, type PrivateGrant } from './private-organization.mts';
import { authorizeOwner, clientId, digest, purpose, type Directory } from './organization-admission.mts';

const origin = 'https://yataverse.com';
const profile = 'awai.ontology.recovery.v1';
const utf8 = new TextEncoder();
const decode = new TextDecoder('utf-8',{fatal:true});
export type Entry = {wrapped:string; recoveryId:string};
export type Host = Pick<PrivateHost,'broker'|'receiptKeys'|'capability'> & {
  identity: {account:string; expires:number};
  directory(): Promise<Directory>;
  localKey(scope:string): Promise<CryptoKey>;
  read(scope:string): Promise<Entry | undefined>;
  create(scope:string, entry:Entry): Promise<void>;
};
const check = (ok:unknown) => { if (!ok) throw Error('owner-validation-failed'); };
const hash = (v:unknown) => digest(JSON.stringify(v));

export function initialSnapshot() {
  return buildOntologySnapshot({id:'private-owner',includeDefaults:false,
    objectTypes:[{id:'Note',name:'Note',key:['id'],attributes:{text:'string'}}],
    connectors:[{id:'owner.Note',name:'Note',objectType:'Note',status:'implemented'}],facts:[]}).carBytes;
}

export async function organizationOwner(host:Host, org:string) {
  const {account,expires} = host.identity;
  const {o,scope,cid} = await authorizeOwner(await host.directory(),org,account);
  const session = {subject:account,clientId,purpose};
  const expiresAt = Math.min(expires,o.before*1000);
  const checkTime = () => check(Number.isSafeInteger(expires) && expiresAt>Date.now() &&
    host.identity.account===account && host.identity.expires===expires);
  checkTime();
  async function current() {
    const now = await authorizeOwner(await host.directory(),org,account);
    checkTime();
    check(now.cid===cid && now.scope===scope);
  }
  const broker = {async invoke(operation,request) {
    await current();
    const response = await host.broker.invoke(operation,request);
    await current();
    return response;
  }};
  const packs = createDrivePackClient({origin,broker,capability:host.capability,sha256:digest});
  const local = await host.localKey(scope);
  check(!local.extractable && local.algorithm.name==='AES-GCM' && (local.algorithm as AesKeyAlgorithm).length===256);
  const recipient = await crypto.subtle.importKey('jwk',
    {kty:'EC',crv:'P-256',x:o.recovery.x,y:o.recovery.y}, {name:'ECDH',namedCurve:'P-256'},false,[]);
  const rid = 'ri.awai.ontology.'+scope;
  const fixed = {alias:'owner',org,ontologyRid:rid,...session,expiresAt};
  function client(grant:PrivateGrant, key:CryptoKey) {
    return privateOrganizationClient({broker,receiptKeys:host.receiptKeys,capability:host.capability,session,
      authorize:alias=>alias==='owner'?grant:undefined,key:async ref=>{check(ref===grant.keyRef);return key;}});
  }
  function plan(bytes:Uint8Array) {
    check(bytes instanceof Uint8Array && bytes.length<=limits.maxBytes);
    const snapshot = verifyOntologySnapshot(bytes,{limits});
    const types = snapshot.registry.objectTypes.map(t=>t.id);
    check(types.length>0);
    const validation = hash([profile,origin,cid,scope,expiresAt,snapshot.basisCid,digest(bytes),types]);
    return {validation,basisCid:snapshot.basisCid,types};
  }
  async function localSeal(plain:Uint8Array) {
    return new CompactEncrypt(plain).setProtectedHeader({alg:'dir',enc:'A256GCM',typ:profile}).encrypt(local);
  }
  async function open(jwe:string, recovery?:CryptoKey) {
    const {plaintext,protectedHeader} = await compactDecrypt(jwe,recovery??local,{
      keyManagementAlgorithms:[recovery?'ECDH-ES+A256KW':'dir'],contentEncryptionAlgorithms:['A256GCM']});
    try {
      check(protectedHeader.typ===profile && plaintext.length>32);
      const m = JSON.parse(decode.decode(plaintext.subarray(32)));
      check(m.scope===scope && /^[a-f0-9]{64}$/.test(m.packId) && Array.isArray(m.types));
      const key = await crypto.subtle.importKey('raw',plaintext.subarray(0,32),'AES-GCM',false,['decrypt']);
      const grant:PrivateGrant = {...fixed,actions:['query'],objectTypes:m.types,
        basisCid:m.basisCid,keyRef:m.keyRef,packId:m.packId};
      const wrapped = recovery ? await localSeal(plaintext) : jwe;
      return {reader:client(grant,key),grant,wrapped};
    } finally { plaintext.fill(0); }
  }
  async function activate(entry:Entry) {
    const {reader,grant} = await open(entry.wrapped);
    const first = grant.objectTypes[0];
    check(typeof first==='string' && /^[A-Za-z][A-Za-z0-9_]*$/.test(first));
    await reader.query(['owner'],'SELECT * FROM owner__'+first+' LIMIT 1');
    await current();
    await host.create(scope,entry);
    const stored = await host.read(scope);
    check(stored?.wrapped===entry.wrapped && stored.recoveryId===entry.recoveryId);
    await current();
    return {basisCid:grant.basisCid,recoveryId:entry.recoveryId};
  }
  async function vacant() {
    await current();
    if (await host.read(scope)) throw Error('owner-already-created');
  }
  return {
    async validateOnly(bytes:Uint8Array) {
      await vacant();
      return plan(bytes);
    },
    async validateAndExecute(source:Uint8Array, validation:string) {
      check(source instanceof Uint8Array && source.length<=limits.maxBytes);
      const bytes = Uint8Array.from(source);
      const {basisCid,types,validation:expected} = plan(bytes);
      check(validation===expected);
      await vacant();
      const grant:PrivateGrant={...fixed,basisCid,keyRef:crypto.randomUUID(),actions:['publish'],objectTypes:types};
      const raw = crypto.getRandomValues(new Uint8Array(32));
      let plain:Uint8Array|undefined;
      try {
        const key = await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);
        const writer = client(grant,key);
        const saved = await writer.validateAndExecute('owner',bytes,writer.validateOnly('owner',bytes));
        const metadata = utf8.encode(JSON.stringify({scope,keyRef:grant.keyRef,types,...saved}));
        plain = new Uint8Array(32+metadata.length);
        plain.set(raw); plain.set(metadata,32);
        const wrapped = await localSeal(plain);
        const backup = utf8.encode(await new CompactEncrypt(plain).setProtectedHeader({
          alg:'ECDH-ES+A256KW',enc:'A256GCM',typ:profile}).encrypt(recipient));
        const id = rawCid(backup);
        const file = encodeCarV1([id],[{cid:id,bytes:backup}]);
        const recoveryId = await packs.publish(file,async receipt=>{
          const r = await verifyReceiptInput(receipt,host.receiptKeys,{file,kind:'drive-pack'});
          check(r.storeClass==='edge-gateway');
        });
        return await activate({wrapped,recoveryId});
      } finally { raw.fill(0); plain?.fill(0); bytes.fill(0); }
    },
    async existing() {
      await current();
      const entry = await host.read(scope);
      if (!entry) return undefined;
      const {grant} = await open(entry.wrapped);
      await current();
      return {basisCid:grant.basisCid,recoveryId:entry.recoveryId};
    },
    async query(sql:string) {
      await current();
      const entry = await host.read(scope);
      if (!entry) throw Error('owner-not-created');
      const {reader} = await open(entry.wrapped);
      const result = await reader.query(['owner'],sql);
      await current();
      return result;
    },
    // The caller pins this ID from a trusted creation receipt, never a discovery result.
    async recover(recoveryId:string, privateKey:CryptoKey) {
      await vacant();
      check(!privateKey.extractable && privateKey.type==='private' && privateKey.algorithm.name==='ECDH');
      const {blocks,roots} = parseCar(await packs.download(recoveryId),{maxBlocks:1});
      check(roots.length===1 && blocks.length===1 && roots[0]===blocks[0].cid && rawCid(blocks[0].bytes)===roots[0]);
      const {wrapped} = await open(decode.decode(blocks[0].bytes),privateKey);
      return activate({wrapped,recoveryId});
    },
  };
}
