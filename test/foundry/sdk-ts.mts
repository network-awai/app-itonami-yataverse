import { DeviceAppClient, DeviceId, ScopeId, SnapshotBasis } from './generated/typescript/index.ts';

const [bridge, device, scope, root, snapshot, source] = process.argv.slice(2);
const result = new DeviceAppClient(bridge)
  .installedApps(new DeviceId(device), new ScopeId(scope), new SnapshotBasis(root, snapshot, source));
if (result.kind === 'error') {
  console.log('error\t' + result.error);
} else {
  for (const { appId, releaseCid, installationId, provenance: p } of result.apps) {
    console.log([appId, releaseCid, installationId, p.sourceBlockCid, p.path, p.issuer,
      p.device, p.scope, p.dataRootCid].join('\t'));
  }
}
