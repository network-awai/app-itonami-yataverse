#!/usr/bin/env node
// AWAI-4717: On-demand pinned Yataverse geo-basemap manifest checker, live verifier, and ingest CLI.
// Follows Palantir OSDK VALIDATE_ONLY -> VALIDATE_AND_EXECUTE discipline.
// Zero .sh/.mjs, zero runtime automatic fetches, zero secrets logged (ADR-0093).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import {
  YATAVERSE_BASEMAP_MANIFEST,
  getBasemapLayer,
  validateBasemapManifest,
} from '../ontology/geo-basemap/basemap-manifest.mts';
import { rawCid } from '../src/cid.mts';

const DEFAULT_BASE_URL = 'https://yataverse.com';

function sha256Hex(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function assertSafeHttpsBaseUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('base-url-invalid: ' + rawUrl);
  }
  if (parsed.protocol !== 'https:') throw new Error('base-url-https-required: ' + parsed.protocol);
  if (parsed.username || parsed.password) throw new Error('base-url-credentials-forbidden');
  const host = parsed.hostname.toLowerCase();
  const isPrivate = host === 'localhost'
    || host.endsWith('.local')
    || host.endsWith('.internal')
    || host === '0.0.0.0'
    || host === '::1'
    || host === '[::1]'
    || host === '169.254.169.254'
    || /^127\./.test(host)
    || /^10\./.test(host)
    || /^192\.168\./.test(host)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(host);
  if (isPrivate) throw new Error('base-url-private-blocked: ' + host);
  return parsed;
}

export function computeDeterministicGzipAndCid(rawBytes: Uint8Array): {
  gzipBytes: Uint8Array;
  gzipLength: number;
  cid: string;
  yataversePath: string;
  upstreamSha256: string;
  upstreamBytes: number;
} {
  const buf = Buffer.from(zlib.gzipSync(rawBytes, { level: 9 }));
  // Normalize RFC 1952 header MTIME=0 and OS=3 (Unix), matching `gzip -n -9`.
  if (buf.length >= 10) {
    buf[4] = 0;
    buf[5] = 0;
    buf[6] = 0;
    buf[7] = 0;
    buf[9] = 3;
  }
  const gzipBytes = new Uint8Array(buf);
  const cid = rawCid(gzipBytes);
  return {
    gzipBytes,
    gzipLength: gzipBytes.byteLength,
    cid,
    yataversePath: '/ipfs/' + cid,
    upstreamSha256: sha256Hex(rawBytes),
    upstreamBytes: rawBytes.byteLength,
  };
}

function parseArgs(argv: string[]) {
  const pos: string[] = [];
  const flags: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq >= 0) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        flags[arg.slice(2)] = argv[i + 1] ?? '';
        i += 1;
      }
    } else {
      pos.push(arg);
    }
  }
  return { pos, flags };
}

export async function runCheck() {
  const validated = validateBasemapManifest(YATAVERSE_BASEMAP_MANIFEST);
  return {
    ok: true,
    command: 'check',
    schema: validated.schema,
    version: validated.version,
    layerCount: validated.layers.length,
    externalTileHostsAllowed: validated.externalTileHostsAllowed,
    runtimeExternalRequestsAllowed: validated.runtimeExternalRequestsAllowed,
    layers: validated.layers.map((layer) => ({
      id: layer.id,
      cid: layer.cid,
      yataversePath: layer.yataversePath,
      gzipBytes: layer.gzipBytes,
      upstreamBytes: layer.upstreamBytes,
      upstreamSha256: layer.upstreamSha256,
      defaultVisible: layer.defaultVisible,
    })),
  };
}

export async function runVerifyLive(baseUrlRaw: string, fetchImpl: typeof fetch = fetch) {
  const baseUrl = assertSafeHttpsBaseUrl(baseUrlRaw);
  const validated = validateBasemapManifest(YATAVERSE_BASEMAP_MANIFEST);
  const results = [];
  for (const layer of validated.layers) {
    const targetUrl = new URL(layer.yataversePath, baseUrl.origin).toString();
    const res = await fetchImpl(targetUrl, {
      method: 'HEAD',
      credentials: 'omit',
      signal: AbortSignal.timeout(30_000),
    });
    const contentLengthHeader = res.headers.get('content-length');
    const contentLength = contentLengthHeader !== null ? Number(contentLengthHeader) : null;
    if (res.status !== 200) {
      throw new Error('verify-live-http-failed: ' + layer.id + ' status=' + res.status);
    }
    if (contentLength !== layer.gzipBytes) {
      throw new Error(
        'verify-live-length-mismatch: ' + layer.id + ' expected=' + layer.gzipBytes + ' got=' + String(contentLength),
      );
    }
    results.push({
      id: layer.id,
      url: targetUrl,
      status: res.status,
      contentLength,
      expectedGzipBytes: layer.gzipBytes,
      cacheControl: res.headers.get('cache-control'),
      ok: true,
    });
  }
  return { ok: true, command: 'verify-live', baseUrl: baseUrl.origin, results };
}

export async function runIngest(opts: {
  layerId: string;
  inputPath: string;
  mode: string;
  baseUrlRaw?: string;
  fetchImpl?: typeof fetch;
  writeToken?: string;
}) {
  if (opts.mode !== 'validate-only' && opts.mode !== 'validate-and-execute') {
    throw new Error('ingest-invalid-mode: expected validate-only or validate-and-execute');
  }
  if (!opts.inputPath) throw new Error('ingest-input-required: --input <path>');
  const layer = getBasemapLayer(opts.layerId);
  if (!layer) throw new Error('ingest-unknown-layer: ' + opts.layerId);

  const rawBytes = new Uint8Array(fs.readFileSync(path.resolve(opts.inputPath)));
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(rawBytes));
  } catch {
    throw new Error('ingest-invalid-json: input is not valid UTF-8 JSON');
  }
  if (!parsed || typeof parsed !== 'object' || (parsed as { type?: unknown }).type !== 'FeatureCollection' || !Array.isArray((parsed as { features?: unknown }).features)) {
    throw new Error('ingest-invalid-geojson: expected GeoJSON FeatureCollection');
  }

  const computed = computeDeterministicGzipAndCid(rawBytes);
  const matchesPinnedPin =
    computed.cid === layer.cid
    && computed.gzipLength === layer.gzipBytes
    && computed.upstreamSha256 === layer.upstreamSha256
    && computed.upstreamBytes === layer.upstreamBytes;

  if (opts.mode === 'validate-only') {
    return {
      ok: true,
      command: 'ingest',
      mode: 'validate-only',
      layerId: layer.id,
      featureCount: (parsed as { features: unknown[] }).features.length,
      cid: computed.cid,
      yataversePath: computed.yataversePath,
      gzipLength: computed.gzipLength,
      upstreamSha256: computed.upstreamSha256,
      upstreamBytes: computed.upstreamBytes,
      matchesPinnedPin,
      uploaded: false,
    };
  }

  const token = opts.writeToken ?? process.env.YATAVERSE_WRITE_TOKEN ?? '';
  if (!token) {
    throw new Error('ingest-token-required: YATAVERSE_WRITE_TOKEN is required for validate-and-execute (ADR-0093)');
  }
  const baseUrl = assertSafeHttpsBaseUrl(opts.baseUrlRaw ?? DEFAULT_BASE_URL);
  const fetchImpl = opts.fetchImpl ?? fetch;
  const targetUrl = new URL(computed.yataversePath, baseUrl.origin).toString();
  const putRes = await fetchImpl(targetUrl, {
    method: 'PUT',
    headers: {
      authorization: 'Bearer ' + token,
      'content-type': 'application/vnd.ipld.raw',
    },
    body: computed.gzipBytes,
    signal: AbortSignal.timeout(60_000),
  });
  if (putRes.status !== 200 && putRes.status !== 201) {
    throw new Error('ingest-upload-failed: status=' + putRes.status);
  }
  const headRes = await fetchImpl(targetUrl, {
    method: 'HEAD',
    credentials: 'omit',
    signal: AbortSignal.timeout(30_000),
  });
  const headLength = headRes.headers.get('content-length');
  if (headRes.status !== 200 || Number(headLength) !== computed.gzipLength) {
    throw new Error('ingest-readback-failed: status=' + headRes.status + ' content-length=' + String(headLength));
  }
  return {
    ok: true,
    command: 'ingest',
    mode: 'validate-and-execute',
    layerId: layer.id,
    featureCount: (parsed as { features: unknown[] }).features.length,
    cid: computed.cid,
    yataversePath: computed.yataversePath,
    gzipLength: computed.gzipLength,
    upstreamSha256: computed.upstreamSha256,
    upstreamBytes: computed.upstreamBytes,
    matchesPinnedPin,
    uploaded: true,
    readbackVerified: true,
  };
}

async function main() {
  const { pos, flags } = parseArgs(process.argv.slice(2));
  const command = pos[0] ?? 'check';
  let output: unknown;
  if (command === 'check') {
    output = await runCheck();
  } else if (command === 'verify-live') {
    output = await runVerifyLive(flags['base-url'] ?? DEFAULT_BASE_URL);
  } else if (command === 'ingest') {
    output = await runIngest({
      layerId: flags.layer ?? '',
      inputPath: flags.input ?? '',
      mode: flags.mode ?? 'validate-only',
      baseUrlRaw: flags['base-url'] ?? DEFAULT_BASE_URL,
    });
  } else {
    throw new Error('unknown-command: ' + command + ' (expected check, verify-live, or ingest)');
  }
  process.stdout.write(JSON.stringify(output, null, 2) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    process.stderr.write(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }) + '\n');
    process.exit(1);
  });
}
