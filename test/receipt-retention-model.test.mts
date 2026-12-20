// Synthetic regression for the receipt retention design (docs/item-845/e-receipt-retention.md).
// Everything here is synthetic: identities, request ids, digests and payments. No network, no keys.
// The service below is a model of worker/src/index.mts and worker/src/receipts.mts at 5ce1e07,
// limited to the behaviour the design depends on; the B2 side is test/b2-lifecycle-model.mts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { B2Model, DAY, type Rule } from './b2-lifecycle-model.mts';

const sha = (s: string | Uint8Array) => createHash('sha256').update(s).digest('hex');
const enc = (o: unknown) => new TextEncoder().encode(JSON.stringify(o));
const dec = (b: Uint8Array) => JSON.parse(new TextDecoder().decode(b));
const RECEIPTS = 'ipld/receipts/by-request/';
const ARCHIVE = 'ipld/receipts/archive/by-request/';
const HOLD = 'ipld/receipts-hold/';
const RETENTION_MS = 180 * DAY;
const RULE: Rule = { fileNamePrefix: RECEIPTS, daysFromUploadingToHiding: 181, daysFromHidingToDeleting: 7 };
const T0 = Date.parse('2026-12-08T00:00:00Z');

// Measured 2026-12-07T11:21Z on all 2,178 receipts (read-only): upload time minus acceptedAt, in ms.
const MEASURED_GAP_MS = { count: 2178, min: 65, p50: 79, p90: 318, p99: 359, max: 530, negative: 0 };
const OLDEST_UPLOAD = Date.parse('2026-11-17T23:20:54.951Z');

type Claim = { requestId: string; requester: string; contentDigest: string; size: number; kind: number; subject: string };
const SAME = ['kind', 'subject', 'size', 'contentDigest', 'requester'] as const;
const claimFor = (i: number, requester = sha('did:pkh:eip155:8453:0xsynthetic' + i)): Claim => ({
  requestId: sha('synthetic-request-' + i), requester, contentDigest: sha('synthetic-body-' + i), size: 100 + i, kind: 1, subject: 'synthetic-cid-' + i,
});

/**
 * The reader filter (§E5): a receipt older than acceptedAt + 180 d is treated as absent by every
 * reader, whatever B2's lifecycle has done yet. Hidden versions are never read (GET cannot see them).
 */
function readLiveReceipt(b2: B2Model, rid: string, now: number) {
  const g = b2.get(RECEIPTS + rid);
  if (g.status !== 200) return null;
  const r = dec(g.bytes);
  return now >= r.acceptedAt + RETENTION_MS ? null : r;
}

function service(b2: B2Model, clock: { t: number }, opts: { putDelayMs?: number } = {}) {
  const log: string[] = [];
  const counters = { rateTaken: 0, blockPuts: 0, receiptPuts: 0, settlements: 0 };
  const usedNonces = new Set<string>();
  const allowlist = new Set([sha('Bearer synthetic-write-token')]);
  const blocks = new Map<string, number>();                       // CID -> stored versions

  type Auth =
    | { scheme: 'token'; authorization: string }
    | { scheme: 'oauth'; sub: string; iat: number; exp: number; scope: string }
    | { scheme: 'x402'; payer: string; validBefore: number; nonce: string };

  async function write(claim: Claim, auth: Auth) {
    const now = clock.t;
    counters.rateTaken++;                                          // write-limits.mts: counted before the receipt lookup
    let requester: string;
    if (auth.scheme === 'token') {
      if (!allowlist.has(sha(auth.authorization))) return { status: 401 };
      requester = sha(auth.authorization);
    } else if (auth.scheme === 'oauth') {
      if (now / 1000 >= auth.exp || auth.exp - auth.iat > 300) return { status: 401, why: 'invalid_token' };
      if (!auth.scope.split(' ').includes('write')) return { status: 403, why: 'insufficient_scope' };
      requester = sha('oauth:https://auth.awai.network:' + auth.sub);
    } else {
      if (auth.validBefore <= now / 1000) return { status: 402, why: 'authorization-expired' };
      requester = sha('did:pkh:eip155:8453:' + auth.payer);
    }
    const c = { ...claim, requester };
    // beginReceipt: read the earlier receipt for this requestId (no reservation is made).
    const prior = readLiveReceipt(b2, c.requestId, now);
    if (prior) for (const k of SAME) if (prior[k] !== (c as any)[k]) return { status: 409, why: 'request-id-conflict' };
    if (auth.scheme === 'x402' && !prior) {
      if (usedNonces.has(auth.nonce)) return { status: 402, why: 'nonce-used' };  // EIP-3009, on chain
      usedNonces.add(auth.nonce); counters.settlements++;
    }
    // storeBlock: the bytes are PUT and read back even when a prior receipt exists.
    counters.blockPuts++; blocks.set(c.subject, (blocks.get(c.subject) ?? 0) + 1);
    if (prior) { log.push(JSON.stringify({ event: 'yataverse-write', scheme: auth.scheme, kind: 'block', bytes: c.size })); return { status: 201, prior: true, receipt: prior }; }
    const receipt = { ...c, acceptedAt: now, retentionUntil: 0 };
    clock.t += opts.putDelayMs ?? 0;
    counters.receiptPuts++;
    b2.upload(RECEIPTS + c.requestId, enc(receipt));
    log.push(JSON.stringify({ event: 'yataverse-write', scheme: auth.scheme, kind: 'block', bytes: c.size }));
    return { status: 201, prior: false, receipt };
  }
  return { write, log, counters, blocks };
}

const token = { scheme: 'token' as const, authorization: 'Bearer synthetic-write-token' };
const pay = (nonce: string, validBefore: number, payer = '0xsynthetic') => ({ scheme: 'x402' as const, payer, nonce, validBefore });

// ---- E1. Delays, modelled separately ----

test('E1a measured gap: with 181 + 7 no existing receipt is hidden before acceptedAt + 180 d', () => {
  assert.equal(MEASURED_GAP_MS.negative, 0);
  for (const gap of [MEASURED_GAP_MS.min, MEASURED_GAP_MS.p50, MEASURED_GAP_MS.p99, MEASURED_GAP_MS.max]) {
    const acceptedAt = T0; const upload = acceptedAt + gap;
    const earliestHide = upload + 181 * DAY;                         // lifecycle lag >= 0
    assert.ok(earliestHide >= acceptedAt + RETENTION_MS + DAY);
  }
  // The oldest existing receipt: no hide before 2027-05-17 with 181 days.
  assert.equal(new Date(OLDEST_UPLOAD + 181 * DAY).toISOString().slice(0, 10), '2027-05-17');
});

test('E1b comparison only: a 180-day rule leaves a 65 ms margin on the measured data', () => {
  const marginMs = MEASURED_GAP_MS.min;                            // hide at upload + 180 d minus acceptedAt + 180 d
  assert.equal(marginMs, 65);
  assert.equal(new Date(OLDEST_UPLOAD + 180 * DAY).toISOString().slice(0, 10), '2027-05-16');
});

test('E1c hide lag and delete lag are separate: readers stop at day 180 whatever the lag', async () => {
  const clock = { t: T0 }; const b2 = new B2Model(() => clock.t); b2.rules = [RULE];
  const svc = service(b2, clock, { putDelayMs: MEASURED_GAP_MS.max });
  const c = claimFor(1); const w = await svc.write(c, token);
  const acceptedAt = w.receipt.acceptedAt;
  const hideLag = 3 * DAY, deleteLag = 4 * DAY;                     // illustrative; B2 documents no upper bound
  clock.t = acceptedAt + RETENTION_MS;
  assert.equal(b2.get(RECEIPTS + c.requestId).status, 200, 'still stored on day 180');
  assert.equal(readLiveReceipt(b2, c.requestId, clock.t), null, 'but no reader uses it');
  clock.t = acceptedAt + 181 * DAY + hideLag; assert.equal(b2.runLifecycle().hidden.length, 1);
  clock.t += 7 * DAY + deleteLag; assert.equal(b2.runLifecycle().deleted.length, 1);
  const days = (clock.t - acceptedAt) / DAY;
  assert.ok(days > 189, 'physical deletion depends on both lags; the notice promises no day count');
  assert.equal(b2.listVersions(RECEIPTS).length, 0);
});

// ---- E2. What a resend does, per credential ----

test('E2a an OAuth token is refused after its 300 s lifetime; no refresh exists', async () => {
  const clock = { t: T0 }; const b2 = new B2Model(() => clock.t); const svc = service(b2, clock);
  const iat = T0 / 1000; const oauth = { scheme: 'oauth' as const, sub: 'synthetic-sub', iat, exp: iat + 300, scope: 'read write' };
  assert.equal((await svc.write(claimFor(2), oauth)).status, 201);
  clock.t = T0 + 300_000;
  assert.equal((await svc.write(claimFor(3), oauth)).status, 401);
  clock.t = T0;
  assert.equal((await svc.write(claimFor(4), { ...oauth, scope: 'read' })).status, 403, 'browser tokens are read-only');
  assert.equal((await svc.write(claimFor(5), { ...oauth, exp: iat + 3600 })).status, 401, 'a longer lifetime is not accepted');
});

test('E2b a write-token resend after early deletion PUTs, signs a new receipt, logs and counts against the limit', async () => {
  const clock = { t: T0 }; const b2 = new B2Model(() => clock.t); const svc = service(b2, clock);
  const c = claimFor(6);
  const first = await svc.write(c, token);
  // A resend while the receipt exists still PUTs the bytes and logs, and returns the same receipt.
  clock.t += 60_000; const again = await svc.write(c, token);
  assert.equal(again.prior, true); assert.equal(again.receipt.acceptedAt, first.receipt.acceptedAt);
  assert.deepEqual(svc.counters, { rateTaken: 2, blockPuts: 2, receiptPuts: 1, settlements: 0 });
  // Early deletion (art. 35): every version removed.
  b2.deleteAllVersions(RECEIPTS + c.requestId);
  clock.t += 60_000; const after = await svc.write(c, token);
  assert.equal(after.prior, false);
  assert.notEqual(after.receipt.acceptedAt, first.receipt.acceptedAt, 'a new acceptedAt');
  assert.deepEqual(svc.counters, { rateTaken: 3, blockPuts: 3, receiptPuts: 2, settlements: 0 });
  assert.equal(svc.log.length, 3); assert.equal(svc.blocks.get(c.subject), 3, 'each PUT may add a storage version');
});

test('E2c x402 after deletion: a new authorization settles again; the same authorization is refused', async () => {
  for (const how of ['early', 'expiry'] as const) {
    const clock = { t: T0 }; const b2 = new B2Model(() => clock.t); b2.rules = [RULE]; const svc = service(b2, clock);
    const c = claimFor(7); const p1 = pay('nonce-1', T0 / 1000 + 3600);
    assert.equal((await svc.write(c, p1)).status, 201);
    assert.equal((await svc.write(c, pay('nonce-2', T0 / 1000 + 3600))).prior, true, 'while the receipt lives: no settlement');
    assert.equal(svc.counters.settlements, 1);
    if (how === 'early') b2.deleteAllVersions(RECEIPTS + c.requestId);
    else { clock.t = T0 + 181 * DAY; b2.runLifecycle(); clock.t += 7 * DAY; b2.runLifecycle(); }
    // The same signed authorization: expired, and its nonce is spent on chain.
    assert.equal((await svc.write(c, p1)).status, 402);
    // A different valid authorization for the same requestId settles again.
    const fresh = await svc.write(c, pay('nonce-3', clock.t / 1000 + 600));
    assert.equal(fresh.status, 201); assert.equal(svc.counters.settlements, 2, how);
  }
});

test('E2d 409 only while the receipt is live', async () => {
  const clock = { t: T0 }; const b2 = new B2Model(() => clock.t); const svc = service(b2, clock);
  const c = claimFor(8); await svc.write(c, token);
  const other = { ...c, contentDigest: sha('other-body') };
  assert.equal((await svc.write(other, token)).status, 409);
  clock.t = T0 + RETENTION_MS;                                     // reader filter: past 180 d it is absent
  assert.equal((await svc.write(other, token)).status, 201);
});

test('E2e no create reservation: two first writes of one requestId both succeed, the last PUT wins', async () => {
  const clock = { t: T0 }; const b2 = new B2Model(() => clock.t);
  const svc = service(b2, clock); const c = claimFor(9);
  await svc.write(c, token);
  assert.equal((await svc.write({ ...c, contentDigest: sha('different-body') }, token)).status, 409, 'once a PUT has landed, the conflict is seen');
  // The genuine race: both see 404, both PUT.
  const c2 = claimFor(10); const r1 = { ...c2, acceptedAt: clock.t }; const r2 = { ...c2, contentDigest: sha('x'), acceptedAt: clock.t + 1 };
  b2.upload(RECEIPTS + c2.requestId, enc(r1)); b2.upload(RECEIPTS + c2.requestId, enc(r2));
  assert.equal(b2.listVersions(RECEIPTS + c2.requestId).length, 2);
  assert.equal(dec((b2.get(RECEIPTS + c2.requestId) as any).bytes).contentDigest, sha('x'), 'last writer wins; not exactly-once (AWAI-4325)');
});

// ---- E3. Holds by copy (docs/receipt-retention-erasure.md §3(a), PR #258) ----

function holdService(b2: B2Model, clock: { t: number }) {
  const ledger: Record<string, unknown>[] = []; const readLog: string[] = [];
  function setHold(caseId: string, rid: string, by: string, reason: string) {
    const orig = b2.get(RECEIPTS + rid); if (orig.status !== 200) throw new Error('no-receipt');
    const copy = b2.copy(RECEIPTS + rid, `${HOLD}${caseId}/${rid}`)!;
    const back = b2.get(`${HOLD}${caseId}/${rid}`); if (back.status !== 200) throw new Error('readback');
    const row = { caseId, fileId: orig.version.id, sha256Original: sha(orig.bytes), sha256Copy: sha(back.bytes), match: sha(orig.bytes) === sha(back.bytes),
      setBy: by, setAt: clock.t, reason, rid, copyId: copy.id, closedAt: null as number | null, releasedAt: null as number | null, branch: null as string | null };
    ledger.push(row); return row;
  }
  function readHeld(caseId: string, rid: string, reader: string) {
    readLog.push(JSON.stringify({ event: 'hold-read', caseId, reader, at: clock.t }));
    const g = b2.get(`${HOLD}${caseId}/${rid}`); return g.status === 200 ? dec(g.bytes) : null;
  }
  function closeCase(caseId: string) { for (const r of ledger) if (r.caseId === caseId) r.closedAt = clock.t; }
  function releaseDue() {
    for (const r of ledger as any[]) {
      if (r.releasedAt !== null || r.closedAt === null || clock.t < r.closedAt + 30 * DAY) continue;
      const held = dec((b2.get(`${HOLD}${r.caseId}/${r.rid}`) as any).bytes);
      const past180 = clock.t >= held.acceptedAt + RETENTION_MS;
      b2.deleteAllVersions(`${HOLD}${r.caseId}/${r.rid}`);          // the hold prefix has no lifecycle: always explicit
      if (past180) b2.deleteAllVersions(RECEIPTS + r.rid);           // any original left over goes too, now
      r.releasedAt = clock.t; r.branch = past180 ? 'deleted-at-release' : 'back-to-lifecycle';
    }
  }
  return { setHold, readHeld, closeCase, releaseDue, ledger, readLog };
}

test('E3a hold copy: sha256 of original and copy match and are recorded with the ledger fields', async () => {
  const clock = { t: T0 }; const b2 = new B2Model(() => clock.t); b2.rules = [RULE];
  const svc = service(b2, clock); const c = claimFor(11); await svc.write(c, token);
  const h = holdService(b2, clock); const row = h.setHold('case-1', c.requestId, 'node-ops', 'dispute');
  assert.equal(row.match, true); assert.equal(row.sha256Original, row.sha256Copy);
  for (const k of ['caseId', 'fileId', 'sha256Original', 'sha256Copy', 'setBy', 'setAt', 'reason', 'releasedAt']) assert.ok(k in row, k);
  // The original stays under lifecycle; the copy does not.
  clock.t = T0 + 181 * DAY; b2.runLifecycle(); clock.t += 7 * DAY; b2.runLifecycle();
  assert.equal(b2.listVersions(RECEIPTS).length, 0);
  assert.equal(b2.get(`${HOLD}case-1/${c.requestId}`).status, 200);
});

test('E3b release 30 days after case close, past 180 d: deleted explicitly and recorded', async () => {
  const clock = { t: T0 }; const b2 = new B2Model(() => clock.t);   // lifecycle not yet run on the original
  const svc = service(b2, clock); const c = claimFor(12); await svc.write(c, token);
  const h = holdService(b2, clock); h.setHold('case-2', c.requestId, 'node-ops', 'legal-request');
  clock.t = T0 + 170 * DAY; h.closeCase('case-2');
  clock.t = T0 + 199 * DAY; h.releaseDue(); assert.equal(h.ledger[0].releasedAt, null, 'not before 30 days');
  clock.t = T0 + 200 * DAY; h.releaseDue();
  assert.equal(h.ledger[0].branch, 'deleted-at-release');
  assert.equal(b2.listVersions(HOLD).length, 0); assert.equal(b2.listVersions(RECEIPTS).length, 0);
});

test('E3c release 30 days after case close, before 180 d: the copy goes, the original returns to lifecycle', async () => {
  const clock = { t: T0 }; const b2 = new B2Model(() => clock.t); b2.rules = [RULE];
  const svc = service(b2, clock); const c = claimFor(13); await svc.write(c, token);
  const h = holdService(b2, clock); h.setHold('case-3', c.requestId, 'node-ops', 'incident');
  clock.t = T0 + 10 * DAY; h.closeCase('case-3');
  clock.t = T0 + 40 * DAY; h.releaseDue();
  assert.equal(h.ledger[0].branch, 'back-to-lifecycle');
  assert.equal(b2.listVersions(HOLD).length, 0);
  assert.equal(b2.get(RECEIPTS + c.requestId).status, 200);
  clock.t = T0 + 181 * DAY; assert.equal(b2.runLifecycle().hidden.length, 1);
});

test('E3d every read of a held receipt is logged, with no requester, DID, CID or IP', async () => {
  const clock = { t: T0 }; const b2 = new B2Model(() => clock.t);
  const svc = service(b2, clock); const c = claimFor(14, sha('did:plc:synthetic-held')); await svc.write(c, token);
  const h = holdService(b2, clock); h.setHold('case-4', c.requestId, 'node-ops', 'dispute');
  h.readHeld('case-4', c.requestId, 'legal'); h.readHeld('case-4', c.requestId, 'node-ops');
  assert.equal(h.readLog.length, 2);
  for (const line of h.readLog) for (const s of [c.requester, 'did:', c.subject, c.contentDigest, '203.0.113.']) assert.ok(!line.includes(s), s);
});

// ---- E4. Early deletion, recovery and scope ----

test('E4a early deletion by requester hash removes every version and reports counts only', async () => {
  const clock = { t: T0 }; const b2 = new B2Model(() => clock.t); const svc = service(b2, clock);
  const person = sha('did:plc:synthetic-person');
  const mine = [claimFor(20, person), claimFor(21, person)], other = claimFor(22);
  for (const c of [...mine, other]) await svc.write(c, token);
  // Receipts were written with the token, so the stored requester is the token digest; rewrite them as the person's.
  for (const c of mine) b2.upload(RECEIPTS + c.requestId, enc({ ...c, acceptedAt: T0 }));
  b2.hide(RECEIPTS + mine[1].requestId);                           // a hidden one is found too
  const victims = new Set(b2.listVersions(RECEIPTS).filter((v) => v.action === 'upload' && dec(v.bytes!).requester === person).map((v) => v.name));
  let deleted = 0; for (const n of victims) deleted += b2.deleteAllVersions(n);
  const report = { names: victims.size, versionsDeleted: deleted, manifest: sha([...victims].sort().join('\n')) };
  assert.equal(report.names, 2); assert.equal(report.versionsDeleted, 5);
  assert.equal(b2.get(RECEIPTS + other.requestId).status, 200);
  assert.ok(!JSON.stringify(report).includes(person));
});

test('E4b a bad rule is reverted inside the hide window; hidden versions are used only for that', async () => {
  const clock = { t: T0 }; const b2 = new B2Model(() => clock.t); const svc = service(b2, clock);
  for (let i = 30; i < 35; i++) await svc.write(claimFor(i), token);
  b2.rules = [{ fileNamePrefix: 'ipld/receipts/', daysFromUploadingToHiding: 1, daysFromHidingToDeleting: 7 }];
  clock.t = T0 + 2 * DAY; assert.equal(b2.runLifecycle().hidden.length, 5);
  for (let i = 30; i < 35; i++) assert.equal(readLiveReceipt(b2, claimFor(i).requestId, clock.t), null, 'readers cannot see hidden versions');
  b2.rules = [RULE];
  for (const v of b2.listVersions(RECEIPTS)) if (v.action === 'hide') b2.deleteVersion(v.id);
  for (let i = 30; i < 35; i++) assert.ok(readLiveReceipt(b2, claimFor(i).requestId, clock.t));
  clock.t = T0 + 180 * DAY; assert.deepEqual(b2.runLifecycle().hidden, [], 'original upload time kept');
  clock.t = T0 + 181 * DAY; assert.equal(b2.runLifecycle().hidden.length, 5);
});

test('E4c no recovery after the delete step', async () => {
  const clock = { t: T0 }; const b2 = new B2Model(() => clock.t); const svc = service(b2, clock);
  await svc.write(claimFor(40), token);
  b2.rules = [{ fileNamePrefix: RECEIPTS, daysFromUploadingToHiding: 1, daysFromHidingToDeleting: 7 }];
  clock.t = T0 + DAY; b2.runLifecycle(); clock.t = T0 + 8 * DAY; b2.runLifecycle();
  assert.equal(b2.listVersions(RECEIPTS).length, 0);
});

test('E4d the rule leaves archive receipts and hold copies alone', () => {
  const clock = { t: T0 }; const b2 = new B2Model(() => clock.t); b2.rules = [RULE];
  b2.upload(ARCHIVE + sha('a'), enc({})); b2.upload(`${HOLD}case-x/${sha('b')}`, enc({}));
  clock.t = T0 + 400 * DAY; b2.runLifecycle();
  assert.equal(b2.listVersions(ARCHIVE).length, 1); assert.equal(b2.listVersions(HOLD).length, 1);
});

test('E4e write log lines carry no requester, DID, CID or IP (after #258)', async () => {
  const clock = { t: T0 }; const b2 = new B2Model(() => clock.t); const svc = service(b2, clock);
  const c = claimFor(50); await svc.write(c, pay('n', T0 / 1000 + 600));
  for (const line of svc.log) {
    assert.deepEqual(Object.keys(JSON.parse(line)).sort(), ['bytes', 'event', 'kind', 'scheme']);
    for (const s of [c.subject, c.contentDigest, 'did:', '0xsynthetic', '203.0.113.']) assert.ok(!line.includes(s), s);
  }
});
