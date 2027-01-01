package io.github.silentcaty.countdown;

import android.Manifest;
import android.app.Activity;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.webkit.*;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.*;

public final class MainActivity extends Activity {
    private static final String ORIGIN = "https://countdown.example/";
    private static final int FILE_REQUEST = 101;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final ExecutorService net = Executors.newFixedThreadPool(3);
    private WebView web;
    private Storage storage;
    private String pending, exportData;
    private int pendingId;
    private boolean ready;
    private String notificationRun;
    private boolean requestedPause;

    @Override public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (savedInstanceState == null) takeAction(getIntent());
        storage = new Storage(this);
        FrameLayout frame = new FrameLayout(this);
        frame.setBackgroundColor(Color.rgb(194, 234, 224));
        web = new WebView(this);
        frame.addView(web);
        setContentView(frame);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            frame.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets safe = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                return WindowInsets.CONSUMED;
            });
            frame.requestApplyInsets();
        }
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        }
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setSupportMultipleWindows(false);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        web.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        web.setWebViewClient(new LocalWeb());
        web.addJavascriptInterface(new Bridge(), "CountdownNative");
        web.loadUrl(ORIGIN + "index.html");
    }
    private class LocalWeb extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) { return true; }
        @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
            String url = req.getUrl().toString();
            if (url.startsWith(ORIGIN)) {
                String file = url.substring(ORIGIN.length());
                if (file.matches("(index[.]html|style[.]css|app[.]js|assets/[a-zA-Z0-9_./-]+)") && !file.contains("..")) {
                    String ext = file.substring(file.lastIndexOf('.') + 1);
                    String type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
                    switch (ext) {
                        case "woff2": type = "font/woff2"; break;
                        case "svg": type = "image/svg+xml"; break;
                        case "js": type = "application/javascript"; break;
                        case "html": type = "text/html"; break;
                        case "css": type = "text/css"; break;
                    }
                    try { return new WebResourceResponse(type, null, getAssets().open(file)); }
                    catch (IOException ignored) { }
                }
            }
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null, new ByteArrayInputStream(new byte[0]));
        }
    }

    private void reply(int id, Object value, String error) {
        String result = value == null ? "null" : value instanceof String ? JSONObject.quote((String)value) : value.toString();
        String err = error == null ? "null" : JSONObject.quote(error);
        runOnUiThread(() -> {
            if (!isDestroyed()) web.evaluateJavascript("window.receive(" + id + "," + result + "," + err + ")", null);
        });
    }
    private final class Bridge {
        @JavascriptInterface public void post(String data) {
            try {
                JSONObject message = new JSONObject(data);
                int id = message.getInt("id");
                String action = message.getString("action");
                JSONObject args = message.getJSONObject("args");
                if ("cloud".equals(action) || "lan".equals(action)) {
                    net.execute(() -> {
                        try { reply(id, "lan".equals(action) ? LocalService.probe(args) : storage.cloud(args), null); }
                        catch (Exception e) { reply(id, null, "同步服务暂时无法连接，修改已保存在本机"); }
                    });
                } else if ("timer".equals(action) || "screen".equals(action) || "ready".equals(action) || "appearance".equals(action) ||
                        "tray".equals(action) || "export".equals(action) || "import".equals(action) || "pickSound".equals(action)) {
                    runOnUiThread(() -> host(id, action, args));
                } else io.execute(() -> local(id, action, args));
            } catch (JSONException ignored) { }
        }
    }
    private void local(int id, String action, JSONObject args) {
        try {
            Object result = true;
            switch (action) {
                case "read": result = storage.read(); break;
                case "store": storage.save(args.getString("data")); break;
                case "audio": result = storage.sound(); break;
                case "account": result = storage.profile(); break;
                case "login": storage.login(args); break;
                case "logout": storage.logout(); break;
                case "notify": break; // TimerService delivers background notifications.
                default: throw new IOException("未知操作");
            }
            reply(id, result, null);
        } catch (Exception e) { reply(id, null, "无法读写应用数据，请检查本机存储或重新登录"); }
    }
    private void host(int id, String action, JSONObject args) {
        try {
            switch (action) {
                case "timer":
                    String phase = args.getString("phase");
                    if ("idle".equals(phase) || "done".equals(phase) ||
                            (args.getBoolean("paused") && !args.optBoolean("connected"))) {
                        TimerService.cancel(this);
                    } else {
                        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                            != PackageManager.PERMISSION_GRANTED && !getPreferences(0).getBoolean("asked", false)) {
                            getPreferences(0).edit().putBoolean("asked", true).apply();
                            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 2);
                        }
                        Intent service = new Intent(this, TimerService.class);
                        service.setAction("configure");
                        service.putExtra("config", args.toString());
                        startForegroundService(service);
                    }
                    break;
                case "appearance":
                    boolean dark = args.getBoolean("dark");
                    ((View)web.getParent()).setBackgroundColor(dark ? 0xff082530 : 0xffc2eae0);
                    if (Build.VERSION.SDK_INT >= 30) {
                        int bars = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                        WindowInsetsController controller = getWindow().getInsetsController();
                        if (controller != null) controller.setSystemBarsAppearance(dark ? 0 : bars, bars);
                    }
                    break;
                case "screen":
                    boolean on = args.getBoolean("active");
                    web.setKeepScreenOn(on);
                    if (Build.VERSION.SDK_INT >= 30) {
                        WindowInsetsController ctr = getWindow().getInsetsController();
                        if (ctr != null) {
                            ctr.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                            if (on) ctr.hide(WindowInsets.Type.systemBars());
                            else ctr.show(WindowInsets.Type.systemBars());
                        }
                    }
                    break;
                case "tray": moveTaskToBack(true); break;
                case "ready": ready = true; dispatchControl(); break;
                case "export": case "import": case "pickSound":
                    if (pending != null) throw new IOException("已有打开的文件选择器");
                    boolean save = "export".equals(action);
                    Intent picker = new Intent(save ? Intent.ACTION_CREATE_DOCUMENT : Intent.ACTION_OPEN_DOCUMENT);
                    picker.addCategory(Intent.CATEGORY_OPENABLE);
                    picker.setType("pickSound".equals(action) ? "audio/*" : save ? "application/json" : "*/*");
                    if (save) picker.putExtra(Intent.EXTRA_TITLE, "Countdown-backup.json");
                    exportData = args.optString("data");
                    startActivityForResult(picker, FILE_REQUEST);
                    pending = action;
                    pendingId = id;
                    return;
            }
            reply(id, true, null);
        } catch (Exception e) {
            reply(id, null, "timer".equals(action) ? "未能启用后台计时，请将应用保持在前台" : "系统无法执行此操作");
        }
    }
    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code != FILE_REQUEST || pending == null) return;
        final String action = pending, raw = exportData;
        final int id = pendingId;
        pending = null; exportData = null;
        boolean save = "export".equals(action);
        if (result != RESULT_OK || data == null || data.getData() == null) {
            reply(id, save ? Boolean.FALSE : "", null);
            return;
        }
        Uri uri = data.getData();
        io.execute(() -> {
            try {
                if (!"content".equals(uri.getScheme())) throw new IOException("请选择本地文档");
                if (save) { storage.exportJson(uri, raw); reply(id, true, null); }
                else reply(id, storage.importFile(uri, "pickSound".equals(action)), null);
            } catch (Exception e) { reply(id, null, "请检查文件格式、读写权限和大小（不超过 8 MB）"); }
        });
    }
    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        if (request == 2 && results.length > 0) {
            if (results[0] == PackageManager.PERMISSION_GRANTED) {
                // Android drops the notification originally posted while the prompt was visible.
                if (ready) web.evaluateJavascript("window.command('refresh-service')", null);
            } else Toast.makeText(this, "提醒通知已关闭，可在系统设置中开启", Toast.LENGTH_LONG).show();
        }
    }
    private void back() {
        if (ready) web.evaluateJavascript("window.command('back')", null);
        else moveTaskToBack(true);
    }
    private void takeAction(Intent intent) {
        if (intent == null || !TimerService.CONTROL.equals(intent.getAction())) return;
        String id = intent.getStringExtra("run");
        if (id == null || !id.matches("[a-f0-9]{32}")) return;
        notificationRun = id;
        requestedPause = intent.getBooleanExtra("pause", true);
        intent.removeExtra("run");
        if (ready) dispatchControl();
    }
    private void dispatchControl() {
        if (notificationRun == null) return;
        web.evaluateJavascript("window.controlFromAlert(" + JSONObject.quote(notificationRun)
                + "," + requestedPause + ")", null);
        notificationRun = null;
    }
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        takeAction(intent);
    }
    @Override public void onBackPressed() { back(); }
    @Override protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
        if (ready) web.evaluateJavascript("window.command('resume-app')", null);
    }
    @Override protected void onPause() {
        if (web != null) web.onPause();
        super.onPause();
    }
    @Override protected void onDestroy() {
        io.shutdown(); net.shutdown();
        web.removeJavascriptInterface("CountdownNative");
        web.destroy();
        super.onDestroy();
    }
}
