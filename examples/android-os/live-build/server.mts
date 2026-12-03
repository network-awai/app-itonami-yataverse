import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createClient } from '@osdk/client';
import { generateClientSdkVersionTwoPointZero } from '@osdk/generator';
import { build } from 'esbuild';
import { startAndroidCatalog } from '../build.mts';
import { shipmentModel } from '../shipment.mts';
import { shipmentRows } from '../shipment-data.mts';
import type { ActionParameterModel, OntologyModel } from '../../../src/osdk/model.mts';

const [host, unit, workspace, device, portValue = '8765'] = process.argv.slice(2);
if (!host || !/^[A-Za-z0-9.][A-Za-z0-9._-]*$/.test(host)
    || !unit || !/^awai-[A-Za-z0-9-]+\.service$/.test(unit)
    || !workspace || !/^\/[A-Za-z0-9._/-]+$/.test(workspace) || !/^nbd[0-9]+$/.test(device ?? '')
    || !/^\d{4,5}$/.test(portValue) || Number(portValue) > 65535) {
  throw new Error('Usage: server.mts SSH_HOST UNIT /BUILD/VOLUME nbdN [PORT]');
}

const metricNames = ['cpuBasisPoints', 'ramUsedMiB', 'ramTotalMiB', 'diskUsedMiB', 'diskTotalMiB',
  'readKiBps', 'writeKiBps', 'done', 'total'] as const;
const fields = { sampledAt: 'timestamp', state: 'string', step: 'string',
  ...Object.fromEntries(metricNames.map((name) => [name, 'integer'])) };
const fieldProperties = Object.fromEntries(Object.entries(fields).map(([name, type]) => [name, { dataType: { type } }]));
const parameters: Record<string, ActionParameterModel> = {
  pulse: { dataType: { type: 'object', objectTypeApiName: 'AndroidBuildPulse', objectApiName: 'AndroidBuildPulse' }, required: true },
  ...Object.fromEntries(Object.entries(fieldProperties).map(([name, property]) => [name, { ...property, required: true }])),
};
const model: OntologyModel = {
  ...shipmentModel,
  id: 'awai-7735hs-live-build', apiName: 'awai-7735hs-live-build', rid: 'ri.ontology.yataverse.ontology.awai-7735hs-live-build',
  objectTypes: {
    ...shipmentModel.objectTypes,
    AndroidBuildPulse: {
      apiName: 'AndroidBuildPulse', displayName: 'Android build pulse', pluralDisplayName: 'Android build pulses',
      primaryKey: 'pulseId', titleProperty: 'pulseId', status: 'ACTIVE', visibility: 'NORMAL',
      properties: { pulseId: { dataType: { type: 'string' } }, ...fieldProperties },
    },
  },
  actionTypes: {
    ...shipmentModel.actionTypes,
    'record-build-pulse': {
      apiName: 'record-build-pulse', displayName: 'Record build pulse', parameters, parameterOrdering: Object.keys(parameters),
      criteria: [],
      rules: [{ type: 'modifyObject', objectType: 'AndroidBuildPulse', objectParameter: 'pulse',
        propertyValues: Object.fromEntries(Object.keys(fields)
          .map((name) => [name, { type: 'parameterId', parameterId: name }])) }],
    },
  },
};

const scratch = new URL('../../../.agent-output/', import.meta.url).pathname;
await fs.mkdir(scratch, { recursive: true });
const session = await fs.mkdtemp(join(scratch, 'live-build-'));
const ontology = await startAndroidCatalog(join(session, 'store'), model, {
  ...shipmentRows,
  AndroidBuildPulse: [{ pulseId: 'live', state: 'waiting', sampledAt: new Date().toISOString(), step: '計測待ち',
    ...Object.fromEntries(metricNames.map((name) => [name, 0])) }],
});
const metadataUrl = new URL(`/api/v2/ontologies/${model.rid}/fullMetadata`, ontology.url);
const metadataResponse = await fetch(metadataUrl, { headers: { authorization: `Bearer ${ontology.token}` } });
if (!metadataResponse.ok) throw new Error('OSDK metadata unavailable');
const sdk = join(session, 'sdk');
await generateClientSdkVersionTwoPointZero({ ...await metadataResponse.json(), actionTypesFullMetadata: {} },
  model.id, fs, sdk, 'module');
const bundle = join(session, 'sdk.mjs');
await build({ entryPoints: [join(sdk, 'index.ts')], outfile: bundle, bundle: true, format: 'esm', platform: 'node' });
const { AndroidBuildPulse, AndroidReleaseStage } = await import(pathToFileURL(bundle).href);
const client = createClient(ontology.url, model.rid, async () => ontology.token);
const stages = (await client(AndroidReleaseStage).fetchPage({ $pageSize: 30 })).data;
const probe = await fs.readFile(new URL('./probe.py', import.meta.url), 'utf8');
const html = await fs.readFile(new URL('./index.html', import.meta.url));
const css = await fs.readFile(new URL('./ui.css', import.meta.url));
const script = await fs.readFile(new URL('./ui.js', import.meta.url));

let previous: any;
let reachable = false;
const history: Record<string, unknown>[] = [];
function boundedRate(value: number) {
  return Number.isFinite(value) && value >= 0 ? Math.min(2_147_483_647, Math.round(value)) : -1;
}
async function sample() {
  try {
    const command = execFile('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=4', host,
      'python3', '-', unit, workspace, device], { timeout: 7000, maxBuffer: 64 * 1024 });
    const result = new Promise<string>((resolve, reject) => {
      let stdout = '';
      command.stdout!.on('data', (chunk) => { stdout += chunk; });
      command.once('error', reject);
      command.once('close', (code) => code === 0 ? resolve(stdout) : reject(new Error(`probe exit ${code}`)));
    });
    command.stdin!.on('error', () => {});
    command.stdin!.end(probe);
    const row = JSON.parse(await result);
    const seconds = previous ? Number(BigInt(row.timeNs) - BigInt(previous.timeNs)) / 1e9 : 0;
    const cpuTicks = previous ? row.cpuTicks - previous.cpuTicks : 0;
    const values = {
      ...Object.fromEntries(['ramUsedMiB', 'ramTotalMiB', 'diskUsedMiB', 'diskTotalMiB', 'done', 'total', 'state', 'step']
        .map((name) => [name, row[name]])),
      sampledAt: new Date().toISOString(),
      cpuBasisPoints: cpuTicks > 0 ? Math.min(10000, boundedRate(10000 * (cpuTicks - row.idleTicks + previous.idleTicks) / cpuTicks)) : -1,
      readKiBps: seconds > 0 ? boundedRate((row.readSectors - previous.readSectors) / (2 * seconds)) : -1,
      writeKiBps: seconds > 0 ? boundedRate((row.writeSectors - previous.writeSectors) / (2 * seconds)) : -1,
    };
    previous = row;
    await client({ apiName: 'record-build-pulse', type: 'action' } as never)
      .applyAction({ pulse: 'live', ...values } as never);
    reachable = true;
    history.push(values);
    if (history.length > 60) history.shift();
  } catch (error) {
    reachable = false;
    previous = undefined;
    console.error('Build pulse unavailable:', (error as Error).message);
  } finally {
    setTimeout(sample, 5000);
  }
}
void sample();

const port = Number(portValue);
const server = createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; frame-ancestors 'none'");
  response.setHeader('X-Content-Type-Options', 'nosniff');
  if (request.method !== 'GET' || request.headers.host !== `127.0.0.1:${port}`) {
    response.writeHead(403).end();
    return;
  }
  switch (request.url) {
    case '/': response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html); break;
    case '/ui.css': response.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' }).end(css); break;
    case '/ui.js': response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }).end(script); break;
    case '/api/pulse': {
      try {
        const measured = await client(AndroidBuildPulse).fetchOne('live');
        const pulse = history.length ? measured : { ...measured, ...Object.fromEntries(metricNames.map((name) => [name, -1])) };
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          .end(JSON.stringify({ pulse, reachable, stages, history, unit, host }));
      } catch {
        response.writeHead(503).end();
      }
      break;
    }
    default: response.writeHead(404).end();
  }
});
server.listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}/`));
