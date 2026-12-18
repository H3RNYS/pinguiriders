package com.pinguiriders.app;

import android.Manifest;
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
import android.webkit.CookieManager;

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
    private static final String API_ORIGIN = "https://pinguiriders.totalh.net";
    private static final String API = API_ORIGIN + "/api/index.php?action=notifications";
    private static final String PREFS = "pinguiriders";
    private static final String CHANNEL_ALERTS = "pinguiriders_alerts_v2";
    private static final String CHANNEL_REQUESTS = "pinguiriders_requests_v4";
    private static final String CHANNEL_SERVICE = "pinguiriders_service";
    private static final int SERVICE_NOTIFICATION_ID = 7001;
    private static final long POLL_SECONDS = 5;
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
        requests.setShowBadge(true);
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
        return deliverAlert(context, token, id, kind, title, body, "", "", "");
    }

    static boolean deliverAlert(Context context, String token, String id, String kind, String title, String body,
                                String rideId, String clientName, String clientPhone) {
        if (context == null || token == null || token.isEmpty() || id == null || id.isEmpty()) return false;
        ensureChannels(context);
        if (!claimAlert(context, token, id)) return false;
        postAlertInternal(context, id, kind == null ? "info" : kind, title == null ? "PinguiRiders" : title,
                body == null ? "" : body, rideId == null ? "" : rideId, clientName == null ? "" : clientName,
                clientPhone == null ? "" : clientPhone);
        return true;
    }

    private void poll() {
        try {
            String token = prefs().getString("token", "");
            if (token.isEmpty()) return;
            HttpURLConnection connection = (HttpURLConnection) new URL(API + "&_=" + System.currentTimeMillis()).openConnection();
            connection.setConnectTimeout(20000);
            connection.setReadTimeout(20000);
            connection.setUseCaches(false);
            connection.setRequestProperty("Accept", "application/json, text/plain, */*");
            connection.setRequestProperty("Accept-Language", "es-MX,es;q=0.9,en;q=0.8");
            connection.setRequestProperty("Authorization", "Bearer " + token);
            connection.setRequestProperty("Referer", API_ORIGIN + "/");
            connection.setRequestProperty("Origin", API_ORIGIN);
            connection.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36");
            try {
                String cookie = CookieManager.getInstance().getCookie(API_ORIGIN);
                if (cookie != null && !cookie.isEmpty()) {
                    connection.setRequestProperty("Cookie", cookie);
                }
            } catch (Exception ignored) {
            }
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
                    JSONObject data = item.optJSONObject("data");
                    String rideId = data == null ? "" : data.optString("rideId", "");
                    String clientName = data == null ? "" : data.optString("clientName", "");
                    String clientPhone = data == null ? "" : data.optString("clientPhone", "");
                    postAlertInternal(this, id, kind, item.optString("title", "PinguiRiders"),
                            item.optString("body", ""), rideId, clientName, clientPhone);
                }
            }
            if (!initialized) {
                prefs().edit().putBoolean(key + "_initialized", true).apply();
            }
        } catch (Exception error) {
            Log.w(TAG, "poll failed: " + error.getMessage());
        }
    }

    private static Intent requestAlertIntent(Context context, String id, String title, String body,
                                             int notificationId, String rideId, String clientName,
                                             String clientPhone) {
        Intent intent = new Intent(context, RequestAlertActivity.class);
        intent.putExtra("notification_id", id);
        intent.putExtra("title", title);
        intent.putExtra("body", body);
        intent.putExtra("dismiss_notification_id", notificationId);
        intent.putExtra("ride_id", rideId);
        intent.putExtra("client_name", clientName);
        intent.putExtra("client_phone", clientPhone);
        intent.setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
        return intent;
    }

    private static void postAlertInternal(Context context, String id, String kind, String title, String body,
                                          String rideId, String clientName, String clientPhone) {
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
                open = requestAlertIntent(context, id, title, body, notificationId, rideId, clientName, clientPhone);
            } else {
                open = new Intent(context, MainActivity.class);
                open.putExtra("open_notifications", true);
                open.putExtra("dismiss_notification_id", notificationId);
                open.setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
            }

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
                        .setCategory(isRequest ? Notification.CATEGORY_CALL : Notification.CATEGORY_MESSAGE)
                        .setVisibility(Notification.VISIBILITY_PUBLIC);
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                    builder.setDefaults(Notification.DEFAULT_SOUND | Notification.DEFAULT_VIBRATE);
                    builder.setVibrate(isRequest ? new long[]{0, 600, 300, 600, 300, 1000} : new long[]{0, 300, 180, 300});
                }
                if (isRequest) {
                    PendingIntent fullScreenPending = PendingIntent.getActivity(
                            context,
                            id.hashCode() + 17,
                            requestAlertIntent(context, id, title, body, notificationId, rideId, clientName, clientPhone),
                            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                    builder.setFullScreenIntent(fullScreenPending, true)
                            .setOngoing(true)
                            .setAutoCancel(false)
                            .setOnlyAlertOnce(false);
                    String dialNumber = clientPhone == null ? "" : clientPhone.replaceAll("[^0-9+]", "");
                    if (!dialNumber.isEmpty()) {
                        Intent dial = new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + dialNumber));
                        dial.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        PendingIntent dialPending = PendingIntent.getActivity(
                                context,
                                id.hashCode() + 29,
                                dial,
                                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                        builder.addAction(android.R.drawable.ic_menu_call, "Llamar al cliente", dialPending);
                    }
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

            if (isRequest) {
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
    public void onTaskRemoved(Intent rootIntent) {
        super.onTaskRemoved(rootIntent);
        try {
            if (!prefs().getString("token", "").isEmpty()) {
                Intent restart = new Intent(getApplicationContext(), NotificationService.class);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    getApplicationContext().startForegroundService(restart);
                } else {
                    getApplicationContext().startService(restart);
                }
            }
        } catch (Exception ignored) {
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
