// The default preserves the original crash trial. dkg4 adds a single-slot
// lock and a scripted equivocator. No Byzantine liveness claim.
import {participant,distribute,roster} from './dkg.mts'
import {fork} from 'node:child_process'
import {once} from 'node:events'
import {fileURLToPath} from 'node:url'
import {createServer,createConnection} from 'node:net'
import {randomUUID} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {mkdirSync} from 'node:fs'
import assert from 'node:assert/strict'
import {ed25519_FROST as F} from '@noble/curves/ed25519.js'
import {graph,digest} from '../protocol.mts'
import {decide,policy} from './runtime.mts'

const root=(phase:string)=>graph.get(phase)!.root
const originalIds=['north','east','west'].map(n=>F.Identifier.derive(n))
const address='127.0.0.1'
const wire=(value:unknown)=>JSON.stringify(value,(_,v)=>v instanceof Uint8Array?{binary:asHex(v)}:v)+'\n'
const decode=(line:string)=>JSON.parse(line,(_,v)=>v && typeof v.binary==='string'?Uint8Array.from(Buffer.from(v.binary,'hex')):v)
const asHex=(x:Uint8Array)=>Buffer.from(x).toString('hex')
const bytes=(x:unknown)=>Buffer.from(JSON.stringify(x))

async function replica(index:number,path:string){
  const [init]=await once(process,'message')
  const {session,contract,token,size}=init
  const ids=size?roster(size,session):originalIds
  const {public:pub,secret,transcript}=size?await participant(index,size,session):{public:init.pub,secret:init.secret}
  F.validateSecret(secret,pub)
  assert.equal(secret.identifier,ids[index])
  const db=new DatabaseSync(path+'/'+index+'.sqlite')
  db.exec('PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS state(id INTEGER PRIMARY KEY, body TEXT)')
  let ticket:any
  let calls=0
  function handle(req:any) {
    assert.equal(req.token,token)
    const row=db.prepare('SELECT body FROM state WHERE id=1').get()
    const s=row?JSON.parse(String(row.body)):{phase:'open',slot:1,promise:0,accepted:null}
    function save(){db.prepare('INSERT OR REPLACE INTO state VALUES(1,?)').run(JSON.stringify(s))}
    if(req.op==='status')return {...s,calls}
    if(req.slot!==s.slot)return {error:'wrong-slot'}
    if(req.op==='prepare'){
      if(req.n<=s.promise)return {error:'old-ballot'}
      s.promise=req.n
      ticket=undefined
      save()
      return {accepted:s.accepted}
    }
    const v=req.value
    if(req.op==='sign'){
      const t=ticket
      ticket=undefined // consume on every attempt
      assert(t && s.promise===req.n && t.message.equals(bytes(v)))
      return F.signShare(secret,pub,t.nonces,req.list,t.message)
    }
    if(req.op==='accept' && (req.n!==s.promise || !s.promise))return {error:'old-ballot'}
    const {action,role,epoch,parent}=v
    calls++
    const phase=decide(s.phase,action,role,epoch,parent,root(s.phase))
    if(phase==='denied')return {error:'policy'}
    const message={domain:'executive/v1',chain:31337,contract,session,policy,fixture:digest,...(size?{committee:size,threshold:size-1,transcript}:{}),
      slot:s.slot,action,role,epoch,parent,after:root(phase)}
    if(req.op==='learn'){
      if(!F.verify(req.sig,bytes(message),pub.commitments[0]))return {error:'signature'}
      s.phase=phase;s.slot++;s.promise=0;s.accepted=null;ticket=undefined
      save()
      return {phase,root:root(phase)}
    }
    assert.equal(req.op,'accept')
    // Slot locks never expire in the 4-node research mode. Index 0
    // deliberately ignores its lock to exercise conflicting votes.
    if(s.accepted && (s.accepted.n===req.n || (size===4 && index!==0))
        && !bytes(s.accepted.value).equals(bytes(message)))return {error:'equivocation'}
    s.accepted={n:req.n,value:message}
    save()
    const round=F.commit(secret)
    ticket={message:bytes(message),nonces:round.nonces}
    return {value:message,commitment:round.commitments}
  }
  const server=createServer(socket=>{
    socket.on('error',()=>{})
    let buf=''
    socket.setTimeout(4000,()=>socket.destroy())
    socket.on('data',chunk=>{
      buf+=chunk
      if(buf.length>16384)return socket.destroy()
      if(buf.endsWith('\n')){
        try{socket.end(wire(handle(decode(buf))))}
        catch{socket.end(wire({error:'invalid'}))}
      }
    })
  })
  let port=0
  async function listen(){
    server.listen(port,address)
    await once(server,'listening')
    port=(server.address() as any).port
    process.send!(port)
  }
  process.on('message',async cmd=>{
    if(cmd==='cut')server.close(()=>process.send!('cut'))
    if(cmd==='heal')await listen()
  })
  await listen()
}

async function main(path:string,contract:string){
  assert(/^0x[0-9a-f]{40}$/.test(contract))
  mkdirSync(path)
  const session=randomUUID()
  const mode=process.argv[4]
  assert([undefined,'dkg3','dkg4'].includes(mode))
  const size=mode==='dkg4'?4:mode==='dkg3'?3:0
  const ids=size?roster(size,session):originalIds
  const threshold=ids.length-1
  const token=randomUUID()
  const peers=ids.map((id,i)=>{
    const p=fork(fileURLToPath(import.meta.url),['node',String(i),path],{serialization:'advanced'})

    return p
  })
  try{
    const setup=size?await distribute(peers,session,contract,token):null
    const deal=size?null:F.trustedDealer({min:2,max:3},ids)
    const pub=setup?.pub??deal!.public
    const ports=await Promise.all(peers.map(async(p,i)=>{
      const ready=once(p,'message',{signal:AbortSignal.timeout(30000)})
      p.send(deal?{pub,secret:deal.secretShares[ids[i]],session,contract,token}:'start')
      return (await ready)[0]
    }))
    const trace:any[]=[]
    async function link(i:number,cmd:'cut'|'heal'){
      const reply=once(peers[i],'message')
      peers[i].send(cmd)
      assert.equal((await reply)[0],cmd==='cut'?'cut':ports[i])
      trace.push([cmd,i])
    }
    async function rpc(i:number,req:any):Promise<any>{
      return new Promise((resolve,reject)=>{
        const socket=createConnection(ports[i],address)
        socket.setTimeout(5000,()=>socket.destroy(Error('timeout')))
        let body=''
        socket.on('connect',()=>socket.write(wire({...req,token})))
        socket.on('data',chunk=>{body+=chunk})
        socket.on('error',e=>(e as any).code==='ECONNREFUSED'?resolve({error:'offline'}):reject(e))
        socket.on('end',()=>{try{resolve(decode(body))}catch(e){reject(e)}})
      })
    }
    const cohort=ids.map((_,i)=>i)
    const fan=(group:number[],req:any)=>Promise.all(group.map(i=>rpc(i,req)))
    let slot=1
    const plans:any[]=[]
    async function ballot(n:number,proposal:any,interrupt=false,fault?:string){
      const answers=await fan(cohort,{op:'prepare',slot,n})
      const live=cohort.filter(i=>!answers[i].error)
      trace.push(['prepare',slot,n,answers.map(x=>x.error??'ok')])
      if(live.length<threshold)return 'held'
      const group=live.slice(0,threshold)
      const prior=group.map(i=>answers[i].accepted).filter(Boolean).sort((a,b)=>b.n-a.n)[0]
      const value=fault==='conflict'?proposal:prior?.value??proposal
      const votes=await fan(group,{op:'accept',slot,n,value})
      trace.push(['accept',slot,n,group,value.action,votes.map(v=>v.error??'ok')])
      if(votes.some(v=>v.error))return 'denied'
      const message=votes[0].value
      for(const v of votes)assert.deepEqual(message,v.value)
      if(interrupt)return 'interrupted'
      const list=votes.map(v=>v.commitment)
      const parts=await fan(group,{op:'sign',slot,n,value:message,list})
      if(fault==='invalid-share'){
        // Transport fault after signer 0 responds. Discard this whole round.
        const bad=Uint8Array.from(parts[0])
        bad[0]^=1
        let rejected=false
        try{rejected=!F.verifyShare(pub,list,bytes(message),ids[group[0]],bad)}catch{rejected=true}
        assert(rejected)
        trace.push(['bad-share-rejected',slot,n,group[0]])
        return 'aborted'
      }
      const shares=Object.fromEntries(group.map((i,j)=>{
        assert(F.verifyShare(pub,list,bytes(message),ids[i],parts[j]))
        return [ids[i],parts[j]]
      }))
      const sig=F.aggregate(pub,list,bytes(message),shares)
      assert(F.verify(sig,bytes(message),pub.commitments[0]))
      assert(!F.verify(sig,bytes({...message,epoch:'2'}),pub.commitments[0]))
      const invalid=Uint8Array.from(sig);invalid[0]^=1
      assert(['signature','invalid'].includes((await rpc(group[0],{op:'learn',slot,value:message,sig:invalid})).error))
      const learned=await fan(live,{op:'learn',slot,value:message,sig})
      assert(learned.every(x=>x.root===message.after))
      plans.push({message,signers:group,signature:asHex(sig)})
      trace.push(['learn',slot,live,message.action])
      slot++
      return message.action
    }
    const a={action:'A',role:'editor',epoch:'1',parent:root('open')}
    const b={...a,action:'B'}
    assert.equal(await ballot(1,{...a,role:'author'}),'denied')
    if(size===4){
      await link(3,'cut')
      assert.equal(await ballot(2,a,false,'invalid-share'),'aborted')
      assert.equal(await ballot(3,b,false,'conflict'),'denied')
      assert.deepEqual(trace.at(-1)[5],['ok','equivocation','equivocation'])
      assert.equal(await ballot(4,a),'denied') // highest report is the faulty B
      await link(0,'cut')
      assert.equal(await ballot(5,b),'held')
      await link(3,'heal')
      assert.equal(await ballot(6,b),'A')
    }else{
      await link(2,'cut')
      assert.equal(await ballot(2,a,true),'interrupted')
      await link(0,'cut')
      assert.equal(await ballot(3,b),'held')
      await link(1,'cut')
      assert.equal(await ballot(4,b),'held')
      await link(1,'heal')
      await link(2,'heal')
      assert.equal(await ballot(5,b),'A') // intersection carries A despite B proposal
    }
    const {message,signature}=plans[0]
    await link(0,'heal')
    assert.equal((await rpc(0,{op:'status'})).phase,'open')
    assert.equal((await rpc(0,{op:'learn',slot:1,value:message,sig:Uint8Array.from(Buffer.from(signature,'hex'))})).phase,'A')
    assert.equal((await rpc(0,{op:'learn',slot:1,value:message,sig:Uint8Array.from(Buffer.from(signature,'hex'))})).error,'wrong-slot')
    trace.push(['catch-up',0,'A'])
    assert.equal(await ballot(1,b),'denied')
    const r={action:'R',role:'author',epoch:'1',parent:root('A')}
    assert.equal(await ballot(2,r),'R')
    assert.equal(await ballot(1,{...b,parent:root('AR')}),'denied')
    const final=await fan(cohort,{op:'status'})
    assert(final.every(s=>s.phase==='AR'&&s.slot===3))
    console.log(JSON.stringify({version:process.version,...(setup?{dkg:{size,threshold,transcript:setup.transcript}}:{}),publicKey:asHex(pub.commitments[0]),trace,plans,final}))
  }finally{for(const p of peers)p.kill()}
}
if(process.argv[2]==='node')await replica(Number(process.argv[3]),process.argv[4])
else await main(process.argv[2],process.argv[3])
