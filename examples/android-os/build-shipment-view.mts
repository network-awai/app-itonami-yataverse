import * as fs from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { generateClientSdkVersionTwoPointZero } from '@osdk/generator';
import { model, startAndroidCatalog } from './build.mts';
import { shipmentObservedOn } from './shipment.mts';

const out = resolve(process.argv[2] ?? '.agent-output/android-shipment');
await fs.mkdir(out, { recursive: true });
const workspace = await fs.mkdtemp(join(out, 'build-'));
const server = await startAndroidCatalog(join(workspace, 'store'));
try {
  const origin = new URL(`/api/v2/ontologies/${model.rid}/`, server.url);
  const headers = { authorization: 'Bearer ' + server.token, 'content-type': 'application/json' };
  async function request(route: string, body?: Record<string, unknown>) {
    const res = await fetch(new URL(route, origin), { headers, ...(body && {
      method: 'POST', body: JSON.stringify(body),
    }) });
    if (!res.ok) throw new Error(`${route} returned ${res.status}`);
    return res.json();
  }

  async function readPage(objectType: string, where?: Record<string, unknown>) {
    const base = { type: 'base', objectType };
    const objectSet = where ? { type: 'filter', objectSet: base, where } : base;
    const page = await request('objectSets/loadObjects', { objectSet, pageSize: 100 });
    if (page.nextPageToken) throw new Error(`Snapshot for ${objectType} exceeds one page`);
    return page;
  }

  const metadata = await request('fullMetadata');
  const checkpoints = await readPage('AndroidShipmentCheckpoint');
  const sourceIds = [...new Set<string>(checkpoints.data.map((row: { sourceId: string }) => row.sourceId))];
  if (!sourceIds.length) throw new Error('Missing shipment sources');
  const sources = await readPage('AndroidSource', { type: 'or', value: sourceIds.map(sourceId => ({
    type: 'eq', field: 'sourceId', value: sourceId,
  })) });
  if (sources.data.length !== sourceIds.length) throw new Error('Incomplete shipment evidence');

  const sdk = join(workspace, 'sdk');
  const archive = join(workspace, 'archive.json');
  await generateClientSdkVersionTwoPointZero({ ...metadata, actionTypesFullMetadata: {} }, model.id, fs, sdk, 'module');
  await fs.writeFile(archive, JSON.stringify({
    ontology: metadata.ontology, objectTypes: metadata.objectTypes, revision: shipmentObservedOn,
    objects: { AndroidShipmentCheckpoint: checkpoints, AndroidSource: sources },
  }));
  const { outputFiles } = await build({
    entryPoints: [join(import.meta.dirname, 'shipment-dashboard.tsx')],
    alias: { '@yataverse/android-shipment-sdk': join(sdk, 'index.ts'), '@yataverse/snapshot-data': archive },
    bundle: true, platform: 'browser', format: 'iife', target: ['es2022'],
    jsx: 'automatic', minify: true, legalComments: 'inline',
    define: { 'process.env.NODE_ENV': '"production"' }, write: false,
  });
  const css = await fs.readFile(join(import.meta.dirname, '../yataverse-architecture/dashboard.css'), 'utf8');
  const script = outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const html = `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'">
<title>7735HS の出荷状況</title><style>${css}</style></head>
<body><div id="app"></div><noscript>この閲覧画面には JavaScript が必要です。</noscript><script>${script}</script></body></html>`;
  const file = join(out, 'index.html');
  await fs.writeFile(file, html);
  console.log(JSON.stringify({ file, checkpoints: checkpoints.data.length, sources: sources.data.length, basisCid: server.snapshot.basisCid }));
} finally {
  await server.close();
}
