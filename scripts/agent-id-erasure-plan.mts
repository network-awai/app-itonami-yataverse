// item 876, runbook §5: decide which receipt versions belong to an erasure or disclosure request.
//   node scripts/agent-id-erasure-plan.mts <input.json>
// input.json (the operator's working copy, kept with the request's work record, never committed):
//   { "keys": <GET /.well-known/yataverse-receipt-keys.json>,
//     "requesters": [{ "pepperVersion", "requester" }],          // from GET /agent-id/erasures
//     "index": [{ "pepperVersion", "requester", "requestId" }],   // listed by-requester entries
//     "receipts": { "<requestId>": [{ "versionId", "file"? }] },  // listed by-request versions; "file" once downloaded
//     "hold": ["<requestId>", ...] }                              // from the Hold ledger
// Prints the plan: versions to disclose, delete or keep under a hold, index entries to delete,
// what is pending (key not available yet, not downloaded, signature not verified: run again
// later; do not complete the request while "complete" is false), and what was skipped as
// confirmed another requester's or stale. Reads only; it touches no bucket.
import fs from 'node:fs';
import path from 'node:path';
import { erasurePlan } from '../src/agent-id-erasure.mts';

const file = process.argv[2];
if (!file) { console.error('usage: node scripts/agent-id-erasure-plan.mts <input.json>'); process.exit(2); }
const input = JSON.parse(fs.readFileSync(file, 'utf8'));
const receipts = {};
for (const [rid, vs] of Object.entries(input.receipts ?? {}))
  receipts[rid] = vs.map((v) => ({ versionId: v.versionId, bytes: v.file ? new Uint8Array(fs.readFileSync(path.resolve(path.dirname(file), v.file))) : undefined }));
const plan = await erasurePlan({ index: input.index ?? [], receipts, requesters: input.requesters ?? [], keys: input.keys, hold: new Set(input.hold ?? []) });
console.log(JSON.stringify({ ...plan, keptReceipts: new Set(plan.kept.map((k) => k.requestId)).size }, null, 2));
