// Closed, synthetic research fixture. No external endpoint or authority.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {parseCar} from '../../src/car.mts'
import {verifyBlock, rawCid} from '../../src/cid.mts'

const fixture = readFileSync(new URL('./graph.tsv',import.meta.url))
export const digest = createHash('sha256').update(fixture).digest('hex')
assert.equal(digest, 'b5bcd44b7a6733424339d0af611fce6198f7a041bb62e9693788b8257bae6508')
export function verify(root:string, data:string) {
  const {roots,blocks} = parseCar(Buffer.from(data,'base64'))
  assert.deepEqual(roots,[root])
  assert(blocks.some(b=>b.cid===root))
  for (const b of blocks) assert(verifyBlock(b.cid,b.bytes))
  return blocks.length
}

export const graph = new Map(fixture.toString().trim().split('\n').map(line=>{
  const [phase,schema,root,car] = line.split('\t')
  assert.equal(verify(root,car),5)
  return [phase,{schema,root,car}] as const
}))
const base = graph.get('open')!
export type Action = 'A'|'B'|'R'
export function request(action:Action, id:string) {
  return {action,id,epoch:1,parent:base.root,schema:base.schema}
}
type Request = ReturnType<typeof request>
export function connect(path:string) {
  const db = new DatabaseSync(path)
  db.exec(`PRAGMA busy_timeout=10000;
    PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS drafts(doc TEXT PRIMARY KEY,phase TEXT,car TEXT);
    CREATE TABLE IF NOT EXISTS receipts(seq INTEGER PRIMARY KEY,doc TEXT,id TEXT,
      input TEXT,answer TEXT,UNIQUE(doc,id));`)
  return db
}

// The trusted harness owns doc and role. All drafts start at revision 7,
// epoch 1. Revocation consumes the grant even if publication already won.
export function apply(db:DatabaseSync, doc:string, role:'editor'|'author', q:Request) {
  const {action,id,epoch,parent,schema}=q
  assert(['A','B','R'].includes(action) && /^[a-z0-9-]{1,32}$/.test(id))
  assert.equal(role, action==='R'?'author':'editor')
  assert.equal(schema,base.schema)
  const input=rawCid(Buffer.from(JSON.stringify([doc,role,action,id,epoch,parent,schema])))
  db.exec('BEGIN IMMEDIATE')
  try {
    const prior=db.prepare('SELECT input,answer FROM receipts WHERE doc=? AND id=?').get(doc,id)
    if(prior) {
      assert.equal(prior.input,input,'id-conflict')
      db.exec('COMMIT')
      return {...JSON.parse(String(prior.answer)),replay:true}
    }
    const phase=String(db.prepare('SELECT phase FROM drafts WHERE doc=?').get(doc)?.phase ?? 'open')
    const before=graph.get(phase)!
    let next=phase
    let status='denied'
    if(epoch===1 && parent===base.root && !phase.endsWith('R')) {
      if(action==='R') {
        next=phase==='open'?'R':phase+'R'
        status='revoked'
      } else if(phase==='open') {
        next=action
        status='published'
      }
    }
    const after=graph.get(next)!
    const answer={id,input,status,before:before.root,after:after.root,schema}
    if(next!==phase) {
      db.prepare('INSERT OR REPLACE INTO drafts VALUES(?,?,?)').run(doc,next,after.car)
    }
    db.prepare('INSERT INTO receipts(doc,id,input,answer) VALUES(?,?,?,?)')
      .run(doc,id,input,JSON.stringify(answer))
    db.exec('COMMIT')
    return {...answer,replay:false}
  } catch(e) {
    db.exec('ROLLBACK')
    throw e
  }
}
