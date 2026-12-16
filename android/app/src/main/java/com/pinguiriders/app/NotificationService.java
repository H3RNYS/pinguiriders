package com.pinguiriders.app;

import android.Manifest;
import android.app.ActivityManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

public class NotificationService extends Service {
    private static final String TAG = "PinguiRidersNotify";
    private static final String API = "https://pinguiriders.totalh.net/api/index.php?action=notifications";
    private static final String PREFS = "pinguiriders";
    private static final String CHANNEL_ALERTS = "pinguiriders_alerts_v2";
    private static final String CHANNEL_REQUESTS = "pinguiriders_requests_v3";
    private static final String CHANNEL_SERVICE = "pinguiriders_service";
    private static final int SERVICE_NOTIFICATION_ID = 7001;
    private static final long POLL_SECONDS = 10;
    private static final Object SEEN_LOCK = new Object();

    private ScheduledExecutorService executor;

    static void ensureChannels(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;

        AudioAttributes notificationAttrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();
        AudioAttributes alarmAttrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();

        NotificationChannel alerts = new NotificationChannel(
                CHANNEL_ALERTS,
                context.getString(R.string.notification_channel_name),
                NotificationManager.IMPORTANCE_HIGH);
        alerts.setDescription(context.getString(R.string.notification_channel_description));
        alerts.setSound(EmergencyAlert.notificationSoundUri(context), notificationAttrs);
        alerts.enableVibration(true);
        alerts.setVibrationPattern(new long[]{0, 300, 180, 300});
        alerts.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        manager.createNotificationChannel(alerts);

        NotificationChannel requests = new NotificationChannel(
                CHANNEL_REQUESTS,
                context.getString(R.string.request_channel_name),
                NotificationManager.IMPORTANCE_HIGH);
        requests.setDescription(context.getString(R.string.request_channel_description));
        requests.setSound(EmergencyAlert.requestSoundUri(context), alarmAttrs);
        requests.enableVibration(true);
        requests.setVibrationPattern(new long[]{0, 600, 300, 600, 300, 1000});
        requests.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        manager.createNotificationChannel(requests);

        NotificationChannel service = new NotificationChannel(
                CHANNEL_SERVICE,
                context.getString(R.string.service_channel_name),
                NotificationManager.IMPORTANCE_LOW);
        service.setDescription(context.getString(R.string.service_channel_description));
        service.setShowBadge(false);
        manager.createNotificationChannel(service);
    }

    @Override
    public void onCreate() {
        super.onCreate();
        ensureChannels(this);
        startInForeground();
        executor = Executors.newSingleThreadScheduledExecutor();
        executor.scheduleWithFixedDelay(this::poll, 0, POLL_SECONDS, TimeUnit.SECONDS);
    }

    private void startInForeground() {
        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CHANNEL_SERVICE)
                : new Notification.Builder(this);
        Intent open = new Intent(this, MainActivity.class);
        PendingIntent pending = PendingIntent.getActivity(this, 0, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification notification = builder
                .setSmallIcon(R.drawable.ic_stat_notify)
                .setContentTitle(getString(R.string.app_name))
                .setContentText("Recibiendo avisos de viajes y pagos")
                .setContentIntent(pending)
                .setOngoing(true)
                .setShowWhen(false)
                .build();
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(SERVICE_NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        } else {
            startForeground(SERVICE_NOTIFICATION_ID, notification);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String token = prefs().getString("token", "");
        if (token.isEmpty()) {
            stopSelf();
            return START_NOT_STICKY;
        }
        return START_STICKY;
    }

    private SharedPreferences prefs() {
        return getSharedPreferences(PREFS, MODE_PRIVATE);
    }

    private static String tokenKey(String token) {
        return "notif_" + Integer.toHexString(token.hashCode());
    }

    private static boolean claimAlert(Context context, String token, String id) {
        synchronized (SEEN_LOCK) {
            SharedPreferences sp = context.getSharedPreferences(PREFS, MODE_PRIVATE);
            String key = tokenKey(token) + "_seen";
            Set<String> seen = new LinkedHashSet<>(sp.getStringSet(key, new LinkedHashSet<>()));
            if (seen.contains(id)) return false;
            seen.add(id);
            while (seen.size() > 300) {
                String first = seen.iterator().next();
                seen.remove(first);
            }
            sp.edit().putStringSet(key, seen).apply();
            return true;
        }
    }

    static boolean deliverAlert(Context context, String token, String id, String kind, String title, String body) {
        if (context == null || token == null || token.isEmpty() || id == null || id.isEmpty()) return false;
        ensureChannels(context);
        if (!claimAlert(context, token, id)) return false;
        postAlertInternal(context, id, kind == null ? "info" : kind, title == null ? "PinguiRiders" : title, body == null ? "" : body);
        return true;
    }

    private void poll() {
        try {
            String token = prefs().getString("token", "");
            if (token.isEmpty()) return;
            HttpURLConnection connection = (HttpURLConnection) new URL(API).openConnection();
            connection.setConnectTimeout(20000);
            connection.setReadTimeout(20000);
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("Authorization", "Bearer " + token);
            connection.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36 PinguiRiders/1.1");
            int code = connection.getResponseCode();
            if (code != 200) {
                connection.disconnect();
                return;
            }
            InputStream stream = connection.getInputStream();
            BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8));
            StringBuilder body = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) body.append(line);
            reader.close();
            connection.disconnect();

            JSONObject response = new JSONObject(body.toString());
            if (!response.optBoolean("ok")) return;
            JSONArray items = response.optJSONArray("items");
            if (items == null) return;

            String key = tokenKey(token);
            boolean initialized = prefs().getBoolean(key + "_initialized", false)
                    || prefs().getBoolean(key + "_seeded", false);
            for (int i = 0; i < items.length(); i++) {
                JSONObject item = items.optJSONObject(i);
                if (item == null) continue;
                String id = item.optString("id", "");
                if (id.isEmpty()) continue;
                boolean unread = !item.optBoolean("read", false);
                if (!unread) continue;
                String kind = item.optString("kind", "info");
                boolean isRequest = "request".equals(kind);
                boolean claimed = claimAlert(this, token, id);
                if (!claimed) continue;
                if (initialized || isRequest) {
                    postAlertInternal(this, id, kind, item.optString("title", "PinguiRiders"), item.optString("body", ""));
                }
            }
            if (!initialized) {
                prefs().edit().putBoolean(key + "_initialized", true).apply();
            }
        } catch (Exception error) {
            Log.w(TAG, "poll failed: " + error.getMessage());
        }
    }

    private static boolean isAppForeground(Context context) {
        try {
            ActivityManager.RunningAppProcessInfo info = new ActivityManager.RunningAppProcessInfo();
            ActivityManager.getMyMemoryState(info);
            return info.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND;
        } catch (Exception ignored) {
            return false;
        }
    }

    private static void postAlertInternal(Context context, String id, String kind, String title, String body) {
        boolean isRequest = "request".equals(kind);
        if (isRequest) {
            EmergencyAlert.startRequestAlert(context);
        } else {
            EmergencyAlert.playNotificationSound(context);
        }
        try {
            int notificationId = 10000 + (Math.abs(id.hashCode()) % 1000000);
            NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            boolean canNotify = manager != null
                    && (Build.VERSION.SDK_INT < 33
                    || context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED);

            Intent open;
            if (isRequest) {
                open = new Intent(context, RequestAlertActivity.class);
                open.putExtra("notification_id", id);
                open.putExtra("title", title);
                open.putExtra("body", body);
                open.putExtra("dismiss_notification_id", notificationId);
            } else {
                open = new Intent(context, MainActivity.class);
                open.putExtra("open_notifications", true);
                open.putExtra("dismiss_notification_id", notificationId);
            }
            open.setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);

            if (canNotify) {
                PendingIntent pending = PendingIntent.getActivity(
                        context,
                        id.hashCode(),
                        open,
                        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

                Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                        ? new Notification.Builder(context, isRequest ? CHANNEL_REQUESTS : CHANNEL_ALERTS)
                        : new Notification.Builder(context);
                builder.setSmallIcon(R.drawable.ic_stat_notify)
                        .setContentTitle(title)
                        .setContentText(body)
                        .setStyle(new Notification.BigTextStyle().bigText(body))
                        .setContentIntent(pending)
                        .setWhen(System.currentTimeMillis())
                        .setPriority(Notification.PRIORITY_MAX)
                        .setCategory(isRequest ? Notification.CATEGORY_ALARM : Notification.CATEGORY_MESSAGE)
                        .setVisibility(Notification.VISIBILITY_PUBLIC);
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                    builder.setDefaults(Notification.DEFAULT_SOUND | Notification.DEFAULT_VIBRATE);
                    builder.setVibrate(isRequest ? new long[]{0, 600, 300, 600, 300, 1000} : new long[]{0, 300, 180, 300});
                }
                if (isRequest) {
                    Intent fullScreen = new Intent(context, RequestAlertActivity.class);
                    fullScreen.putExtra("notification_id", id);
                    fullScreen.putExtra("title", title);
                    fullScreen.putExtra("body", body);
                    fullScreen.putExtra("dismiss_notification_id", notificationId);
                    fullScreen.setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
                    PendingIntent fullScreenPending = PendingIntent.getActivity(
                            context,
                            id.hashCode() + 17,
                            fullScreen,
                            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                    builder.setFullScreenIntent(fullScreenPending, true)
                            .setOngoing(true)
                            .setAutoCancel(false);
                } else {
                    builder.setAutoCancel(true);
                }
                manager.notify(notificationId, builder.build());
                if (isRequest) {
                    context.getSharedPreferences(PREFS, MODE_PRIVATE)
                            .edit()
                            .putInt("last_request_notification_id", notificationId)
                            .apply();
                }
            }

            if (isRequest && isAppForeground(context)) {
                try {
                    context.startActivity(open);
                } catch (Exception error) {
                    Log.w(TAG, "start alert activity failed: " + error.getMessage());
                }
            }
        } catch (Exception error) {
            Log.w(TAG, "post failed: " + error.getMessage());
        }
    }

    @Override
    public void onDestroy() {
        if (executor != null) {
            executor.shutdownNow();
        }
        stopForeground(true);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
