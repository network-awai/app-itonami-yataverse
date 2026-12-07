// Operator side of an agent-ID erasure or disclosure request (item 876, runbook §5).
//
// The B2 index receipts/by-requester/<pepper version>/<HMAC>/<requestId> is only a search hint:
// an entry can be stale (its write succeeded and the receipt write failed, or the receipt was
// replaced) and nothing in B2 binds a name to its contents. So before any receipt version is
// disclosed, deleted or put under a hold, its signature is verified against the published receipt
// keys and its signed requester and requestId must match the request.
//
// Every version ends in exactly one of three classes:
//   owned     verified, the signed requester is one of the request's and the requestId matches
//   other     verified, and signed for another requester or another requestId: confirmed not the
//             requester's, left alone
//   pending   not verified yet: its signing key is not in the key set the operator has (unknown
//             key, epoch, or published key not matching), its bytes were not downloaded, or the
//             signature did not verify (a damaged copy proves nothing about its owner). Checked
//             again later; while any version of an entry is pending, the entry stays and the
//             request is not completed.
// Only index entries whose versions are all `other`, or that point at no receipt, are stale, and
// only when the listing of by-request/<requestId> versions is known to be complete: the input says
// so per requestId ({ listing: 'complete', versions }). A requestId with no listing, or a listing
// that stopped part way ({ listing: 'partial' }, a failed or truncated b2_list_file_versions), is
// pending as a whole: "not listed" and "listed, zero versions" are never the same empty array.
import { envelopeFromDagCbor, verifyReceipt } from './receipt.mts';

const hex = (b) => Buffer.from(b).toString('hex');
/** verifyReceipt codes that mean the verifier's key set cannot judge the version (yet). */
const KEY_NOT_AVAILABLE = new Set(['unknown-key', 'key-epoch-mismatch', 'bad-published-key', 'published-key-does-not-match-key-id']);
/** Codes after a valid signature that prove the version belongs to another request. */
const OTHER_REQUEST = new Set(['requestId-mismatch']);

/**
 * Classify one version. `requestIdHex` is the name it is stored under; `requesters` the Set of
 * the request's requester hex; `keys` the parsed /.well-known/yataverse-receipt-keys.json.
 * -> { class: 'owned' | 'other' | 'pending', reason? }.
 */
export async function classifyVersion(requestIdHex, bytes, requesters, keys) {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) return { class: 'pending', reason: 'not-downloaded' };
  if (!keys || !Array.isArray(keys.keys) || keys.keys.length === 0) return { class: 'pending', reason: 'keys-not-available' };
  let env;
  try { env = envelopeFromDagCbor(bytes); } catch (e) { return { class: 'pending', reason: `unreadable:${e?.code ?? 'error'}` }; }
  // The signature first, without the caller's values: a version is "other" only once its own
  // signature verifies.
  let r;
  try { r = await verifyReceipt(env, keys); } catch (e) {
    const code = e?.code ?? 'error';
    return { class: 'pending', reason: KEY_NOT_AVAILABLE.has(code) ? `key-not-available:${code}` : `not-verified:${code}` };
  }
  try { await verifyReceipt(env, keys, { requestId: new Uint8Array(Buffer.from(requestIdHex, 'hex')) }); } catch (e) {
    const code = e?.code ?? 'error';
    return OTHER_REQUEST.has(code) ? { class: 'other', reason: 'other-request' } : { class: 'pending', reason: `not-verified:${code}` };
  }
  return requesters.has(hex(r.requester)) ? { class: 'owned' } : { class: 'other', reason: 'other-requester' };
}

/**
 * The plan for one request.
 * index: [{ pepperVersion, requester, requestId }] listed under the request's own HMACs;
 * receipts: { [requestId]: { listing: 'complete' | 'partial', versions: [{ versionId, bytes? }] } }
 *   the versions of by-request/<requestId> as listed (bytes missing = listed, not downloaded yet);
 *   'complete' only when the version listing finished without error and was not truncated;
 * requesters: [{ pepperVersion, requester }] from the signed request; hold: Set of requestIds whose
 * receipts are under a hold (from the Hold ledger, which names the HMAC and pepper version).
 * -> { complete, disclose, deleteVersions, deleteIndex, kept, pending, skipped }.
 * `complete` is true only when nothing is pending: only then may the operator mark the request
 * complete. deleteVersions, disclose and kept hold only owned versions; skipped holds confirmed
 * others and stale entries; pending holds what must be checked again.
 */
export async function erasurePlan({ index, receipts, requesters, keys, hold = new Set() }) {
  const mine = new Set(requesters.map((x) => x.requester));
  const plan = { complete: true, disclose: [], deleteVersions: [], deleteIndex: [], kept: [], pending: [], skipped: [] };
  for (const e of index) {
    if (!mine.has(e.requester)) { plan.skipped.push({ requestId: e.requestId, reason: 'index-entry-of-another-requester' }); continue; }
    const listed = receipts[e.requestId];
    const listing = listed && typeof listed === 'object' && !Array.isArray(listed) && Array.isArray(listed.versions)
      && (listed.listing === 'complete' || listed.listing === 'partial') ? listed.listing : null;
    const versions = listing ? listed.versions : [];
    const owned = []; let pending = 0;
    if (listing !== 'complete') { pending++; plan.pending.push({ requestId: e.requestId, reason: listing === 'partial' ? 'listing-incomplete' : 'not-listed' }); }
    for (const v of versions) {
      const c = await classifyVersion(e.requestId, v.bytes, mine, keys);
      if (c.class === 'owned') owned.push(v.versionId);
      else if (c.class === 'other') plan.skipped.push({ requestId: e.requestId, versionId: v.versionId, reason: c.reason });
      else { pending++; plan.pending.push({ requestId: e.requestId, versionId: v.versionId, reason: c.reason }); }
    }
    const held = owned.length > 0 && hold.has(e.requestId);
    for (const versionId of owned) {
      plan.disclose.push({ requestId: e.requestId, versionId });
      (held ? plan.kept : plan.deleteVersions).push({ requestId: e.requestId, versionId });
    }
    if (pending) { plan.complete = false; continue; }   // the entry stays until every version is judged
    if (!owned.length) plan.skipped.push({ requestId: e.requestId, reason: versions.length ? 'stale-index-entry' : 'no-receipt' });
    // The entry is the requester's own (its name holds their HMAC); it goes unless its receipt is held.
    if (!held) plan.deleteIndex.push(`${e.pepperVersion}/${e.requester}/${e.requestId}`);
  }
  return plan;
}
