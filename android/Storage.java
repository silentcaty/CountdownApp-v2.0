package io.github.silentcaty.countdown;

import android.content.Context;
import android.net.Uri;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import android.util.Base64;
import java.io.*;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.concurrent.TimeUnit;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;
import okhttp3.*;

final class Storage {
    private static final int LIMIT = 8 * 1024 * 1024;
    private static final String KEY = "countdown.webdav";
    private final Context context;
    private OkHttpClient client;
    private final LocalService local = new LocalService();
    private synchronized OkHttpClient http() {
        if (client == null) {
            OkHttp.INSTANCE.initialize(context);
            client = new OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
                .callTimeout(32, TimeUnit.SECONDS).connectTimeout(12, TimeUnit.SECONDS)
                .readTimeout(26, TimeUnit.SECONDS).build();
        }
        return client;
    }

    Storage(Context context) { this.context = context.getApplicationContext(); }
    private AtomicFile file(String name) { return new AtomicFile(new File(context.getFilesDir(), name)); }

    static byte[] bytes(InputStream stream) throws IOException {
        if (stream == null) throw new IOException("无法读取文件");
        try (InputStream in = stream; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] chunk = new byte[8192];
            int n;
            while ((n = in.read(chunk)) != -1) {
                if (out.size() + n > LIMIT) throw new IOException("请选择不超过 8 MB 的文件");
                out.write(chunk, 0, n);
            }
            return out.toByteArray();
        }
    }
    private void write(String name, byte[] data) throws IOException {
        AtomicFile target = file(name);
        FileOutputStream stream = target.startWrite();
        try {
            stream.write(data);
            target.finishWrite(stream);
        } catch (IOException e) {
            target.failWrite(stream);
            throw e;
        }
    }
    String read() throws IOException {
        AtomicFile state = file("state.json");
        return state.getBaseFile().exists() ? new String(state.readFully(), StandardCharsets.UTF_8) : "";
    }
    void save(String value) throws IOException {
        byte[] data = value.getBytes(StandardCharsets.UTF_8);
        if (data.length > LIMIT + 524288) throw new IOException("本机记录过大");
        write("state.json", data);
    }
    void exportJson(Uri dest, String data) throws IOException {
        try (OutputStream out = context.getContentResolver().openOutputStream(dest, "wt")) {
            if (out == null) throw new IOException("无法写入此文件");
            out.write(data.getBytes(StandardCharsets.UTF_8));
        }
    }
    String importFile(Uri uri, boolean audio) throws IOException {
        byte[] data = bytes(context.getContentResolver().openInputStream(uri));
        if (data.length == 0) throw new IOException("文件为空");
        if (!audio) return new String(data, StandardCharsets.UTF_8);
        String type = context.getContentResolver().getType(uri);
        String name = "自定义提示音";
        try (android.database.Cursor c = context.getContentResolver().query(uri,
                new String[] { android.provider.OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst() && c.getString(0) != null) name = c.getString(0);
        }
        String lower = name.toLowerCase(java.util.Locale.ROOT);
        if (lower.endsWith(".wav") || "audio/wav".equals(type) || "audio/x-wav".equals(type)) type = "wav";
        else if (lower.endsWith(".mp3") || "audio/mpeg".equals(type)) type = "mpeg";
        else if (lower.endsWith(".ogg") || "audio/ogg".equals(type)) type = "ogg";
        else throw new IOException("请选择 MP3、WAV 或 OGG 音频");
        write("custom.audio", data);
        write("custom.type", type.getBytes(StandardCharsets.UTF_8));
        return name;
    }
    String sound() throws IOException {
        String type = new String(file("custom.type").readFully(), StandardCharsets.UTF_8);
        return "data:audio/" + type + ";base64," + Base64.encodeToString(file("custom.audio").readFully(), Base64.NO_WRAP);
    }

    private static SecretKey key(boolean create) throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(KEY)) return (SecretKey)store.getKey(KEY, null);
        if (!create) throw new IOException("请重新连接网盘");
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256).build());
        return generator.generateKey();
    }
    void login(JSONObject auth) throws Exception {
        endpoint(auth);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key(true));
        byte[] iv = cipher.getIV();
        if (iv.length != 12) throw new IOException("无法保存凭据");
        ByteArrayOutputStream sealed = new ByteArrayOutputStream();
        sealed.write(iv);
        sealed.write(cipher.doFinal(auth.toString().getBytes(StandardCharsets.UTF_8)));
        write("webdav.bin", sealed.toByteArray());
    }
    private JSONObject credentials() throws Exception {
        AtomicFile secret = file("webdav.bin");
        if (!secret.getBaseFile().exists()) return null;
        byte[] data = secret.readFully();
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, data, 0, 12));
        return new JSONObject(new String(cipher.doFinal(data, 12, data.length - 12), StandardCharsets.UTF_8));
    }
    JSONObject profile() throws Exception {
        JSONObject auth = credentials();
        if (auth == null) return null;
        return new JSONObject().put("user", auth.getString("user")).put("url", auth.getString("url"))
            .put("uid", auth.optString("uid")).put("device", auth.optString("device"))
            .put("cert", auth.optString("cert"));
    }
    void logout() throws Exception {
        file("webdav.bin").delete();
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(KEY)) store.deleteEntry(KEY);
    }
    private static URI endpoint(JSONObject auth) throws Exception {
        if (auth == null) throw new IOException("请先登录账号");
        URI url = new URI(auth.getString("url"));
        if (!"https".equals(url.getScheme()) || url.getHost() == null || url.getUserInfo() != null ||
            url.getQuery() != null || url.getFragment() != null || !url.getPath().endsWith("/"))
            throw new IOException("请输入 HTTPS 同步服务地址");
        return url;
    }
    JSONObject cloud(JSONObject args) throws Exception {
        boolean open = args.getBoolean("open");
        String url = args.getString("url");
        JSONObject auth = open ? args : credentials();
        if (!open && (auth == null || !url.equals(auth.optString("url")) ||
                !auth.optString("device").equals(args.optString("device")) || !auth.optString("uid").matches("[a-f0-9]{32}")))
            throw new IOException("请重新登录账号");
        String target = endpoint(auth).resolve("api/v1").toASCIIString();
        Request.Builder builder = new Request.Builder().url(target).header("User-Agent", "Countdown/3.1");
        if (!open) builder.header("X-Countdown-Session", auth.getString("password"));
        RequestBody body = RequestBody.create(args.getString("body"), MediaType.get("application/json; charset=utf-8"));
        String cert = auth.optString("cert");
        OkHttpClient transport = cert.isEmpty() ? http() : local.client(http(),url,cert);
        try (Response res = transport.newCall(builder.post(body).build()).execute()) {
            String text = res.body() == null ? "" : new String(bytes(res.body().byteStream()), StandardCharsets.UTF_8);
            return new JSONObject().put("status", res.code()).put("body", text);
        }
    }
}
