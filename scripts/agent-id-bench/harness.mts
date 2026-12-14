// item 876: the Worker and the ledger Durable Object in local workerd (miniflare). No Cloudflare
// account is used. Keys are generated in memory for one run.
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { Miniflare, type WorkerOptions } from 'miniflare';
import { RECEIPT_KEY } from '../../test/worker-fixtures.mts';
import { TERMS, POLICY } from '../../test/agent-identity-fixtures.mts';

const here = fileURLToPath(new URL('.', import.meta.url));
const parquetModule = 'parquet-wasm/esm/parquet_wasm_bg.wasm';
const parquetWasm = readFile(fileURLToPath(import.meta.resolve(parquetModule)));
const xzWasm = readFile(new URL('../../worker/src/avro-xz-decompress.wasm', import.meta.url));
const videoDecoderWasm = readFile(new URL('../../worker/src/foundry-video-decoder.wasm', import.meta.url));
const aacDecoderWasm = readFile(new URL('../../worker/src/foundry-aac-decoder.wasm', import.meta.url));
const mp3EncoderWasm = readFile(new URL('../../worker/src/foundry-mp3-encoder.wasm', import.meta.url));
const mpg123Wasm = readFile(new URL('../../worker/src/foundry-mpg123.wasm', import.meta.url));
const pdfiumModule = '@embedpdf/pdfium/pdfium.wasm';
const pdfiumWasm = readFile(fileURLToPath(import.meta.resolve(pdfiumModule)));
const tesseractWasm = readFile(fileURLToPath(import.meta.resolve('tesseract.js-core/tesseract-core-lstm.wasm')));
const englishModel = readFile(fileURLToPath(import.meta.resolve('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz')));
const japaneseModel = readFile(fileURLToPath(import.meta.resolve('@tesseract.js-data/jpn/4.0.0_best_int/jpn.traineddata.gz')));
let script = null;
export async function workerScript() {
  if (script) return script;
  const out = await build({ entryPoints: [`${here}bench-worker.mts`], bundle: true, write: false, format: 'esm',
    platform: 'neutral', target: 'es2022', mainFields: ['browser', 'module', 'main'], conditions: ['workerd', 'worker', 'browser', 'import'],
    external: ['cloudflare:workers', 'node:*'], loader: { '.mts': 'ts' }, logLevel: 'error',
    plugins: [{ name: 'compiled-dataset-decoders', setup(build) {
      build.onResolve({ filter: /^parquet-wasm\/esm\/parquet_wasm_bg\.wasm$/ },
        () => ({ path: './dataset-parquet.wasm', external: true }));
      build.onResolve({ filter: /avro-xz-decompress\.wasm$/ },
        () => ({ path: './avro-xz-decompress.wasm', external: true }));
      build.onResolve({ filter: /foundry-video-decoder\.wasm$/ }, () => ({ path: './video-decoder.wasm', external: true }));
      build.onResolve({ filter: /foundry-aac-decoder\.wasm$/ }, () => ({ path: './aac-decoder.wasm', external: true }));
      build.onResolve({ filter: /foundry-mp3-encoder\.wasm$/ }, () => ({ path: './mp3-encoder.wasm', external: true }));
      build.onResolve({ filter: /foundry-mpg123\.wasm$/ }, () => ({ path: './mpg123.wasm', external: true }));
      build.onResolve({ filter: /^@embedpdf\/pdfium\/pdfium\.wasm$/ }, () => ({ path: './pdfium.wasm', external: true }));
      build.onResolve({ filter: /^tesseract\.js-core\/tesseract-core-lstm\.wasm$/ },
        () => ({ path: './tesseract-core-lstm.wasm', external: true }));
      build.onResolve({ filter: /^@tesseract\.js-data\/eng\/4\.0\.0_best_int\/eng\.traineddata\.gz$/ },
        () => ({ path: './eng.traineddata.gz', external: true }));
      build.onResolve({ filter: /^@tesseract\.js-data\/jpn\/4\.0\.0_best_int\/jpn\.traineddata\.gz$/ },
        () => ({ path: './jpn.traineddata.gz', external: true }));
    } }],
    banner: { js: "import { Buffer } from 'node:buffer'; import { createRequire } from 'node:module';" +
      "globalThis.Buffer ??= Buffer; const require = createRequire('/bench-worker.js'); var __dirname = '/';" },
    alias: { crypto: 'node:crypto', buffer: 'node:buffer', fs: 'node:fs', path: 'node:path', zlib: 'node:zlib' } });
  return (script = out.outputFiles[0].text);
}

/** An in-memory B2 for the Worker's outbound requests; anything else is refused. */
export function fakeB2() {
  const objects = new Map(); const calls = { put: 0, get: 0, head: 0 };
  async function outbound(req) {
    const u = new URL(req.url);
    if (u.host !== 's3.us-west-004.backblazeb2.com') return new Response('blocked', { status: 599 });
    if (req.method === 'PUT') { calls.put++; objects.set(u.pathname, new Uint8Array(await req.arrayBuffer())); return new Response(null, { status: 200 }); }
    const b = objects.get(u.pathname);
    if (req.method === 'HEAD') { calls.head++; return new Response(null, { status: b ? 200 : 404 }); }
    calls.get++; return b ? new Response(b) : new Response(null, { status: 404 });
  }
  return { objects, calls, outbound };
}

export async function start(extra = {}, b2 = fakeB2(), durableObjectsPersist?: string, directSocket = false, r2Persist?: string, serviceBindings?: WorkerOptions['serviceBindings']) {
  const mf = new Miniflare({
    modules: [
      { type: 'ESModule', path: 'bench-worker.js', contents: await workerScript() },
      { type: 'CompiledWasm', path: 'dataset-parquet.wasm', contents: await parquetWasm },
      { type: 'CompiledWasm', path: 'avro-xz-decompress.wasm', contents: await xzWasm },
      { type: 'CompiledWasm', path: 'video-decoder.wasm', contents: await videoDecoderWasm },
      { type: 'CompiledWasm', path: 'aac-decoder.wasm', contents: await aacDecoderWasm },
      { type: 'CompiledWasm', path: 'mp3-encoder.wasm', contents: await mp3EncoderWasm },
      { type: 'CompiledWasm', path: 'mpg123.wasm', contents: await mpg123Wasm },
      { type: 'CompiledWasm', path: 'pdfium.wasm', contents: await pdfiumWasm },
      { type: 'CompiledWasm', path: 'tesseract-core-lstm.wasm', contents: await tesseractWasm },
      { type: 'Data', path: 'eng.traineddata.gz', contents: await englishModel },
      { type: 'Data', path: 'jpn.traineddata.gz', contents: await japaneseModel },
    ],
    compatibilityDate: '2026-08-06' /* newest this workerd supports; production uses 2026-11-01 */,
    compatibilityFlags: ['nodejs_compat', 'enable_request_signal'],
    ...(directSocket ? { unsafeDirectSockets: [{ host: '127.0.0.1', port: 0, proxy: false }] } : {}),
    durableObjects: {
      AGENT_ID_LEDGER: { className: 'AgentIdLedger', useSQLite: true },
      FOUNDRY_SCENARIO_REVISIONS: { className: 'FoundryScenarioRevision', useSQLite: true },
      FOUNDRY_DATASET_REVISIONS: { className: 'FoundryDatasetRevision', useSQLite: true },
    },
    durableObjectsPersist,
    r2Buckets: ['FOUNDRY_AGENT_SESSIONS', 'FOUNDRY_MEDIA_UPLOADS', 'FOUNDRY_FEDERATED_MEDIA'],
    images: { binding: 'FOUNDRY_MEDIA_IMAGES' },
    r2Persist,
    serviceBindings,
    ratelimits: { WRITE_REQUEST_LIMITER: { namespace_id: '9000001', simple: { limit: 1e9, period: 60 } },
                  WRITE_MIB_LIMITER: { namespace_id: '9000002', simple: { limit: 1e9, period: 60 } } },
    outboundService: b2.outbound,
    bindings: {
      AGENT_IDENTITY_EVAL: 'on', AGENT_ID_PEPPER: crypto.randomBytes(32).toString('base64url'),
      AGENT_ID_DOMAIN: 'yataverse.com', AGENT_ID_URI: 'https://yataverse.com', AGENT_ID_TERMS_URL: TERMS, AGENT_ID_POLICY_URL: POLICY,
      AGENT_ID_ERASURE_READY: 'on', AGENT_ID_OPERATOR_TOKEN_SHA256: crypto.createHash('sha256').update(crypto.randomBytes(24)).digest('hex'),
      RECEIPT_SIGNING_KEY: JSON.stringify(RECEIPT_KEY.jwk), RECEIPT_PUBLIC_KEYS: RECEIPT_KEY.keys, SOURCE_COMMIT: 'bench',
      B2_ENDPOINT: 'https://s3.us-west-004.backblazeb2.com', B2_BUCKET: 'bucket', B2_KEY_ID: 'kid', B2_APP_KEY: 'secret', B2_PREFIX: 'ipld/',
      MAX_BLOCK_BYTES: String(1 << 20), ...extra,
    },
 });
  const post = async (path, body) => (await mf.dispatchFetch(`http://bench${path}`, { method: 'POST', body: JSON.stringify(body) })).json();
  const get = async (path) => (await mf.dispatchFetch(`http://bench${path}`)).json();
  return { mf, b2, post, get };
}
