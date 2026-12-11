// Foreground entry point for the resident loopback OSDK server.
//
//   node --import ./scripts/osdk/deps-fallback.mts scripts/osdk/serve.mts \
//     --port 8788 --data-dir "/Volumes/Extreme SSD/yataverse-osdk" \
//     (--token-stdin | --token-keychain) [--criteria-overlay <file>] [--seed-synthetic] \
//     [--profile resident|full]
//
// --token-stdin   read the bearer token from the first stdin line (ctl start).
// --token-keychain generate a fresh token and store it in the login Keychain
//                 (launchd template); it is never printed.
// --seed-synthetic fill an ontology that has no snapshot with 12 synthetic rows
//                 per type (conformance runs). Without it a new data
//                 directory starts empty, which is the default for the
//                 resident server.
// --profile       resident (default; the launchd and ctl service on one shared
//                 bearer token) serves each ontology only as far as its registry
//                 "resident" profile allows (docs/osdk-ontology-acceptance.md).
//                 full ignores the profiles; use it only for synthetic data.
// FOUNDRY_VALUE_TYPES may contain the published Function Value Type catalog as JSON.
// Logs are JSON lines on stdout: method, path, status, duration. No headers,
// bodies, query strings or tokens are logged.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { withCriteriaOverlay } from '../../src/osdk/model.mts';
import { loadModels } from '../../src/osdk/models.mts';
import { parseFunctionValueTypes } from '../../src/osdk/function-value-types.mts';
import { startOsdkServer } from '../../src/osdk/server.mts';
import { generateToken, readTokenLine, storeKeychainToken } from '../../src/osdk/token.mts';

const { values } = parseArgs({
  options: {
    port: { type: 'string', default: '8788' },
    'data-dir': { type: 'string' },
    'token-stdin': { type: 'boolean', default: false },
    'token-keychain': { type: 'boolean', default: false },
    'criteria-overlay': { type: 'string' },
    'seed-synthetic': { type: 'boolean', default: false },
    profile: { type: 'string', default: 'resident' },
  },
});

const port = Number(values.port);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('--port must be 1024-65535');
if (!values['data-dir']) throw new Error('--data-dir is required');
const profile = values.profile;
if (profile !== 'resident' && profile !== 'full') throw new Error('--profile must be resident or full');
let token: string;
if (values['token-stdin']) token = await readTokenLine(process.stdin);
else if (values['token-keychain']) { token = generateToken(); storeKeychainToken(port, token); }
else throw new Error('choose --token-stdin or --token-keychain');

const overlay = values['criteria-overlay'] ? JSON.parse(readFileSync(values['criteria-overlay'], 'utf8')) : {};
const models = loadModels().map((model) => withCriteriaOverlay(model, overlay[model.id]));
const log = (entry: Record<string, unknown>) => process.stdout.write(JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n');

const valueTypes = parseFunctionValueTypes(process.env.FOUNDRY_VALUE_TYPES);
const coordinatorUrl = process.env.FOUNDRY_EXECUTION_COORDINATOR_URL;
const coordinatorKey = process.env.FOUNDRY_EXECUTION_COORDINATOR_KEY;
const executionCoordinator = coordinatorUrl !== undefined || coordinatorKey !== undefined
  ? { url: coordinatorUrl ?? '', key: coordinatorKey ?? '' } : undefined;
const server = await startOsdkServer({ models, token, dataDir: values['data-dir'], port, log, seed: values['seed-synthetic'], profile, valueTypes, executionCoordinator });
token = '';
log({ event: 'listening', url: server.url, pid: process.pid, ontologies: models.map((model) => model.rid), overlay: Object.keys(overlay), profile, residentProfiles: models.filter((model) => model.resident).map((model) => model.id), seed: values['seed-synthetic'] ? 'synthetic' : 'none' });

let closing = false;
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, async () => {
    if (closing) return;
    closing = true;
    log({ event: 'stopping', signal });
    await server.close();
    log({ event: 'stopped' });
    process.exit(0);
  });
}
