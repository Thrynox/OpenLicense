package org.openlicense;

import java.io.File;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.KeyFactory;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;
import java.util.TreeMap;
import java.util.UUID;
import java.util.logging.Logger;

/**
 * OpenLicense — drop-in license validation for Bukkit/Spigot/Paper plugins.
 *
 * Single-class client: no shading, no external dependencies. Uses only the
 * JDK's built-in HTTP client and crypto APIs (Java 11+).
 *
 * Setup:
 *   1. Set your API host below (API_BASE).
 *   2. Call OpenLicense.validateKey(this, "yourPluginId") in onEnable().
 *
 * On first run a file "openlicense.txt" is created in your plugin's data
 * folder. The server admin gives each customer a license key to paste in.
 *
 * Security model (mirrors a hosted licensing panel):
 *   - Each request sends a random nonce (UUID) -> anti-replay.
 *   - The response is RSA-signed by the server; this client fetches the
 *     server's public key and verifies the signature -> anti-tamper.
 *   - Only status == "valid" (with a matching nonce and valid signature)
 *     is accepted.
 */
public final class OpenLicense {

    /** Point this at your hosted backend. */
    private static final String API_BASE = "http://localhost:8000";

    private static final HttpClient HTTP = HttpClient.newBuilder().build();
    private static PublicKey cachedPublicKey = null;

    private OpenLicense() {}

    /**
     * Validate the license found in the plugin's openlicense.txt.
     *
     * @param plugin   your JavaPlugin instance
     * @param pluginId the plugin ID from your dashboard
     * @return true if the license is valid, false otherwise
     */
    public static boolean validateKey(Object plugin, String pluginId) {
        Logger log = Logger.getLogger("OpenLicense");
        try {
            File dataFolder = (File) plugin.getClass().getMethod("getDataFolder").invoke(plugin);
            String key = readOrCreateKeyFile(dataFolder);
            if (key == null || key.isEmpty()) {
                log.warning("[OpenLicense] No license key set in openlicense.txt — plugin will not enable.");
                return false;
            }

            String nonce = UUID.randomUUID().toString();
            String sessionId = getOrCreateSessionId(dataFolder);

            String url = API_BASE + "/validate/" + enc(pluginId) + "/" + enc(key)
                    + "?nonce=" + enc(nonce) + "&sessionId=" + enc(sessionId);

            HttpRequest req = HttpRequest.newBuilder(URI.create(url)).GET().build();
            HttpResponse<String> res = HTTP.send(req, HttpResponse.BodyHandlers.ofString());
            String body = res.body();

            String status    = jsonString(body, "status");
            String resNonce  = jsonString(body, "nonce");
            String signature = jsonString(body, "signature");
            String resKey    = jsonString(body, "key");
            String resPlugin = jsonString(body, "pluginId");
            String message   = jsonString(body, "message");

            // 1) nonce must match exactly (anti-replay)
            if (!nonce.equals(resNonce)) {
                log.warning("[OpenLicense] Nonce mismatch — rejecting response.");
                return false;
            }

            // 2) verify RSA signature over the canonical payload (anti-tamper)
            if (!verifySignature(resPlugin, message, resKey, status, resNonce, signature)) {
                log.warning("[OpenLicense] Signature verification failed — rejecting response.");
                return false;
            }

            if ("valid".equals(status)) {
                log.info("[OpenLicense] License validated successfully.");
                return true;
            }

            log.warning("[OpenLicense] License rejected: " + status
                    + (message != null ? " (" + message + ")" : ""));
            return false;

        } catch (Exception e) {
            log.severe("[OpenLicense] Validation error: " + e.getMessage());
            return false;
        }
    }

    // ------------------------------------------------------------------ //
    //  Signature verification
    // ------------------------------------------------------------------ //
    private static boolean verifySignature(String pluginId, String message, String key,
                                           String status, String nonce, String signatureB64) throws Exception {
        if (signatureB64 == null) return false;
        PublicKey pub = getPublicKey();

        // Rebuild the exact payload the server signed: keys sorted, compact JSON.
        TreeMap<String, String> payload = new TreeMap<>();
        payload.put("pluginId", pluginId);
        payload.put("message", message);
        payload.put("key", key);
        payload.put("status", status);
        payload.put("nonce", nonce);
        String canonical = canonicalJson(payload);

        Signature verifier = Signature.getInstance("SHA256withRSA");
        verifier.initVerify(pub);
        verifier.update(canonical.getBytes(StandardCharsets.UTF_8));
        return verifier.verify(Base64.getDecoder().decode(signatureB64));
    }

    private static PublicKey getPublicKey() throws Exception {
        if (cachedPublicKey != null) return cachedPublicKey;
        HttpRequest req = HttpRequest.newBuilder(URI.create(API_BASE + "/publickey")).GET().build();
        String body = HTTP.send(req, HttpResponse.BodyHandlers.ofString()).body();
        String pem = jsonString(body, "publicKey");
        String base64 = pem.replaceAll("-----BEGIN PUBLIC KEY-----", "")
                           .replaceAll("-----END PUBLIC KEY-----", "")
                           .replaceAll("\\s", "");
        byte[] der = Base64.getDecoder().decode(base64);
        KeyFactory kf = KeyFactory.getInstance("RSA");
        cachedPublicKey = kf.generatePublic(new X509EncodedKeySpec(der));
        return cachedPublicKey;
    }

    // ------------------------------------------------------------------ //
    //  Canonical JSON  (must match server: sorted keys, no spaces,
    //  JSON string escaping)
    // ------------------------------------------------------------------ //
    private static String canonicalJson(TreeMap<String, String> map) {
        StringBuilder sb = new StringBuilder("{");
        boolean first = true;
        for (var e : map.entrySet()) {
            if (!first) sb.append(",");
            first = false;
            sb.append("\"").append(jsonEscape(e.getKey())).append("\":")
              .append("\"").append(jsonEscape(e.getValue())).append("\"");
        }
        return sb.append("}").toString();
    }

    private static String jsonEscape(String s) {
        if (s == null) return "";
        StringBuilder sb = new StringBuilder();
        for (char c : s.toCharArray()) {
            switch (c) {
                case '"':  sb.append("\\\""); break;
                case '\\': sb.append("\\\\"); break;
                case '\n': sb.append("\\n");  break;
                case '\r': sb.append("\\r");  break;
                case '\t': sb.append("\\t");  break;
                default:
                    if (c < 0x20) sb.append(String.format("\\u%04x", (int) c));
                    else sb.append(c);
            }
        }
        return sb.toString();
    }

    // ------------------------------------------------------------------ //
    //  Tiny JSON string extractor (no dependency needed for flat objects)
    // ------------------------------------------------------------------ //
    private static String jsonString(String json, String field) {
        String needle = "\"" + field + "\"";
        int i = json.indexOf(needle);
        if (i < 0) return null;
        i = json.indexOf(':', i + needle.length());
        if (i < 0) return null;
        i++;
        while (i < json.length() && Character.isWhitespace(json.charAt(i))) i++;
        if (i >= json.length() || json.charAt(i) != '"') return null;
        i++;
        StringBuilder sb = new StringBuilder();
        while (i < json.length()) {
            char c = json.charAt(i);
            if (c == '\\') {
                char n = json.charAt(++i);
                switch (n) {
                    case 'n': sb.append('\n'); break;
                    case 'r': sb.append('\r'); break;
                    case 't': sb.append('\t'); break;
                    case '"': sb.append('"');  break;
                    case '\\': sb.append('\\'); break;
                    case 'u':
                        sb.append((char) Integer.parseInt(json.substring(i + 1, i + 5), 16));
                        i += 4;
                        break;
                    default: sb.append(n);
                }
            } else if (c == '"') {
                break;
            } else {
                sb.append(c);
            }
            i++;
        }
        return sb.toString();
    }

    // ------------------------------------------------------------------ //
    //  Local files
    // ------------------------------------------------------------------ //
    private static String readOrCreateKeyFile(File dataFolder) throws IOException {
        if (!dataFolder.exists()) dataFolder.mkdirs();
        File f = new File(dataFolder, "openlicense.txt");
        if (!f.exists()) {
            Files.writeString(f.toPath(),
                    "# Paste your OpenLicense key on the line below.\n");
            return null;
        }
        for (String line : Files.readAllLines(f.toPath())) {
            String t = line.trim();
            if (!t.isEmpty() && !t.startsWith("#")) return t;
        }
        return null;
    }

    private static String getOrCreateSessionId(File dataFolder) {
        try {
            File f = new File(dataFolder, ".openlicense_session");
            if (f.exists()) {
                String s = Files.readString(f.toPath()).trim();
                if (!s.isEmpty()) return s;
            }
            String id = UUID.randomUUID().toString();
            Files.writeString(f.toPath(), id);
            return id;
        } catch (IOException e) {
            return UUID.randomUUID().toString();
        }
    }

    private static String enc(String s) {
        return java.net.URLEncoder.encode(s, StandardCharsets.UTF_8);
    }
}
