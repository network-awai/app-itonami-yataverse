import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {graph,request,verify,digest} from './protocol.mts'
const q=Buffer.from(JSON.stringify(request('A','lost-1'))).toString('base64')
if(process.argv[2]==='request') console.log(q)
else {
  const run=JSON.parse(readFileSync(new URL('./run.json',import.meta.url),'utf8'))
  const {result,root,car}=process.argv[2]==='readback'
    ? JSON.parse(readFileSync(0,'utf8')) : run.recover
  assert.equal(root,graph.get('A')!.root)
  assert.equal(result.after,root)
  assert.equal(result.before,graph.get('open')!.root)
  assert.equal(result.id,'lost-1')
  assert.equal(result.replay,true)
  assert.equal(verify(root,car),5)
  assert.equal(digest,run.digest)
  assert.equal(new Set(run.serial.map(([doc])=>doc)).size,24)
  assert.equal(run.races.length,32)
  for(const [doc,order,phase] of [...run.serial,...run.races]){
    assert.equal([...order].sort().join(''),'abr')
    if(!doc.startsWith('race')){
      assert.equal([...doc].sort().join(''),'ABRT')
      assert.equal([...new Set(doc.replace('T','A').toLowerCase())].join(''),order)
    }
    assert.equal(phase,order[0]==='r'?'R':order[0].toUpperCase()+'R')
  }
  const {left,right,shared}=run.split
  assert.equal(left.before,right.before)
  assert.notEqual(left.after,right.after)
  assert.equal(shared.input,right.input)
  assert.equal(shared.before,left.after)
  assert.equal(shared.after,left.after)
  assert.deepEqual([left.status,right.status,shared.status],['published','published','denied'])
  console.log('Verified recorded traces, control and restored CAR')
}
