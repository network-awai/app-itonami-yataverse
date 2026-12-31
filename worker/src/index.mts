import { registerHostedQueries, type AsyncQuery, type QueryFunction } from '../../src/osdk/async-query.mts';
import { createFunctionExecutions, functionExecutionRoute } from '../../src/osdk/function-executions.mts';
import { functionValueTypeRoute } from '../../src/osdk/function-value-types.mts';
import { agentDefinitionVersionRoute } from './foundry-agent-definitions.mts';
import { sweepMediaUploads } from './foundry-media-expiry.mts';
import { agentSessionRoute, registerHostedAgents, type HostedAgent } from './foundry-agent-sessions.mts';
import { functionsQueryRoute } from '../../src/osdk/functions-query.mts';
// yataverse.com bytes-plane Worker: verified block reads and authenticated block writes,
// with Backblaze B2 (S3-compatible API) as the block store.
//
//   GET|HEAD /ipfs/<cid>  read from B2; on a B2 miss, from READ_FALLBACK_URL if set.
//                          Bytes are served only after they hash to the CID.
//                          A single `Range: bytes=...` is answered with 206 and Content-Range
//                          (416 when unsatisfiable); If-Range must equal the ETag "<cid>".
//                          A CID in READ_DENY_CIDS (read-deny.mts, AWAI-3629) is answered with
//                          451 before either is asked, here, in CAR exports and on name hosts.
//   PUT /ipfs/<cid>       Authorization: Bearer <write token>. CIDv1/sha2-256 with codec raw or
//                          dag-cbor (canonical DAG-CBOR only). The body must hash to the CID; it is stored, read back from B2
//                          and verified again before 201 is returned.
//   GET /ipfs/<cid>?format=car (or Accept: application/vnd.ipld.car)
//                          CARv1, order=dfs, dups=n; dag-scope=all (default) or block.
//                          Every block is verified; an incomplete DAG is an error, never a
//                          truncated CAR.
//   POST /ipfs/           Authorization: Bearer <write token> or a person's ATProto service-auth
//                          JWT (lxm com.yataverse.importCar, service-auth.mts), a CARv1 or CARv2 body. All
//                          blocks, roots and the closure are checked before anything is stored.
//   PUT /ipfs/<cid>, POST /ipfs/ without Authorization
//                          Paid with x402 v2 `exact` (USDC, EIP-3009) once the X402_* settings are
//                          present (x402-pay.mts, AWAI-4279): 402 + PAYMENT-REQUIRED, then the same
//                          write with PAYMENT-SIGNATURE is verified, settled, stored and receipted.
//   OPTIONS /ipfs, /ipfs/<cid>
//                          CORS preflight. Only origins in IPFS_ALLOWED_ORIGINS (default
//                          https://tauri.localhost, the Nagare WebView, AWAI-3274) are answered:
//                          POST on /ipfs, GET/HEAD on /ipfs/<cid>. Block PUT stays non-browser.
//                          IPFS_READ_ORIGINS (AWAI-3472) are answered for GET/HEAD /ipfs/<cid> only.
//   PUT|GET|HEAD|OPTIONS /awai-drive/v1/packs/<sha256>
//                          Awai Drive encrypted snapshot packs (see drive-packs.mts).
//   PUT|GET|HEAD|OPTIONS /awai-drive/v1/e2ee-packs/<sha256>
//                          Owner-scoped E2EE packs (see e2ee-packs.mts): CACAO +
//                          owner registry only, bytes bound before the record.
//   POST /awai-drive/v1/e2ee-registry/register|cancel|revoke|batch-revoke|release
//                          Device registration against the owner registry.
//   GET  /awai-drive/v1/e2ee-registry/status/<owner>
//                          {epoch} only (statement signing epoch).
//   POST /awai-drive/v1/e2ee-heads/<headNameHex>
//                          Head sequence publish; the registry is the order authority.
//   GET  /awai-drive/v1/e2ee-heads/<headNameHex>
//                          Head read for a live registered device (CACAO).
//   POST /awai-drive/v1/volumes/<volume>/commits, GET .../commits/head|<epoch>
//                          The commit chain of one Awai volume (volume-commits.mts, AWAI-4133). A commit on
//                          an old base epoch is refused. Off until VOLUME_COMMIT_ALLOWLIST names a volume.
//   PUT|GET /awai-drive/v1/volumes/<volume>/objects/<sha256>, GET .../usage, POST .../plans
//                          Its encrypted objects, the bytes it uses and its limit (volume-objects.mts,
//                          volume-plans.mts, AWAI-4205).
//   GET /health           liveness, no configuration values.
//   GET|HEAD /llms.txt, /llms-full.txt
//                          guidance for AI agents (llmstxt.org), text/plain, generated from
//                          docs/agents/ into agent-docs.generated.mts (item 875).
//   GET|HEAD https://{name}{suffix}/{path}
//                          the name plane (names.mts): a host one label under a suffix in
//                          NAME_PLANE_SUFFIXES is served as a site from its DNSLink. Read-only;
//                          none of the routes above exist on such a host. Off when the var is empty.
//   GET /.well-known/yataverse-receipt-keys.json, /.well-known/did.json,
//       /.well-known/yataverse-policy/<revision>.json (and current.json)
//                          the receipt signing keys (did:web:yataverse.com) and the write policy.
//
//   GET /auth/nonce        a fresh, server-issued nonce for `Authorization: CACAO ...` writes
//                          (cacao-auth.mts, JUN-1426). Off unless the CACAO_* settings are present.
//
// Every successful write returns a signed storage receipt (receipts.mts): `receipt` (JSON
// envelope) and `receiptCid` (its DAG-CBOR record). An optional Yataverse-Request-Id header
// (64 hex) names the request; a repeat gets the same receipt, a different write under the
// same id is 409.
//
// Configuration (see wrangler.jsonc): B2_ENDPOINT, B2_BUCKET, B2_KEY_ID, B2_APP_KEY and
// WRITE_TOKEN_SHA256 are secrets. The Worker never follows a redirect and never logs a
// token, key or request body.
import crypto from 'node:crypto';
import { parseCid, verifyBlock, cidToBytes, SHA2_256 } from '../../src/cid.mts';
import { KIND, rootsCommitment, blockSetDigest } from '../../src/receipt.mts';
import { beginReceipt, finishReceipt, beginArchiveReceipt, finishArchiveReceipt, publishedKeys, receiptSigner, requestIdOf, tokenDigest, wellKnown, sha256 } from './receipts.mts';
import { SIGNER_DID } from '../../src/receipt.mts';
import {
  verifyLease, verifyStatus, leaseEnvelopeFromDagCbor, leaseEnvelopeFromJson, statusEnvelopeFromJson, statusEnvelopeToDagCbor, RetentionError,
} from '../../src/retention.mts';
import { cidFromBytes, base32 } from '../../src/cid.mts';
import { checkWritableBlock } from '../../src/block.mts';
import { parseCar, encodeCarV1, CarError, CAR_CONTENT_TYPE } from '../../src/car.mts';
import { checkClosure, collectDag, DagError } from '../../src/dag.mts';
import { handleDrivePack, DRIVE_PACK_PATH } from './drive-packs.mts';
import { handleE2eePack, handleE2eeRegistry, handleE2eeHead, handleE2eeStatus, E2EE_PACK_PATH, E2EE_REGISTRY_PREFIX, E2EE_STATUS_PATH, E2EE_HEAD_PATH } from './e2ee-packs.mts';
import { admitWriteRequest, admitWriteBytes } from './write-limits.mts';
import { isServiceAuth, verifyServiceAuth, IMPORT_CAR_LXM } from './service-auth.mts';
import { signV4, regionFromEndpoint } from './sigv4.mts';
import { isCacao, verifyCacao, issueNonce, blockResource, carResource, claimedCarDigest } from './cacao-auth.mts';
import { serveWebsite, websiteHost } from './foundry-site.mts';
import { isNameHost, underNameSuffix, handleName } from './names.mts';
import { handleRun, runEnabled, runHeaders, RUN_PREFIX } from './run.mts';
import {
  x402Config, decodePayment, requirementsFor, paymentMismatch, paymentRequired, verifyPayment, settlePayment, payerDid,
  PAYMENT_RESPONSE_HEADER, PAYMENT_SIGNATURE_HEADER, PAYMENT_REQUIRED_HEADER,
} from './x402-pay.mts';
import { ABANDONED_AFTER_SECONDS, reservationUrl, reserve } from './reservation.mts';
import { RESERVATION_HEADER, skippedFor } from './skipped-reservations.mts';
import { VOLUME_COMMIT_PATH, handleVolumeCommits, handleVolumeParts } from './volume-commits.mts';
import { VOLUME_OBJECT_PATH } from './volume-objects.mts';
import { agentIdentityConfig, erasureServiceOpen, operatorAllowed, isAgentSiwe, isDenied, verifyAgentSiwe, ledgerFor, networkKeys, requesterHexes, requesterHmacs, ERASE_RESOURCE, DISCLOSE_RESOURCE, erasureAcceptance, erasureStatusText } from './agent-identity.mts';
import { readDenied, readDenyActive, readDenyList, DENY_HEADERS, READ_DENIED_HEADER } from './read-deny.mts';
import { handleOntology, isOntologyRoute, loadSnapshotFromStore, FOUNDRY_SNAPSHOT_LIMITS, DEFAULT_ONTOLOGY_BASIS_CID } from './ontology.mts';
import { handleSnapshotV2, isSnapshotV2Route } from './snapshot-v2.mts';
import { handleHyakkaLive, isHyakkaLiveRoute } from './hyakka-live.mts';
import { handleAppStoreSync, isAppStoreSyncRoute } from './app-store-sync.mts';
import { BOT_STATUS_LATEST_PATH, handleBotStatusLatest } from './bot-status-latest.mts';
import { BOT_WEEK_ROUTE, handleBotWeek } from './bot-week.mts';
import { SITE_WATCH_ROUTE, handleSiteWatch } from './site-watch.mts';
import { handleKikenSaitoLatest, isKikenSaitoLatestRoute } from './kiken-saito-latest.mts';
import { subscriptionUrl } from '../../src/osdk/branch-route.mts';
import { developerRoute } from '../../src/osdk/developer-releases.mts';
import { languageModelRoute } from '../../src/osdk/language-models.mts';
import { sdkLookup } from '../../src/osdk/sdk-packages.mts';
import { conjureLinksRoute } from '../../src/osdk/conjure-links.mts';
import { STREAMING_QUERY_ROUTE } from '../../src/osdk/streaming-query.mts';
import { FOUNDRY_DATASETS } from './foundry-dataset-reads.mts';
import { FOUNDRY_ONTOLOGIES, FOUNDRY_SQL_QUERIES, FOUNDRY_SUBSCRIPTIONS, handleFoundryOntologies } from './foundry-v2.mts';
import { aipStudioRoute } from './foundry-aip-studio.mts';
import { adminUsersGroupsRoute } from './foundry-admin-users.mts';
import { adminMarkingRoute } from './foundry-admin-markings.mts';
import { adminOrganizationRoute } from './foundry-admin-organizations.mts';
import { adminEnrollmentAuthRoute } from './foundry-admin-enrollment-auth.mts';
import { isLmsPath } from './foundry-chat-completions.mts';
import {
  FOUNDRY_OAUTH_AUTHORIZE_PATH, FOUNDRY_OAUTH_ORIGIN, FOUNDRY_OAUTH_REVOCATION_PATH, FOUNDRY_OAUTH_TOKEN_PATH,
  forwardFoundryOAuthToken, redirectFoundryOAuthAuthorization,
} from './foundry-oauth-token.mts';
import type { WorkerStagedAction } from './foundry-staged-actions.mts';
import { isPublicFoundryRequest } from './foundry-ontology.mts';
import { readPrivateOntologySnapshot } from './foundry-private-snapshots.mts';
import { FOUNDRY_MEDIA_SETS } from './foundry-media.mts';
import { byteRange } from './byte-range.mts';
import { errorLogFields } from './log-redact.mts';
import { LLMS_TXT, LLMS_FULL_TXT } from './agent-docs.generated.mts';

const DEFAULT_FETCH_IMPL = (input, init) => fetch(input, init);
const fetchScopeIds = new WeakMap();
let nextFetchScopeId = 1;
function snapshotStoreScope(env, fetchImpl) {
  let id = fetchScopeIds.get(fetchImpl);
  if (id === undefined) {
    id = nextFetchScopeId++;
    fetchScopeIds.set(fetchImpl, id);
  }
  return JSON.stringify([
    id, env?.B2_ENDPOINT, env?.B2_BUCKET, env?.B2_PREFIX ?? 'ipld/', env?.B2_KEY_ID, env?.READ_FALLBACK_URL,
  ]);
}

export const DEFAULT_MAX_BLOCK_BYTES = 16 * 1024 * 1024;
// Each imported block costs two store subrequests (PUT, readback GET) and each exported block
// one GET; keep a request well inside the platform's per-request subrequest limit.
export const DEFAULT_MAX_CAR_BLOCKS = 256;
export const DEFAULT_MAX_CAR_BYTES = 32 * 1024 * 1024;
const RAW = 'application/vnd.ipld.raw';
const B2_TIMEOUT_MS = 30_000;
const FALLBACK_TIMEOUT_MS = 15_000;

// /llms.txt and /llms-full.txt (item 875): static text from docs/agents/, refreshed hourly.
const AGENT_DOCS = Object.freeze({ __proto__: null, '/llms.txt': LLMS_TXT, '/llms-full.txt': LLMS_FULL_TXT });
export const AGENT_DOCS_CACHE_CONTROL = 'public, max-age=3600';

const json = (status, body, extra = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...extra } });
const fail = (status, error, extra) => json(status, { error }, extra);
const hex = (bytes) => Buffer.from(bytes).toString('hex');

function intVar(v, dflt) { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : dflt; }
const carLimits = (env) => ({ maxBlocks: intVar(env.MAX_CAR_BLOCKS, DEFAULT_MAX_CAR_BLOCKS), maxBytes: intVar(env.MAX_CAR_BYTES, DEFAULT_MAX_CAR_BYTES) });

/** The write limits this Worker enforces, recorded in the receipt policy. */
export function writeLimits(env) {
  const drive = Number(env.DRIVE_MAX_PACK_BYTES);
  return { maxBlockBytes: maxBytes(env), maxCarBytes: carLimits(env).maxBytes, maxCarBlocks: carLimits(env).maxBlocks,
           drivePackMaxBytes: Number.isInteger(drive) && drive > 0 ? drive : 12 * 1024 * 1024,
           perClient: { requestsPerMinute: 60, mibPerMinute: 64 } };
}

/** Receipt helpers bound to one request's env, deps and store. */
const receiptOps = (env, deps, store) => ({
  /** An unpaid write. Under a request id of the client's choosing, the id is reserved first; when
   *  the id is the content digest, every write under it has the same content. While the reservation
   *  service does not answer, the id is held by this Worker, for a limited time and number
   *  (skipped-reservations.mts); the answer then carries `Yataverse-Reservation: pending`. */
  begin: async (claim) => {
    const begun = await beginReceipt(claim, env, deps, store);
    const url = reservationUrl(env), key = hex(claim.requestId);
    if (!url || key === hex(claim.contentDigest)) return begun;
    const holder = hex(sha256(Buffer.from(`${writeDigest(claim)}:${hex(claim.requester)}`))), skipped = skippedFor(env);
    // A write accepted during an outage whose id turned out to belong to another write: its receipt is not repeated.
    if (begun.prior && skipped && (await skipped.standing(key)).lost === holder) return { error: [409, 'request-id-conflict'] };
    if (!begun.fresh) return begun;
    const r = await reserve(url, SIGNER_DID, begun.signer, deps, { key, holder, ttlSeconds: 600 });
    if (r.held && !r.held.sameHolder) return { error: [409, 'request-id-conflict'] };
    if (!r.error) return begun;
    const kept = await skipped?.skip(key, holder, deps.now().getTime()).catch(() => null);
    logLine(deps, { event: 'reservation-skipped', reason: r.error[1], held: kept?.state ?? 'nowhere' });
    if (kept?.state === 'conflict') return { error: [409, 'request-id-conflict'] };
    return kept?.state === 'held' ? { ...begun, pending: true } : { error: r.error };
  },
  beginPaid: (claim) => beginReceipt(claim, env, deps, store),
  reserve: (begun, ask) => reserve(reservationUrl(env), SIGNER_DID, begun.signer, deps, ask),
  finish: (begun, claim) => finishReceipt(begun, claim, env, deps, store, writeLimits(env)),
  readPayment: (requestId) => store.getPaymentRecord(hex(requestId)),
  putPayment: (requestId, record) => store.putPaymentRecord(hex(requestId), Buffer.from(JSON.stringify(record))),
});

function maxBytes(env) {
  const n = Number(env.MAX_BLOCK_BYTES);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_MAX_BLOCK_BYTES;
}

/** Bearer token -> true when its SHA-256 is one of the configured hex digests. */
export function tokenAllowed(authorization, configured) {
  const m = /^Bearer ([\x21-\x7e]{16,512})$/.exec(authorization ?? '');
  if (!m || !configured) return false;
  const got = crypto.createHash('sha256').update(m[1]).digest();
  let ok = false;
  for (const h of String(configured).split(',').map((s) => s.trim().toLowerCase())) {
    if (!/^[0-9a-f]{64}$/.test(h)) continue;
    if (crypto.timingSafeEqual(got, Buffer.from(h, 'hex'))) ok = true;
  }
  return ok;
}

async function readCapped(res, cap) {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > cap) return null;
  const chunks = []; let total = 0;
  if (res.body) {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > cap) { await reader.cancel(); return null; }
      chunks.push(value);
    }
  }
  return Buffer.concat(chunks);
}

/** The Worker's Backblaze B2 store (null when B2 is not configured); exported for snapshot/v2 compaction wiring and tests. */
export function openWorkerB2Store(env, deps) {
  return b2(env, deps);
}

function b2(env, deps) {
  const missing = ['B2_ENDPOINT', 'B2_BUCKET', 'B2_KEY_ID', 'B2_APP_KEY'].filter((k) => !env[k]);
  if (missing.length) return null;
  const endpoint = new URL(env.B2_ENDPOINT);
  if (endpoint.protocol !== 'https:' || endpoint.pathname !== '/') return null;
  const region = env.B2_REGION || regionFromEndpoint(env.B2_ENDPOINT);
  if (!region) return null;
  const prefix = env.B2_PREFIX ?? 'ipld/';
  // Object keys: blocks at <B2_PREFIX><cid>, Drive packs at <B2_PREFIX>drive-packs/<sha256>.
  // A block CID never contains '/', so the two namespaces cannot collide.
  const objectUrl = (key, versionId) => {
    const u = new URL(`/${env.B2_BUCKET}/${prefix}${key}`, endpoint);
    if (versionId !== undefined) u.searchParams.set('versionId', versionId);
    return u.toString();
  };
  const b2MaxAttempts = Math.max(1, Number(deps.b2MaxAttempts ?? 4));
  const b2RetryDelayMs = Array.isArray(deps.b2RetryDelayMs) ? deps.b2RetryDelayMs : [100, 250, 500];
  const b2Sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const b2Random = deps.random ?? Math.random;
  const b2RetryableStatuses = new Set([429, 500, 502, 503, 504]);
  const callAs = (cred) => async (method, key, { body, payloadHash = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', headers = {}, versionId } = {}) => {
    const url = objectUrl(key, versionId);
    const idempotent = method === 'GET' || method === 'HEAD' || method === 'PUT';
    const attempts = idempotent ? b2MaxAttempts : 1;
    let lastError;
    for (let attempt = 0; attempt < attempts; attempt++) {
      const signed = signV4({ method, url, headers, payloadHash, keyId: cred.keyId, secret: cred.secret, region, now: deps.now() });
      try {
        const res = await deps.fetchImpl(url, { method, headers: signed, body, redirect: 'manual', signal: AbortSignal.timeout(B2_TIMEOUT_MS) });
        if (!b2RetryableStatuses.has(res.status) || attempt + 1 >= attempts) return res;
        await res.body?.cancel?.().catch(() => {});
      } catch (err) {
        lastError = err;
        if (attempt + 1 >= attempts) throw err;
      }
      const baseDelay = Number(b2RetryDelayMs[attempt] ?? b2RetryDelayMs[b2RetryDelayMs.length - 1] ?? 500);
      const jitter = baseDelay > 0 ? Math.floor(b2Random() * 50) : 0;
      if (baseDelay + jitter > 0) await b2Sleep(baseDelay + jitter);
    }
    throw lastError ?? new Error('b2-retry-exhausted');
  };
  const call = callAs({ keyId: env.B2_KEY_ID, secret: env.B2_APP_KEY });
  // Locking writes use their own credential (B2_LOCK_KEY_ID / B2_LOCK_APP_KEY), so the key the
  // gateway uses for ordinary writes needs no permission to set a retention. Without it the
  // archive operations are absent and a leased write is refused.
  const lockCall = env.B2_LOCK_KEY_ID && env.B2_LOCK_APP_KEY ? callAs({ keyId: env.B2_LOCK_KEY_ID, secret: env.B2_LOCK_APP_KEY }) : null;
  const archive = lockCall && {
    // S3 PutObject with Object Lock headers; the answer names the version that was locked.
    putLocked: (cid, bytes, digestHex, retainUntilIso) => lockCall('PUT', cid, { body: bytes, payloadHash: digestHex, headers: {
      'content-type': 'application/octet-stream', 'content-md5': crypto.createHash('md5').update(bytes).digest('base64'),
      'x-amz-object-lock-mode': 'COMPLIANCE', 'x-amz-object-lock-retain-until-date': retainUntilIso } }),
    headVersion: (cid, versionId) => lockCall('HEAD', cid, { versionId }),
    getVersion: (cid, versionId) => lockCall('GET', cid, { versionId }),
  };
  return {
    archive,
    // Retention status records published by lease verifiers (docs/retention-design.md §6).
    getRetention: (key) => call('GET', `retention/${key}`),
    putRetention: (key, bytes) => call('PUT', `retention/${key}`, { body: bytes, payloadHash: hex(sha256(bytes)),
      headers: { 'content-type': 'application/json' } }),
    getArchiveReceipt: (rid) => call('GET', `receipts/archive/by-request/${rid}`),
    putArchiveReceipt: (rid, bytes) => call('PUT', `receipts/archive/by-request/${rid}`, { body: bytes, payloadHash: hex(sha256(bytes)),
      headers: { 'content-type': 'application/json' } }),
    getScenario: (id) => call('GET', `foundry-scenarios/${id}`),
    putScenario: (id, bytes) => call('PUT', `foundry-scenarios/${id}`, {
      body: bytes, payloadHash: hex(sha256(bytes)), headers: { 'content-type': 'application/jose' },
    }),
    getTemporaryObjectSet: (id) => call('GET', `foundry-temporary-object-sets/${id}`),
    putTemporaryObjectSet: (id, bytes) => call('PUT', `foundry-temporary-object-sets/${id}`, {
      body: bytes, payloadHash: hex(sha256(bytes)), headers: { 'content-type': 'application/jose' },
    }),
    getMediaTransformJob: (id) => call('GET', 'foundry-media-transformations/' + id),
    putMediaTransformJob: (id, bytes, digestHex) => call('PUT', 'foundry-media-transformations/' + id, {
      body: bytes, payloadHash: digestHex,
      headers: { 'content-type': 'application/jose', 'cache-control': 'no-store' },
    }),
    getSavedSql: (key) => call('GET', `foundry-sql-results/${key}`),
    putSavedSql: (key, bytes) => call('PUT', `foundry-sql-results/${key}`, {
      body: bytes, payloadHash: hex(sha256(bytes)), headers: { 'content-type': 'application/jose' },
    }),
    getPrivateOntologyCar: (cid) => call('GET', `foundry-private-ontology-cars/${cid}`),
    getDatasetTransactionCar: (key) => call('GET', `foundry-dataset-transactions/${key}`),
    putDatasetTransactionCar: (key, bytes) => call('PUT', `foundry-dataset-transactions/${key}`, {
      body: bytes, payloadHash: hex(sha256(bytes)), headers: { 'content-type': 'application/jose' },
    }),
    getPrivateAttachment: (key) => call('GET', `foundry-private-attachments/${key}`),
    putPrivateAttachment: (key, bytes) => call('PUT', `foundry-private-attachments/${key}`, {
      body: bytes, payloadHash: hex(sha256(bytes)), headers: { 'content-type': 'application/octet-stream' },
    }),
    get: (cid) => call('GET', cid),
    head: (cid) => call('HEAD', cid),
    // Content-Length is left to fetch (it is derived from the body) and is not signed.
    put: (cid, bytes, digestHex) => call('PUT', cid, { body: bytes, payloadHash: digestHex,
      headers: { 'content-type': 'application/octet-stream' } }),
    getPack: (id) => call('GET', `drive-packs/${id}`),
    getE2eePack: (id) => call('GET', `e2ee-packs/${id}`),
    putE2eePack: (id, bytes) => call('PUT', `e2ee-packs/${id}`, { body: bytes, payloadHash: id,
      headers: { 'content-type': 'application/octet-stream' } }),
    // Volume commits: <B2_PREFIX>volume-commits/<volume>/<epoch>, and `hint` beside them.
    // Its encrypted objects and plan events are below <volume>/objects/ and <volume>/plans/.
    getVolumeObject: (key) => call('GET', `volume-commits/${key}`),
    headVolumeObject: (key) => call('HEAD', `volume-commits/${key}`),
    putVolumeObject: (key, bytes) => call('PUT', `volume-commits/${key}`, { body: bytes, payloadHash: hex(sha256(bytes)),
      headers: { 'content-type': 'application/json' } }),
    // Receipt records: <B2_PREFIX>receipts/by-request/<requestId hex>.
    getReceipt: (rid) => call('GET', `receipts/by-request/${rid}`),
    putReceipt: (rid, bytes) => call('PUT', `receipts/by-request/${rid}`, { body: bytes, payloadHash: hex(sha256(bytes)),
      headers: { 'content-type': 'application/vnd.ipld.dag-cbor' } }),
    // One record per paid write, written before the payment is settled (AWAI-4326, paymentRecord).
    getPaymentRecord: (rid) => call('GET', `receipts/payments/${rid}`),
    putPaymentRecord: (rid, bytes) => call('PUT', `receipts/payments/${rid}`, { body: bytes, payloadHash: hex(sha256(bytes)),
      headers: { 'content-type': 'application/json' } }),
    // Requester index for erasure (item 876, agent path only): an empty object at
    // <B2_PREFIX>receipts/by-requester/<pepper version>/<requester HMAC>/<requestId hex>.
    putRequesterMarker: (pepperVersion, requesterHex, rid) => call('PUT', `receipts/by-requester/${pepperVersion}/${requesterHex}/${rid}`,
      { body: new Uint8Array(0), headers: { 'content-type': 'application/octet-stream' } }),
    putPack: (id, bytes) => call('PUT', `drive-packs/${id}`, { body: bytes, payloadHash: id,
      headers: { 'content-type': 'application/octet-stream' } }),
    headSnapshotV2Pack: (packCid) => call('HEAD', `snapshot-v2-packs/${packCid}`),
    getSnapshotV2PackRange: (packCid, start, end) => call('GET', `snapshot-v2-packs/${packCid}`, { headers: { range: `bytes=${start}-${end}` } }),
    putSnapshotV2Pack: (packCid, bytes, digestHex) => call('PUT', `snapshot-v2-packs/${packCid}`, { body: bytes, payloadHash: digestHex,
      headers: { 'content-type': 'application/vnd.ipld.car' } }),
    headPrivateSnapshotV2Pack: (packCid) => call('HEAD', `snapshot-v2-private-packs/${packCid}`),
    getPrivateSnapshotV2PackRange: (packCid, start, end) => call('GET', `snapshot-v2-private-packs/${packCid}`, { headers: { range: `bytes=${start}-${end}` } }),
    putPrivateSnapshotV2Pack: (packCid, bytes, digestHex) => call('PUT', `snapshot-v2-private-packs/${packCid}`, { body: bytes, payloadHash: digestHex,
      headers: { 'content-type': 'application/vnd.ipld.car' } }),
    headHyakkaShard: (key) => call('HEAD', `hyakka-chishiki/${key}`),
    getHyakkaShard: (key, range) => call('GET', `hyakka-chishiki/${key}`, range ? { headers: { range } } : {}),
    getAyatoriObject: (key) => call('GET', key),
    headAyatoriObject: (key) => call('HEAD', key),
    putAyatoriObject: (key, bytes, { contentType = 'application/octet-stream', ifNoneMatch, ifMatch } = {}) => call('PUT', key, {
      body: bytes,
      payloadHash: hex(sha256(bytes)),
      headers: {
        'content-type': contentType,
        ...(ifNoneMatch !== undefined ? { 'if-none-match': ifNoneMatch } : {}),
        ...(ifMatch !== undefined ? { 'if-match': ifMatch } : {}),
      },
    }),
  };
}

const BLOCK_HEADERS = (cid, source) => ({
  ...(source ? { [READ_SOURCE_HEADER]: source } : {}),
  'content-type': RAW, 'cache-control': 'public, max-age=31536000, immutable', etag: `"${cid}"`,
  'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff', 'content-disposition': `attachment; filename="${cid}.bin"`,
});

/**
 * The Range of a GET for one block of `length` bytes (RFC 9110 §14). -> null (serve the whole
 * block), {start, end} (inclusive, 206) or {unsatisfiable: true} (416).
 * Only a single `bytes=` range is honoured; a multi-range, another unit or a malformed header
 * is ignored and the whole block is served, as §14.2 allows. If-Range must be the block's
 * strong ETag ("<cid>"); a date or another tag means the whole block (no Last-Modified is sent).
 */
export function blockRange(request, cid, length) {
  const ifRange = request.headers.get('if-range');
  if (ifRange !== null && ifRange.trim() !== `"${cid}"`) return null;
  return byteRange(request.headers.get('range'), length);
}

// Yataverse-Read-Source: `store` (B2) or `fallback` (READ_FALLBACK_URL). It lets an operator
// check that a block has a copy in B2 before READ_FALLBACK_URL is removed
// (scripts/migrate-fallback.mts, docs/fallback-migration.md). It is not a trust signal: the
// bytes are verified against the CID either way.
export const READ_SOURCE_HEADER = 'yataverse-read-source';

function serveBlock(cid, bytes, head, request, source) {
  // Range applies to GET only (RFC 9110 §14.2); HEAD answers for the whole block.
  const r = head || !request ? null : blockRange(request, cid, bytes.length);
  if (r?.unsatisfiable) return new Response(null, { status: 416, headers: {
    ...BLOCK_HEADERS(cid, source), 'content-range': `bytes */${bytes.length}`, 'content-length': '0' } });
  if (r) {
    const part = bytes.subarray(r.start, r.end + 1);
    return new Response(part, { status: 206, headers: {
      ...BLOCK_HEADERS(cid, source), 'content-length': String(part.length), 'content-range': `bytes ${r.start}-${r.end}/${bytes.length}` } });
  }
  return new Response(head ? null : bytes, { status: 200, headers: { ...BLOCK_HEADERS(cid, source), 'content-length': String(bytes.length) } });
}

/**
 * B2 object keys tried for a CID. A CIDv0 (Qm..., implicit dag-pb) names the same bytes as the
 * CIDv1 dag-pb CID with its multihash; writes accept only CIDv1, so a CIDv0 block copied in
 * (scripts/migrate-fallback.mts) is stored under the CIDv1 key. Its own key is tried first.
 */
export function storeKeys(cid) {
  const p = parseCid(cid);
  if (!p || p.version !== 0) return [cid];
  return [cid, 'b' + base32(Buffer.concat([Buffer.from([0x01, 0x70, 0x12, 0x20]), Buffer.from(p.digest)]))];
}

async function readBlock(cid, env, deps, store) {
  const cap = maxBytes(env);
  let res;
  for (const key of storeKeys(cid)) {
    res = await store.get(key);
    if (res.status !== 404) break;
  }
  if (res.status === 200) {
    const bytes = await readCapped(res, cap);
    if (!bytes) return { error: [502, 'stored-block-too-large'] };
    if (!verifyBlock(cid, bytes)) return { error: [502, 'stored-block-does-not-hash-to-cid'] };
    return { bytes, source: 'store' };
  }
  if (res.status !== 404) return { error: [502, `store-read-failed-${res.status}`] };
  if (!env.READ_FALLBACK_URL) return { absent: true };
  const fb = new URL(env.READ_FALLBACK_URL);
  if (fb.protocol !== 'https:') return { error: [500, 'read-fallback-not-https'] };
  const url = new URL(`/ipfs/${cid}?format=raw`, fb);
  let r;
  try {
    r = await deps.fetchImpl(url.toString(), { headers: { accept: RAW }, redirect: 'manual', signal: AbortSignal.timeout(FALLBACK_TIMEOUT_MS) });
  } catch { return { error: [504, 'read-fallback-unreachable'] }; }
  if (r.status === 404) return { absent: true };
  if (r.status !== 200) return { error: [502, `read-fallback-failed-${r.status}`] };
  const bytes = await readCapped(r, cap);
  if (!bytes) return { error: [502, 'read-fallback-too-large'] };
  if (!verifyBlock(cid, bytes)) return { error: [502, 'read-fallback-does-not-hash-to-cid'] };
  return { bytes, source: 'fallback' };
}

/** The public read: a read-denied CID never reaches B2 or READ_FALLBACK_URL (AWAI-3629). */
async function readPublicBlock(cid, env, deps, store) {
  const denied = readDenied(cid, env);
  if (denied) return { error: denied, denied: true };
  return readBlock(cid, env, deps, store);
}

class DeniedRead extends Error { constructor(status, code) { super(code); this.status = status; this.code = code; } }

/** 201 headers for a write: a block that is stored but read-denied says so. */
function writeHeaders(cids, env) {
  return cids.some((c) => readDenied(c, env)?.[0] === 451) ? { [READ_DENIED_HEADER]: 'true' } : {};
}

/**
 * One line per accepted write, so the use of each authorization scheme can be counted from the
 * Worker's logs (JUN-1429). It carries the scheme, the kind of write and the size. It never carries
 * a token, a DID, a CID, any part of the body, or the receipt's `requester`: a prefix of
 * SHA-256(DID) is recomputable by anyone who knows the DID or wallet address, so it would identify
 * the writer (item 864, docs/log-privacy.md). The requester stays in the receipt record in B2.
 */
function logWrite(deps, scheme, kind, bytes) {
  logLine(deps, { event: 'yataverse-write', scheme, kind, bytes });
}

/** Fixed shapes only: no value from the request. */
function logLine(deps, fields) {
  const line = JSON.stringify(fields);
  (deps.log ?? console.log)(line);
}

const contentType = (request) => (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();

function configuredWriteTokenDigests(env) {
  const digests = [];
  if (typeof env.WRITE_TOKEN_SHA256 === 'string' && env.WRITE_TOKEN_SHA256.trim()) {
    digests.push(env.WRITE_TOKEN_SHA256.trim());
  }
  if (typeof env.YATAVERSE_WRITE_TOKEN === 'string' && env.YATAVERSE_WRITE_TOKEN.trim()) {
    digests.push(hex(sha256(env.YATAVERSE_WRITE_TOKEN.trim())));
  }
  return digests.join(',');
}

function writeAuthFailure(request, env) {
  const configured = configuredWriteTokenDigests(env);
  if (!configured) return fail(503, 'writes-not-configured');
  if (!tokenAllowed(request.headers.get('authorization'), configured))
    return fail(401, 'unauthorized', { 'www-authenticate': 'Bearer' });
  return null;
}

// --- Paid writes (x402 v2 exact; x402-pay.mts, AWAI-4279) ---

const BLOCK_OFFER = 'Store one IPFS block on yataverse.com, verified and read back (edge gateway; no retention promise).';
const CAR_OFFER = 'Import one CAR into yataverse.com, every block verified and read back (edge gateway; no retention promise).';

/** x402 for this write: null when it carries an Authorization header or x402 is off. */
const x402For = (request, env) => (request.headers.get('authorization') === null ? x402Config(env) : null);

/**
 * Before the body is read: a write without PAYMENT-SIGNATURE gets the 402 offer, priced from
 * Content-Length. -> { response } | { payment }.
 */
function x402Offer(x402, request, cap, description) {
  const payment = decodePayment(request);
  if (payment?.error) return { response: fail(400, payment.error) };
  if (payment) return { payment: payment.payload };
  const declared = request.headers.get('content-length');
  if (declared === null || !/^[0-9]{1,12}$/.test(declared)) return { response: fail(411, 'content-length-required-for-a-price') };
  if (Number(declared) > cap) return { response: fail(413, 'too-large') };
  return { response: paymentRequired(x402, request, Number(declared), 'payment-required', description) };
}

/**
 * After the body is checked: the payment must be for exactly this body, valid, and (unless the
 * same payer already holds a receipt for this request id) settled before anything is stored.
 * -> { response } | { claim, begun, paid } where `paid` is the PAYMENT-RESPONSE header or null.
 *
 * Settling and storing are not one transaction, so a payment record for the request id is written
 * first (AWAI-4326): `settling` before the facilitator is asked, then `settled` or `failed`.
 *   settled   the write failed after the payment: the same payer's retry stores and receipts it
 *             without a new charge.
 *   settling  nobody knows whether the money moved. Only the identical signed payment may go to the
 *             facilitator again, because its nonce pays at most once on chain. Any other payment is
 *             refused (409) until the first one is reconciled.
 * Two payments for one request id at the same moment: the id is reserved before the record is
 * written, and only one of them gets it (reservation.mts, AWAI-4325).
 */
async function x402Charge(x402, payment, request, size, description, claimFor, ops, deps) {
  const offer = (code) => paymentRequired(x402, request, size, code, description);
  const req = requirementsFor(x402, size);
  const mismatch = paymentMismatch(payment, req, request);
  if (mismatch) return { response: offer(mismatch) };
  const { from, nonce, validBefore } = payment.payload.authorization;
  const payer = String(from).toLowerCase();
  const claim = claimFor(sha256(payerDid(x402.network, payer)));
  const record = { v: 1, payer, network: x402.network, asset: req.asset, amount: req.amount, payTo: req.payTo,
                   nonce: String(nonce ?? ''), validBefore: String(validBefore ?? ''), payment: paymentDigest(payment), write: writeDigest(claim) };
  const readRecord = async () => {
    const read = await ops.readPayment(claim.requestId);
    if (read.status === 404) return { earlier: null };
    if (read.status !== 200) return { error: [502, `payment-record-read-failed-${read.status}`] };
    let earlier = null;
    try { earlier = JSON.parse(Buffer.from(await read.arrayBuffer()).toString('utf8')); } catch { /* refused below */ }
    if (!earlier || !['settling', 'settled', 'failed'].includes(earlier.state)) return { error: [502, 'payment-record-unreadable'] };
    return { earlier };
  };
  const first = await readRecord();
  if (first.error) return { response: fail(...first.error) };
  const { earlier } = first;
  const samePayment = earlier?.payment === record.payment && earlier?.write === record.write;
  if (earlier?.state === 'settling' && !samePayment) return { response: fail(409, 'earlier-payment-outcome-unknown') };

  // The identical signed payment proves who is asking; after settlement the facilitator can only
  // answer that its nonce is used. Every other payment is verified first.
  if (!samePayment || earlier.state === 'failed') {
    const v = await verifyPayment(x402, payment, req, deps);
    if (v.error) return { response: v.challenge ? offer(v.error[1]) : fail(...v.error) };
  }
  const begun = await ops.beginPaid(claim);
  if (begun.error) return { response: fail(...begun.error) };
  if (begun.prior) return { claim, begun, paid: null };          // already paid for and receipted
  if (earlier?.state === 'settled') {
    if (earlier.payer !== payer || earlier.write !== record.write) return { response: fail(409, 'request-id-conflict') };
    return { claim, begun, paid: earlier.response ?? null };     // already paid for, not yet receipted
  }

  const nowMs = deps.now().getTime();
  const inProgress = () => ({ response: fail(409, 'request-in-progress', { 'retry-after': '5' }) });
  // `open`: the attempt that wrote this has ended without an answer, so the same payment may ask again.
  if (earlier?.state === 'settling' && !earlier.open && nowMs - Number(earlier.at) < ABANDONED_AFTER_SECONDS * 1000) return inProgress();

  // Only the holder of the request id may write the payment record and settle (AWAI-4325).
  let attempt = earlier?.attempt ?? null;
  if (earlier?.state !== 'settling') {
    const r = await ops.reserve(begun, {
      key: hex(claim.requestId), holder: hex(sha256(Buffer.from(`${record.payment}:${record.write}`))),
      replaces: attempt, ttlSeconds: Number(validBefore) - nowMs / 1000 + ABANDONED_AFTER_SECONDS });
    if (r.error) return { response: fail(...r.error) };           // nothing charged
    if (r.held) return r.held.sameHolder ? inProgress() : { response: fail(409, 'request-id-reserved') };
    attempt = r.ok.attempt;
    // Another payment may have come and gone between the first look and the reservation.
    const again = await readRecord();
    if (again.error) return { response: fail(...again.error) };
    if (again.earlier && again.earlier.state !== 'failed') return { response: fail(409, 'earlier-payment-outcome-unknown') };
  }

  const save = async (state, extra = {}) => ops.putPayment(claim.requestId, { ...record, attempt, state, at: deps.now().getTime(), ...extra });
  if (earlier?.state !== 'settling') {
    const put = await save('settling');
    if (put.status !== 200) return { response: fail(502, `payment-record-write-failed-${put.status}`) };  // nothing charged
  }
  const s = await settlePayment(x402, payment, req, deps);
  // On a repeat, "nonce used" may mean that the first attempt did pay, so it stays unknown. On a
  // first attempt nobody else held the request id, so the payment was spent on something else.
  const failed = s.challenge && s.error[1] !== 'payment-settlement-failed:unknown' && earlier?.state !== 'settling';
  try {
    if (!s.error) await save('settled', { response: s.header });
    else if (failed) await save('failed');
    // Not on a repeat: another repeat may have written `settled` in the meantime.
    else if (earlier?.state !== 'settling') await save('settling', { open: true, response: s.header });
  } catch { /* the record stays `settling`: a retry with the same payment can still resolve it */ }
  if (s.error) {
    const known = s.header ?? earlier?.response ?? null;
    const res = failed ? offer(s.error[1])
      : !s.challenge ? fail(...s.error)
        : earlier?.state === 'settling' ? fail(409, 'earlier-payment-outcome-unknown') : fail(502, 'x402-settlement-outcome-unknown');
    return { response: known ? withHeaders(res, { [PAYMENT_RESPONSE_HEADER]: known }) : res };
  }
  return { claim, begun, paid: s.header };
}

/** What was signed, so that a retry is recognised only when it carries the very same payment. */
const paymentDigest = (payment) => {
  const a = payment.payload.authorization;
  return hex(sha256(Buffer.from(JSON.stringify([payment.payload.signature, a.from, a.to, a.value, a.validAfter, a.validBefore, a.nonce].map(String)))));
};
const writeDigest = (claim) => hex(sha256(Buffer.from(JSON.stringify([claim.kind, hex(claim.subject), claim.size, hex(claim.contentDigest)]))));

const pendingHeaders = (begun) => (begun?.pending ? { [RESERVATION_HEADER]: 'pending' } : {});
const paidHeaders = (paid) => (paid ? { [PAYMENT_RESPONSE_HEADER]: paid } : {});

/** PUT one already-checked block, read it back and verify. -> null or [status, error]. */
async function storeBlock(cid, bytes, env, store) {
  const digestHex = hex(parseCid(cid).digest);
  const put = await store.put(cid, bytes, digestHex);
  if (put.status !== 200) return [502, `store-write-failed-${put.status}`];
  const back = await store.get(cid);
  if (back.status !== 200) return [502, `readback-failed-${back.status}`];
  const again = await readCapped(back, maxBytes(env));
  if (!again || !verifyBlock(cid, again)) return [502, 'readback-does-not-hash-to-cid'];
  return null;
}

async function writeBlock(request, cid, parsed, env, deps, store) {
  if (contentType(request) !== RAW) return fail(415, 'content-type-must-be-ipld-raw');
  // A block may be written with a write token or with a CACAO that names this CID (cacao-auth.mts).
  const authorization = request.headers.get('authorization');
  let writerDid = null;
  const x402 = x402For(request, env);
  if (x402?.error) return fail(...x402.error);
  // Agent identity evaluation (item 876): only when AGENT_IDENTITY_EVAL is on; off, nothing changes.
  const agent = !x402 && isAgentSiwe(authorization) ? agentIdentityConfig(env) : null;
  if (agent) return await writeAgentBlock(request, cid, parsed, agent, env, deps, store);
  if (x402) {
    // Paid with x402: no write token or CACAO; the payer is the writer.
  } else if (isCacao(authorization)) {
    const v = verifyCacao(authorization, blockResource(cid), env, deps);
    if (v.error) return fail(...v.error, v.error[0] === 401 ? { 'www-authenticate': 'CACAO' } : {});
    writerDid = v.did;
  } else {
    const denied = writeAuthFailure(request, env);
    if (denied) return denied;
  }
  if (parsed.version !== 1) return fail(400, 'put-requires-cidv1-sha2-256');
  if (x402 && request.headers.has(LEASE_HEADER)) return fail(400, 'x402-does-not-pay-for-leases');
  const limited = await admitWriteRequest(request, env);
  if (limited) return fail(...limited);
  let payment = null;
  if (x402) {
    const o = x402Offer(x402, request, maxBytes(env), BLOCK_OFFER);
    if (o.response) return o.response;
    payment = o.payment;
  }
  const bytes = await readCapped(request, maxBytes(env));
  if (!bytes) return fail(413, 'too-large');
  const overBytes = await admitWriteBytes(request, env, bytes.length);
  if (overBytes) return fail(...overBytes);
  const bad = checkWritableBlock(cid, bytes);
  if (bad) return fail(400, bad);
  const contentDigest = new Uint8Array(parsed.digest);
  const rid = requestIdOf(request, contentDigest);
  if (rid.error) return fail(...rid.error);
  const claimFor = (requester) => ({ kind: KIND.block, subject: cidToBytes(cid), size: bytes.length, contentDigest,
                                     requestId: rid.requestId, requester });
  if (x402) {
    const ops = receiptOps(env, deps, store);
    const c = await x402Charge(x402, payment, request, bytes.length, BLOCK_OFFER, claimFor, ops, deps);
    if (c.response) return c.response;
    let receipt;
    try {
      const err = await storeBlock(cid, bytes, env, store);
      if (err) return fail(...err, paidHeaders(c.paid));
      receipt = await ops.finish(c.begun, c.claim);
    } catch (e) { return withHeaders(storeFailure(e), paidHeaders(c.paid)); }  // paid: hand back the transaction
    if (receipt.error) return fail(...receipt.error, paidHeaders(c.paid));
    logWrite(deps, 'x402', 'block', bytes.length);
    return json(201, { cid, bytes: bytes.length, verified: true, receipt: receipt.json, receiptCid: receipt.cid },
                { ...writeHeaders([cid], env), ...paidHeaders(c.paid) });
  }
  const claim = claimFor(writerDid ? sha256(writerDid) : tokenDigest(authorization));
  // A write that carries a lease asks for a retention promise: it is locked or refused, never
  // stored as an ordinary block instead.
  const scheme = writerDid ? 'cacao' : 'token';
  if (request.headers.has(LEASE_HEADER)) return await writeLeasedBlock(request, cid, bytes, claim, env, deps, store, scheme);
  const ops = receiptOps(env, deps, store);
  const begun = await ops.begin(claim);
  if (begun.error) return fail(...begun.error);
  const err = await storeBlock(cid, bytes, env, store);
  if (err) return fail(...err);
  const receipt = await ops.finish(begun, claim);
  if (receipt.error) return fail(...receipt.error);
  logWrite(deps, scheme, 'block', bytes.length);
  return json(201, { cid, bytes: bytes.length, verified: true, receipt: receipt.json, receiptCid: receipt.cid }, { ...writeHeaders([cid], env), ...pendingHeaders(begun) });
}

/**
 * PUT /ipfs/<cid> with `Authorization: AgentSIWE ...` (item 876, evaluation, off by default):
 * a wallet-signed ID made on the spot, charged to the free quota; when the quota is used up the
 * answer is the x402 offer (402) so the agent can pay instead. The receipt's requester is the
 * HMAC from agent-identity.mts.
 */
async function writeAgentBlock(request, cid, parsed, agent, env, deps, store) {
  const nowMs = deps.now().getTime();
  const v = verifyAgentSiwe(request.headers.get('authorization'), blockResource(cid), agent, nowMs);
  if (v.error) return fail(...v.error, v.error[0] === 401 ? { 'www-authenticate': 'AgentSIWE' } : {});
  // Denied under any pepper version, so a deny survives a rotation (runbook §4, §6).
  if (isDenied(agent, v.did)) return fail(403, 'agent-id-denied');
  if (parsed.version !== 1) return fail(400, 'put-requires-cidv1-sha2-256');
  if (request.headers.has(LEASE_HEADER)) return fail(400, 'agent-free-tier-does-not-cover-leases');
  const limited = await admitWriteRequest(request, env);
  if (limited) return fail(...limited);
  const ledger = ledgerFor(env);
  if (!(await ledger.consumeNonce(v.nonce, nowMs))) return fail(401, 'agent-siwe-nonce-not-valid', { 'www-authenticate': 'AgentSIWE' });
  const bytes = await readCapped(request, maxBytes(env));
  if (!bytes) return fail(413, 'too-large');
  const overBytes = await admitWriteBytes(request, env, bytes.length);
  if (overBytes) return fail(...overBytes);
  const bad = checkWritableBlock(cid, bytes);
  if (bad) return fail(400, bad);
  const contentDigest = new Uint8Array(parsed.digest);
  const rid = requestIdOf(request, contentDigest);
  if (rid.error) return fail(...rid.error);
  // The quota counts the ID and network under every quota pepper version (current first, which is
  // the one charged), so neither a rotation nor old and new deploys side by side reset the day.
  const charge = { ids: requesterHexes(agent, v.did, 'quota'), nets: networkKeys(agent, request.headers.get('cf-connecting-ip')),
                   bytes: bytes.length, nowMs, limits: agent.limits };
  const c = await ledger.charge(charge);
  if (!c.ok) {
    const x402 = x402Config(env);
    if (x402 && !x402.error) return paymentRequired(x402, request, bytes.length, c.reason, BLOCK_OFFER);
    return fail(429, c.reason);
  }
  const claim = { kind: KIND.block, subject: cidToBytes(cid), size: bytes.length, contentDigest,
                  requestId: rid.requestId, requester: v.requester };
  const ops = receiptOps(env, deps, store);
  const done = async (res) => { await ledger.refund({ ...charge, day: c.day }); return res; };
  const begun = await ops.begin(claim);
  if (begun.error) return done(fail(...begun.error));
  // The requester index entry goes first, so a stored receipt always has one (an entry whose write
  // then fails points at no receipt and is removed with the others on erasure).
  const marker = await store.putRequesterMarker(agent.pepperVersion, hex(v.requester), hex(rid.requestId));
  if (marker.status !== 200) return done(fail(502, `store-write-failed-${marker.status}`));
  const err = await storeBlock(cid, bytes, env, store);
  if (err) return done(fail(...err));
  const receipt = await ops.finish(begun, claim);
  if (receipt.error) return fail(...receipt.error);
  logWrite(deps, 'agent-siwe', 'block', bytes.length);
  return json(201, { cid, bytes: bytes.length, verified: true, receipt: receipt.json, receiptCid: receipt.cid }, { ...writeHeaders([cid], env), ...pendingHeaders(begun) });
}

/** GET /agent-id/nonce and POST /agent-id/requests (erasure / disclosure identification). */
async function agentIdRoute(request, url, agent, env, deps) {
  const nowMs = deps.now().getTime();
  const ledger = ledgerFor(env);
  if (url.pathname === '/agent-id/nonce') {
    if (request.method !== 'GET') return fail(405, 'method-not-allowed', { allow: 'GET' });
    const limited = await admitWriteRequest(request, env);
    if (limited) return fail(...limited);
    const n = await ledger.issueNonce(nowMs, agent.limits);
    if (n.error) return fail(429, n.error, { 'retry-after': '3600', 'cache-control': 'no-store' });
    return json(200, n, { 'cache-control': 'no-store' });
  }
  if (url.pathname === '/agent-id/metrics') {
    // Operator view for the abuse criteria (aggregates only). Off unless AGENT_ID_METRICS_TOKEN_SHA256 is set.
    if (!env.AGENT_ID_METRICS_TOKEN_SHA256) return fail(404, 'not-found');
    if (request.method !== 'GET') return fail(405, 'method-not-allowed', { allow: 'GET' });
    if (!tokenAllowed(request.headers.get('authorization'), env.AGENT_ID_METRICS_TOKEN_SHA256))
      return fail(401, 'unauthorized', { 'www-authenticate': 'Bearer' });
    return json(200, await ledger.metrics(nowMs, agent.limits), { 'cache-control': 'no-store' });
  }
  if (url.pathname === '/agent-id/requests') {
    if (request.method !== 'POST') return fail(405, 'method-not-allowed', { allow: 'POST' });
    const action = url.searchParams.get('action');
    const resource = action === 'erase' ? ERASE_RESOURCE : action === 'disclose' ? DISCLOSE_RESOURCE : null;
    if (!resource) return fail(400, 'action-must-be-erase-or-disclose');
    const v = verifyAgentSiwe(request.headers.get('authorization'), resource, agent, nowMs);
    if (v.error) return fail(...v.error);
    if (!(await ledger.consumeNonce(v.nonce, nowMs))) return fail(401, 'agent-siwe-nonce-not-valid');
    const requesters = requesterHmacs(agent, v.did).map(({ pepperVersion, requester }) => ({ pepperVersion, requester: hex(requester) }));
    if (action === 'disclose') return json(202, { action, requesters }, { 'cache-control': 'no-store' });
    // Step 1 of 2: accepted, never "deleted". The operator lists receipts/by-requester/<version>/<requester>/
    // (a hint only), verifies each receipt version's signed requester (scripts/agent-id-erasure-plan.mts),
    // deletes the confirmed versions and the entries, and completes the request (runbook §5). The day's free-quota
    // counter is kept (Legal msg_7f3fddbbb537).
    const { requestId, acceptedAt } = await ledger.openErasure(requesters, nowMs);
    const statusUrl = `${agent.uri}/agent-id/requests/${requestId}`;
    return json(202, { action, requestId, state: 'accepted', acceptedAt, statusUrl, notice: erasureAcceptance(requestId, statusUrl) },
                { 'cache-control': 'no-store' });
  }
  return (await erasureServiceRoute(request, url, env, deps)) ?? fail(404, 'not-found');
}

/**
 * The status of an accepted erasure request and the operator's pending list and completion.
 * Served while intake is on, and also after it is stopped (erasureServiceOpen), with the same
 * authorization, so a stop never strands a request already accepted. -> Response or null.
 */
async function erasureServiceRoute(request, url, env, deps) {
  const nowMs = deps.now().getTime();
  const ledger = ledgerFor(env);
  // Step 2 of 2: the status by request ID (the ID is 128 random bits and the answer holds no requester).
  const statusMatch = /^\/agent-id\/requests\/([0-9a-f]{32})$/.exec(url.pathname);
  if (statusMatch) {
    if (request.method !== 'GET') return fail(405, 'method-not-allowed', { allow: 'GET' });
    const st = await ledger.erasureStatus(statusMatch[1], nowMs);
    if (!st) return fail(404, 'unknown-request', { 'cache-control': 'no-store' });
    return json(200, { ...st, message: erasureStatusText(st) }, { 'cache-control': 'no-store' });
  }
  // Operator: pending requests and completion (AGENT_ID_OPERATOR_TOKEN_SHA256).
  if (url.pathname === '/agent-id/erasures' || url.pathname.startsWith('/agent-id/erasures/')) {
    if (!operatorAllowed(request.headers.get('authorization'), env.AGENT_ID_OPERATOR_TOKEN_SHA256))
      return fail(401, 'unauthorized', { 'www-authenticate': 'Bearer' });
    if (url.pathname === '/agent-id/erasures') {
      if (request.method !== 'GET') return fail(405, 'method-not-allowed', { allow: 'GET' });
      return json(200, { pending: await ledger.pendingErasures(nowMs) }, { 'cache-control': 'no-store' });
    }
    const done = /^\/agent-id\/erasures\/([0-9a-f]{32})\/complete$/.exec(url.pathname);
    if (!done) return fail(404, 'not-found');
    if (request.method !== 'POST') return fail(405, 'method-not-allowed', { allow: 'POST' });
    let body = {};
    try { const t = await request.text(); body = t ? JSON.parse(t) : {}; } catch { return fail(400, 'bad-json'); }
    if (body === null || typeof body !== 'object' || Array.isArray(body)) return fail(400, 'bad-json');
    const r = await ledger.completeErasure(done[1], { nowMs, kept: body.kept ?? null });
    if (r.error) return fail(...r.error);
    return json(200, { ...r, message: erasureStatusText(r) }, { 'cache-control': 'no-store' });
  }
  return null;
}

export const LEASE_HEADER = 'yataverse-lease';
const DAY_MS = 86_400_000;
const DEFAULT_ARCHIVE_MAX_LOCK_DAYS = 90;
const LEASE_START_SKEW_MS = 5 * 60 * 1000;

/**
 * PUT /ipfs/<cid> with a Yataverse-Lease header (base64url of the lease envelope's DAG-CBOR
 * record): store the block under a compliance-mode Object Lock until the lease ends, check the
 * locked version, and answer with a storeClass 3 (operator-archive) receipt
 * (docs/retention-design.md §3.1, §5). A compliance lock cannot be removed by anyone, so every
 * check that can refuse the request runs before anything is stored.
 */
async function writeLeasedBlock(request, cid, bytes, claim, env, deps, store, scheme) {
  if (!store.archive) return fail(503, 'archive-not-configured');
  // 1. The lease: both signatures, a published verifier, and terms that fit this block.
  const raw = request.headers.get(LEASE_HEADER) ?? '';
  if (!/^[A-Za-z0-9_-]{16,4096}$/.test(raw)) return fail(400, 'bad-lease-header');
  let lease;
  try { lease = await verifyLease(leaseEnvelopeFromDagCbor(new Uint8Array(Buffer.from(raw, 'base64url'))), publishedKeys(env)); }
  catch (e) { if (e instanceof RetentionError) return fail(400, `lease-${e.code}`); throw e; }
  const now = deps.now().getTime();
  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  if (!same(lease.subject, claim.subject)) return fail(400, 'lease-subject-is-not-this-block');
  if (lease.size !== bytes.length) return fail(400, 'lease-size-mismatch');
  if (!(lease.notBefore <= now + LEASE_START_SKEW_MS)) return fail(400, 'lease-not-started');
  if (!(now < lease.retentionUntil)) return fail(400, 'lease-expired');
  const maxDays = intVar(env.ARCHIVE_MAX_LOCK_DAYS, DEFAULT_ARCHIVE_MAX_LOCK_DAYS);
  if (lease.retentionUntil - now > maxDays * DAY_MS) return fail(400, 'lease-longer-than-the-lock-limit');
  // 2. The archive signer, and an earlier receipt for the same request.
  const aclaim = { ...claim, leaseId: lease.leaseId };
  const begun = await beginArchiveReceipt(aclaim, env, deps, store);
  if (begun.error) return fail(...begun.error);
  if (begun.prior) return json(201, { cid, bytes: bytes.length, verified: true, receipt: begun.prior.json, receiptCid: begun.prior.cid, archive: begun.prior.archive });
  // 3. Store under the lock.
  const untilIso = new Date(lease.retentionUntil).toISOString();
  const put = await store.archive.putLocked(cid, bytes, hex(claim.contentDigest), untilIso);
  if (put.status !== 200) return fail(502, `archive-write-failed-${put.status}`);
  const versionId = put.headers.get('x-amz-version-id');
  if (!versionId || !/^[A-Za-z0-9._-]{1,200}$/.test(versionId)) return fail(502, 'archive-write-returned-no-version');
  // 4. Check that exact version: length, lock mode, lock end, and the bytes.
  const head = await store.archive.headVersion(cid, versionId);
  if (head.status !== 200) return fail(502, `archive-head-failed-${head.status}`);
  if (head.headers.get('x-amz-object-lock-mode') !== 'COMPLIANCE') return fail(502, 'archive-version-not-locked');
  const retainUntil = Date.parse(head.headers.get('x-amz-object-lock-retain-until-date') ?? '');
  if (!Number.isFinite(retainUntil) || retainUntil < lease.retentionUntil) return fail(502, 'archive-lock-ends-before-the-lease');
  if (head.headers.get('content-length') !== String(bytes.length)) return fail(502, 'archive-version-size-mismatch');
  const back = await store.archive.getVersion(cid, versionId);
  if (back.status !== 200) return fail(502, `archive-readback-failed-${back.status}`);
  const again = await readCapped(back, maxBytes(env));
  if (!again || !verifyBlock(cid, again)) return fail(502, 'archive-readback-does-not-hash-to-cid');
  // 5. The receipt promises what the store reported, not what was asked for.
  const archive = { versionId, lockMode: 'COMPLIANCE', retainUntil };
  const receipt = await finishArchiveReceipt(begun, aclaim, archive, env, deps, store, writeLimits(env));
  if (receipt.error) return fail(...receipt.error);
  logWrite(deps, scheme, 'leased-block', bytes.length);
  return json(201, { cid, bytes: bytes.length, verified: true, receipt: receipt.json, receiptCid: receipt.cid, archive });
}

// --- Retention status records (docs/retention-design.md §6; AWAI-3680) ---
// The gateway does not judge a lease. It accepts a status only when the lease's own verifier
// signed it, stores it, and hands it out unchanged; whoever reads it verifies it again.

const MAX_STATUS_BODY_BYTES = 32 * 1024;
const STATUS_HEADERS = { 'cache-control': 'public, max-age=60', 'x-content-type-options': 'nosniff' };

async function readRetentionRecord(store, key) {
  const res = await store.getRetention(key);
  if (res.status === 404) return { absent: true };
  if (res.status !== 200) return { error: [502, `status-read-failed-${res.status}`] };
  const bytes = await readCapped(res, 4 * MAX_STATUS_BODY_BYTES);
  if (!bytes) return { error: [502, 'stored-status-too-large'] };
  try { return { record: JSON.parse(bytes.toString('utf8')), bytes }; } catch { return { error: [502, 'stored-status-unreadable'] }; }
}

/** PUT /retention/v1/status/<leaseId>: body { lease, status } (JSON envelopes). */
async function publishStatus(request, leaseIdHex, env, deps, store) {
  const denied = writeAuthFailure(request, env);
  if (denied) return denied;
  const limited = await admitWriteRequest(request, env);
  if (limited) return fail(...limited);
  const raw = await readCapped(request, MAX_STATUS_BODY_BYTES);
  if (!raw) return fail(413, 'too-large');
  let body;
  try { body = JSON.parse(raw.toString('utf8')); } catch { return fail(400, 'body-not-json'); }
  // 1. The lease, the status, and that this status may speak about this lease, now.
  const keys = publishedKeys(env);
  let lease, leaseEnv, statusEnv, status;
  try {
    leaseEnv = leaseEnvelopeFromJson(body?.lease);
    lease = await verifyLease(leaseEnv, keys);
  } catch (e) { if (e instanceof RetentionError) return fail(400, `lease-${e.code}`); throw e; }
  if (hex(lease.leaseId) !== leaseIdHex) return fail(400, 'path-is-not-the-lease-id');
  try {
    statusEnv = statusEnvelopeFromJson(body?.status);
    status = await verifyStatus(statusEnv, lease, keys, { now: deps.now().getTime() });
  } catch (e) { if (e instanceof RetentionError) return fail(400, `status-${e.code}`); throw e; }
  // 2. Never replace a record with an older observation of the same lease.
  const key = `by-lease/${leaseIdHex}`;
  const prior = await readRetentionRecord(store, key);
  if (prior.error) return fail(...prior.error);
  const statusCid = statusEnvelopeToDagCbor(statusEnv).cid;
  if (!prior.absent) {
    const before = Number(prior.record?.status?.status?.observedAt);
    if (Number.isFinite(before) && before > status.observedAt) return fail(409, 'status-older-than-the-stored-one');
    if (Number.isFinite(before) && before === status.observedAt) {
      if (prior.record.statusCid === statusCid) return json(200, { leaseId: '0x' + leaseIdHex, statusCid, stored: true, repeated: true });
      return fail(409, 'another-status-with-the-same-observation-time');
    }
  }
  // 3. Store what was sent, in a canonical JSON form, and point the block's CID at it.
  const record = { v: 1, leaseId: '0x' + leaseIdHex, statusCid, lease: body.lease, status: body.status };
  const bytes = Buffer.from(JSON.stringify(record));
  const put = await store.putRetention(key, bytes);
  if (put.status !== 200) return fail(502, `status-write-failed-${put.status}`);
  const cid = cidFromBytes(lease.subject);          // a single-block lease names its block
  if (cid) {
    const ptr = await readRetentionRecord(store, `by-cid/${cid}`);
    if (ptr.error) return fail(...ptr.error);
    // Several leases may cover one block: the pointer goes to the one that ends last.
    const ends = Number(ptr.record?.retentionUntil);
    if (ptr.absent || ptr.record.leaseId === record.leaseId || !(Number.isFinite(ends) && ends >= lease.retentionUntil)) {
      const p = await store.putRetention(`by-cid/${cid}`, Buffer.from(JSON.stringify({ v: 1, leaseId: record.leaseId, retentionUntil: lease.retentionUntil })));
      if (p.status !== 200) return fail(502, `status-pointer-write-failed-${p.status}`);
    }
  }
  return json(200, { leaseId: record.leaseId, statusCid, stored: true });
}

/** GET a stored status record by lease id (hex) -> Response. Served as stored; readers verify it. */
async function serveStatus(store, leaseIdHex, head) {
  const r = await readRetentionRecord(store, `by-lease/${leaseIdHex}`);
  if (r.error) return fail(...r.error);
  if (r.absent) return fail(404, 'no-status-for-this-lease');
  return new Response(head ? null : r.bytes, { status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'content-length': String(r.bytes.length), ...STATUS_HEADERS } });
}

/**
 * POST /ipfs/ with a CAR body. Everything is checked before anything is stored: header,
 * each block's CID/codec/canonical form, roots present, closure complete (in the CAR or
 * already stored) and no unreachable blocks. Then each block is stored and read back.
 */
async function importCar(request, env, deps, store, oauth) {
  if (contentType(request) !== CAR_CONTENT_TYPE) return fail(415, 'content-type-must-be-ipld-car');
  // Foundry supplies a verified OAuth principal from its separate Action route.
  // Direct CAR requests keep their existing write-token, ATProto, and CACAO checks.
  // ATProto verification does network lookups and runs after rate admission.
  const authorization = request.headers.get('authorization');
  const x402 = oauth ? null : x402For(request, env);
  if (x402?.error) return fail(...x402.error);
  const viaServiceAuth = !oauth && !x402 && isServiceAuth(authorization);
  // A CACAO names the SHA-256 of the CAR body it authorizes (cacao-auth.mts). Signature, nonce,
  // audience and writer are checked here, before the body is read; the body is compared below.
  const viaCacao = !oauth && !x402 && isCacao(authorization);
  let cacaoDid = null; let cacaoDigest = null;
  if (viaCacao) {
    cacaoDigest = claimedCarDigest(authorization);
    const v = verifyCacao(authorization, carResource(cacaoDigest ?? ''), env, deps);
    if (v.error) return fail(...v.error, v.error[0] === 401 ? { 'www-authenticate': 'CACAO' } : {});
    cacaoDid = v.did;
  } else if (!oauth && !viaServiceAuth && !x402) {
    const denied = writeAuthFailure(request, env);
    if (denied) return denied;
  }
  const limited = await admitWriteRequest(request, env);
  if (limited) return fail(...limited);
  let payment = null;
  if (x402) {
    const o = x402Offer(x402, request, carLimits(env).maxBytes, CAR_OFFER);
    if (o.response) return o.response;
    payment = o.payment;
  }
  let requester = null;
  if (x402) {
    // The payer, known once the payment is verified below.
  } else if (viaServiceAuth) {
    const v = await verifyServiceAuth(authorization, IMPORT_CAR_LXM, env, deps);
    if (v.error) return fail(...v.error, v.error[0] === 401 ? { 'www-authenticate': 'Bearer' } : {});
    requester = sha256(v.did);
  } else if (oauth) requester = sha256(`oauth:https://auth.awai.network:${oauth.subject}`);
  else if (viaCacao) requester = sha256(cacaoDid);
  else requester = tokenDigest(authorization);
  const limits = carLimits(env);
  const body = await readCapped(request, limits.maxBytes);
  if (!body) return fail(413, 'car-too-large');
  if (viaCacao && hex(sha256(body)) !== cacaoDigest) return fail(403, 'cacao-resource-does-not-match-this-write');
  const overBytes = await admitWriteBytes(request, env, body.length);
  if (overBytes) return fail(...overBytes);
  let car;
  try { car = parseCar(body, { maxBlocks: limits.maxBlocks }); }
  catch (e) { if (e instanceof CarError) return fail(e.code === 'car-too-many-blocks' ? 413 : 400, e.code); throw e; }
  const blocks = new Map();
  for (const { cid, bytes } of car.blocks) {
    if (bytes.length > maxBytes(env)) return fail(413, `block-too-large:${cid}`);
    const bad = checkWritableBlock(cid, bytes);
    if (bad) return fail(400, `${bad}:${cid}`);
    blocks.set(cid, bytes);
  }
  for (const r of car.roots) if (!blocks.has(r)) return fail(400, `car-root-missing:${r}`);
  let closure;
  try {
    closure = await checkClosure(car.roots, blocks, async (cid) => {
      const r = await store.head(cid);
      if (r.status === 200) return true;
      if (r.status === 404) return false;
      throw new DagError(`store-head-failed-${r.status}`, cid);
    });
  } catch (e) { if (e instanceof DagError) return fail(e.code.startsWith('store-') ? 502 : 400, `${e.code}:${String(e.message).split(': ')[1] ?? ''}`); throw e; }
  if (oauth?.validateOnly) return json(200, { valid: true });
  let total = 0;
  for (const bytes of blocks.values()) total += bytes.length;
  const contentDigest = blockSetDigest([...blocks.keys(), ...closure.external]);
  const rid = requestIdOf(request, contentDigest);
  if (rid.error) return fail(...rid.error);
  const claimFor = (who) => ({ kind: KIND.car, subject: rootsCommitment(car.roots), size: total, contentDigest,
                               requestId: rid.requestId, requester: who });
  const ops = receiptOps(env, deps, store);
  let claim, begun, paid = null;
  if (x402) {
    // The price is the CAR body as sent, the size the offer was quoted from.
    const c = await x402Charge(x402, payment, request, body.length, CAR_OFFER, claimFor, ops, deps);
    if (c.response) return c.response;
    ({ claim, begun, paid } = c);
  } else {
    claim = claimFor(requester);
    begun = await ops.begin(claim);
    if (begun.error) return fail(...begun.error);
  }
  let receipt;
  try {
    for (const [cid, bytes] of blocks) {
      const err = await storeBlock(cid, bytes, env, store);
      if (err) return fail(err[0], `${err[1]}:${cid}`, paidHeaders(paid));
    }
    receipt = await ops.finish(begun, claim);
  } catch (e) {
    if (!paid) throw e;
    return withHeaders(storeFailure(e), paidHeaders(paid));          // paid: hand back the transaction
  }
  if (receipt.error) return fail(...receipt.error, paidHeaders(paid));
  logWrite(deps, x402 ? 'x402' : oauth ? 'oauth' : viaServiceAuth ? 'service-auth' : viaCacao ? 'cacao' : 'token', 'car', total);
  return json(201, { roots: car.roots, carVersion: car.version, blocks: blocks.size, bytes: total,
                     external: closure.external, verified: true, receipt: receipt.json, receiptCid: receipt.cid },
              { ...writeHeaders([...blocks.keys()], env), ...paidHeaders(paid), ...pendingHeaders(begun) });
}

/** GET /ipfs/<root>?format=car: a CARv1 (order=dfs, dups=n) of the root's DAG or just the root. */
async function exportCar(cid, url, env, deps, store, head) {
  const scope = url.searchParams.get('dag-scope') ?? 'all';
  if (scope !== 'all' && scope !== 'block') return fail(400, 'dag-scope-not-supported');
  if (url.searchParams.has('entity-bytes')) return fail(400, 'entity-bytes-not-supported');
  let blocks;
  try {
    blocks = await collectDag(cid, scope, async (c) => {
      const r = await readPublicBlock(c, env, deps, store);
      // A denied block anywhere in the DAG fails the whole export: never a CAR without it.
      if (r.denied) throw new DeniedRead(...r.error);
      if (r.error) throw new DagError(`read-failed:${r.error[1]}`, c);
      return r.absent ? null : r.bytes;
    }, carLimits(env));
  } catch (e) {
    if (e instanceof DeniedRead) return fail(e.status, e.code, DENY_HEADERS);
    if (!(e instanceof DagError)) throw e;
    const detail = String(e.message).split(': ')[1] ?? '';
    if (e.code === 'root-not-found') return fail(404, 'block-not-found');
    if (e.code.startsWith('read-failed:')) return fail(502, `${e.code.slice(12)}:${detail}`);
    if (e.code === 'closure-incomplete') return fail(502, `closure-incomplete:${detail}`);
    return fail(422, `${e.code}:${detail}`);
  }
  const car = encodeCarV1([cid], blocks);
  return new Response(head ? null : car, { status: 200, headers: {
    'content-type': `${CAR_CONTENT_TYPE}; version=1; order=dfs; dups=n`, 'content-length': String(car.length),
    'cache-control': 'public, max-age=31536000, immutable', etag: `"${cid}.car.${scope}"`, vary: 'accept',
    // A CAR export is built per request; Range and If-Range are ignored and the whole CAR is sent.
    'accept-ranges': 'none',
    'x-content-type-options': 'nosniff', 'content-disposition': `attachment; filename="${cid}.car"`,
  } });
}

function wantsCar(request, url) {
  const format = url.searchParams.get('format');
  if (format === 'car') return true;
  if (format === 'raw') return false;
  if (format) return null;
  return (request.headers.get('accept') ?? '').toLowerCase().includes(CAR_CONTENT_TYPE);
}

// ---- CORS for /ipfs (AWAI-3274) ----------------------------------------------------------
// CORS decides which web pages may read a response; it is not access control against other
// clients. Writes still need a write token or service auth, and every byte is still checked
// against its CID.
// A write that carries an Origin header outside the list is refused before anything is read,
// so a page on another origin cannot use a token that leaked into it. Non-browser clients send
// no Origin and are unaffected.
export const DEFAULT_IPFS_ALLOWED_ORIGINS = 'https://tauri.localhost';

export function ipfsAllowedOrigins(env) {
  return String(env.IPFS_ALLOWED_ORIGINS ?? DEFAULT_IPFS_ALLOWED_ORIGINS).split(',').map((s) => s.trim())
    .filter((o) => { try { return new URL(o).origin === o; } catch { return false; } });
}

// Read-only origins (AWAI-3472): pages that may read public blocks (GET/HEAD /ipfs/<cid>) but
// not write. Reads are public anyway; this only lets a browser page see the response. These
// origins never pass the write check below (originRefused uses IPFS_ALLOWED_ORIGINS alone) and
// get no CORS answer on POST /ipfs. Empty by default. An entry is `scheme://host[:port]`,
// lower-case, so app schemes such as `tauri://localhost` (whose URL origin is "null") work.
const READ_ORIGIN = /^[a-z][a-z0-9+.-]*:\/\/[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?$/;

export function ipfsReadOrigins(env) {
  return String(env.IPFS_READ_ORIGINS ?? '').split(',').map((s) => s.trim())
    .filter((o) => READ_ORIGIN.test(o));
}

/** The CORS headers for one /ipfs response. `methods` are what this path answers in a browser. */
function ipfsCors(request, env, methods) {
  const origin = request.headers.get('origin');
  const h = { vary: 'Origin' };
  const readOnly = !methods.includes('POST') && origin !== null && ipfsReadOrigins(env).includes(origin);
  if (!origin || !(ipfsAllowedOrigins(env).includes(origin) || readOnly)) return h;
  h['access-control-allow-origin'] = origin;
  h['access-control-allow-methods'] = methods;
  h['access-control-allow-headers'] = methods.includes('POST') ? `authorization, content-type, yataverse-request-id, ${PAYMENT_SIGNATURE_HEADER}` : 'accept, range, if-range';
  h['access-control-expose-headers'] = methods.includes('POST')
    ? `content-length, etag, content-range, accept-ranges, yataverse-read-source, ${PAYMENT_REQUIRED_HEADER}, ${PAYMENT_RESPONSE_HEADER}`
    : 'content-length, etag, content-range, accept-ranges, yataverse-read-source';
  h['access-control-max-age'] = '600';
  return h;
}

// did:web:yataverse.com is read by Aozora's PDS probe from its WebView (codex:aozora-pds-yataverse).
// DID_DOC_READ_ORIGINS (comma-separated, same form as IPFS_READ_ORIGINS) may read the document;
// it is public and carries no credentials. Empty by default.
export function didDocCors(request, env) {
  const origin = request.headers.get('origin');
  const allowed = String(env.DID_DOC_READ_ORIGINS ?? '').split(',').map((s) => s.trim()).filter((o) => READ_ORIGIN.test(o));
  if (!origin || !allowed.includes(origin)) return { vary: 'Origin' };
  return { vary: 'Origin', 'access-control-allow-origin': origin, 'access-control-allow-methods': 'GET, HEAD',
    'access-control-allow-headers': 'accept', 'access-control-max-age': '600' };
}

const originRefused = (request, env) => {
  const origin = request.headers.get('origin');
  return origin !== null && !ipfsAllowedOrigins(env).includes(origin);
};

function withHeaders(res, extra) {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(extra)) {
    if (k === 'vary') {
      const have = (headers.get('vary') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
      if (!have.some((x) => x.toLowerCase() === 'origin')) have.push(v);
      headers.set('vary', have.join(', '));
    } else headers.set(k, v);
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

/** Preflight: 204 with CORS headers for an allowed origin and method, otherwise 403. */
function ipfsPreflight(request, env, methods) {
  const cors = ipfsCors(request, env, methods);
  const asked = (request.headers.get('access-control-request-method') ?? '').toUpperCase();
  if (!cors['access-control-allow-origin'] || !methods.split(', ').includes(asked))
    return fail(403, 'cors-not-allowed', { vary: 'Origin', 'cache-control': 'no-store' });
  return new Response(null, { status: 204, headers: { ...cors, 'cache-control': 'no-store' } });
}

export async function handle(request, env, deps = {}) {
  const url = new URL(request.url);
  // A name host is a published site, not the bytes-plane API: decide before any other route.
  if (isNameHost(url.hostname, env)) {
    deps = { fetchImpl: (input, init) => fetch(input, init), now: () => new Date(), ...deps };
    const store = b2(env, deps);
    if (!store) return fail(503, 'store-not-configured');
    try { return await handleName(request, url, env, deps, (cid) => readPublicBlock(cid, env, deps, store),
      readDenyActive(env) ? (cid) => readDenied(cid, env) : null); }
    catch (e) { return storeFailure(e); }
  }
  // Any other host under a name suffix (its apex, deeper labels) is not a site and not the API.
  if (underNameSuffix(url.hostname, env)) return fail(404, 'not-a-name-host', { 'cache-control': 'no-store' });
  // The execution path (item 845 option 1): a UnixFS directory as a page in an opaque origin.
  if (runEnabled(env) && url.pathname.startsWith(RUN_PREFIX)) {
    deps = { fetchImpl: (input, init) => fetch(input, init), now: () => new Date(), ...deps };
    const store = b2(env, deps);
    if (!store) return fail(503, 'store-not-configured', runHeaders(env));
    try { return await handleRun(request, url, env, (cid) => readPublicBlock(cid, env, deps, store),
      readDenyActive(env) ? (cid) => readDenied(cid, env) : null); }
    catch (e) { return withHeaders(storeFailure(e), runHeaders(env)); }
  }
  const site = websiteHost(url, env.FOUNDRY_WEBSITE_HOSTS);
  if (site !== undefined) return serveWebsite(request, url, env, deps.fetchImpl ?? fetch, site);
  if (url.pathname === '/ipfs' || url.pathname.startsWith('/ipfs/')) {
    const methods = (url.pathname === '/ipfs' || url.pathname === '/ipfs/') ? 'POST' : 'GET, HEAD';
    if (request.method === 'OPTIONS') return ipfsPreflight(request, env, methods);
    if ((request.method === 'POST' || request.method === 'PUT') && originRefused(request, env))
      return fail(403, 'origin-not-allowed', { vary: 'Origin' });
    return withHeaders(await handleCore(request, env, deps), ipfsCors(request, env, methods));
  }
  return handleCore(request, env, deps);
}

async function handleCore(request, env, deps = {}) {
  // Call the global fetch unbound: Workers throws "Illegal invocation" when fetch runs
  // with another object as `this` (as `deps.fetchImpl(...)` would).
  deps = { fetchImpl: DEFAULT_FETCH_IMPL, now: () => new Date(), ...deps };
  const url = subscriptionUrl(new URL(request.url));
  if (url.origin === FOUNDRY_OAUTH_ORIGIN
      && (url.pathname === FOUNDRY_OAUTH_TOKEN_PATH || url.pathname === FOUNDRY_OAUTH_REVOCATION_PATH)) {
    return forwardFoundryOAuthToken(request, url.pathname, readCapped, deps.fetchImpl);
  }
  if (url.origin === FOUNDRY_OAUTH_ORIGIN && url.pathname === FOUNDRY_OAUTH_AUTHORIZE_PATH) {
    return redirectFoundryOAuthAuthorization(request, url);
  }
  // Two handlers share /api/v2/ontologies. Anonymous non-browser reads of the catalog or of a
  // public device-app ontology fall through to handleOntology (foundry-ontology.mts); the rest
  // is the OAuth-protected API (foundry-v2.mts). See docs/foundry-ontology-v2.md#routing.
  if (((url.pathname === FOUNDRY_ONTOLOGIES || url.pathname.startsWith(FOUNDRY_ONTOLOGIES + '/'))
      && !isPublicFoundryRequest(request, url))
      || STREAMING_QUERY_ROUTE.test(url.pathname) || functionsQueryRoute(url.pathname) || functionExecutionRoute(url.pathname)
      || functionValueTypeRoute(url.pathname) || agentDefinitionVersionRoute(url.pathname) || agentSessionRoute(url.pathname)
      || aipStudioRoute(url.pathname, request.method) || isLmsPath(url.pathname) || languageModelRoute(url.pathname)
      || adminUsersGroupsRoute(url.pathname) || adminMarkingRoute(url.pathname) || adminOrganizationRoute(url.pathname) || adminEnrollmentAuthRoute(url.pathname) || conjureLinksRoute(url.pathname) || sdkLookup(url.pathname) || developerRoute(url.pathname)
      || url.pathname.startsWith(FOUNDRY_MEDIA_SETS + '/')
      || url.pathname.startsWith(FOUNDRY_SUBSCRIPTIONS + '/')
      || url.pathname === FOUNDRY_DATASETS || url.pathname.startsWith(FOUNDRY_DATASETS + '/')
      || url.pathname === FOUNDRY_SQL_QUERIES || url.pathname.startsWith(FOUNDRY_SQL_QUERIES + '/')) {
    return handleFoundryOntologies(request, url, env, readCapped, async (cid, reader, branch, scenario) => {
      const store = b2(env, deps);
      const privateSnapshot = await readPrivateOntologySnapshot(env, cid, reader, () => store, readCapped, FOUNDRY_SNAPSHOT_LIMITS, branch, scenario);
      if (privateSnapshot) return privateSnapshot;
      return loadSnapshotFromStore(cid, {
        hasStore: Boolean(store),
        storeScope: snapshotStoreScope(env, deps.fetchImpl),
        readPublicBlock: (blockCid) => readPublicBlock(blockCid, env, deps, store),
        readDenied: (blockCid) => readDenied(blockCid, env),
        readDenyInvalid: Boolean(readDenyList(env).invalid),
        denyHeaders: DENY_HEADERS,
      }, FOUNDRY_SNAPSHOT_LIMITS);
    }, async (carRequest, authorization) => {
      try {
        const store = b2(env, deps);
        if (!store) return fail(503, 'store-not-configured');
        return await importCar(carRequest, env, deps, store, authorization);
      } catch (failure) {
        return storeFailure(failure);
      }
    }, deps.fetchImpl, () => b2(env, deps), deps.now, deps.stagedActions, deps.hostedQueries, deps.functionExecutions, deps.executionContext, deps.hostedAgents);
  }
  if (url.pathname.startsWith('/agent-id/')) {
    const agent = agentIdentityConfig(env);
    if (agent) return await agentIdRoute(request, url, agent, env, deps);
    // Intake and writes stopped: requests already accepted stay answerable and can be completed.
    if (erasureServiceOpen(env)) {
      const r = await erasureServiceRoute(request, url, env, deps);
      if (r) return r;
    }
  }
  if (url.pathname === '/auth/nonce') {
    if (request.method !== 'GET') return fail(405, 'method-not-allowed', { allow: 'GET' });
    const n = issueNonce(env, deps);
    return n.error ? fail(...n.error) : json(200, n, { 'cache-control': 'no-store' });
  }
  const agentDoc = AGENT_DOCS[url.pathname];
  if (agentDoc !== undefined) {
    if (request.method !== 'GET' && request.method !== 'HEAD') return fail(405, 'method-not-allowed', { allow: 'GET, HEAD' });
    const body = Buffer.from(agentDoc, 'utf8');
    return new Response(request.method === 'HEAD' ? null : body, { status: 200, headers: {
      'content-type': 'text/plain; charset=utf-8', 'content-length': String(body.length),
      'cache-control': AGENT_DOCS_CACHE_CONTROL, 'x-content-type-options': 'nosniff' } });
  }
  if (url.pathname === '/health') {
    if (request.method !== 'GET' && request.method !== 'HEAD') return fail(405, 'method-not-allowed', { allow: 'GET, HEAD' });
    return json(200, { ok: true, service: 'yataverse-bytes' });
  }
  const pub = /^\/retention\/v1\/status\/(?:0x)?([0-9a-f]{64})$/.exec(url.pathname);
  if (pub) {
    if (request.method !== 'PUT') return fail(405, 'method-not-allowed', { allow: 'PUT' });
    const store = b2(env, deps);
    if (!store) return fail(503, 'store-not-configured');
    try { return await publishStatus(request, pub[1], env, deps, store); } catch (e) { return storeFailure(e); }
  }
  const byLease = /^\/\.well-known\/yataverse-retention\/(?:0x)?([0-9a-f]{64})\.json$/.exec(url.pathname);
  const byCid = /^\/retention\/([a-z2-7]{20,120})$/.exec(url.pathname);
  if (byLease || byCid) {
    if (request.method !== 'GET' && request.method !== 'HEAD') return fail(405, 'method-not-allowed', { allow: 'GET, HEAD' });
    const store = b2(env, deps);
    if (!store) return fail(503, 'store-not-configured');
    try {
      let id = byLease?.[1];
      if (!id) {
        const ptr = await readRetentionRecord(store, `by-cid/${byCid[1]}`);
        if (ptr.error) return fail(...ptr.error);
        const m = /^0x([0-9a-f]{64})$/.exec(String(ptr.record?.leaseId ?? ''));
        if (ptr.absent || !m) return fail(404, 'no-status-for-this-block');
        id = m[1];
      }
      return await serveStatus(store, id, request.method === 'HEAD');
    } catch (e) { return storeFailure(e); }
  }
  if (url.pathname.startsWith('/.well-known/')) {
    if (request.method !== 'GET' && request.method !== 'HEAD') return fail(405, 'method-not-allowed', { allow: 'GET, HEAD' });
    const doc = wellKnown(url.pathname, env, writeLimits(env), json) ?? fail(404, 'not-found');
    return url.pathname === '/.well-known/did.json' ? withHeaders(doc, didDocCors(request, env)) : doc;
  }
  const e2eePack = E2EE_PACK_PATH.exec(url.pathname);
  const e2eeHead = E2EE_HEAD_PATH.exec(url.pathname);
  const e2eeStatus = E2EE_STATUS_PATH.exec(url.pathname);
  if (e2eePack || e2eeHead || e2eeStatus || url.pathname.startsWith(E2EE_REGISTRY_PREFIX)) {
    try {
      const store = b2(env, deps);
      const shared = { readCapped, admitWriteRequest, admitWriteBytes, registry: deps.e2eeRegistry ?? null };
      if (e2eePack) return await handleE2eePack(request, e2eePack[1], env, store, { ...shared, ...deps });
      if (e2eeStatus) return await handleE2eeStatus(request, e2eeStatus[1], env, { ...shared, ...deps });
      if (e2eeHead) return await handleE2eeHead(request, e2eeHead[1], env, { ...shared, ...deps });
      const action = url.pathname.slice(E2EE_REGISTRY_PREFIX.length);
      return await handleE2eeRegistry(request, action, env, store, { ...shared, readCapped, now: deps.now });
    }
    catch (e) { return storeFailure(e); }
  }
  const volume = VOLUME_COMMIT_PATH.exec(url.pathname);
  const volumePart = VOLUME_OBJECT_PATH.exec(url.pathname);
  if (volume || volumePart) {
    try {
      const at = reservationUrl(env); const signer = at && await receiptSigner(env, deps);
      const shared = { now: deps.now, readCapped, admitWriteRequest, admitWriteBytes,
        reserve: at && signer ? (ask) => reserve(at, SIGNER_DID, signer, deps, ask) : null };
      return volumePart ? await handleVolumeParts(request, volumePart[1], volumePart[2], volumePart[3], env, b2(env, deps), shared)
        : await handleVolumeCommits(request, volume[1], volume[2], env, b2(env, deps), shared);
    } catch (e) { return storeFailure(e); }
  }
  const pack = DRIVE_PACK_PATH.exec(url.pathname);
  if (pack || url.pathname.startsWith('/awai-drive/')) {
    try {
      const store = b2(env, deps);
      return await handleDrivePack(request, pack?.[1] ?? null, env, store, { readCapped, admitWriteRequest, admitWriteBytes, receipts: store && receiptOps(env, deps, store), requestIdOf });
    }
    catch (e) { return storeFailure(e); }
  }
  // kiken-saito-latest/v1 (AWAI-4497): the B2 pointer to the newest kiken-saito-delta/v1.
  if (isKikenSaitoLatestRoute(url.pathname)) {
    try {
      const store = b2(env, deps);
      return await handleKikenSaitoLatest(request, env, deps, store, {
        readCapped,
        admitWriteRequest,
        writeAuthFailure,
        readStoredBlock: (cid) => readPublicBlock(cid, env, deps, store),
      });
    } catch (e) { return storeFailure(e); }
  }
  // bot-status-latest/v1 (AWAI-359): the Itonami bots' newest status and the head of their state copy.
  if (url.pathname === BOT_STATUS_LATEST_PATH) {
    try {
      return await handleBotStatusLatest(request, env, deps, b2(env, deps), { readCapped, admitWriteRequest, writeAuthFailure });
    } catch (e) { return storeFailure(e); }
  }
  // bot-week/v1 (AWAI-4966): the one record that counts for a week of a bot, written once and signed by its node.
  if (BOT_WEEK_ROUTE.test(url.pathname)) {
    try {
      return await handleBotWeek(request, env, deps, b2(env, deps), { readCapped, admitWriteRequest });
    } catch (e) { return storeFailure(e); }
  }
  // site-watch/v1 (AWAI-5059): what an outside place measured at our own sites, signed by it.
  if (SITE_WATCH_ROUTE.test(url.pathname)) {
    try {
      return await handleSiteWatch(request, env, deps, b2(env, deps), { readCapped, admitWriteRequest });
    } catch (e) { return storeFailure(e); }
  }
  if (isHyakkaLiveRoute(url.pathname)) {
    try {
      const store = b2(env, deps);
      return await handleHyakkaLive(request, url, env, deps, store);
    } catch (e) { return storeFailure(e); }
  }
  if (isAppStoreSyncRoute(url.pathname)) {
    try {
      const store = b2(env, deps);
      const syncRes = await handleAppStoreSync(request, url, env, deps, store, {
        readCapped,
        admitWriteRequest,
        writeAuthFailure,
        readStoredBlock: (cid) => readPublicBlock(cid, env, deps, store),
      });
      if (syncRes) return syncRes;
    } catch (e) { return storeFailure(e); }
  }
  if (isSnapshotV2Route(url.pathname)) {
    try {
      const store = b2(env, deps);
      return await handleSnapshotV2(request, url, env, deps, store, {
        readCapped,
        admitWriteRequest,
        admitWriteBytes,
        receipts: store && receiptOps(env, deps, store),
        requestIdOf,
        tokenAllowed,
        writeAuthFailure,
        x402For,
        x402Offer,
        x402Charge,
        paidHeaders,
        withHeaders,
        storeFailure,
        logWrite,
      });
    } catch (e) { return storeFailure(e); }
  }
  if (isOntologyRoute(url.pathname)) {
    try {
      const store = b2(env, deps);
      return await handleOntology(request, url, {
        readCapped,
        hasStore: Boolean(store),
        defaultBasisCid: env.ONTOLOGY_DEFAULT_BASIS_CID || DEFAULT_ONTOLOGY_BASIS_CID,
        storeScope: snapshotStoreScope(env, deps.fetchImpl),
        foundryBrowserOrigin: typeof env.FOUNDRY_BROWSER_ORIGIN === 'string' ? env.FOUNDRY_BROWSER_ORIGIN : undefined,
        readPublicBlock: (cid) => readPublicBlock(cid, env, deps, store),
        readDenied: (cid) => readDenied(cid, env),
        readDenyInvalid: Boolean(readDenyList(env).invalid),
        env,
        deps,
        snapshotV2Store: store,
        carLimits: carLimits(env),
        denyHeaders: DENY_HEADERS,
      });
    } catch (e) { return storeFailure(e); }
  }
  if (url.pathname === '/ipfs/' || url.pathname === '/ipfs') {
    if (request.method !== 'POST') return fail(405, 'method-not-allowed', { allow: 'POST, OPTIONS' });
    const store = b2(env, deps);
    if (!store) return fail(503, 'store-not-configured');
    try { return await importCar(request, env, deps, store); } catch (e) { return storeFailure(e); }
  }
  const m = /^\/ipfs\/([A-Za-z0-9]+)$/.exec(url.pathname);
  if (!m) return fail(404, 'not-found');
  const cid = m[1];
  const parsed = parseCid(cid);
  if (!parsed || parsed.hashCode !== SHA2_256) return fail(400, 'bad-cid');
  const store = b2(env, deps);
  if (!store) return fail(503, 'store-not-configured');
  try {
    if (request.method === 'PUT') return await writeBlock(request, cid, parsed, env, deps, store);
    if (request.method === 'GET' || request.method === 'HEAD') {
      const denied = readDenied(cid, env);
      if (denied) return fail(...denied, DENY_HEADERS);
      const car = wantsCar(request, url);
      if (car === null) return fail(400, 'format-not-supported');
      if (car) return await exportCar(cid, url, env, deps, store, request.method === 'HEAD');
      const r = await readBlock(cid, env, deps, store);
      if (r.error) return fail(...r.error);
      if (r.absent) return fail(404, 'block-not-found');
      return serveBlock(cid, r.bytes, request.method === 'HEAD', request, r.source);
    }
  } catch (e) { return storeFailure(e); }
  return fail(405, 'method-not-allowed', { allow: 'GET, HEAD, PUT, OPTIONS' });
}

function storeFailure(e) {
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return fail(504, 'store-timeout');
  // Name and a redacted message only: no token, key, URL, DID, CID or request body (log-redact.mts).
  console.error('store-unreachable', ...errorLogFields(e));
  return fail(502, 'store-unreachable');
}

/**
 * An exception that escapes handle() would be recorded by Workers Logs with its full message, and a
 * runtime message can quote input (a URL, a JSON fragment). Catch it here and log only the redacted
 * form (docs/log-privacy.md).
 */
export async function handleLogged(request, env, deps = {}) {
  try { return await handle(request, env, deps); } catch (e) {
    (deps.logError ?? console.error)('unhandled', ...errorLogFields(e));
    return fail(500, 'internal-error', { 'cache-control': 'no-store' });
  }
}

export function createWorker({ stagedActions, streamingFunctions = [], functions = [], agents = [] }: {
  stagedActions?: readonly WorkerStagedAction[];
  streamingFunctions?: readonly AsyncQuery[];
  functions?: readonly QueryFunction[];
  agents?: readonly HostedAgent[];
} = {}) {
  const hostedQueries = registerHostedQueries([...functions, ...streamingFunctions]);
  const functionExecutions = createFunctionExecutions();
  const hostedAgents = registerHostedAgents(agents);
  return {
    scheduled: async (_event, env) => { await sweepMediaUploads(env); },
    fetch: (request, env, executionContext?: { waitUntil(task: Promise<void>): void }) =>
      handleLogged(request, env, { stagedActions, hostedQueries, functionExecutions, executionContext, hostedAgents }),
  };
}

export default createWorker();
