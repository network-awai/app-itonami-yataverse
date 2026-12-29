// Closed lab. The trusted launcher binds each IPC pipe to a roster slot,
// broadcasts a single transcript and routes only ciphertext in round two.
import {once} from 'node:events'
import type {ChildProcess} from 'node:child_process'
import {generateKeyPairSync,privateDecrypt,publicEncrypt} from 'node:crypto'
import {ed25519_FROST as F} from '@noble/curves/ed25519.js'
import assert from 'node:assert/strict'
import {hash} from './runtime.mts'

const bytes=(value:unknown)=>Buffer.from(JSON.stringify(value))
export function roster(size:number,session:string){
  assert(size===3||size===4)
  return Array.from({length:size},(_,i)=>F.Identifier.derive('exec-dkg/'+session+'/'+i))
}
const options=(transcript:string,sender:number,recipient:number)=>({
  oaepHash:'sha256',oaepLabel:bytes([transcript,sender,recipient])
})
async function exchange(packet:unknown){
  const reply=once(process,'message',{signal:AbortSignal.timeout(30000)})
  process.send!(packet)
  return (await reply)[0]
}
export async function participant(index:number,size:number,session:string){
  const ids=roster(size,session)
  const peers=ids.map((_,i)=>i).filter(i=>i!==index)
  const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:3072})
  const first=F.DKG.round1(ids[index],{min:size-1,max:size})
  try{
    const me={key:publicKey.export({type:'spki',format:'pem'}),broadcast:first.public}
    const all=await exchange(me)
    assert.equal(all.length,size)
    assert.deepEqual(all[index],me)
    all.forEach((p,i)=>assert.equal(p.broadcast.identifier,ids[i]))
    const transcript=hash(bytes([session,ids,all]))
    const others=peers.map(i=>all[i].broadcast)
    const outgoing=F.DKG.round2(first.secret,others,ids)
    const boxes=peers.map(to=>{
      const share=outgoing[ids[to]].signingShare
      const box=publicEncrypt({key:all[to].key,...options(transcript,index,to)},share)
      return {to,box}
    })
    const incoming=await exchange({transcript,boxes})
    assert.deepEqual(incoming.map(x=>x.from),peers)
    const packets=incoming.map(({from,box})=>({
      identifier:ids[from],
      signingShare:Uint8Array.from(privateDecrypt({key:privateKey,...options(transcript,from,index)},box))
    }))
    const result=F.DKG.round3(first.secret,others,packets)
    F.validateSecret(result.secret,result.public)
    assert.equal(result.secret.identifier,ids[index])
    await exchange({transcript,pub:result.public})
    return {...result,transcript}
  }finally{F.DKG.clean(first.secret)}
}
export async function distribute(peers:ChildProcess[],session:string,contract:string,token:string){
  const ids=roster(peers.length,session)
  async function round(inputs:unknown[]){
    return Promise.all(peers.map(async(p,i)=>{
      const reply=once(p,'message',{signal:AbortSignal.timeout(30000)})
      p.send(inputs[i] as any)
      return (await reply)[0]
    }))
  }
  const first=await round(ids.map(()=>({size:ids.length,session,contract,token})))
  first.forEach((p,i)=>assert.equal(p.broadcast.identifier,ids[i]))
  const transcript=hash(bytes([session,ids,first]))
  const second=await round(ids.map(()=>first))
  const mail=ids.map(()=>[] as any[])
  second.forEach(({boxes,transcript:t},from)=>{
    assert.equal(t,transcript)
    assert.equal(boxes.length,ids.length-1)
    for(const {to,box} of boxes){
      assert.notEqual(to,from)
      mail[to].push({from,box})
    }
  })
  const last=await round(mail)
  for(const r of last){
    assert.equal(r.transcript,transcript)
    assert.deepEqual(r.pub,last[0].pub)
  }
  return {pub:last[0].pub,transcript}
}
