import assert from 'node:assert/strict'
import {fork} from 'node:child_process'
import {once} from 'node:events'
import {fileURLToPath} from 'node:url'
import {apply,connect,graph,request,verify,digest,type Action} from './protocol.mts'

const [mode,path,arg] = process.argv.slice(2)
const db=connect(path)
function send(doc:string,event:string) {
  const action=(event==='T'?'A':event) as Action
  return apply(db,doc,action==='R'?'author':'editor',request(action,action.toLowerCase()))
}
function orders(s:string):string[] {
  return s ? [...s].flatMap(x=>orders(s.replace(x,'')).map(t=>x+t)) : ['']
}
function history(doc:string) {
  return db.prepare('SELECT answer FROM receipts WHERE doc=? ORDER BY seq').all(doc)
    .map(row=>JSON.parse(String(row.answer)))
}
function state(doc:string) {
  const row=db.prepare('SELECT phase,car FROM drafts WHERE doc=?').get(doc)!
  const root=graph.get(String(row.phase))!.root
  assert.equal(verify(root,String(row.car)),5)
  return {phase:row.phase,root,car:row.car}
}
function audit(doc:string,first?:string) {
  const rows=history(doc)
  assert.equal(rows.length,3)
  const winner=first??rows[0].id.toUpperCase()
  const expected=winner==='R'?'R':(winner==='T'?'A':winner)+'R'
  assert.equal(state(doc).phase,expected)
  assert.equal(rows.filter(x=>x.status==='published').length,Number(expected!=='R'))
  assert.equal(rows.filter(x=>x.status==='revoked').length,1)
  assert.equal(rows[0].before,graph.get('open')!.root)
  assert.equal(rows[2].after,state(doc).root)
  for(let i=1;i<3;i++) assert.equal(rows[i-1].after,rows[i].before)
  return [doc,rows.map(x=>x.id).join(''),expected]
}

if(mode==='worker') {
  process.on('message',(doc:string)=>process.send!(send(doc,arg)))
  process.send!('ready')
} else if(mode==='batch') {
  const serial=[], races=[]
  for (const order of orders('ATBR')) {
    const results=[...order].map(x=>send(order,x))
    assert.equal(results.filter(x=>x.replay).length,1)
    serial.push(audit(order,order[0]))
  }
  const peers=[...'ATBR'].map(event=>fork(fileURLToPath(import.meta.url),['worker',path,event]))
  try {
    await Promise.all(peers.map(p=>once(p,'message')))
    for(let i=0;i<32;i++) {
      const doc='race'+i
      const responses=await Promise.all(peers.map(async p=>{
        const reply=once(p,'message')
        p.send(doc)
        return (await reply)[0]
      }))
      assert.equal(responses.filter(x=>x.replay).length,1)
      races.push(audit(doc))
    }
  } finally {for(const peer of peers) peer.kill()}
  assert.throws(()=>apply(db,'guards','author',request('A','a')))
  assert.equal(apply(db,'guards','editor',{...request('A','old'),epoch:0}).status,'denied')
  assert.equal(apply(db,'guards','editor',{...request('A','wrong'),parent:'wrong'}).status,'denied')
  assert.equal(send('guards','A').status,'published')
  assert.throws(()=>apply(db,'guards','editor',request('B','a')),/id-conflict/)
  assert.equal(send('guards','R').status,'revoked')
  assert.equal(send('guards','T').replay,true)
  assert.equal(state('guards').phase,'AR')
  const bad=Buffer.from(state('guards').car as string,'base64')
  bad[bad.length-1]^=1
  assert.throws(()=>verify(state('guards').root,bad.toString('base64')))
  console.log(JSON.stringify({node:process.version,digest,serial,races}))
} else if(mode==='drop'||mode==='recover') {
  const q=JSON.parse(Buffer.from(arg,'base64').toString())
  const result=apply(db,'lost','editor',q)
  if(mode==='drop') {
    assert.equal(result.replay,false)
    assert.equal(result.status,'published')
    process.exit(73) // committed, no reply or graceful close
  }
  assert.equal(result.replay,true)
  assert.equal(history('lost').length,1)
  assert.equal(state('lost').phase,'A')
  console.log(JSON.stringify({result,...state('lost')}))
} else throw Error('unknown mode')
