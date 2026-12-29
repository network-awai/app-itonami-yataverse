// ADR 0061. Always create a dedicated loopback Anvil. No external RPC input.
import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {readFileSync,writeFileSync,mkdtempSync} from 'node:fs'
import {resolve} from 'node:path'
import {createServer} from 'node:net'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'
import solc from 'solc'
import {hash,policy} from './runtime.mts'
import {graph} from '../protocol.mts'
import {validate} from './verify.mts'

const [sourceDir,out,driver]=process.argv.slice(2)
const sources={}
for(const [name,sha] of Object.entries({
  'Owned.sol':'0d0a8b6fde1bf9d6be221022516c12ae53a11b48840bc5381f94f6fe638f262f',
  'MonItoAnchor.sol':'4bfae9f28c948e250f1c190a48a13cc286e008ba383b401bed83ed510fb5b6ca'
})){
  const content=readFileSync(resolve(sourceDir,name),'utf8')
  assert.equal(hash(content),'0x'+sha)
  sources[name]={content}
}
assert(solc.version().startsWith('0.8.26+commit.8a97fa7a'))
const build=JSON.parse(solc.compile(JSON.stringify({language:'Solidity',sources,
  settings:{outputSelection:{'*':{'*':['evm.bytecode.object','evm.deployedBytecode.object']}}}})))
assert(!build.errors?.some(e=>e.severity==='error'))
const evm=build.contracts['MonItoAnchor.sol'].MonItoAnchor.evm
const work=mkdtempSync(resolve(out,'trial-'))
const socket=createServer()
socket.listen(0,'127.0.0.1')
await once(socket,'listening')
const port=(socket.address() as any).port
socket.close()
await once(socket,'close')
const chain=31337
const anvil=spawn('anvil',['--host','127.0.0.1','--port',String(port),'--chain-id','31337','--accounts','1'],{stdio:'ignore'})
const closed=once(anvil,'exit')
let id=0
async function rpc(method:string,params:any[]=[],expectReplay=false){
  assert.equal(anvil.exitCode,null)
  const res=await fetch('http://127.0.0.1:'+port,{method:'POST',redirect:'error',
    headers:{'content-type':'application/json'},signal:AbortSignal.timeout(5000),
    body:JSON.stringify({jsonrpc:'2.0',method,params,id:++id})})
  const {result,error}=await res.json()
  if(expectReplay){assert(error);return error.data}
  if(error)throw Error(JSON.stringify(error))
  return result
}
const calldata=(sig:string,...args:string[])=>execFileSync('cast',['calldata',sig,...args],{encoding:'utf8'}).trim()
try{
  for(let i=0;i<50;i++){
    try{if(await rpc('eth_chainId'))break}catch{await delay(100)}
  }
  assert.equal(Number(await rpc('eth_chainId')),chain)
  assert.match(await rpc('web3_clientVersion'),/anvil/i)
  assert.equal(Number(await rpc('eth_blockNumber')),0)
  const accounts=await rpc('eth_accounts')
  assert.equal(accounts.length,1)
  const from=accounts[0]
  const txs:any[]=[]
  async function send(data:string,to?:string){
    const tx=await rpc('eth_sendTransaction',[{from,to,data,gas:'0x600000',value:'0x0'}])
    let receipt
    for(let i=0;i<100;i++){
      receipt=await rpc('eth_getTransactionReceipt',[tx])
      if(receipt)break
      await delay(50)
    }
    assert(receipt,'receipt timeout')
    assert.equal(receipt.status,'0x1')
    txs.push({tx,block:receipt.blockNumber,blockHash:receipt.blockHash,logs:receipt.logs})
    return receipt
  }
  const deployed=await send('0x'+evm.bytecode.object+from.slice(2).padStart(64,'0'))
  const contract=deployed.contractAddress
  assert.equal(await rpc('eth_getCode',[contract,'latest']),'0x'+evm.deployedBytecode.object)
  const file=resolve(work,'result.json')
  if(driver)execFileSync(process.execPath,[driver,contract,file],{stdio:'inherit',timeout:120000})
  else writeFileSync(file,execFileSync(process.execPath,['cluster.mts',resolve(work,'db'),contract,...(process.env.TRIAL_MODE?[process.env.TRIAL_MODE]:[])],{timeout:60000}))
  const cluster=JSON.parse(readFileSync(file,'utf8'))
  const records=validate(cluster,contract)
  const schema=hash(graph.get('open')!.schema)
  await send(calldata('anchorMon(bytes32,bytes32)',policy,schema),contract)
  const call=(data:string,replay=false)=>rpc('eth_call',[{from,to:contract,data},'latest'],replay)
  assert.equal((await call(calldata('getMonAnchor(bytes32)',policy))).slice(0,66),schema)
  const readbacks=[],replayErrors=[]
  for(const {op,entry,state} of records){
    const data=calldata('recordItoReceipt(bytes32,bytes32,address,bytes32,bytes32,uint8)',op,policy,from,entry,state,'4')
    const landed=await send(data,contract)
    assert.equal(landed.logs.length,1)
    assert.equal(landed.logs[0].topics[1],op)
    const raw=(await call(calldata('getItoReceipt(bytes32)',op))).slice(2)
    const words=raw.match(/.{64}/g)
    assert.equal(words.length,8)
    assert.equal('0x'+words[0],policy)
    assert.equal('0x'+words[1].slice(-40),from)
    assert.equal('0x'+words[2],entry)
    assert.equal('0x'+words[3],state)
    assert.equal(BigInt('0x'+words[4]),4n)
    assert.equal(BigInt('0x'+words[7]),1n)
    readbacks.push(raw)
    const revert=await call(data,true)
    assert.equal(revert,'0x8577d26c'+op.slice(2))
    replayErrors.push(revert)
  }
  assert.equal(Number(await call(calldata('receiptCount()'))),2)
  const result={at:new Date().toISOString(),chain,contract,policy,schema,cluster,records,txs,readbacks,replayErrors}
  writeFileSync(resolve(work,'evidence.json'),JSON.stringify(result,null,2)+'\n')
  console.log(work,contract,txs.map(t=>t.tx))
}finally{
  anvil.kill('SIGTERM')
  await closed
}
