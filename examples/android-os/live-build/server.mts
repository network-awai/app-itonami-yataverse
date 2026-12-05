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
import { sampleHosts } from './hosts.mts';

const [host, unit, workspace, device, portValue = '8765'] = process.argv.slice(2);
if (!host || !/^[A-Za-z0-9.][A-Za-z0-9._-]*$/.test(host)
    || !unit || !/^awai-[A-Za-z0-9-]+\.service$/.test(unit)
    || !workspace || !/^\/[A-Za-z0-9._/-]+$/.test(workspace) || !/^nbd[0-9]+$/.test(device ?? '')
    || !/^\d{4,5}$/.test(portValue) || Number(portValue) > 65535) {
  throw new Error('Usage: server.mts SSH_HOST UNIT /BUILD/VOLUME nbdN [PORT]');
}

const metricNames = ['cpuBasisPoints', 'ramUsedMiB', 'ramTotalMiB', 'diskUsedMiB', 'diskTotalMiB',
  'readKiBps', 'writeKiBps', 'done', 'total'] as const;
const pulseIds = ['live', '21mbp', 'comet', '7735hs'];
const fields = { sampledAt: 'timestamp', state: 'string', step: 'string',
  ...Object.fromEntries(metricNames.map((name) => [name, 'integer'])) };
const fieldProperties = Object.fromEntries(Object.entries(fields).map(([name, type]) => [name, { dataType: { type } }]));
const parameters: Record<string, ActionParameterModel> = {
  pulse: { dataType: { type: 'object', objectTypeApiName: 'AndroidBuildPulse', objectApiName: 'AndroidBuildPulse' }, required: true },
  ...Object.fromEntries(Object.entries(fieldProperties).map(([name, property]) => [name, { ...property, required: true }])),
};
const eventFields = ['eventId', 'attempt', 'stageId', 'state', 'recordedAt', 'detail'] as const;
const eventProperties = Object.fromEntries(eventFields.map((name) =>
  [name, { dataType: { type: name === 'recordedAt' ? 'timestamp' : 'string' } }]));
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
    AndroidBuildRunEvent: {
      apiName: 'AndroidBuildRunEvent', displayName: 'Build run event', pluralDisplayName: 'Build run events',
      primaryKey: 'eventId', titleProperty: 'detail', status: 'ACTIVE', visibility: 'NORMAL',
      properties: eventProperties,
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
    'record-build-run-event': {
      apiName: 'record-build-run-event', displayName: 'Record build run event', parameterOrdering: [...eventFields],
      parameters: Object.fromEntries(eventFields.map((name) => [name, { ...eventProperties[name], required: true }])),
      criteria: [],
      rules: [{ type: 'addObject', objectType: 'AndroidBuildRunEvent',
        propertyValues: Object.fromEntries(eventFields.map((name) => [name, { type: 'parameterId', parameterId: name }])) }],
    },
  },
};

// Historical firmware readbacks belong to this monitor's local catalog.
const source = {
  sourceId: 'awai-generic-efi-handoff',
  label: 'AWAI-3612 x64 EFI 実装と製品要件',
  url: 'https://github.com/network-awai/awai-os/blob/cf763e3261bf5f5d7b96806129c5b71ea29cd725/android/desktop/mainline-generic/efi/README.md',
  revision: 'cf763e3261bf5f5d7b96806129c5b71ea29cd725',
  publisher: 'Awai Network',
  reviewedOn: '2026-12-03',
};
const firmwareReadbacks = [
  ['firmware-trust', 'blocked', 'UEFI 証明書と署名経路の承認、Secure Boot と db/dbx の実機読戻し待ち。既存の AVB Keychain 鍵と OTA 鍵はそれぞれ別の役割。'],
  ['firmware-tpm', 'blocked', '署名済み 1796262941 のルート vbmeta は location 0 / rollback index 1。TPM NV handle とは別の番号。対応する NV の Name・属性・権限と実機での進行条件は未確認。'],
  ['firmware-persist', 'blocked', '同一ディスクと persist UUID を照合するコードあり。原子的な永続書込みと、旧 EFI・Android・Recovery からの直接書込みを防ぐ製品バックエンドは未実装。'],
  ['firmware-link', 'blocked', 'PR #614 でホストの参照バックエンド拒否と bootconfig のテストを通過。製品用の完全リンクと、実バックエンド付きの署名済み EFI は未確認。'],
  ['firmware-hil', 'pending', '正規 EFI・TPM の登録と同一 NVMe の確認待ち。7735HS の冷間起動、拒否、復旧と電源断後の実測は未取得。'],
] as const;

const historicalFirmwareConfiguration = {
  configurationId: '7735hs-product-efi',
  label: '7735HS 製品 x64 EFI',
  runner: 'PC-7735HS-01 / UEFI x64',
  storage: '同一 NVMe の GPT と persist、TPM 2.0 NV',
  custody: 'UEFI の署名・信頼は AVB と OTA の製品鍵から独立',
  qualification: 'pending-device-evidence',
};
const historicalFirmwareAttempts = firmwareReadbacks.map(([stageId, status, outcome]) => ({
    releaseId: '7735hs-1796262941', attemptId: `${stageId}-qualification-readback`,
    stageId, status, outcome, scope: 'product', workload: 'release-qualification-readback',
    sourceId: source.sourceId, configurationId: historicalFirmwareConfiguration.configurationId,
    inputIdentity: stageId === 'firmware-tpm' ? 'sha256:bbff8d909692c8f9b0d7831499cb9c2e9652dea3c9ac5c18dfa86df921744366' : source.revision,
    recordedAt: '2026-12-03T06:37:48Z',
  }));

const scratch = new URL('../../../.agent-output/', import.meta.url).pathname;
await fs.mkdir(scratch, { recursive: true });
const session = await fs.mkdtemp(join(scratch, 'live-build-'));
const ontology = await startAndroidCatalog(join(session, 'store'), model, {
  ...shipmentRows,
  AndroidSource: [...shipmentRows.AndroidSource, source],
  AndroidReleaseConfiguration: [...shipmentRows.AndroidReleaseConfiguration, historicalFirmwareConfiguration],
  AndroidReleaseAttempt: [...shipmentRows.AndroidReleaseAttempt, ...historicalFirmwareAttempts],
  AndroidBuildRunEvent: [],
  AndroidBuildPulse: pulseIds.map((pulseId) => ({ pulseId, state: 'waiting', sampledAt: new Date().toISOString(), step: '計測待ち',
    ...Object.fromEntries(metricNames.map((name) => [name, 0])) })),
});
const metadataUrl = new URL(`/api/v2/ontologies/${model.rid}/fullMetadata`, ontology.url);
const metadataResponse = await fetch(metadataUrl, { headers: { authorization: `Bearer ${ontology.token}` } });
if (!metadataResponse.ok) throw new Error('OSDK metadata unavailable');
const sdk = join(session, 'sdk');
await generateClientSdkVersionTwoPointZero({ ...await metadataResponse.json(), actionTypesFullMetadata: {} },
  model.id, fs, sdk, 'module');
const bundle = join(session, 'sdk.mjs');
await build({ entryPoints: [join(sdk, 'index.ts')], outfile: bundle, bundle: true, format: 'esm', platform: 'node' });
const { AndroidBuildPulse, AndroidBuildRunEvent, AndroidReleaseAttempt, AndroidReleaseStage, AndroidSource } = await import(pathToFileURL(bundle).href);
const client = createClient(ontology.url, model.rid, async () => ontology.token);
const stages = (await client(AndroidReleaseStage).fetchPage({ $pageSize: 30 })).data;
const stageIds = new Set(stages.map((stage: { stageId: string }) => stage.stageId));
const knownEvents = new Set<string>();
const releaseHistory = (await client(AndroidReleaseAttempt).fetchPage({ $pageSize: 100 })).data
  .filter((row: { scope: string; stageId: string }) => row.scope === 'product' || row.stageId.startsWith('firmware-'));
const firmwareSourceIds = new Set<string>(releaseHistory
  .filter((row: { stageId: string }) => row.stageId.startsWith('firmware-'))
  .map((row: { sourceId: string }) => row.sourceId));
const firmwareSources = Object.fromEntries(await Promise.all([...firmwareSourceIds].map(async (sourceId) => {
  const { label, url } = await client(AndroidSource).fetchOne(sourceId);
  return [sourceId, { label, url }];
})));
const probe = await fs.readFile(new URL('./probe.py', import.meta.url), 'utf8');
const html = await fs.readFile(new URL('./index.html', import.meta.url));
const css = await fs.readFile(new URL('./ui.css', import.meta.url));
const script = await fs.readFile(new URL('./ui.js', import.meta.url));

let previous: any;
let ninjaInvocation = '';
let reachable = false;
const history: Record<string, unknown>[] = [];
const eventLog = process.env.AWAI_MONITOR_EVENTS;
const previousEventLog = process.env.AWAI_MONITOR_PREVIOUS_EVENTS;
async function readEventLog(path: string | undefined) {
  return path ? (await fs.readFile(path, 'utf8')).split('\n').filter(Boolean)
    .map((line) => JSON.parse(line)) : [];
}
const previousEvents = await readEventLog(previousEventLog);
async function recordEvents(remote: unknown[]) {
  const local = await readEventLog(eventLog);
  for (const entry of [...remote, ...local, ...previousEvents]) {
    if (!entry || !eventFields.every((key) => typeof entry[key] === 'string' && entry[key].length)
        || !stageIds.has(entry.stageId) || !Number.isFinite(Date.parse(entry.recordedAt))
        || knownEvents.has(entry.eventId)) continue;
    const event = Object.fromEntries(eventFields.map((name) => [name, entry[name]]));
    await client({ apiName: 'record-build-run-event', type: 'action' } as never).applyAction(event as never);
    knownEvents.add(entry.eventId);
  }
}
function boundedRate(value: number) {
  return Number.isFinite(value) && value >= 0 ? Math.min(2_147_483_647, Math.round(value)) : -1;
}
async function sample() {
  let remoteEvents: unknown[] = [];
  try {
    const command = execFile('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=4', host,
      'python3', '-', unit, workspace, device, ninjaInvocation || '-'], { timeout: 7000, maxBuffer: 64 * 1024 });
    const result = new Promise<string>((resolve, reject) => {
      let stdout = '';
      command.stdout!.on('data', (chunk) => { stdout += chunk; });
      command.once('error', reject);
      command.once('close', (code) => code === 0 ? resolve(stdout) : reject(new Error(`probe exit ${code}`)));
    });
    command.stdin!.on('error', () => {});
    command.stdin!.end(probe);
    const row = JSON.parse(await result);
    ninjaInvocation = /^[a-f0-9]{32}$/.test(row.ninjaInvocation) ? row.ninjaInvocation : '';
    remoteEvents = row.events ?? [];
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
    try {
      await recordEvents(remoteEvents);
    } catch (error) {
      console.error('Build run event unavailable:', (error as Error).message);
    }
    setTimeout(sample, 5000);
  }
}
void sample();
async function sampleOtherHosts() {
  try {
    await Promise.all((await sampleHosts()).map((row) =>
      client({ apiName: 'record-build-pulse', type: 'action' } as never).applyAction(row as never)));
  } catch (error) {
    console.error('Host pulse unavailable:', (error as Error).message);
  } finally {
    setTimeout(sampleOtherHosts, 5000);
  }
}
void sampleOtherHosts();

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
        const [pulses, runs] = await Promise.all([client(AndroidBuildPulse).fetchPage({ $pageSize: 10 }),
          client(AndroidBuildRunEvent).fetchPage({ $pageSize: 100 })]);
        const measured = pulses.data.find((row: { pulseId: string }) => row.pulseId === 'live');
        const hosts = pulses.data.filter((row: { pulseId: string }) => row.pulseId !== 'live');
        const pulse = history.length ? measured : { ...measured, ...Object.fromEntries(metricNames.map((name) => [name, -1])) };
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          .end(JSON.stringify({ pulse, reachable, hosts, stages, history, releaseHistory, firmwareSources,
            events: runs.data, unit, host }));
      } catch {
        response.writeHead(503).end();
      }
      break;
    }
    default: response.writeHead(404).end();
  }
});
server.listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}/`));
