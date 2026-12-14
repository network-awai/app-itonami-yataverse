import assert from 'node:assert/strict';
import type { StandaloneSdkPackage } from '../../src/osdk/sdk-packages.mts';

export const sdkRoot = '/third-party-application-service/api/sdks/';
export const sdkRid = 'ri.third-party-application-service.main.sdk-package.example';
export const repositoryRid = 'ri.artifacts.main.repository.sample';
const packageName = 'my-example';
const version = '2.3.4-rc.1+build';
export const packagePath = sdkRoot + 'packages/' + sdkRid;
export const versionPath = sdkRoot + repositoryRid + '/' + packageName + '/' + version;

export function publication(ontologyRid: string, objectRid: string): StandaloneSdkPackage {
  const release = {
    ontologyRid, objectTypes: [objectRid], interfaceTypes: ['ri.ontology.main.interface.example'],
    npmPackageName: '@sample/tools', npmGeneratorVersion: '2.96.0', generatedAt: '2026-01-01T00:00:00Z',
  };
  return { rid: sdkRid, repositoryRid, packageName, versions: [
    { ...release, version: '2.3.3', objectTypes: [] },
    { ...release, version, sdkPackages: { 'ri.example.package.other': '1.0.0' } },
  ] };
}

export async function checkPublication(call: (path: string, method?: string) => Promise<Response>,
  ontologyRid: string, objectRid: string) {
  const response = await call(packagePath);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control')!, /no-store/);
  const pkg = await response.json();
  assert.deepEqual(pkg, { rid: sdkRid, repositoryRid, packageName });
  const resolved = await call(sdkRoot + pkg.repositoryRid + '/' + pkg.packageName + '/' + version);
  assert.equal(resolved.status, 200);
  assert.match(resolved.headers.get('cache-control')!, /no-store/);
  assert.deepEqual(await resolved.json(), {
    sdkPackageRid: sdkRid, repositoryRid, packageName, version,
    inputs: { dataScope: { type: 'ontologyV2', ontologyV2: {
      ontologyRid, objectTypes: [objectRid], interfaceTypes: ['ri.ontology.main.interface.example'],
      linkTypes: [], actionTypes: [], functions: [], sdkPackages: { 'ri.example.package.other': '1.0.0' },
    } } },
    npm: { npmPackageName: '@sample/tools', npmGeneratorVersion: '2.96.0', enableBetaFeatures: false,
      status: { type: 'success', success: { timestamp: '2026-01-01T00:00:00Z' } } },
  });
  const older = await (await call(versionPath.replace(version, '2.3.3'))).json();
  assert.deepEqual(older.inputs.dataScope.ontologyV2.objectTypes, []);
  assert.equal(older.version, '2.3.3');
  for (const path of [versionPath.replace(version, '2.3.4'), versionPath.replace(packageName, 'another')]) {
    const missing = await call(path);
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).errorName, 'SdkNotFound');
  }
  for (const path of [packagePath, versionPath]) {
    assert.equal((await call(path, 'POST')).status, 405);
    assert.equal((await call(path + '?version=2.3.3')).status, 400);
  }
}
