// Operator side of an agent-ID erasure or disclosure request (item 876, runbook §5).
//
// The B2 index receipts/by-requester/<pepper version>/<HMAC>/<requestId> is only a search hint:
// an entry can be stale (its write succeeded and the receipt write failed, or the receipt was
// replaced) and nothing in B2 binds a name to its contents. So before any receipt version is
// disclosed, deleted or put under a hold, its signature is verified against the published receipt
// keys and its signed requester and requestId must match the request. Versions that do not match
// are left alone; index entries under the requester's own HMAC are that requester's data and are
// deleted with the request whatever they point at.
import { envelopeFromDagCbor, verifyReceipt } from './receipt.mts';

const hex = (b) => Buffer.from(b).toString('hex');

/**
 * One requestId's stored versions -> which of them are this requester's.
 * versions: [{ versionId, bytes }]; requesters: Set of requester hex (every lookup pepper version);
 * keys: the parsed /.well-known/yataverse-receipt-keys.json.
 * -> { owned: [versionId], skipped: [{ versionId, reason }] }.
 */
export async function ownedVersions(requestIdHex, versions, requesters, keys) {
  const owned = []; const skipped = [];
  for (const { versionId, bytes } of versions) {
    let r;
    try {
      r = await verifyReceipt(envelopeFromDagCbor(bytes), keys, { requestId: new Uint8Array(Buffer.from(requestIdHex, 'hex')) });
    } catch (e) { skipped.push({ versionId, reason: `unverified:${e?.code ?? 'error'}` }); continue; }
    if (!requesters.has(hex(r.requester))) { skipped.push({ versionId, reason: 'other-requester' }); continue; }
    owned.push(versionId);
  }
  return { owned, skipped };
}

/**
 * The plan for one request.
 * index: [{ pepperVersion, requester, requestId }] listed under the request's own HMACs;
 * receipts: { [requestId]: [{ versionId, bytes }] } every stored version of by-request/<requestId>;
 * requesters: [{ pepperVersion, requester }] from the signed request; hold: Set of requestIds whose
 * receipts are under a hold (from the Hold ledger, which names the HMAC and pepper version).
 * -> { disclose, deleteVersions, deleteIndex, kept, skipped } — deleteVersions and kept hold only
 * versions whose ownership was confirmed; skipped lists the rest with a reason (no identifiers of
 * other requesters).
 */
export async function erasurePlan({ index, receipts, requesters, keys, hold = new Set() }) {
  const mine = new Set(requesters.map((x) => x.requester));
  const plan = { disclose: [], deleteVersions: [], deleteIndex: [], kept: [], skipped: [] };
  for (const e of index) {
    if (!mine.has(e.requester)) { plan.skipped.push({ requestId: e.requestId, reason: 'index-entry-of-another-requester' }); continue; }
    const versions = receipts[e.requestId] ?? [];
    const { owned, skipped } = await ownedVersions(e.requestId, versions, mine, keys);
    for (const s of skipped) plan.skipped.push({ requestId: e.requestId, ...s });
    if (!owned.length) plan.skipped.push({ requestId: e.requestId, reason: versions.length ? 'stale-index-entry' : 'no-receipt' });
    const held = owned.length > 0 && hold.has(e.requestId);
    for (const versionId of owned) {
      plan.disclose.push({ requestId: e.requestId, versionId });
      (held ? plan.kept : plan.deleteVersions).push({ requestId: e.requestId, versionId });
    }
    // The entry is the requester's own (its name holds their HMAC); it goes unless its receipt is held.
    if (!held) plan.deleteIndex.push(`${e.pepperVersion}/${e.requester}/${e.requestId}`);
  }
  return plan;
}
