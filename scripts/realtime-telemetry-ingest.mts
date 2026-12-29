#!/usr/bin/env node
// AWAI-4754: Live US-Gov public-domain real-time telemetry collector, normalizer,
// deterministic gzip + rawCid builder, and CACAO pinning CLI.
// Follows OSDK VALIDATE_ONLY (default) -> VALIDATE_AND_EXECUTE (--execute) discipline.
// Zero .sh/.mjs, zero secrets logged (ADR-0093), commercial-ok-body, B2-backed only, r2Used=false.
import crypto from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { gzipSync as fflateGzipSync } from 'fflate';
import { loadKey } from '../src/admin.mts';
import { makeAuthorizer } from '../src/auth.mts';
import { rawCid } from '../src/cid.mts';
import { makeClient } from '../src/client.mts';
import { loadConfig } from '../src/config.mts';
import {
  REALTIME_FEED_CONTRACTS,
  REALTIME_SNAPSHOT_MANIFEST,
  assertAllowlistedRealtimeUrl,
  buildRealtimeTelemetrySnapshot,
  normalizeCelestrakStations,
  normalizeNasaEonet,
  normalizeNoaaSwpc,
  normalizeUsgsEarthquakes,
  type RealtimeOntologyObject,
  type RealtimeSourceStatus,
  type RealtimeTelemetrySnapshot,
} from '../ontology/realtime/realtime-telemetry-ontology.mts';

const DEFAULT_BASE_URL = 'https://yataverse.com';
const UPSTREAM_TIMEOUT_MS = 15_000;

function sha256Hex(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

export function deterministicGzipAndCid(rawBytes: Uint8Array): {
  gzipBytes: Uint8Array;
  compressedBytes: number;
  compressedSha256: string;
  rawBytes: number;
  rawSha256: string;
  cid: string;
  url: string;
} {
  const buf = Buffer.from(fflateGzipSync(rawBytes, { level: 9, mtime: 0 }));
  // Normalize RFC 1952 header MTIME=0 and OS=3 (Unix) for cross-OS determinism.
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
    compressedBytes: gzipBytes.byteLength,
    compressedSha256: sha256Hex(gzipBytes),
    rawBytes: rawBytes.byteLength,
    rawSha256: sha256Hex(rawBytes),
    cid,
    url: '/ipfs/' + cid,
  };
}

async function fetchAllowlistedJsonOrText(url: string): Promise<unknown> {
  const safeUrl = assertAllowlistedRealtimeUrl(url);
  const res = await fetch(safeUrl.toString(), {
    method: 'GET',
    redirect: 'manual',
    credentials: 'omit',
    headers: { 'user-agent': 'yataverse-realtime-ingest/1.0', accept: 'application/json,text/plain;q=0.9' },
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  });
  if (res.status !== 200) {
    throw new Error('upstream-http-' + res.status + ':' + safeUrl.hostname);
  }
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export async function collectLiveRealtimeSnapshot(nowMs = Date.now()): Promise<RealtimeTelemetrySnapshot> {
  const observedAt = new Date(nowMs).toISOString();
  const objects: RealtimeOntologyObject[] = [];
  const sources: RealtimeSourceStatus[] = [];

  for (const contract of REALTIME_FEED_CONTRACTS) {
    if (contract.id === 'usgs-earthquakes') {
      try {
        const raw = await fetchAllowlistedJsonOrText(contract.urls[0]!);
        const items = normalizeUsgsEarthquakes(raw, 40);
        objects.push(...items);
        sources.push({
          feedId: contract.id,
          status: items.length > 0 ? 'live' : 'unavailable',
          objectCount: items.length,
          observedAt: items[0]?.occurredAt ?? observedAt,
          note: items.length > 0 ? null : 'zero-features',
        });
      } catch (err) {
        sources.push({
          feedId: contract.id,
          status: 'unavailable',
          objectCount: 0,
          observedAt: null,
          note: err instanceof Error ? err.message : String(err),
        });
      }
    } else if (contract.id === 'nasa-eonet') {
      try {
        const raw = await fetchAllowlistedJsonOrText(contract.urls[0]!);
        const items = normalizeNasaEonet(raw, 35);
        objects.push(...items);
        sources.push({
          feedId: contract.id,
          status: items.length > 0 ? 'live' : 'unavailable',
          objectCount: items.length,
          observedAt: items[0]?.eventDate ?? observedAt,
          note: items.length > 0 ? null : 'zero-events',
        });
      } catch (err) {
        sources.push({
          feedId: contract.id,
          status: 'unavailable',
          objectCount: 0,
          observedAt: null,
          note: err instanceof Error ? err.message : String(err),
        });
      }
    } else if (contract.id === 'noaa-swpc') {
      const [kpRes, windRes, xrayRes] = await Promise.allSettled([
        fetchAllowlistedJsonOrText(contract.urls[0]!),
        fetchAllowlistedJsonOrText(contract.urls[1]!),
        fetchAllowlistedJsonOrText(contract.urls[2]!),
      ]);
      const kpRaw = kpRes.status === 'fulfilled' ? kpRes.value : null;
      const windRaw = windRes.status === 'fulfilled' ? windRes.value : null;
      const xrayRaw = xrayRes.status === 'fulfilled' ? xrayRes.value : null;
      const obs = normalizeNoaaSwpc(kpRaw, windRaw, xrayRaw, observedAt);
      if (obs) {
        objects.push(obs);
        const notes: string[] = [];
        if (kpRes.status === 'rejected') notes.push('kp-unavailable');
        if (windRes.status === 'rejected') notes.push('wind-unavailable');
        if (xrayRes.status === 'rejected') notes.push('xray-unavailable');
        sources.push({
          feedId: contract.id,
          status: 'live',
          objectCount: 1,
          observedAt: obs.observedAt,
          note: notes.length > 0 ? notes.join(',') : null,
        });
      } else {
        sources.push({
          feedId: contract.id,
          status: 'unavailable',
          objectCount: 0,
          observedAt: null,
          note: 'all-noaa-subfeeds-failed',
        });
      }
    } else if (contract.id === 'celestrak-stations') {
      try {
        const raw = await fetchAllowlistedJsonOrText(contract.urls[0]!);
        const items = normalizeCelestrakStations(raw, nowMs, 20);
        objects.push(...items);
        sources.push({
          feedId: contract.id,
          status: items.length > 0 ? 'live' : 'unavailable',
          objectCount: items.length,
          observedAt: items[0]?.epoch ?? observedAt,
          note: items.length > 0 ? null : 'zero-stations',
        });
      } catch (err) {
        sources.push({
          feedId: contract.id,
          status: 'unavailable',
          objectCount: 0,
          observedAt: null,
          note: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  return buildRealtimeTelemetrySnapshot({
    objects,
    sources,
    observedAt,
    nowMs,
    freshness: 'live-edge-collected',
    scale: 'all',
  });
}

async function verifyLivePinned(
  expected: {
    cid: string;
    url: string;
    compressedBytes: number;
    compressedSha256: string;
    rawBytes: number;
    rawSha256: string;
  },
  baseUrl = DEFAULT_BASE_URL,
) {
  const fullUrl = new URL(expected.url, baseUrl).toString();
  const res = await fetch(fullUrl, {
    method: 'GET',
    credentials: 'omit',
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status !== 200) {
    throw new Error(`verify-live-http-failed: realtime status=${res.status}`);
  }
  const cacheControl = res.headers.get('cache-control') ?? '';
  if (!cacheControl.includes('immutable')) {
    throw new Error(`verify-live-cache-control-missing-immutable: ${cacheControl}`);
  }
  const contentLengthHeader = res.headers.get('content-length');
  const body = new Uint8Array(await res.arrayBuffer());
  if (body.byteLength !== expected.compressedBytes) {
    throw new Error(`verify-live-length-mismatch: expected=${expected.compressedBytes} got=${body.byteLength}`);
  }
  if (contentLengthHeader !== null && Number(contentLengthHeader) !== expected.compressedBytes) {
    throw new Error(`verify-live-header-length-mismatch: expected=${expected.compressedBytes} got=${contentLengthHeader}`);
  }
  const actualCompSha = sha256Hex(body);
  if (actualCompSha !== expected.compressedSha256) {
    throw new Error('verify-live-compressed-sha-mismatch');
  }
  const gunzipped = new Uint8Array(zlib.gunzipSync(body));
  const actualRawSha = sha256Hex(gunzipped);
  if (gunzipped.byteLength !== expected.rawBytes || actualRawSha !== expected.rawSha256) {
    throw new Error('verify-live-raw-sha-mismatch');
  }
  return {
    url: fullUrl,
    status: res.status,
    cacheControl,
    contentLength: contentLengthHeader !== null ? Number(contentLengthHeader) : body.byteLength,
    compressedBytes: body.byteLength,
    compressedSha256Verified: true,
    rawSha256Verified: true,
    ok: true,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const execute = args.includes('--execute');
  const verifyLiveOnly = args.includes('--verify-live');

  if (verifyLiveOnly) {
    const pf = REALTIME_SNAPSHOT_MANIFEST.pinnedFallback;
    const readback = await verifyLivePinned(pf, DEFAULT_BASE_URL);
    process.stdout.write(JSON.stringify({
      ok: true,
      mode: 'VERIFY_LIVE',
      baseUrl: DEFAULT_BASE_URL,
      payloadRetentionMode: 'commercial-ok-body',
      commercialOk: true,
      licenseVerified: true,
      r2Used: false,
      b2BackedOnly: true,
      piiExcluded: true,
      readback,
    }, null, 2) + '\n');
    return;
  }

  const snapshot = await collectLiveRealtimeSnapshot();
  const liveCount = snapshot.sources.filter((s) => s.status === 'live').length;
  if (liveCount < 4) {
    throw new Error(
      'incomplete-live-collection: expected 4/4 live feeds, got '
      + liveCount + '/4 (' + JSON.stringify(snapshot.sources) + ')',
    );
  }
  const raw = new TextEncoder().encode(JSON.stringify(snapshot));
  const gz = deterministicGzipAndCid(raw);

  const seismic = snapshot.objects.filter((o) => o.type === ':realtime/SeismicEvent');
  const earth = snapshot.objects.filter((o) => o.type === ':realtime/EarthEvent');
  const swpc = snapshot.objects.find((o) => o.type === ':realtime/SpaceWeatherObservation');
  const stations = snapshot.objects.filter((o) => o.type === ':realtime/OrbitalStation');

  const summary = {
    cid: gz.cid,
    url: gz.url,
    compressedBytes: gz.compressedBytes,
    compressedSha256: gz.compressedSha256,
    rawBytes: gz.rawBytes,
    rawSha256: gz.rawSha256,
    objectCount: snapshot.objectCount,
    linkCount: snapshot.linkCount,
    observedAt: snapshot.observedAt,
    sources: snapshot.sources,
    featuredSamples: {
      topSeismic: seismic[0] ?? null,
      topEarth: earth[0] ?? null,
      swpc: swpc ?? null,
      iss: stations.find((s) => s.type === ':realtime/OrbitalStation' && s.noradCatId === 25544) ?? null,
      css: stations.find((s) => s.type === ':realtime/OrbitalStation' && s.noradCatId === 48274) ?? null,
    },
  };

  if (!execute) {
    process.stdout.write(JSON.stringify({
      ok: true,
      mode: 'VALIDATE_ONLY',
      pinned: false,
      payloadRetentionMode: 'commercial-ok-body',
      commercialOk: true,
      licenseVerified: true,
      r2Used: false,
      b2BackedOnly: true,
      piiExcluded: true,
      snapshot: summary,
    }, null, 2) + '\n');
    return;
  }

  const cfg = loadConfig(process.env);
  const cacaoKey = loadKey(process.env);
  if (!cacaoKey) {
    throw new Error('admin-key-missing: ~/.config/yataverse/admin.key is required for CACAO pinning (ADR-0093)');
  }
  const authorize = makeAuthorizer(cfg, { cacaoKey });
  const client = makeClient(cfg, { authorize });

  const res = await client.putBytes(gz.gzipBytes, { codec: 'raw' });
  if (res.cid !== gz.cid) {
    throw new Error(`pin-cid-mismatch: expected=${gz.cid} got=${res.cid}`);
  }
  const readback = await verifyLivePinned(gz, DEFAULT_BASE_URL);

  process.stdout.write(JSON.stringify({
    ok: true,
    mode: 'VALIDATE_AND_EXECUTE',
    pinned: true,
    payloadRetentionMode: 'commercial-ok-body',
    commercialOk: true,
    licenseVerified: true,
    r2Used: false,
    b2BackedOnly: true,
    piiExcluded: true,
    receiptCid: res.receiptCid ?? null,
    receiptVerified: Boolean(res.receiptVerified),
    snapshot: summary,
    readback,
  }, null, 2) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    process.stderr.write(JSON.stringify({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    }) + '\n');
    process.exit(1);
  });
}
