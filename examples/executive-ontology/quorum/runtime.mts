import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
export const hash=(b:string|Uint8Array)=>'0x'+createHash('sha256').update(b).digest('hex')
const bytes=readFileSync(new URL('./policy.wasm',import.meta.url))
export const policy=hash(bytes)
const module=new WebAssembly.Module(bytes)
const labels=['denied','A','B','R','AR','BR']
export function decide(...args:string[]) {
  const argv=args.map(x=>Buffer.from(x))
  let memory:WebAssembly.Memory
  let report=''
  const done=Symbol()
  const i=new WebAssembly.Instance(module,{'kotoba:host':{
    cap:()=>-1n, now:()=>0n,
    exit:(code:bigint)=>{assert.equal(code,0n);throw done},
    write:(fd:bigint,p:bigint,n:bigint)=>{
      assert.equal(fd,1n)
      report+=Buffer.from(memory.buffer,Number(p),Number(n)).toString()
      return n
    },
    input:(kind:bigint,index:bigint,_p:bigint,_n:bigint,dst:bigint,cap:bigint)=>{
      if(kind===2n)return index===38n?1n:0n
      if(kind!==0n)return -1n
      if(index===-1n)return BigInt(argv.length)
      const b=argv[Number(index)]
      if(!b)return -1n
      if(cap>=BigInt(b.length))new Uint8Array(memory.buffer,Number(dst),b.length).set(b)
      return BigInt(b.length)
    }
  }})
  memory=i.exports.memory as WebAssembly.Memory
  try{ (i.exports.start as Function)(1000000n);throw Error('missing exit') }
  catch(e){if(e!==done)throw e}
  const match=/^\{:status :ok[ ,]+:result ([0-5])\b/.exec(report)
  assert(match,report)
  return labels[Number(match[1])]
}
