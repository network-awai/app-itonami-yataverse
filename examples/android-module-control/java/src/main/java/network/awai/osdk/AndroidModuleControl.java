package network.awai.osdk;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import org.json.JSONObject;

/** Java client for the local Foundry Ontology API v2 compatibility endpoint. */
public final class AndroidModuleControl {
    private static final String PATH = "/api/v2/ontologies/android-module-control";
    private final HttpClient http = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1)
            .connectTimeout(Duration.ofSeconds(5)).build();
    private final URI origin;
    private final String token;

    public record Policy(String module, String name, String target, String adoption, String scope,
                         String developmentUpdate, String productionUpdate, String evidence) {}
    public record Product(String id, String name, String role, String autonomy,
                          String androidIdentity, String identityStatus) {}
    public record ValidationResult(boolean valid, String requestId) {}

    public AndroidModuleControl(URI origin, String token) {
        if (!"http".equals(origin.getScheme()) || !"127.0.0.1".equals(origin.getHost()) || origin.getPort() < 1
                || origin.getRawUserInfo() != null || origin.getRawQuery() != null || origin.getRawFragment() != null
                || !(origin.getPath().isEmpty() || "/".equals(origin.getPath())))
            throw new IllegalArgumentException("Expected the local module-control origin");
        if (token == null || token.length() < 32) throw new IllegalArgumentException("Missing module-control token");
        this.origin = origin;
        this.token = token;
    }

    public Policy read(String id) throws Exception {
        JSONObject row = exchange("/objects/AndroidModulePolicy/" + requireId(id), null);
        return new Policy(row.getString("moduleId"), row.getString("name"),
                row.getString("moduleTarget"),
                row.getString("adoption"), row.getString("validationScope"),
                row.getString("developmentUpdate"), row.getString("productionUpdate"), row.getString("evidence"));
    }

    public Product readProduct(String id) throws Exception {
        JSONObject row = exchange("/objects/AwaiProduct/" + requireId(id), null);
        return new Product(row.getString("productId"), row.getString("name"), row.getString("role"),
                row.getString("autonomy"), row.getString("androidIdentity"), row.getString("identityStatus"));
    }

    public ValidationResult request(String module, String id, boolean validateOnly) throws Exception {
        JSONObject params = new JSONObject().put("requestId", requireId(id)).put("module", requireId(module));
        JSONObject options = new JSONObject().put("returnEdits", "ALL");
        if (validateOnly) options.put("mode", "VALIDATE_ONLY");
        JSONObject response = exchange("/actions/request-module-validation/apply",
                new JSONObject().put("parameters", params).put("options", options));
        boolean valid = "VALID".equals(response.getJSONObject("validation").getString("result"));
        if (valid && !validateOnly) {
            JSONObject recorded = exchange("/objects/AndroidModuleValidationRequest/" + id, null);
            if (!module.equals(recorded.getString("moduleId")) || !"isolated".equals(recorded.getString("scope")))
                throw new IOException("Unexpected validation request readback");
        }
        return new ValidationResult(valid, id);
    }

    private static String requireId(String value) {
        if (!value.matches("[a-z0-9][a-z0-9-]{0,79}")) throw new IllegalArgumentException("Invalid ontology identifier");
        return value;
    }

    private JSONObject exchange(String route, JSONObject body) throws Exception {
        var request = HttpRequest.newBuilder(origin.resolve(PATH + route)).timeout(Duration.ofSeconds(8))
                .header("Authorization", "Bearer " + token);
        if (body == null) request.GET();
        else request.header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofString(body.toString()));
        var response = http.send(request.build(), HttpResponse.BodyHandlers.ofString());
        if (response.statusCode() != 200) throw new IOException("Ontology API status " + response.statusCode());
        return new JSONObject(response.body());
    }

    public static void main(String[] args) throws Exception {
        var client = new AndroidModuleControl(URI.create(args[0]), System.getenv("ANDROID_MODULE_TOKEN"));
        switch (args[1]) {
            case "inspect" -> System.out.println(client.read(args[2]));
            case "product" -> System.out.println(client.readProduct(args[2]));
            case "validate" -> System.out.println(client.request(args[2], args[3], true));
            case "request" -> System.out.println(client.request(args[2], args[3], false));
            default -> throw new IllegalArgumentException("Expected inspect, product, validate, or request");
        }
    }
}
