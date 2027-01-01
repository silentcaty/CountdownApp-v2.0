package io.github.silentcaty.countdown;

import android.app.*;
import android.content.*;
import android.content.res.AssetFileDescriptor;
import android.media.*;
import android.os.*;
import org.json.*;
import java.io.File;

/** Uses absolute deadlines produced by the shared engine. An in-process callback handles
 * short intervals while awake. A single alarm wakes us when the device is asleep. */
public final class TimerService extends Service {
    static final String CONTROL = "io.github.silentcaty.countdown.CONTROL";
    private static final int ONGOING = 301, ALERT = 302;
    private static final String PROGRESS = "focus", REMINDERS = "reminders";
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable advance = () -> update(true);
    private JSONObject config;
    private MediaPlayer player;
    private NotificationManager notifications;
    private AlarmManager alarms;

    private static SharedPreferences settings(Context ctx) {
        return ctx.getSharedPreferences("timer", Context.MODE_PRIVATE);
    }
    private static PendingIntent alarm(Context ctx) {
        Intent intent = new Intent(ctx, TimerService.class).setAction("deadline");
        return PendingIntent.getForegroundService(ctx, 301, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }
    static void cancel(Context ctx) {
        ctx.getSystemService(AlarmManager.class).cancel(alarm(ctx));
        settings(ctx).edit().remove("schedule").apply();
        ctx.stopService(new Intent(ctx, TimerService.class));
        ctx.getSystemService(NotificationManager.class).cancel(ALERT);
    }
    @Override public IBinder onBind(Intent intent) { return null; }
    @Override public void onCreate() {
        super.onCreate();
        notifications = getSystemService(NotificationManager.class);
        alarms = getSystemService(AlarmManager.class);
        NotificationChannel ongoing = new NotificationChannel(PROGRESS, "专注进度", NotificationManager.IMPORTANCE_LOW);
        ongoing.setShowBadge(false);
        ongoing.setSound(null, null);
        NotificationChannel alerts = new NotificationChannel(REMINDERS, "休息与结束提醒", NotificationManager.IMPORTANCE_HIGH);
        alerts.setSound(null, null); // The app controls the chosen sound and volume.
        alerts.enableVibration(false);
        notifications.createNotificationChannel(ongoing);
        notifications.createNotificationChannel(alerts);
    }
    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        try {
            boolean fresh = intent != null && "configure".equals(intent.getAction());
            String data = fresh ? intent.getStringExtra("config") : settings(this).getString("schedule", null);
            if (data == null) { stopSelf(); return START_NOT_STICKY; }
            config = new JSONObject(data);
            if (fresh) {
                settings(this).edit().putString("schedule", data).apply();
                if (config.optBoolean("paused") || config.optInt("volume", 0) == 0 ||
                        "focus".equals(config.optString("phase"))) stopSound();
                notifications.cancel(ALERT);
            }
            startForeground(ONGOING, progress(config.getString("phase"), 0));
            update(!fresh);
            return START_STICKY;
        } catch (Exception error) {
            stopSelf();
            return START_NOT_STICKY;
        }
    }
    private Notification.Builder notification(String channel) {
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new Notification.Builder(this, channel).setSmallIcon(R.drawable.notification)
            .setContentIntent(open).setCategory(Notification.CATEGORY_PROGRESS)
            .setVisibility(Notification.VISIBILITY_PRIVATE).setColor(0xff096b60);
    }
    private Notification progress(String phase, long when) {
        String title = "focus".equals(phase) ? "专注中" : "finish".equals(phase) ? "专注完成 · 休息中" : "短暂小憩";
        String detail = config.optString("title", "Countdown");
        if ("focus".equals(phase) && when > 0) {
            // Show the same remaining duration as the dial, even with a break scheduled.
            JSONArray events = config.optJSONArray("events");
            for (int i = 0; events != null && i < events.length(); i++) {
                JSONObject event = events.optJSONObject(i);
                if (event == null || event.optLong("at") < when) continue;
                String target = event.optString("phase");
                if ("break".equals(target) && event.optLong("at") == when) {
                    String clock = new java.text.SimpleDateFormat("HH:mm", java.util.Locale.ROOT)
                        .format(new java.util.Date(when));
                    detail = clock + " 小憩 · " + detail;
                }
                if ("finish".equals(target) || "done".equals(target)) {
                    when = event.optLong("at");
                    title += " · 本轮剩余";
                    break;
                }
            }
        }
        boolean paused = config.optBoolean("paused");
        if (paused) title = "已暂停 · " + config.optString("remaining");
        Notification.Builder builder = notification(PROGRESS).setOngoing(true).setOnlyAlertOnce(true)
            .setContentTitle(title).setContentText(detail);
        Intent control = new Intent(this, MainActivity.class).setAction(CONTROL)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra("run", config.optString("id")).putExtra("pause", !paused);
        PendingIntent action = PendingIntent.getActivity(this, paused ? 303 : 304, control,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        builder.addAction(new Notification.Action.Builder(
            android.graphics.drawable.Icon.createWithResource(this, R.drawable.notification),
            paused ? "继续计时" : "暂停计时", action).build());
        if (paused) builder.setShowWhen(false);
        else if (when > 0) builder.setWhen(when).setUsesChronometer(true).setChronometerCountDown(true).setShowWhen(true);
        return builder.build();
    }
    private void update(boolean alert) {
        handler.removeCallbacks(advance);
        alarms.cancel(alarm(this));
        // Keep the foreground notification while a shared timer is paused. Stopping
        // it here would prevent a remote resume while Android is in the background.
        if (config.optBoolean("paused")) {
            notifications.notify(ONGOING, progress(config.optString("phase"),0));
            return;
        }
        JSONArray events = config.optJSONArray("events");
        long now = System.currentTimeMillis(), next = 0, occurred = 0;
        String prev = config.optString("phase", "focus"), phase = prev;
        for (int i = 0; events != null && i < events.length(); i++) {
            JSONObject item = events.optJSONObject(i);
            if (item == null) continue;
            long when = item.optLong("at");
            if (when > now) { next = when; break; }
            occurred = when;
            prev = phase;
            phase = item.optString("phase");
        }
        if (occurred > settings(this).getLong("fired", 0) && alert) {
            settings(this).edit().putLong("fired", occurred).apply();
            if ("focus".equals(phase)) { notifications.cancel(ALERT); stopSound(); }
            else if (now - occurred < 60000 && !("done".equals(phase) && "finish".equals(prev))) {
                boolean rest = "break".equals(phase);
                if (!config.optBoolean("quiet")) {
                    Notification.Builder cue = notification(REMINDERS).setCategory(Notification.CATEGORY_REMINDER)
                        .setContentTitle(rest ? "休息一下" : "专注完成")
                        .setContentText(rest ? "放松眼睛，看看远处。" : "这次专注已完成。")
                        .setAutoCancel(true);
                    if (rest && next > 0) cue.setTimeoutAfter(Math.max(1000, next - now));
                    notifications.notify(ALERT, cue.build());
                    play();
                }
            }
        }
        if (next == 0) {
            settings(this).edit().remove("schedule").apply();
            if (player != null) handler.postDelayed(this::finish, 7000);
            else finish();
            return;
        }
        notifications.notify(ONGOING, progress(phase, next));
        handler.postDelayed(advance, Math.max(1, next - System.currentTimeMillis()));
        try {
            if (Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms())
                alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, alarm(this));
            else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, alarm(this));
        } catch (SecurityException exception) {
            alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, alarm(this));
        }
    }
    private void finish() {
        if (!settings(this).contains("schedule")) {
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
        }
    }
    private void stopSound() {
        if (player != null) { player.release(); player = null; }
    }
    private void play() {
        stopSound();
        float volume = config.optInt("volume", 0) / 100f;
        if (volume <= 0) return;
        String name = config.optString("sound", "1");
        try {
            player = new MediaPlayer();
            player.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
            if ("custom".equals(name)) player.setDataSource(new File(getFilesDir(), "custom.audio").getAbsolutePath());
            else {
                String path = "assets/audio/" + name + ("4".equals(name) ? ".mp3" : ".wav");
                try (AssetFileDescriptor fd = getAssets().openFd(path)) {
                    player.setDataSource(fd.getFileDescriptor(), fd.getStartOffset(), fd.getLength());
                }
            }
            player.setVolume(volume, volume);
            player.setOnPreparedListener(MediaPlayer::start);
            player.setOnCompletionListener(mp -> { stopSound(); finish(); });
            player.setOnErrorListener((mp, what, extra) -> { stopSound(); finish(); return true; });
            player.prepareAsync();
        } catch (Exception ignored) { stopSound(); }
    }
    @Override public void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        stopSound();
        super.onDestroy();
    }
}
