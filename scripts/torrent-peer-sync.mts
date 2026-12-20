#!/usr/bin/env node
// Yataverse torrent peer sync CLI.
//
//   node scripts/torrent-peer-sync.mts inspect <file.torrent>
//   node scripts/torrent-peer-sync.mts sync <file.torrent> [--select path,path] [--fleet-config path] [--rf 2] [--chunk-bytes N] [--pin] [--pin-target yataverse|b2] [--data-dir DIR] [--manifest-out FILE] [--json]
//   node scripts/torrent-peer-sync.mts read <manifest.car> [--key-hex HEX] [--recipient-private-key-hex HEX] [--out-dir DIR] [--json]
//   node scripts/torrent-peer-sync.mts sync-remote <file.torrent> --remote-url URL [--control-token TOKEN] [--recipient-private-key-hex HEX] [--select path,path] [--chunk-bytes N] [--pin-target b2] [--data-dir DIR] [--json]
//   node scripts/torrent-peer-sync.mts leak-collect [--out-dir DIR] [--watchlist FILE] [--snapshot] [--json]
//   node scripts/torrent-peer-sync.mts leak-pipeline <manifest.car> [--recipient-private-key-hex HEX] [--out-dir DIR] [--murakumo] [--pin-snapshot-b2] [--json]
//
// The peer host holds the decryption key. yataverse.com only pins ciphertext blocks.
import fs from 'node:fs';
import path from 'node:path';
import { parseCar } from '../src/car.mts';
import { encodeDagCbor } from '../src/dag-cbor.mts';
import { loadFleetConfig } from '../src/fleet-storage.mts';
import { putBlockToB2Direct, pinBlocksToB2Direct } from '../src/torrent-peer-sync.mts';
import { buildLeakCatalog, evaluateLeakAlerts, leakCatalogToSnapshotInput, probeWatchlist } from '../src/leak-monitor.mts';
import { analyzeWithMurakumo, decryptManifestCar, expandArchiveMembers, murakumoAnalysesToFacts } from '../src/leak-pipeline.mts';
import { execFileSync } from 'node:child_process';
import { buildOntologySnapshot, verifyOntologySnapshot } from '../src/ontology.mts';
import { executeSql } from '../src/ontology-sql.mts';
import {
  defaultPinClient,
  parseTorrent,
  recipientPublicKeyFromPrivate,
  readTorrentFromFleetBlocks,
  syncTorrentToYataverse,
} from '../src/torrent-peer-sync.mts';

interface ParsedCli { command: string; positional: string[]; flags: Record<string, string | boolean> }
const BOOL = new Set(['json', 'help', 'pin', 'snapshot', 'pin-snapshot-b2', 'murakumo']);

function parseCli(argv: string[]): ParsedCli {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const key = eq > 0 ? a.slice(2, eq) : a.slice(2);
      const inline = eq > 0 ? a.slice(eq + 1) : undefined;
      if (BOOL.has(key)) flags[key] = true;
      else if (inline !== undefined) flags[key] = inline;
      else flags[key] = argv[++i] ?? '';
    } else positional.push(a);
  }
  return { command: positional.shift() ?? '', positional, flags };
}

function usage(): string {
  return [
    'Usage: node scripts/torrent-peer-sync.mts <subcommand> [options]',
    '',
    'Subcommands:',
    '  inspect <file.torrent> [--json]',
    '  sync <file.torrent> [--select path,path] [--chunk-bytes N] [--rf 2] [--fleet-config path] [--pin] [--pin-target yataverse|b2] [--data-dir DIR] [--manifest-out FILE] [--json]',
    '  sync-remote <file.torrent> --remote-url URL [--control-token TOKEN] [--recipient-private-key-hex HEX] [--select path,path] [--chunk-bytes N] [--pin-target b2] [--data-dir DIR] [--manifest-out FILE] [--json]',
    '  read <manifest.car> [--key-hex HEX] [--recipient-private-key-hex HEX] [--out-dir DIR] [--json]',
    '  leak-collect [--out-dir DIR] [--watchlist FILE] [--snapshot] [--pin-snapshot-b2] [--json]',
    '  leak-pipeline <manifest.car> [--recipient-private-key-hex HEX] [--out-dir DIR] [--murakumo] [--pin-snapshot-b2] [--json]',
    '',
    'Environment:',
    '  YATAVERSE_TORRENT_PEER_KEY_HEX  64 hex chars; alternatively store the key in macOS keychain service yataverse-torrent-peer-sync',
    '  YATAVERSE_WRITE_TOKEN           bearer token for yataverse.com pin writes (sync --pin only)',
    '  YATAVERSE_TORRENT_CONTROL_TOKEN owner token for the Cloudflare Container control Worker',
    '  YATAVERSE_TORRENT_RECIPIENT_PRIVATE_KEY_HEX  X25519 private key for wrapped Container chunks; stays on this Mac',
  ].join('\n');
}

const strFlag = (f: Record<string, string | boolean>, k: string) => (typeof f[k] === 'string' ? f[k] : undefined);
const numFlag = (f: Record<string, string | boolean>, k: string, dflt: number) => {
  const v = strFlag(f, k);
  return v === undefined ? dflt : Number(v);
};

async function main(): Promise<void> {
  const { command, positional, flags } = parseCli(process.argv.slice(2));
  const asJson = Boolean(flags.json);
  if (!command || flags.help) { process.stdout.write(usage() + '\n'); return; }

  if (command === 'inspect') {
    const file = positional[0];
    if (!file) throw new Error('inspect requires <file.torrent>');
    const meta = parseTorrent(new Uint8Array(fs.readFileSync(path.resolve(file))));
    const summary = {
      infoHash: meta.infoHashHex,
      magnet: meta.magnet,
      name: meta.name,
      totalBytes: meta.totalLength,
      pieceLength: meta.pieceLength,
      pieces: meta.pieces.length,
      trackers: meta.trackers,
      webSeeds: meta.webSeeds,
      files: meta.files,
    };
    process.stdout.write(asJson ? JSON.stringify(summary, null, 2) + '\n' : `infohash=${summary.infoHash} pieces=${summary.pieces} files=${summary.files.length} bytes=${summary.totalBytes}\n`);
    return;
  }

  if (command === 'sync') {
    const file = positional[0];
    if (!file) throw new Error('sync requires <file.torrent>');
    const fleetPath = strFlag(flags, 'fleet-config');
    const fleet = fleetPath ? loadFleetConfig(fleetPath) : null;
    const select = strFlag(flags, 'select')?.split(',').map((s) => s.trim()).filter(Boolean);
    const result = await syncTorrentToYataverse({
      magnetOrPath: path.resolve(file),
      selectPaths: select?.length ? select : undefined,
      chunkBytes: numFlag(flags, 'chunk-bytes', 1024 * 1024),
      rf: numFlag(flags, 'rf', 2),
      fleetConfig: fleet?.config,
      fleetConfigDir: fleet?.configDir,
      pinTarget: strFlag(flags, 'pin-target') === 'b2' ? 'b2-direct' : flags.pin ? 'yataverse' : undefined,
      pinClient: flags.pin && strFlag(flags, 'pin-target') !== 'b2' ? defaultPinClient() : undefined,
      dataDir: strFlag(flags, 'data-dir'),
      manifestOut: strFlag(flags, 'manifest-out'),
    });
    process.stdout.write(asJson
      ? JSON.stringify(result, null, 2) + '\n'
      : `synced infohash=${result.infoHash} manifest=${result.manifestCid} blocks=${result.blocks} lan=${result.lanNodeIds.join(',') || '-'} pin=${result.pin ? result.pin.roots[0] : result.b2 ? `b2:${result.b2.bucket}/${result.b2.prefix}` : '-'}\n`);
    return;
  }

  if (command === 'sync-remote') {
    const file = positional[0];
    if (!file) throw new Error('sync-remote requires <file.torrent>');
    const remoteUrl = strFlag(flags, 'remote-url') ?? process.env.YATAVERSE_TORRENT_REMOTE_URL;
    if (!remoteUrl) throw new Error('sync-remote requires --remote-url');
    const torrentBytes = new Uint8Array(fs.readFileSync(path.resolve(file)));
    const meta = parseTorrent(torrentBytes);
    if (!meta.webSeeds.length) throw new Error('torrent-webseed-required');
    const recipientPrivateHex = strFlag(flags, 'recipient-private-key-hex') ?? process.env.YATAVERSE_TORRENT_RECIPIENT_PRIVATE_KEY_HEX ?? '';
    if (!/^[0-9a-f]{64}$/i.test(recipientPrivateHex)) throw new Error('sync-remote requires --recipient-private-key-hex or YATAVERSE_TORRENT_RECIPIENT_PRIVATE_KEY_HEX');
    const recipientPrivate = new Uint8Array(Buffer.from(recipientPrivateHex, 'hex'));
    const recipientPublicHex = recipientPublicKeyFromPrivate(recipientPrivate).publicKeyHex;
    const select = strFlag(flags, 'select')?.split(',').map((s) => s.trim()).filter(Boolean);
    const token = strFlag(flags, 'control-token') ?? process.env.YATAVERSE_TORRENT_CONTROL_TOKEN ?? '';
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetch(new URL('/torrent-peer/sync', remoteUrl), {
      method: 'POST',
      headers,
      body: JSON.stringify({
        torrentBase64: Buffer.from(torrentBytes).toString('base64'),
        recipientPublicKeyHex: recipientPublicHex,
        selectPaths: select?.length ? select : undefined,
        chunkBytes: numFlag(flags, 'chunk-bytes', 1024 * 1024),
      }),
    });
    if (!res.ok || !res.body) throw new Error(`remote sync failed: HTTP ${res.status}`);
    const blocks: Array<{ cid: string; bytes: Uint8Array }> = [];
    let done: any = null;
    const pinTargetB2 = strFlag(flags, 'pin-target') === 'b2';
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    for (;;) {
      const { done: eof, value } = await reader.read();
      if (eof) break;
      buf += decoder.decode(value, { stream: true });
      let nl = buf.indexOf('\n');
      while (nl >= 0) {
        const line = buf.slice(0, nl); buf = buf.slice(nl + 1); nl = buf.indexOf('\n');
        if (!line.trim()) continue;
        const msg = JSON.parse(line);
        if (msg.type === 'error') throw new Error(String(msg.code ?? 'remote sync error'));
        if (msg.type === 'block') {
          const bytes = new Uint8Array(Buffer.from(String(msg.bytesBase64), 'base64'));
          blocks.push({ cid: String(msg.cid), bytes });
          if (pinTargetB2) await putBlockToB2Direct(String(msg.cid), bytes);
        }
        if (msg.type === 'done') done = msg;
      }
    }
    if (!done) throw new Error('remote sync ended without done');
    // Verify the Mac can open every wrapped chunk before reporting success.
    let manifestBytes: Uint8Array | undefined;
    const blockMap = new Map(blocks.map((b) => [b.cid, b.bytes]));
    manifestBytes = blockMap.get(String(done.manifestCid));
    if (!manifestBytes) throw new Error('remote sync missing manifest block');
    const verified = await readTorrentFromFleetBlocks({ manifestBytes, blocks: blockMap, recipientPrivateKeyBytes32: recipientPrivate });
    const dataDir = strFlag(flags, 'data-dir');
    if (dataDir) {
      const { encodeCarV1 } = await import('../src/car.mts');
      fs.mkdirSync(path.resolve(dataDir), { recursive: true });
      const car = encodeCarV1([String(done.manifestCid)], blocks);
      fs.writeFileSync(path.join(path.resolve(dataDir), `${done.manifestCid}.car`), car, { mode: 0o600 });
    }
    const result = { ok: true, remote: true, infoHash: done.infoHash, manifestCid: done.manifestCid, blocks: blocks.length, files: Object.keys(Object.fromEntries(verified)), pinTarget: pinTargetB2 ? 'b2' : undefined };
    const manifestOut = strFlag(flags, 'manifest-out');
    if (manifestOut) fs.writeFileSync(path.resolve(manifestOut), JSON.stringify(result, null, 2) + '\n', { mode: 0o600 });
    process.stdout.write(asJson ? JSON.stringify(result, null, 2) + '\n' : `remote synced infohash=${result.infoHash} manifest=${result.manifestCid} blocks=${result.blocks} pin=${pinTargetB2 ? 'b2' : '-'}\n`);
    return;
  }

  if (command === 'leak-collect') {
    const outDir = path.resolve(strFlag(flags, 'out-dir') ?? '.agent-output/leak-monitor');
    fs.mkdirSync(outDir, { recursive: true });
    const fetchJson = async (url: string): Promise<unknown> => {
      const res = await fetch(url, { headers: { 'user-agent': 'yataverse-leak-monitor/1.0', accept: 'application/json' }, signal: AbortSignal.timeout(60_000) });
      if (res.status === 307 || res.status === 302) { const loc = res.headers.get('location'); if (loc) return fetchJson(loc); }
      if (!res.ok) throw new Error(`leak source HTTP ${res.status} ${url}`);
      return res.json();
    };
    const [hibpRaw, xronRaw] = await Promise.all([
      fetchJson('https://haveibeenpwned.com/api/v3/breaches'),
      fetchJson('https://api.xposedornot.com/v1/breaches'),
    ]);
    const hibp = Array.isArray(hibpRaw) ? hibpRaw : [];
    const xronObj = (xronRaw && typeof xronRaw === 'object') ? xronRaw as Record<string, unknown> : {};
    const xron = Array.isArray(xronObj.exposedBreaches) ? xronObj.exposedBreaches : [];
    let ransomware: unknown[] = [];
    let darkfield: unknown[] = [];
    const sourceStatus: Record<string, 'ok' | 'empty' | 'failed' | 'skipped'> = {};
    // ransomware.live intermittently serves its SPA HTML with 404, and the
    // success depends on the egress path. Measured 2026-12-20: from this
    // host the JSON is served only sporadically, while the gad fetch host
    // (and the page=1 variant) answered 200 application/json reliably.
    // Strategy: try the page=1 URL locally a few times, then fetch through
    // the gad SSH host when configured (LEAKCAT_FETCH_HOST, default gad).
    // Accept only a JSON array of objects; record failed, never empty, when
    // every attempt returns HTML or an error.
    const ransomwareUrl = 'https://api.ransomware.live/v2/recentvictims?limit=100&page=1';
    const isVictimArray = (r: unknown): r is unknown[] =>
      Array.isArray(r) && r.length > 0 && typeof r[0] === 'object' && r[0] !== null;
    for (let attempt = 0; attempt < 3 && !ransomware.length; attempt++) {
      try {
        const r = await fetchJson(ransomwareUrl);
        if (isVictimArray(r)) { ransomware = r; sourceStatus['ransomware.live'] = 'ok'; break; }
        sourceStatus['ransomware.live'] = 'failed';
      } catch { sourceStatus['ransomware.live'] = 'failed'; }
      if (attempt < 2) await new Promise((res) => setTimeout(res, 3000));
    }
    if (!ransomware.length) {
      const fetchHost = strFlag(flags, 'fetch-host') ?? process.env.LEAKCAT_FETCH_HOST ?? 'gad';
      if (fetchHost !== 'none') {
        try {
          const remoteCmd = `curl -sS -m 30 -H 'User-Agent: Mozilla/5.0' -H 'Accept: application/json' '${ransomwareUrl}'`;
          const out = execFileSync('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', fetchHost, remoteCmd], { encoding: 'utf8', timeout: 120_000, maxBuffer: 16 * 1024 * 1024 });
          const parsed = JSON.parse(out) as unknown;
          if (isVictimArray(parsed)) { ransomware = parsed; sourceStatus['ransomware.live'] = 'ok'; }
          else sourceStatus['ransomware.live'] = 'failed';
        } catch { sourceStatus['ransomware.live'] = 'failed'; }
      }
    }
    if (!ransomware.length && !sourceStatus['ransomware.live']) sourceStatus['ransomware.live'] = 'failed';
    try {
      const d = await fetchJson('https://darkfield.orizon.one/feed.json');
      const items = Array.isArray(d) ? d : ((d as Record<string, unknown>)?.victims as unknown[]) ?? [];
      darkfield = Array.isArray(items) ? items : [];
      sourceStatus.darkfield = darkfield.length ? 'ok' : 'empty';
    } catch { sourceStatus.darkfield = 'failed'; darkfield = []; }
    const catalog = buildLeakCatalog({ hibp, xron, ransomware, darkfield, sourceStatus });
    // Watchlist probe: fail-closed without a HIBP key. Addresses are read only
    // to hash them; only sha16-keyed results are written.
    const watchPath = strFlag(flags, 'watchlist') ?? process.env.LEAKCAT_WATCHLIST_FILE;
    const envList = (process.env.LEAKCAT_WATCHLIST ?? '').split(',').map((s) => s.trim()).filter((s) => s.includes('@'));
    let watchlist: string[] = envList;
    if (!watchlist.length && watchPath && fs.existsSync(path.resolve(watchPath))) {
      watchlist = fs.readFileSync(path.resolve(watchPath), 'utf8').split(/\r?\n/).map((l) => l.split('#')[0].trim().toLowerCase()).filter((l) => l.includes('@'));
    }
    const hibpKey = process.env.HIBP_API_KEY ?? '';
    const probes = hibpKey && watchlist.length
      ? await probeWatchlist(watchlist, async (email) => {
          const res = await fetch(`https://haveibeenpwned.com/api/v3/breachedaccount/${encodeURIComponent(email)}?domain=&truncateResponse=false`, { headers: { 'haveibeenpwned-api-key': hibpKey, 'api-version': '3', 'from-contact': 'ops@kotoba.cloud', 'user-agent': 'yataverse-leak-monitor/1.0' }, signal: AbortSignal.timeout(60_000) });
          if (res.status === 404) return { status: 404, breaches: [] };
          if (!res.ok) return null;
          return { status: res.status, breaches: await res.json() as Array<{ Name?: string }> };
        })
      : watchlist.length ? await probeWatchlist(watchlist, async () => null) : [];
    const alerts = evaluateLeakAlerts({ events: catalog.events, probes });
    const catalogPath = path.join(outDir, 'leak-catalog.json');
    fs.writeFileSync(catalogPath, JSON.stringify({ generatedAt: catalog.generatedAt, counts: catalog.counts, events: catalog.events, actors: catalog.actors, domains: catalog.domains, probes, alerts }, null, 2), { mode: 0o600 });
    let snapshotInfo: unknown = undefined;
    if (flags.snapshot || flags['pin-snapshot-b2']) {
      const input = leakCatalogToSnapshotInput(catalog, { probes, alerts, id: 'yataverse-leak-monitor' });
      const built = buildOntologySnapshot(input);
      const snap = verifyOntologySnapshot(built.carBytes, { expectedBasisCid: built.basisCid });
      const darkRows = executeSql(snap, "SELECT eventId, source, name, domain, surface, breachDate, addedDate FROM LeakEvent WHERE surface IN ('stealer-log','darkweb-forum','darkweb-market','onion','combo-list','ransomware-leak-site') ORDER BY addedDate DESC LIMIT 5").rows;
      snapshotInfo = { basisCid: built.basisCid, blocks: built.blocks.size, blockBytes: [...built.blocks.values()].reduce((n, b) => n + b.length, 0), carBytes: built.carBytes.length, darkPreview: darkRows };
      fs.writeFileSync(path.join(outDir, 'leak-snapshot.json'), JSON.stringify(snapshotInfo, null, 2), { mode: 0o600 });
      if (flags['pin-snapshot-b2']) {
        const blocks = [...built.blocks.entries()].map(([cid, bytes]) => ({ cid, bytes }));
        const pinned = await pinBlocksToB2Direct(blocks);
        snapshotInfo = { ...(snapshotInfo as object), b2: pinned };
        fs.writeFileSync(path.join(outDir, 'leak-snapshot.json'), JSON.stringify(snapshotInfo, null, 2), { mode: 0o600 });
      }
    }
    const result = { ok: true, counts: catalog.counts, probes: probes.map((p) => ({ sha16: p.sha16, status: p.status, leakCount: p.leakCount })), alerts: alerts.length, catalogPath, ...(snapshotInfo ? { snapshot: snapshotInfo } : {}) };
    process.stdout.write(asJson ? JSON.stringify(result, null, 2) + '\n' : `leak-collect total=${catalog.counts.total} dark=${catalog.counts.darkSurfacing} email=${catalog.counts.emailBearing} alerts=${alerts.length} out=${catalogPath}\n`);
    return;
  }

  if (command === 'leak-pipeline') {
    const file = positional[0];
    if (!file) throw new Error('leak-pipeline requires <manifest.car> (torrent sync output)');
    const outDir = path.resolve(strFlag(flags, 'out-dir') ?? '.agent-output/leak-pipeline');
    fs.mkdirSync(outDir, { recursive: true });
    const recipientHex = strFlag(flags, 'recipient-private-key-hex') ?? process.env.YATAVERSE_TORRENT_RECIPIENT_PRIVATE_KEY_HEX ?? '';
    const recipientPrivate = recipientHex && /^[0-9a-f]{64}$/i.test(recipientHex) ? new Uint8Array(Buffer.from(recipientHex, 'hex')) : undefined;
    const carBytes = new Uint8Array(fs.readFileSync(path.resolve(file)));
    const files = await decryptManifestCar({ carBytes, recipientPrivate });
    const { members, archives } = expandArchiveMembers(files);
    let analyses: Array<Record<string, unknown>> = [];
    let murakumoUsed = false;
    if (flags.murakumo) {
      const callPath = process.env.MURAKUMO_CALL_MTS ?? `${process.env.HOME}/.orca/tools/murakumo-qwen4-mcp/call.mts`;
      const nodeBin = process.env.MURAKUMO_NODE ?? '/opt/homebrew/opt/node@24/bin/node';
      const chat = async (prompt: string, system: string): Promise<string> => {
        const payload = JSON.stringify({ model: 'qwen4-35b-a3b', messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }], max_tokens: 512, temperature: 0, reasoning_effort: 'none', stream: false });
        const out = execFileSync(nodeBin, [callPath, 'chat', '--stdin', '--raw'], { input: payload, encoding: 'utf8', timeout: 240_000, maxBuffer: 8 * 1024 * 1024 });
        const data = JSON.parse(out) as { choices?: Array<{ message?: { content?: string } }> };
        return String(data.choices?.[0]?.message?.content ?? '');
      };
      const results = await analyzeWithMurakumo({ members, chat, maxMembers: numFlag(flags, 'max-analyze', 12) });
      analyses = murakumoAnalysesToFacts(results);
      murakumoUsed = true;
    }
    // Catalog snapshot: reuse leak-collect shape with empty external sources is wasteful;
    // instead build an analysis-only snapshot so SQL confirmation stays honest about scope.
    const catalog = buildLeakCatalog({});
    const input = leakCatalogToSnapshotInput(catalog, { id: 'yataverse-leak-pipeline', analyses });
    const built = buildOntologySnapshot(input);
    const snap = verifyOntologySnapshot(built.carBytes, { expectedBasisCid: built.basisCid });
    const memberRows = executeSql(snap, 'SELECT analysisId, path, kind, severity, domains FROM LeakAnalysis ORDER BY path LIMIT 25').rows;
    let b2Pin: unknown = undefined;
    if (flags['pin-snapshot-b2']) {
      const blocks = [...built.blocks.entries()].map(([cid, bytes]) => ({ cid, bytes }));
      b2Pin = await pinBlocksToB2Direct(blocks);
    }
    const report = {
      ok: true,
      stage: 'torrent-decrypt-expand-analyze-snapshot',
      files: files.size,
      members: members.length,
      memberBytes: members.reduce((n, m) => n + m.bytes.length, 0),
      archives,
      murakumoUsed,
      analyses: analyses.length,
      snapshotBasisCid: built.basisCid,
      snapshotBlocks: built.blocks.size,
      ...(b2Pin ? { b2: b2Pin } : {}),
      preview: memberRows,
    };
    fs.writeFileSync(path.join(outDir, 'leak-pipeline-report.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
    process.stdout.write(asJson ? JSON.stringify(report, null, 2) + '\n' : `leak-pipeline files=${files.size} members=${members.length} analyses=${analyses.length} basis=${built.basisCid} murakumo=${murakumoUsed ? 'on' : 'off'}\n`);
    return;
  }

  if (command === 'read') {
    const file = positional[0];
    if (!file) throw new Error('read requires <manifest.car>');
    const car = parseCar(new Uint8Array(fs.readFileSync(path.resolve(file))));
    const blocks = new Map(car.blocks.map((b) => [b.cid, b.bytes]));
    const root = blocks.get(car.roots[0]!);
    if (!root) throw new Error(`manifest root ${car.roots[0]} not in CAR`);
    const files = await readTorrentFromFleetBlocks({
      manifestBytes: root,
      blocks,
      keyHex: strFlag(flags, 'key-hex'),
      recipientPrivateKeyHex: strFlag(flags, 'recipient-private-key-hex') ?? process.env.YATAVERSE_TORRENT_RECIPIENT_PRIVATE_KEY_HEX,
    });
    const outDir = strFlag(flags, 'out-dir');
    const names: string[] = [];
    for (const [name, bytes] of files) {
      names.push(name);
      if (outDir) {
        const out = path.join(path.resolve(outDir), name);
        fs.mkdirSync(path.dirname(out), { recursive: true });
        fs.writeFileSync(out, bytes, { mode: 0o600 });
      }
    }
    process.stdout.write(asJson ? JSON.stringify({ files: names }, null, 2) + '\n' : `read ${names.length} file(s): ${names.join(', ')}\n`);
    return;
  }

  throw new Error(`unknown command: ${command}`);
}

main().catch((e) => {
  process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
  process.exitCode = 1;
});
