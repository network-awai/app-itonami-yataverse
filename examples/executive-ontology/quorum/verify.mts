import {createPublicKey,verify} from 'node:crypto'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {graph,digest} from '../protocol.mts'
import {decide,policy,hash} from './runtime.mts'

export function validate(run:any, contract:string){
  assert.match(run.publicKey,/^[0-9a-f]{64}$/)
  assert.match(contract,/^0x[0-9a-f]{40}$/)
  const key=createPublicKey({format:'der',type:'spki',key:Buffer.from('302a300506032b6570032100'+run.publicKey,'hex')})
  assert.equal(run.plans.length,2)
  const session=run.plans[0].message.session
  assert.match(session,/^[0-9a-f-]{36}$/)
  let phase='open'
  const records=run.plans.map(({message:m,signature}:any,i:number)=>{
    assert.equal(m.chain,31337)
    assert.equal(m.domain,'executive/v1')
    assert.equal(m.session,session)
    if(run.dkg || m.committee!==undefined){
      assert([3,4].includes(m.committee))
      assert.equal(m.threshold,m.committee-1)
      assert.match(m.transcript,/^0x[0-9a-f]{64}$/)
      assert.deepEqual(run.dkg,{size:m.committee,threshold:m.threshold,transcript:m.transcript})
    }
    assert.equal(m.contract,contract)
    assert.equal(m.slot,i+1)
    assert.equal(m.policy,policy)
    assert.equal(m.fixture,digest)
    assert.equal(m.action,i?'R':'A')
    assert.match(signature,/^[0-9a-f]{128}$/)
    const sig=Buffer.from(signature,'hex')
    assert(verify(null,Buffer.from(JSON.stringify(m)),key,sig))
    assert(!verify(null,Buffer.from(JSON.stringify({...m,slot:0})),key,sig))
    phase=decide(phase,m.action,m.role,m.epoch,m.parent,graph.get(phase)!.root)
    assert.notEqual(phase,'denied')
    assert.equal(graph.get(phase)!.root,m.after)
    return {
      op:hash(JSON.stringify([m.domain,m.chain,contract,session,m.slot])),
      entry:hash(JSON.stringify([run.publicKey,m,signature])),
      state:hash(m.after)
    }
  })
  assert.deepEqual(run.final.map(x=>x.phase),Array(run.dkg?.size===4?4:3).fill('AR'))
  return records
}

if(process.argv[1]?.endsWith('/verify.mts')){
  const evidence=JSON.parse(readFileSync(process.argv[2]??'evidence.json','utf8'))
  const records=validate(evidence.cluster,evidence.contract)
  assert.deepEqual(records,evidence.records)
  assert.equal(evidence.chain,31337)
  assert.equal(evidence.readbacks.length,records.length)
  for(const [i,r] of records.entries()){
    const words=evidence.readbacks[i].match(/.{64}/g)
    assert.equal(words.length,8)
    assert.equal('0x'+words[0],policy)
    assert.equal('0x'+words[2],r.entry)
    assert.equal('0x'+words[3],r.state)
    assert.equal(BigInt('0x'+words[4]),4n)
    assert.equal(BigInt('0x'+words[7]),1n)
  }
  console.log('Both Ed25519 signatures, Kotoba decisions, archive roots and receipt fields match')
}
