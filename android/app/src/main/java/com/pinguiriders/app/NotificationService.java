package com.pinguiriders.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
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
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

public class NotificationService extends Service {
    private static final String TAG = "PinguiRidersNotify";
    private static final String API = "https://pinguiriders.totalh.net/api/index.php?action=notifications";
    private static final String PREFS = "pinguiriders";
    private static final String CHANNEL_ALERTS = "pinguiriders_alerts";
    private static final String CHANNEL_REQUESTS = "pinguiriders_requests_v2";
    private static final String CHANNEL_SERVICE = "pinguiriders_service";
    private static final int SERVICE_NOTIFICATION_ID = 7001;
    private static final long POLL_SECONDS = 15;

    private ScheduledExecutorService executor;
    private String activeToken = "";

    static void ensureChannels(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        NotificationChannel alerts = new NotificationChannel(
                CHANNEL_ALERTS,
                context.getString(R.string.notification_channel_name),
                NotificationManager.IMPORTANCE_HIGH);
        alerts.setDescription(context.getString(R.string.notification_channel_description));
        alerts.enableVibration(true);
        manager.createNotificationChannel(alerts);

        NotificationChannel requests = new NotificationChannel(
                CHANNEL_REQUESTS,
                context.getString(R.string.request_channel_name),
                NotificationManager.IMPORTANCE_HIGH);
        requests.setDescription(context.getString(R.string.request_channel_description));
        requests.enableVibration(true);
        requests.setVibrationPattern(new long[]{0, 400, 200, 400, 200, 600});
        requests.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        requests.setSound(
                RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
                new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build());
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

    private String tokenKey(String token) {
        return "notif_" + Integer.toHexString(token.hashCode());
    }

    private void poll() {
        try {
            String token = prefs().getString("token", "");
            if (token.isEmpty()) return;
            if (!token.equals(activeToken)) {
                activeToken = token;
            }
            HttpURLConnection connection = (HttpURLConnection) new URL(API).openConnection();
            connection.setConnectTimeout(20000);
            connection.setReadTimeout(20000);
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("Authorization", "Bearer " + token);
            connection.setRequestProperty("User-Agent", "PinguiRidersAndroid/1.0");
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
            boolean seeded = prefs().getBoolean(key + "_seeded", false);
            Set<String> seen = new LinkedHashSet<>(prefs().getStringSet(key + "_seen", new LinkedHashSet<>()));
            List<String> fresh = new ArrayList<>();
            for (int i = 0; i < items.length(); i++) {
                JSONObject item = items.optJSONObject(i);
                if (item == null) continue;
                String id = item.optString("id", "");
                if (id.isEmpty()) continue;
                boolean unread = !item.optBoolean("read", false);
                if (seeded && unread && !seen.contains(id)) {
                    fresh.add(id);
                    postAlert(item);
                }
                seen.add(id);
            }
            if (!fresh.isEmpty() || !seeded) {
                while (seen.size() > 200) {
                    String first = seen.iterator().next();
                    seen.remove(first);
                }
                prefs().edit()
                        .putStringSet(key + "_seen", seen)
                        .putBoolean(key + "_seeded", true)
                        .apply();
            }
        } catch (Exception error) {
            Log.w(TAG, "poll failed: " + error.getMessage());
        }
    }

    private void postAlert(JSONObject item) {
        String title = item.optString("title", "PinguiRiders");
        String body = item.optString("body", "");
        String id = item.optString("id", String.valueOf(System.currentTimeMillis()));
        boolean isRequest = "request".equals(item.optString("kind", ""));
        try {
            int notificationId = 10000 + (Math.abs(id.hashCode()) % 1000000);
            Intent open = new Intent(this, MainActivity.class);
            if (isRequest) {
                open.putExtra("open_driver_alert", true);
                open.putExtra("alert_notification_id", id);
            } else {
                open.putExtra("open_notifications", true);
            }
            open.putExtra("dismiss_notification_id", notificationId);
            open.setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            PendingIntent pending = PendingIntent.getActivity(
                    this,
                    id.hashCode(),
                    open,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

            Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    ? new Notification.Builder(this, isRequest ? CHANNEL_REQUESTS : CHANNEL_ALERTS)
                    : new Notification.Builder(this);
            builder.setSmallIcon(R.drawable.ic_stat_notify)
                    .setContentTitle(title)
                    .setContentText(body)
                    .setStyle(new Notification.BigTextStyle().bigText(body))
                    .setAutoCancel(true)
                    .setContentIntent(pending)
                    .setWhen(System.currentTimeMillis())
                    .setPriority(Notification.PRIORITY_HIGH);
            if (isRequest) {
                builder.setDefaults(Notification.DEFAULT_SOUND | Notification.DEFAULT_VIBRATE)
                        .setCategory(Notification.CATEGORY_ALARM)
                        .setVisibility(Notification.VISIBILITY_PUBLIC)
                        .setOngoing(true)
                        .setAutoCancel(false);
                Intent fullScreen = new Intent(this, MainActivity.class);
                fullScreen.putExtra("open_driver_alert", true);
                fullScreen.putExtra("alert_notification_id", id);
                fullScreen.putExtra("dismiss_notification_id", notificationId);
                fullScreen.setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
                PendingIntent fullScreenPending = PendingIntent.getActivity(
                        this,
                        id.hashCode() + 17,
                        fullScreen,
                        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                builder.setFullScreenIntent(fullScreenPending, true);
            }
            Notification notification = builder.build();

            NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (manager == null) return;
            if (Build.VERSION.SDK_INT >= 33
                    && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                return;
            }
            manager.notify(notificationId, notification);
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
