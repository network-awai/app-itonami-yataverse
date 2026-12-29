// Negative control. Invoke left and right on independent empty databases.
// Then send right's request to left's original store in "shared" mode.
import assert from 'node:assert/strict'
import {apply,connect,request} from './protocol.mts'
const [side,path]=process.argv.slice(2)
assert(['left','right','shared'].includes(side))
const db=connect(path)
const choice=side==='left'?'A':'B'
const answer=apply(db,'partition','editor',request(choice,choice.toLowerCase()))
assert(!answer.replay)
assert.equal(answer.status,side==='shared'?'denied':'published')
db.close()
console.log(JSON.stringify(answer))
