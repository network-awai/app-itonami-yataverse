import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, writeFile, readFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { startGateway } from './loopback.mts';
import { model } from '../../src/device-app-ontology.mts';
import manifest from '../../src/fixtures/device-app-v0.1/manifest-v0.1.json' with { type: 'json' };

const exec = promisify(execFile);
const head = '5c3ee11049704d218a706d9c0aaacfac823b6b1e';
const files = {
  'ontology/device-app-v0.1.mts': 'e41cbe6208f495ad1c757d0182df45fa59216413f608270395ae3ec68cc513fe',
  'ontology/device-app-v0.1.json': '0d518bef6bc7da31f1855157b0afee6e1f2b645f04276d5fe0ddb0b4f00b1e76',
  'typescript/index.ts': '180fe919c05a28dde3eb1cd51789ab41b485f1b53c1c8972065f9199f5716b73',
  'python/kotoba_device_app/__init__.py': '3dd38b16c6eadbde736405ea06737d9d702bd63d31adbeac59b324482e9bddd4',
  'java/org/kotoba/deviceapp/v01/DeviceAppClient.java': 'f245f2435b8de93f9142675245abc0a22b6dd635eedc30e6f110809fedf297ff',
};
const [output, makerWorkspace] = process.argv.slice(2);
assert.ok(output && makerWorkspace, 'Usage: node test/foundry/run-sdk.mts OUTPUT_DIR MAKER_WORKSPACE');
const work = resolve(output);
const generated = join(work, 'generated');
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const fixtureDir = fileURLToPath(new URL('../../src/fixtures/device-app-v0.1/', import.meta.url));
assert.equal(sha(await readFile(join(fixtureDir, 'manifest-v0.1.json'))), model.fixtureSha256);
assert.equal(sha(await readFile(join(fixtureDir, 'model.json'))), files['ontology/device-app-v0.1.json']);

for (const [file, expected] of Object.entries(files)) {
  const path = join(generated, file);
  const { stdout } = await exec('gh', ['api', '-H', 'Accept: application/vnd.github.raw+json',
    `repos/kotoba-lang/kotoba/contents/examples/device-app-ontology/sdk/generated/${file}?ref=${head}`]);
  assert.equal(sha(stdout), expected, file);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, stdout);
}
for (const file of ['wire-bridge.mjs', 'sdk-ts.mts', 'sdk-python.py', 'SdkJava.java']) {
  await copyFile(new URL(file, import.meta.url), join(work, file));
}

const snapshotFileHashes = {
  'initial.json': 'abf2b4b012fc9424f99132399b760fab4ef18a9c9d5f4bc7f943dbdb8b168309',
  'updated.json': '24a26f012dd49c03989cdc6cddeccfed0a003dd4720afeef10606c8d0aa24a8d',
};
for (const [name, expected] of Object.entries(snapshotFileHashes)) {
  assert.equal(sha(await readFile(join(fixtureDir, name))), expected, name);
}
const makerDefinition = resolve(makerWorkspace, 'device-app-v0.1.mts');
await copyFile(join(generated, 'ontology', basename(makerDefinition)), makerDefinition);
const exactDefinition = await import(pathToFileURL(makerDefinition));
assert.deepEqual(exactDefinition.model, model, 'Gateway model must match the exact pinned definition');
assert.ok(exactDefinition.buildDeviceAppOntology(), 'Maker validation must succeed');
console.log(`Pinned Maker definition verified (SHA-256 ${files['ontology/device-app-v0.1.mts']})`);

const bridge = join(work, 'gateway-wire');
const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'";
await writeFile(bridge, `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(join(work, 'wire-bridge.mjs'))} "$@"\n`,
  { mode: 0o755 });
const classes = join(work, 'classes');
await mkdir(classes, { recursive: true });
await exec('javac', ['-d', classes, join(generated, 'java/org/kotoba/deviceapp/v01/DeviceAppClient.java'), join(work, 'SdkJava.java')]);
const languages = [
  ['TypeScript', process.execPath, ['--experimental-transform-types', join(work, 'sdk-ts.mts')], process.env],
  ['Python', 'python3', ['-B', join(work, 'sdk-python.py')], { ...process.env, PYTHONPATH: join(generated, 'python') }],
  ['Java', 'java', ['-cp', classes, 'SdkJava'], process.env],
];

function expectedOutput(expected) {
  if (expected.error) return `error\t${expected.error}\n`;
  return expected.ok.map(({ appId, releaseCid, installationId, provenance: p }) =>
    [appId, releaseCid, installationId, p.sourceBlockCid, p.path, p.issuer, p.device, p.scope, p.dataRootCid]
      .join('\t') + '\n').join('');
}

const gateway = await startGateway();
try {
  const snapshots = Object.entries(manifest.snapshots).map(([name, entry]) => ({
    apiName: `device-app-v0.1-${name}`,
    path: join(fixtureDir, entry.snapshot),
    dataRootCid: entry.dataRootCid,
    sourceBlockCid: entry.sourceBlockCid,
  }));
  await writeFile(join(work, 'gateway.json'), JSON.stringify({ origin: gateway.origin, snapshots }));
  let failures = 0;
  for (const [language, command, args, env] of languages) {
    let passed = 0;
    for (const item of manifest.cases) {
      const basis = manifest.snapshots[item.basisFrom ?? item.snapshot];
      const actualSource = manifest.snapshots[item.sourceFrom ?? item.snapshot];
      const snapshot = manifest.snapshots[item.snapshot].snapshot;
      try {
        const { stdout } = await exec(command, [...args, bridge, item.device, item.scope, basis.dataRootCid,
          join(fixtureDir, snapshot), actualSource.sourceBlockCid], { env, timeout: 25000 });
        assert.equal(stdout, expectedOutput(item.expected), item.id);
        passed++;
      } catch (error) {
        console.error(`${language} ${item.id} FAIL\n${error.stderr ?? error.stack}`);
        failures++;
      }
    }
    console.log(`${language} synthetic v0.1 wire cases: ${passed}/${manifest.cases.length}`);
  }
  const get = async (path) => {
    const response = await fetch(gateway.origin + path);
    assert.equal(response.status, 200, path);
    return response.json();
  };
  for (const { apiName, path } of snapshots) {
    const base = `/api/v2/ontologies/${apiName}`;
    const fixture = JSON.parse(await readFile(path));
    const types = (await get(base + '/objectTypes')).data;
    const expectedKeys = {
      device: Object.keys(fixture.devices),
      app: Object.keys(fixture.apps),
      appRelease: Object.keys(fixture.appReleases),
      installation: fixture.inventories.flatMap(({ installations }) => installations.map(({ id }) => id)),
    };
    assert.equal(types.length, exactDefinition.model.objectTypes.length);
    const objectsByType = new Map();
    for (const expected of exactDefinition.model.objectTypes) {
      const type = types.find((item) => item.apiName === expected.apiName);
      assert.equal(type.primaryKey, expected.primaryKey);
      assert.deepEqual(Object.fromEntries(Object.entries(type.properties).map(([name, prop]) => [name, prop.dataType.type])),
        expected.properties);
      const objects = (await get(base + '/objects/' + expected.apiName)).data;
      assert.deepEqual(objects.map((object) => object.__primaryKey).sort(), expectedKeys[expected.apiName].sort());
      objectsByType.set(expected.apiName, objects);
    }
    for (const link of exactDefinition.model.links) {
      const forward = link.multiplicity === 'one-to-many';
      const one = forward ? link.source : link.target;
      const many = forward ? link.target : link.source;
      const toMany = forward ? link.apiName : link.reverseApiName;
      const toOne = forward ? link.reverseApiName : link.apiName;
      for (const parent of objectsByType.get(one)) {
        const key = encodeURIComponent(parent.__primaryKey);
        const children = (await get(`${base}/objects/${one}/${key}/links/${toMany}`)).data;
        const expectedChildren = objectsByType.get(many)
          .filter((item) => item[link.foreignKey] === parent.__primaryKey);
        assert.deepEqual(children, expectedChildren, toMany);
      }
      for (const child of objectsByType.get(many)) {
        const key = encodeURIComponent(child.__primaryKey);
        const parents = (await get(`${base}/objects/${many}/${key}/links/${toOne}`)).data;
        assert.deepEqual(parents, objectsByType.get(one)
          .filter((item) => item.__primaryKey === child[link.foreignKey]), toOne);
      }
    }
  }
  console.log('Pinned .mts model × live gateway: 4 types, properties, object keys and 6 link directions on both snapshots PASS');
  process.exitCode = Number(failures > 0);
} finally {
  await gateway.close();
}
