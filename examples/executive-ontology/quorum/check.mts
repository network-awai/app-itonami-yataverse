// Offline audit. The local-chain logs are observations, not a state proof.
import {readFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {decide,policy,hash} from './runtime.mts'
import {graph} from '../protocol.mts'
import {validate} from './verify.mts'

assert.equal(policy,'0x6550b0cf652f208b96ea0e67edc23163056fcf1496c83a8abf4c2bce82161708')
assert.equal(hash(readFileSync('transition.kotoba')),'0x98ee866a54edb76b306c70de1d3d68db62081c248d475eda1f8ff107220fcfe0')
const edges={open:{A:'A',B:'B',R:'R'},A:{R:'AR'},B:{R:'BR'}}
let checks=0
for(const [phase,{root}] of graph)for(const action of ['A','B','R']) {
  const role=action==='R'?'author':'editor'
  assert.equal(decide(phase,action,role,'1',root,root),edges[phase]?.[action]??'denied')
  assert.equal(decide(phase,action,'reader','1',root,root),'denied')
  assert.equal(decide(phase,action,role,'0',root,root),'denied')
  assert.equal(decide(phase,action,role,'1','wrong',root),'denied')
  checks+=4
}
const keys=new Set(),sessions=new Set()
for(const file of ['evidence.json','evidence-2.json','evidence-3.json',
  'evidence-dkg3.json','evidence-dkg4.json','evidence-dkg4-2.json','evidence-dkg4-3.json']){
  execFileSync(process.execPath,['verify.mts',file],{stdio:'inherit'})
  const e=JSON.parse(readFileSync(file,'utf8'))
  const {cluster:c}=e
  keys.add(c.publicKey)
  sessions.add(c.plans[0].message.session)
  assert.equal(e.policy,policy)
  assert.equal(e.schema,hash(graph.get('open')!.schema))
  const mon=e.txs[1].logs[0]
  assert.equal(mon.address,e.contract)
  assert.deepEqual(mon.topics.slice(1,3),[policy,e.schema])
  for(const [i,r] of e.records.entries()){
    const tx=e.txs[2+i]
    const log=tx.logs[0]
    assert.equal(log.address,e.contract)
    assert.equal(log.transactionHash,tx.tx)
    assert.equal(log.blockHash,tx.blockHash)
    assert.deepEqual(log.topics.slice(0,3),['0xb2c5237462f78712f4328a71079f205cbbd241e8ec78e0b265025e68fa683a20',r.op,policy])
    assert.equal(log.data.slice(0,130),r.entry+r.state.slice(2))
    assert.equal(e.replayErrors[i],'0x8577d26c'+r.op.slice(2))
    const altered=structuredClone(c)
    altered.plans[i].message.epoch='2'
    assert.throws(()=>validate(altered,e.contract))
  }
  if(file.includes('dkg')){
    assert.equal(c.dkg.size,file.includes('dkg4')?4:3)
    const altered=structuredClone(c)
    altered.dkg.transcript=hash('other')
    for(const p of altered.plans)p.message.transcript=altered.dkg.transcript
    assert.throws(()=>validate(altered,e.contract))
  }
  if(c.dkg?.size===4){
    assert.deepEqual(c.trace.filter(t=>t[0]==='learn'),[['learn',1,[1,2,3],'A'],['learn',2,[0,1,2,3],'R']])
    assert.deepEqual(c.trace.filter(t=>t[0]==='bad-share-rejected'),[['bad-share-rejected',1,2,0]])
    for(const n of [3,4])assert.deepEqual(c.trace.find(t=>t[0]==='accept'&&t[2]===n),
      ['accept',1,n,[0,1,2],'B',['ok','equivocation','equivocation']])
    assert.deepEqual(c.trace.find(t=>t[0]==='prepare'&&t[2]===5),['prepare',1,5,['offline','ok','ok','offline']])
  }else{
    assert.deepEqual(c.trace.filter(t=>t[0]==='learn'),[['learn',1,[1,2],'A'],['learn',2,[0,1,2],'R']])
    assert.deepEqual(c.trace.filter(t=>t[0]==='prepare'&&t[3].filter(x=>x==='ok').length<2).map(t=>t[2]),[3,4])
  }
  assert(c.trace.some(t=>t[0]==='catch-up'&&t[1]===0&&t[2]==='A'))
  console.log(file,hash(readFileSync(file)),c.final.map(s=>s.calls))
}
assert.equal(keys.size,7)
assert.equal(sessions.size,7)
console.log(checks,'Kotoba checks passed')
