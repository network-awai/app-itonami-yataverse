import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOntologySnapshot } from '../../src/ontology.mts';
import { privateOrganizationClient, type PrivateGrant } from '../../src/osdk/private-organization.mts';
import { handle } from '../../worker/src/index.mts';
import { ENV, NOW, fakeStore, RECEIPT_KEY, receiptKey } from '../worker-fixtures.mts';

const session = {subject:'reader',clientId:'client',purpose:'audit'};
function input(name: string) {
  return buildOntologySnapshot({ id: name, includeDefaults:false,
    objectTypes:['RecordItem','Restricted'].map(id => ({id,name:id,key:['id'],attributes:{label:'string'}})),
    connectors:['RecordItem','Restricted'].map(objectType =>
      ({id:'test.'+objectType,name:objectType,objectType,status:'implemented'})),
    facts:[{id:'same',connectorId:'test.RecordItem',label:name},
      {id:'private',connectorId:'test.Restricted',label:'hidden'}],
  });
}
async function fixture() {
  const store = fakeStore();
  const grants = new Map<string, PrivateGrant>();
  const keys = new Map<string,CryptoKey>();
  const calls: string[] = [];
  const host = {session, capability:'test',receiptKeys:RECEIPT_KEY.keys,
    key: async (id: string) => keys.get(id)!,
    authorize: (id: string) => grants.get(id),
    broker: {async invoke({operation},{input,init}) {
      calls.push(operation);
      return handle(new Request(input,init),ENV,{fetchImpl:store.fetchImpl,now:NOW});
    }},
  };
  const client = privateOrganizationClient(host);
  async function prepare(alias: string) {
    const {carBytes:bytes,basisCid}=input('confidential-'+alias);
    const keyRef='vault-'+alias;
    keys.set(keyRef, await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']));
    const g: PrivateGrant = {...session,alias,org:'tenant-'+alias,keyRef,basisCid,
      ontologyRid:'ri.demo.ontology.'+alias,expiresAt:Date.now()+120000,
      actions:['publish','query','federate'],objectTypes:['RecordItem','Restricted']};
    grants.set(alias,g);
    const validation=client.validateOnly(alias,bytes);
    async function save() {
      const saved=await client.validateAndExecute(alias,bytes,validation);
      g.packId=saved.packId;
      g.objectTypes=['RecordItem'];
      return saved;
    }
    return {g,bytes,validation,save};
  }
  return {store,host,keys,grants,calls,client,prepare};
}
test('signed B2 pack readback and a scoped cross-organization join', async () => {
  const {store,client,calls,prepare}=await fixture();
  const a=await prepare('alpha'), b=await prepare('beta');
  assert.deepEqual(calls,[]);
  const {packId}=await a.save();
  assert.deepEqual(calls,['upload','download','download']);
  const pack=Buffer.from(store.objects.get('ipld/drive-packs/'+packId)!);
  assert.ok(pack.length);
  for(const value of [a.g.basisCid,a.g.org,a.g.ontologyRid,a.g.keyRef,'confidential-alpha']) {
    assert.equal(pack.includes(value),false);
  }
  await b.save();
  b.g.actions=['query'];
  const count=calls.length;
  await assert.rejects(client.query(['alpha','beta'],'SELECT * FROM alpha__RecordItem'),/denied/);
  assert.equal(calls.length,count);
  b.g.actions.push('federate');
  const result=await client.query(['alpha','beta'],
    'SELECT a.label AS firstlabel, b.label AS secondlabel FROM alpha__RecordItem a JOIN beta__RecordItem b ON a.id = b.id');
  assert.deepEqual(result.rows,[{firstlabel:'confidential-alpha',secondlabel:'confidential-beta'}]);
  for(const name of ['alpha__Restricted','RecordItem','ontology_facts','ontology_quads','beta__RecordItem']) {
    await assert.rejects(client.query(['alpha'],'SELECT * FROM '+name));
  }
  await assert.rejects(client.query(['alpha'],'DELETE FROM alpha__RecordItem'));
});
test('no partial results, no I/O on missing or expired authorization, no stale validation',async()=>{
  const {client,prepare,calls}=await fixture();
  const a=await prepare('alpha');
  await assert.rejects(client.validateAndExecute('alpha',a.bytes,'wrong'),/validation/);
  const b=await prepare('beta');
  b.g.actions=['query'];
  await assert.rejects(b.save(),/denied/);
  assert.equal(calls.length,0);
  await a.save();
  const n=calls.length;
  const q='SELECT * FROM alpha__RecordItem';
  await assert.rejects(client.query(['alpha','missing'],q),/denied/);
  for(const change of [{expiresAt:0},{clientId:'other'},{subject:'other'},{purpose:'other'},{actions:[]}]) {
    const original={...a.g};
    Object.assign(a.g,change);
    await assert.rejects(client.query(['alpha'],q),/denied/);
    Object.assign(a.g,original);
  }
  assert.equal(calls.length,n);
});
test('rejects substituted organization, basis, key, corrupted packs and untrusted receipts',async()=>{
  const {client,host,prepare,keys,store}=await fixture();
  const a=await prepare('alpha'), b=await prepare('beta');
  const {packId}=await a.save();
  const read=()=>client.query(['alpha'],'SELECT * FROM alpha__RecordItem');
  for(const change of [{org:b.g.org},{ontologyRid:b.g.ontologyRid},{basisCid:b.g.basisCid}]) {
    const old={...a.g};
    Object.assign(a.g,change);
    await assert.rejects(read());
    Object.assign(a.g,old);
  }
  const original=keys.get(a.g.keyRef)!;
  keys.set(a.g.keyRef,keys.get(b.g.keyRef)!);
  await assert.rejects(read());
  keys.set(a.g.keyRef,original);
  store.objects.set('ipld/drive-packs/'+packId,Buffer.from('broken'));
  await assert.rejects(read());
  host.receiptKeys=receiptKey().keys;
  await assert.rejects(b.save(),/unknown-key/);
});
test('revocation during download prevents a result',async()=>{
  const {client,host,grants,prepare}=await fixture();
  await (await prepare('alpha')).save();
  const invoke=host.broker.invoke;
  host.broker.invoke=async(...args)=>{ const response=await invoke(...args); grants.clear(); return response; };
  await assert.rejects(client.query(['alpha'],'SELECT * FROM alpha__RecordItem'),/denied/);
});
