// Sample customer app (Java 21 on Amazon Corretto, AWS Lambda).
//
// Calls an OpenAI-compatible AI provider (Hive) with the JDK's own HTTP
// client, no libraries. Reads its address from OPENAI_BASE_URL, so the
// Connect wizard can point it at our proxy without any code change.

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Map;

public class GiftShop {
    private static final HttpClient HTTP = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();

    /** Lambda handler: GiftShop::handleRequest. The Context argument is optional. */
    public String handleRequest(Map<String, Object> event) throws Exception {
        String base = System.getenv().getOrDefault("OPENAI_BASE_URL", "https://api-cdn.thehive.ai/api/v3");
        if (base.endsWith("/")) base = base.substring(0, base.length() - 1);
        String model = System.getenv().getOrDefault("MODEL", "deepseek-ai/deepseek-v4.1-flash-1017");
        String question = event != null && event.get("question") != null
                ? event.get("question").toString()
                : "Write a two-line festive greeting for a customer.";
        String body = "{\"model\":" + json(model) + ",\"max_tokens\":200,\"messages\":[{\"role\":\"user\",\"content\":"
                + json(question) + "}]}";
        HttpRequest req = HttpRequest.newBuilder(URI.create(base + "/chat/completions"))
                // At a budget limit the proxy holds a call for up to 5 minutes; wait longer than that.
                .timeout(Duration.ofSeconds(330))
                .header("Authorization", "Bearer " + System.getenv("HIVE_API_KEY"))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body))
                .build();
        HttpResponse<String> resp = HTTP.send(req, HttpResponse.BodyHandlers.ofString());
        if (resp.statusCode() >= 400) {
            throw new RuntimeException("AI provider returned " + resp.statusCode() + ": " + resp.body());
        }
        return resp.body();
    }

    /** Minimal JSON string quoting (quotes, backslashes, control characters). */
    static String json(String s) {
        StringBuilder b = new StringBuilder("\"");
        for (char c : s.toCharArray()) {
            switch (c) {
                case '"' -> b.append("\\\"");
                case '\\' -> b.append("\\\\");
                case '\n' -> b.append("\\n");
                case '\r' -> b.append("\\r");
                case '\t' -> b.append("\\t");
                default -> {
                    if (c < 0x20) b.append(String.format("\\u%04x", (int) c));
                    else b.append(c);
                }
            }
        }
        return b.append('"').toString();
    }
}
