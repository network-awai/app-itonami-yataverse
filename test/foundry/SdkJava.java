import java.nio.file.Path;
import org.kotoba.deviceapp.v01.DeviceAppClient;
import org.kotoba.deviceapp.v01.DeviceAppClient.*;

final class SdkJava {
    public static void main(String[] args) throws Exception {
        var client = new DeviceAppClient(Path.of(args[0]));
        var result = client.installedApps(new DeviceId(args[1]), new ScopeId(args[2]),
                new SnapshotBasis(args[3], args[4], args[5]));
        if (result instanceof Refusal refusal) {
            System.out.println("error\t" + refusal.error().wireName());
        } else if (result instanceof Success success) {
            for (var app : success.apps()) {
                var p = app.provenance();
                System.out.println(String.join("\t", app.appId(), app.releaseCid(), app.installationId(),
                        p.sourceBlockCid(), p.path(), p.issuer(), p.device(), p.scope(), p.dataRootCid()));
            }
        }
    }
}
