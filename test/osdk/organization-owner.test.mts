import test from 'node:test';
import assert from 'node:assert/strict';
import {base64url} from 'jose';
import {initialSnapshot,organizationOwner} from '../../src/osdk/organization-owner.mts';
import {presentationBytes,authorizeOwner} from '../../src/osdk/organization-admission.mts';
import {handle} from '../../worker/src/index.mts';
import {ENV,NOW,fakeStore,RECEIPT_KEY} from '../worker-fixtures.mts';

// kotoba-lang/kotoba d07d665 lib/kotoba.dango/oracle dango.chain/root + present.
// Public fixture only, no production pins or private material.
const vector =
{
  "o": {
    "org": "demo",
    "name": "Sample",
    "holder": "did:key:z6MkhaXgBZDvotDkL5257faizDmL7vEwy1FByd4VCxgJQYq",
    "recovery": {
      "x": "CWhX_9fRsyDAjvmdPS9aQ7n1VFKrIjivcp3BDGaihY8",
      "y": "G-9x2jZK_gkSxQXm_RVvhN6yDd-Ei4RQrI0Xw8V7ruo"
    },
    "issuer": "iojj3XQJ8ZX9UtstPLpdcspnCb8dlBIb83SIAbQPb1w",
    "before": 4102444800,
    "nextKey": "gTl3Dqh9F19Wo1Rmw0x-zMuNipG07jeiXfYPW4_Js5Q",
    "signature": "MlvuZMK2GxCmafsHwVuANQ2RaOQs5HM8tJUxiN9M292UeVIH1OpThwbyZcuUHGBx-NLKjYV1mJEcs2CKwthiDw",
    "seal": "3YxtGTEcTFd2Ee9JTjRoSwKE5vDj_yR_8JsXkWLpnfyGNx6ZRJ2Rd3mB0RSbNO5cUHoxOEKfeakLstlTyHujDQ"
  },
  "cid": "bafyreiavuwte7wkvoscn2j5o6msjr4rysmamazugm7yym7xppfw6f3gkhq"
};
test('accepts the Kotoba dango oracle vector and rejects scope or authority changes',async()=>{
  const {o,cid}=vector;
  const admit=(entry=o,revoked:string[]=[],holder=o.holder)=>authorizeOwner({organizations:[entry],revoked},o.org,holder);
  assert.equal((await admit()).cid,cid);
  await assert.rejects(admit(o,[cid]));
  await assert.rejects(admit(o,[],'another'));
  for (const diff of [{caveats:[]},{before:0},{name:'Another'},{issuer:o.nextKey},{seal:o.signature},
    {signature:o.seal},{recovery:{x:o.recovery.y,y:o.recovery.x}}]) await assert.rejects(admit({...o,...diff}));
});
const recoveryKey=()=>crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},false,['deriveBits']);
async function signer(){
  const key=await crypto.subtle.generateKey('Ed25519',false,['sign','verify']);
  return {pub:base64url.encode(new Uint8Array(await crypto.subtle.exportKey('raw',key.publicKey))),
    sign:async b=>base64url.encode(new Uint8Array(await crypto.subtle.sign('Ed25519',key.privateKey,b)))};
}

async function fixture(){
  const recovery=await recoveryKey();
  const {x,y}=await crypto.subtle.exportKey('jwk',recovery.publicKey);
  const root=await signer(),next=await signer();
  const o={...vector.o,issuer:root.pub,nextKey:next.pub,recovery:{x:x!,y:y!}};
  const bytes=presentationBytes(o);
  o.signature=await root.sign(bytes);
  o.seal=await next.sign(bytes);
  const directory={organizations:[o],revoked:[] as string[]};
  const revoke=async()=>directory.revoked.push((await authorizeOwner(directory,o.org,o.holder)).cid);
  const store=fakeStore(),calls:string[]=[];
  const broker={async invoke({operation},{input,init}){
    calls.push(operation);
    return handle(new Request(input,init),ENV,{fetchImpl:store.fetchImpl,now:NOW});
  }};
  async function newHost() {
    const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
    const entries=new Map();
    const host={identity:{account:o.holder,expires:Date.now()+60000},capability:'test',broker,receiptKeys:RECEIPT_KEY.keys,
      directory:async()=>directory,localKey:async()=>key,read:async scope=>entries.get(scope),
      create:async(scope,entry)=>{assert(!entries.has(scope));entries.set(scope,entry);}};
    return {host,entries,owner:await organizationOwner(host,o.org)};
  }
  return {newHost,recovery,calls,directory,store,revoke};
}
const sql='SELECT * FROM owner__Note';
test('two signed encrypted packs, independent recovery and owner-only SQL',async()=>{
  const {newHost,recovery,calls,store,revoke}=await fixture();
  const {entries,owner}=await newHost();
  const input=initialSnapshot();
  const {validation,basisCid}=await owner.validateOnly(input);
  await assert.rejects(owner.validateAndExecute(input,'not-the-validation'));
  assert.deepEqual(calls,[]);
  const saved=await owner.validateAndExecute(input,validation);
  assert.equal(saved.basisCid,basisCid);
  assert.deepEqual(calls,['upload','download','download','upload','download','download']);
  assert.equal(entries.size,1);
  assert.deepEqual(await owner.existing(),saved);
  for(const file of store.objects.values()){
    for(const s of [vector.o.holder,basisCid,'owner.Note','private-owner']) assert(!Buffer.from(file).includes(s));
  }
  assert.deepEqual((await owner.query(sql)).rows,[]);
  await assert.rejects(owner.query('SELECT * FROM other__Note'));
  await assert.rejects(owner.validateOnly(input),/already-created/);
  const other=await newHost();
  await assert.rejects(other.owner.recover(saved.recoveryId,(await recoveryKey()).privateKey));
  assert.equal(other.entries.size,0);
  assert.deepEqual(await other.owner.recover(saved.recoveryId,recovery.privateKey),saved);
  assert.deepEqual((await other.owner.query(sql)).rows,[]);
  assert.notDeepEqual([...entries.values()],[...other.entries.values()]);
  await revoke();
  const n=calls.length;
  await assert.rejects(owner.query(sql));
  assert.equal(calls.length,n);
});
test('mid-flight withdrawal or failed backup cannot advance the catalog',async()=>{
  for(const stop of [1,4,6]){
    const {newHost,calls,revoke}=await fixture();
    const {host,owner,entries}=await newHost();
    const invoke=host.broker.invoke;
    host.broker.invoke=async(...args)=>{
      const response=await invoke(...args);
      if (calls.length===stop) await revoke();
      return response;
    };
    const bytes=initialSnapshot();
    const {validation}=await owner.validateOnly(bytes);
    await assert.rejects(owner.validateAndExecute(bytes,validation));
    assert.equal(calls.length,stop);
    assert.equal(entries.size,0);
  }
});

test('WebView build verifies receipt encoding and recovers a fresh owner vault',async()=>{
  const {build}=await import('esbuild');
  const {ontologyOptions}=await import('../../app/scripts/ontology-bundle.mts');
  const {fileURLToPath}=await import('node:url');
  const app=fileURLToPath(new URL('../../app/',import.meta.url));
  const bundle=await build({...ontologyOptions(app),entryPoints:[app+'../src/osdk/organization-owner.mts'],write:false});
  const web=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
  const {newHost,recovery}=await fixture();
  const owner=await web.organizationOwner((await newHost()).host,vector.o.org);
  const bytes=web.initialSnapshot();
  const {validation}=await owner.validateOnly(bytes);
  const saved=await owner.validateAndExecute(bytes,validation);
  const second=await web.organizationOwner((await newHost()).host,vector.o.org);
  assert.deepEqual(await second.recover(saved.recoveryId,recovery.privateKey),saved);
  assert.deepEqual((await second.query(sql)).rows,[]);
});
