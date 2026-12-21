import test from 'node:test';
import assert from 'node:assert/strict';
import {initialSnapshot} from '../../src/osdk/organization-owner.mts';
import {invitationId,ownerEnrollment,policyOptions,type Policy} from '../../src/osdk/owner-enrollment.mts';
import {handle} from '../../worker/src/index.mts';
import {ENV,NOW,fakeStore,RECEIPT_KEY} from '../worker-fixtures.mts';

const invite={org:'sample',name:'Sample Inc',holder:'did:key:z6MkhaXgBZDvotDkL5257faizDmL7vEwy1FByd4VCxgJQYq',before:4102444800};
const id=invitationId(invite);

function fixture(){
  const policy:Policy={organizations:[],registrations:[{...invite}],revoked:[]};
  const store=fakeStore(),calls:string[]=[];
  async function device(){
    const entries=new Map();
    const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
    const host={identity:{account:invite.holder,expires:Date.now()+60000},directory:async()=>policy,
      capability:'test',receiptKeys:RECEIPT_KEY.keys,localKey:async()=>key,
      read:async scope=>entries.get(scope),create:async(scope,entry)=>{assert(!entries.has(scope));entries.set(scope,entry);},
      broker:{async invoke({operation},{input,init}){
        calls.push(operation);
        return handle(new Request(input,init),ENV,{fetchImpl:store.fetchImpl,now:NOW});
      }}};
    return {host,entries};
  }
  return {device,policy,calls,store};
}
const sql='SELECT * FROM owner__Note';
test('first owner enrollment, sealed dango, recovery from a separate device and revocation',async()=>{
  const {device,policy,calls,store}=fixture();
  const first=await device();
  const active=await ownerEnrollment(first.host,id);
  const source=initialSnapshot();
  const validation=await active.validateOnly(source);
  assert.equal(calls.length,0);
  let recovery='';
  const saved=await active.validateAndExecute(source,validation,async value=>{recovery=value;return true;});
  assert.equal(first.entries.size,1);
  assert.equal(calls.filter(c=>c==='upload').length,3);
  assert.equal(recovery.length,64);
  for(const file of [...store.objects.values(),Buffer.from(JSON.stringify([...first.entries]))]){
    for(const sensitive of [invite.name,invite.holder,saved.basisCid,recovery,'owner.Note','pkcs8']){
      assert(!Buffer.from(file).includes(sensitive));
    }
  }
  const reopened=await ownerEnrollment(first.host,id);
  assert.deepEqual(await reopened.existing(),saved);
  await assert.rejects(reopened.validateOnly(source));
  const fresh=await device();
  const second=await ownerEnrollment(fresh.host,id);
  await assert.rejects(second.restore(saved.backupId,'0'.repeat(64)));
  assert.equal(fresh.entries.size,0);
  assert.deepEqual(await second.restore(saved.backupId,recovery),saved);
  assert.deepEqual((await second.query(sql)).rows,[]);
  await assert.rejects(second.query('SELECT * FROM other__Note'));
  policy.revoked.push(id);
  const count=calls.length;
  await assert.rejects(second.query(sql));
  await assert.rejects(reopened.existing());
  await assert.rejects(ownerEnrollment((await device()).host,id));
  assert.equal(calls.length,count);
});
test('unknown, duplicate, wrong-DID and expired grants fail before consent or writes',async()=>{
  const {device,policy,calls}=fixture();
  const {host}=await device();
  await assert.rejects(ownerEnrollment(host,'other'));
  await assert.rejects(ownerEnrollment({...host,identity:{...host.identity,account:'other'}},id));
  await assert.rejects(ownerEnrollment({...host,identity:{...host.identity,expires:1}},id));
  assert.throws(()=>policyOptions({...policy,registrations:[invite,invite]}));
  policy.registrations=[{...invite,before:1}];
  await assert.rejects(ownerEnrollment(host,invitationId(policy.registrations[0])));
  assert.equal(calls.length,0);
});
test('validation is bound to source and policy, consent cannot be skipped',async()=>{
  const {device,policy,calls}=fixture();
  const {host,entries}=await device();
  const active=await ownerEnrollment(host,id);
  const bytes=initialSnapshot();
  const v=await active.validateOnly(bytes);
  await assert.rejects(active.validateAndExecute(bytes.slice(1),v,async()=>true));
  await assert.rejects(active.validateAndExecute(bytes,v,async()=>false));
  await assert.rejects(active.validateAndExecute(bytes,v,async()=>{policy.registrations=[];return true;}));
  assert.equal(entries.size,0);
  assert.deepEqual(calls,[]);
});
test('withdrawn invitation during last pack prevents activation',async()=>{
  const {device,policy,calls}=fixture();
  const {host,entries}=await device();
  const invoke=host.broker.invoke;
  host.broker.invoke=async(...args)=>{
    const reply=await invoke(...args);
    if(calls.filter(c=>c==='upload').length===3)policy.revoked.push(id);
    return reply;
  };
  const active=await ownerEnrollment(host,id);
  const bytes=initialSnapshot();
  await assert.rejects(active.validateAndExecute(bytes,await active.validateOnly(bytes),async()=>true));
  assert.equal(calls.filter(c=>c==='upload').length,3);
  assert.equal(entries.size,0);
});
test('interrupted readback leaves no active registration and retry can succeed',async()=>{
  const {device,calls}=fixture();
  const {host,entries}=await device();
  const invoke=host.broker.invoke;
  host.broker.invoke=async(...args)=>{
    if (calls.filter(c=>c==='upload').length===3) throw Error('offline');
    return invoke(...args);
  };
  const active=await ownerEnrollment(host,id);
  const bytes=initialSnapshot();
  await assert.rejects(active.validateAndExecute(bytes,await active.validateOnly(bytes),async()=>true));
  assert.equal(entries.size,0);
  host.broker.invoke=invoke;
  const saved=await active.validateAndExecute(bytes,await active.validateOnly(bytes),async()=>true);
  assert.deepEqual(await active.existing(),saved);
});
