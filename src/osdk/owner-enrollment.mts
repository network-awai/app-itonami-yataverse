// A managed first-owner invitation is the authority. Device-local signatures
// describe a single holder's enrollment, never authority over the company.
import {base64url, CompactEncrypt, compactDecrypt} from 'jose';
import {authorizeOwner, digest, presentationBytes, type Directory, type Organization} from './organization-admission.mts';
import {organizationOwner, type Host, type Entry} from './organization-owner.mts';
import {createDrivePackClient} from '../drive-packs.mts';
import {verifyReceiptInput} from '../verify-receipt.mts';
import {encodeCarV1,parseCar} from '../car.mts';
import {rawCid} from '../cid.mts';

type Invitation = Pick<Organization,'org'|'name'|'holder'|'before'>;
export type Policy = Directory & {registrations?:Invitation[]};
type EnrollmentHost = Host & {directory():Promise<Policy>};
const schema='awai.ontology.enrollment.v1';
const hash=(a:unknown)=>digest(JSON.stringify(a));
const encoder=new TextEncoder();
const decoder=new TextDecoder('utf8',{fatal:true});
const encode=base64url.encode;
function requireValid(ok:unknown):asserts ok { if (!ok) throw Error('enrollment-denied'); }
export function invitationId(i:Invitation){
  requireValid(i && Object.keys(i).sort().join() === 'before,holder,name,org' &&
    typeof i.org==='string' && /^[a-z0-9][a-z0-9.-]{0,80}$/.test(i.org) &&
    typeof i.name==='string' && i.name.trim() && i.name.length<=100 &&
    !/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(i.name) &&
    typeof i.holder==='string' && /^did:key:z[1-9A-HJ-NP-Za-km-z]{20,110}$/.test(i.holder) &&
    Number.isSafeInteger(i.before) && i.before>0 && i.before<1e12);
  return hash([schema,i.org,i.name,i.holder,i.before]);
}
export function policyOptions(d:Policy) {
  const invites=d.registrations??[];
  requireValid(Array.isArray(invites) && Array.isArray(d.organizations) &&
    Array.isArray(d.revoked) && d.revoked.every(x=>typeof x==='string'));
  const all=[...invites,...d.organizations];
  requireValid(all.length<=64 && new Set(all.map(i=>i.org)).size===all.length);
  return invites.map(i=>({id:invitationId(i),org:i.org,name:i.name}));
}

async function seal(key:CryptoKey, data:unknown) {
  const payload=encoder.encode(JSON.stringify(data));
  try {
    return await new CompactEncrypt(payload).setProtectedHeader({alg:'dir',enc:'A256GCM',typ:schema}).encrypt(key);
  } finally {payload.fill(0);}
}
async function unseal(key:CryptoKey, token:string) {
  const {plaintext,protectedHeader}=await compactDecrypt(token,key,{
    keyManagementAlgorithms:['dir'],contentEncryptionAlgorithms:['A256GCM']});
  try {
    requireValid(protectedHeader.typ===schema && plaintext.length<16384);
    return JSON.parse(decoder.decode(plaintext));
  } finally {plaintext.fill(0);}
}
async function codeKey(code:string) {
  requireValid(typeof code==='string' && /^[a-f0-9]{64}$/.test(code));
  const raw=Buffer.from(code,'hex');
  try {return await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);}
  finally {raw.fill(0);}
}
async function issue(i:Invitation) {
  const signing=()=>crypto.subtle.generateKey('Ed25519',false,['sign','verify']) as Promise<CryptoKeyPair>;
  const issuer=await signing(), proof=await signing();
  const pair=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
  const {x,y}=await crypto.subtle.exportKey('jwk',pair.publicKey);
  const pub=async(k:CryptoKeyPair)=>encode(new Uint8Array(await crypto.subtle.exportKey('raw',k.publicKey)));
  const o:Organization={...i,issuer:await pub(issuer),nextKey:await pub(proof),
    signature:'',seal:'',recovery:{x:x!,y:y!}};
  const bytes=presentationBytes(o);
  const sign=async(k:CryptoKeyPair)=>encode(new Uint8Array(await crypto.subtle.sign('Ed25519',k.privateKey,bytes)));
  o.signature=await sign(issuer);
  o.seal=await sign(proof);
  return {o,key:pair.privateKey};
}

export async function ownerEnrollment(host:EnrollmentHost, id:string) {
  const {account,expires}=host.identity;
  async function current(){
    const policy=await host.directory() as Policy;
    policyOptions(policy);
    const i=policy.registrations?.find(x=>invitationId(x)===id);
    requireValid(i && i.holder===account && i.before*1000>Date.now() &&
      !policy.revoked.includes(id) && Number.isSafeInteger(expires) && expires>Date.now() &&
      host.identity.account===account && host.identity.expires===expires);
    return {i:structuredClone(i),revoked:policy.revoked};
  }
  const {i}=await current();
  const slot=hash([schema,i.org,account]);
  const wrapping=await host.localKey(slot);
  requireValid(!wrapping.extractable && wrapping.algorithm.name==='AES-GCM' &&
    (wrapping.algorithm as AesKeyAlgorithm).length===256);
  const guard=async(o:Organization)=>{
    const {revoked}=await current();
    requireValid(o.org===i.org && o.name===i.name && o.holder===account && o.before===i.before);
    const directory={organizations:[o],revoked};
    await authorizeOwner(directory,i.org,account);
    return directory;
  };
  const packs=createDrivePackClient({origin:'https://yataverse.com',capability:host.capability,
    sha256:digest,broker:{async invoke(operation,request){
      await current();
      const result=await host.broker.invoke(operation,request);
      await current();
      return result;
    }}});
  async function stage(o:Organization, existing?:Entry) {
    let pending=existing;
    const owner=await organizationOwner({...host,directory:()=>guard(o),
      read:async()=>pending, create:async(_,entry)=>{requireValid(!pending);pending=entry;}},i.org);
    return {owner,record:()=>pending};
  }
  async function activate(o:Organization,entry:Entry,backupId:string) {
    const wrapped=await seal(wrapping,{id,o,entry,backupId});
    await guard(o);
    await host.create(slot,{wrapped,recoveryId:backupId});
    const saved=await host.read(slot);
    requireValid(saved?.wrapped===wrapped && saved.recoveryId===backupId);
    await guard(o);
  }
  async function vacant(){
    await current();
    requireValid(!await host.read(slot));
  }
  async function readBackup(key:CryptoKey,backupId:string) {
    requireValid(/^[a-f0-9]{64}$/.test(backupId));
    const bytes=await packs.download(backupId);
    requireValid(bytes.length<=32768);
    const {blocks,roots}=parseCar(bytes,{maxBlocks:1});
    requireValid(blocks.length===1 && roots.length===1 && blocks[0].cid===roots[0] && rawCid(blocks[0].bytes)===roots[0]);
    const m=await unseal(key,decoder.decode(blocks[0].bytes));
    requireValid(m.id===id);
    await guard(m.o);
    const encoded=base64url.decode(m.pkcs8);
    try {
      const privateKey=await crypto.subtle.importKey('pkcs8',encoded,{name:'ECDH',namedCurve:'P-256'},false,['deriveBits']);
      const staged=await stage(m.o);
      const result=await staged.owner.recover(m.recoveryId,privateKey);
      requireValid(result.basisCid===m.basisCid);
      return {entry:staged.record()!,o:m.o,basisCid:result.basisCid};
    } finally {encoded.fill(0);}
  }
  async function open(){
    await current();
    const stored=await host.read(slot);
    if (!stored) return;
    const {id:bound,o,entry,backupId}=await unseal(wrapping,stored.wrapped);
    requireValid(bound===id && stored.recoveryId===backupId);
    return {owner:(await stage(o,entry)).owner,backupId};
  }
  return {
    async existing(){
      const active=await open();
      return active && {backupId:active.backupId,basisCid:(await active.owner.existing())!.basisCid};
    },
    async query(sql:string){
      const active=await open();
      requireValid(active);
      return active.owner.query(sql);
    },
    async restore(backupId:string, code:string){
      await vacant();
      const restored=await readBackup(await codeKey(code),backupId);
      await activate(restored.o,restored.entry,backupId);
      return {backupId,basisCid:restored.basisCid};
    },
    async validateOnly(bytes:Uint8Array) {
      await vacant();
      requireValid(bytes instanceof Uint8Array && bytes.length<=8388608);
      return hash([schema,id,expires,digest(bytes)]);
    },
    async validateAndExecute(bytes:Uint8Array,validation:string,confirm:(code:string)=>Promise<boolean>){
      requireValid(bytes instanceof Uint8Array && bytes.length<=8388608);
      const input=Uint8Array.from(bytes);
      try {
        requireValid(hash([schema,id,expires,digest(input)])===validation);
        await vacant();
        const {o,key}=await issue(i);
        const {owner}=await stage(o);
        const plan=await owner.validateOnly(input);
        const random=crypto.getRandomValues(new Uint8Array(32));
        const code=Buffer.from(random).toString('hex');
        random.fill(0);
        requireValid(await confirm(code)===true);
        await vacant();
        const secret=await codeKey(code);
        const result=await owner.validateAndExecute(input,plan.validation);
        const pkcs8=new Uint8Array(await crypto.subtle.exportKey('pkcs8',key));
        let token:string;
        try {token=await seal(secret,{id,o,...result,pkcs8:encode(pkcs8)});}
        finally {pkcs8.fill(0);}
        const blob=encoder.encode(token);
        const cid=rawCid(blob);
        const file=encodeCarV1([cid],[{cid,bytes:blob}]);
        await guard(o);
        const backupId=await packs.publish(file,async receipt=>{
          const r=await verifyReceiptInput(receipt,host.receiptKeys,{file,kind:'drive-pack'});
          requireValid(r.storeClass==='edge-gateway');
        });
        // Prove independent recovery before the only persistent change to the catalog.
        const test=await readBackup(secret,backupId);
        requireValid(test.basisCid===result.basisCid);
        await activate(test.o,test.entry,backupId);
        return {backupId,basisCid:result.basisCid};
      } finally {input.fill(0);}
    },
  };
}
