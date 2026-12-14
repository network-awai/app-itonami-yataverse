// Foreground entry point for the resident loopback OSDK server.
//
//   node --import ./scripts/osdk/deps-fallback.mts scripts/osdk/serve.mts \
//     --port 8788 --data-dir "/Volumes/Extreme SSD/yataverse-osdk" \
//     (--token-stdin | --token-keychain) [--criteria-overlay <file>] [--seed-synthetic] \
//     [--profile resident|full]
//
// To serve a pinned synthetic CAR in memory, use --profile full --token-stdin --port 0
// --snapshot-car FILE --snapshot-id ID --snapshot-basis-cid CID. Supply the expected
// ID and CID independently. --snapshot-branch NAME_OR_RID mounts only that branch as the
// default graph (for SDKs omitting branch on numeric series). This mode has no resident models, data directory or Keychain.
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
// Set YATAVERSE_SQL_EXTENSIONS=true to allow additional functions on executeOntology.
// YATAVERSE_SDK_PACKAGES accepts a JSON array of StandaloneSdkPackage declarations
// for the full development profile. Every entry is visible to the shared bearer.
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
    'snapshot-car': { type: 'string' },
    'snapshot-branch': { type: 'string' },
    'snapshot-id': { type: 'string' },
    'snapshot-basis-cid': { type: 'string' },
    'token-stdin': { type: 'boolean', default: false },
    'token-keychain': { type: 'boolean', default: false },
    'criteria-overlay': { type: 'string' },
    'seed-synthetic': { type: 'boolean', default: false },
    profile: { type: 'string', default: 'resident' },
  },
});

const port = Number(values.port);
const isolated = [values['snapshot-branch'], values['snapshot-car'], values['snapshot-id'], values['snapshot-basis-cid']].some(v => v !== undefined);
if (isolated) {
  if (!values['snapshot-car'] || !values['snapshot-id'] || !values['snapshot-basis-cid']) {
    throw new Error('require --snapshot-car, --snapshot-id and --snapshot-basis-cid together');
  }
  if (values.profile !== 'full' || !values['token-stdin'] || values['token-keychain'] || values.port !== '0') {
    throw new Error('snapshot mode requires --profile full --token-stdin --port 0');
  }
  if (values['data-dir'] !== undefined || values['criteria-overlay'] !== undefined || values['seed-synthetic']) {
    throw new Error('snapshot mode cannot mix --data-dir, --criteria-overlay or --seed-synthetic');
  }
} else {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('--port must be 1024-65535');
  if (!values['data-dir']) throw new Error('--data-dir is required');
}
const profile = values.profile;
if (profile !== 'resident' && profile !== 'full') throw new Error('--profile must be resident or full');
let token: string;
if (values['token-stdin']) token = await readTokenLine(process.stdin);
else if (values['token-keychain']) { token = generateToken(); storeKeychainToken(port, token); }
else throw new Error('choose --token-stdin or --token-keychain');

const overlay = values['criteria-overlay'] ? JSON.parse(readFileSync(values['criteria-overlay'], 'utf8')) : {};
const car = isolated ? (await import('../../src/osdk/loopback-car.mts')).loopbackCar(
  values['snapshot-car']!, values['snapshot-id']!, values['snapshot-basis-cid']!, values['snapshot-branch'],
) : undefined;
const models = car?.models ?? loadModels().map((model) => withCriteriaOverlay(model, overlay[model.id]));
const log = (entry: Record<string, unknown>) => process.stdout.write(JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n');

// This explicit catalog is for the full, single-bearer development server only.
// YATAVERSE_DEVELOPER_RELEASES is a DeveloperReleases JSON object. A Website with
// managed: true starts with versions: [] and uses --data-dir for its version history.
// This API does not serve the contents of uploaded applications.
const developerReleases = !car && profile === 'full' && process.env.YATAVERSE_DEVELOPER_RELEASES
  ? JSON.parse(process.env.YATAVERSE_DEVELOPER_RELEASES) : undefined;
const sdkPackages = !car && profile === 'full' && process.env.YATAVERSE_SDK_PACKAGES
  ? JSON.parse(process.env.YATAVERSE_SDK_PACKAGES) : undefined;
const valueTypes = car ? undefined : parseFunctionValueTypes(process.env.FOUNDRY_VALUE_TYPES);
const coordinatorUrl = process.env.FOUNDRY_EXECUTION_COORDINATOR_URL;
const coordinatorKey = process.env.FOUNDRY_EXECUTION_COORDINATOR_KEY;
const executionCoordinator = coordinatorUrl !== undefined || coordinatorKey !== undefined
  ? { url: coordinatorUrl ?? '', key: coordinatorKey ?? '' } : undefined;
const server = await startOsdkServer({
  ...(car ?? { models, dataDir: values['data-dir'], log, seed: values['seed-synthetic'], profile, valueTypes, developerReleases, sdkPackages, executionCoordinator }),
  token, port, ontologySqlExtensions: process.env.YATAVERSE_SQL_EXTENSIONS === 'true',
});
token = '';
log({ event: 'listening', url: server.url, pid: process.pid, ontologies: models.map((model) => model.rid), overlay: Object.keys(overlay), profile, residentProfiles: models.filter((model) => model.resident).map((model) => model.id), snapshotBranch: values['snapshot-branch'], seed: car ? 'snapshot' : values['seed-synthetic'] ? 'synthetic' : 'none' });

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
