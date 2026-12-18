#!/usr/bin/env node
// Yataverse torrent peer sync CLI.
//
//   node scripts/torrent-peer-sync.mts inspect <file.torrent>
//   node scripts/torrent-peer-sync.mts sync <file.torrent> [--select path,path] [--fleet-config path] [--rf 2] [--chunk-bytes N] [--pin] [--pin-target yataverse|b2] [--data-dir DIR] [--manifest-out FILE] [--json]
//   node scripts/torrent-peer-sync.mts read <manifest.car> [--key-hex HEX] [--out-dir DIR] [--json]
//
// The peer host holds the decryption key. yataverse.com only pins ciphertext blocks.
import fs from 'node:fs';
import path from 'node:path';
import { parseCar } from '../src/car.mts';
import { encodeDagCbor } from '../src/dag-cbor.mts';
import { loadFleetConfig } from '../src/fleet-storage.mts';
import {
  defaultPinClient,
  parseTorrent,
  readTorrentFromFleetBlocks,
  syncTorrentToYataverse,
} from '../src/torrent-peer-sync.mts';

interface ParsedCli { command: string; positional: string[]; flags: Record<string, string | boolean> }
const BOOL = new Set(['json', 'help', 'pin']);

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
    '  read <manifest.car> [--key-hex HEX] [--out-dir DIR] [--json]',
    '',
    'Environment:',
    '  YATAVERSE_TORRENT_PEER_KEY_HEX  64 hex chars; alternatively store the key in macOS keychain service yataverse-torrent-peer-sync',
    '  YATAVERSE_WRITE_TOKEN           bearer token for yataverse.com pin writes (sync --pin only)',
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
