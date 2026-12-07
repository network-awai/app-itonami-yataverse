import sys

from kotoba_device_app import DeviceAppClient, DeviceId, Refusal, ScopeId, SnapshotBasis

bridge, device, scope, root, snapshot, source = sys.argv[1:]
result = DeviceAppClient(bridge).installed_apps(DeviceId(device), ScopeId(scope), SnapshotBasis(root, snapshot, source))
if isinstance(result, Refusal):
    print("error", result.error, sep="\t")
else:
    for app in result.apps:
        p = app.provenance
        print(app.appId, app.releaseCid, app.installationId, p.sourceBlockCid, p.path, p.issuer,
              p.device, p.scope, p.dataRootCid, sep="\t")
