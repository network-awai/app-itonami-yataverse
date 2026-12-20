#!/usr/bin/env node
// CLI entrypoint for the Yataverse LAN Bytes-Plane Storage Node.
// Runs directly under `/opt/homebrew/bin/node` (Node 22.18+/24+) with zero external deps.
import os from 'node:os';
import { createLanNodeServer, type NodeRole } from '../src/lan-node.mts';

function parseArgs(argv: string[]): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const eq = arg.indexOf('=');
    if (eq > 0) {
      out[arg.slice(2, eq)] = arg.slice(eq + 1);
      continue;
    }
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (
      key === 'allow-wildcard' ||
      key === 'allow-internal-disk' ||
      key === 'help'
    ) {
      out[key] = true;
    } else if (next !== undefined && !next.startsWith('--')) {
      out[key] = next;
      i++;
    } else {
      out[key] = true;
    }
  }
  return out;
}

function usage(): string {
  return [
    'Usage: node scripts/lan-storage-node.mts [options]',
    '',
    'Options:',
    '  --node-id <id>                Node identifier (default: hostname)',
    '  --role <tier1-vault|tier2-replica>  Node storage role (default: tier2-replica)',
    '  --bind <ip>                   Bind IP address (default: 127.0.0.1)',
    '  --allow-wildcard              Allow binding 0.0.0.0 or ::',
    '  --port <n>                    Listening port (default: 8789)',
    '  --data-dir <path>             Required block storage directory',
    '  --allow-internal-disk         Allow storing on internal macOS disk',
    '  --token-file <path>           chmod 600 bearer token file (fallback: YATAVERSE_LAN_TOKEN)',
    '  --key-file <path>             Ed25519 JWK key file (default: <dirname(data-dir)>/node-key.json)',
    '  --quota-gib <n>               Required positive storage quota in GiB',
    '  --safety-floor-gib <n>        Minimum free disk safety floor in GiB (default: 25)',
    '  --help                        Show this help message',
  ].join('\n');
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(usage() + '\n');
    return;
  }

  const dataDir = typeof args['data-dir'] === 'string' ? args['data-dir'] : '';
  const quotaGib = Number(args['quota-gib']);
  if (!dataDir || !Number.isFinite(quotaGib) || quotaGib <= 0) {
    process.stderr.write('Error: --data-dir and positive --quota-gib are required.\n\n' + usage() + '\n');
    process.exitCode = 2;
    return;
  }

  const nodeId = typeof args['node-id'] === 'string' ? args['node-id'] : os.hostname();
  const role = (typeof args.role === 'string' ? args.role : 'tier2-replica') as NodeRole;
  const bind = typeof args.bind === 'string' ? args.bind : '127.0.0.1';
  const port = args.port !== undefined ? Number(args.port) : 8789;
  const safetyFloorGib =
    args['safety-floor-gib'] !== undefined ? Number(args['safety-floor-gib']) : 25;
  const tokenFile = typeof args['token-file'] === 'string' ? args['token-file'] : undefined;
  const keyFile = typeof args['key-file'] === 'string' ? args['key-file'] : undefined;

  const handle = await createLanNodeServer({
    nodeId,
    role,
    bind,
    allowWildcard: Boolean(args['allow-wildcard']),
    port,
    dataDir,
    allowInternalDisk: Boolean(args['allow-internal-disk']),
    tokenFile,
    keyFile,
    quotaGib,
    safetyFloorGib,
  });

  // Never log secrets or private keys.
  process.stdout.write(
    JSON.stringify({
      event: 'lan-storage-node-started',
      nodeId: handle.nodeId,
      role: handle.role,
      url: handle.url,
      dataDir: handle.dataDir,
      keyId: handle.keySet.keys[0]?.keyId,
    }) + '\n',
  );

  const shutdown = async (signal: string) => {
    process.stdout.write(JSON.stringify({ event: 'lan-storage-node-stopping', signal }) + '\n');
    await handle.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  process.stderr.write(`lan-storage-node error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});
