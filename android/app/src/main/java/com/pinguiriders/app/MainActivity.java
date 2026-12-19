package com.pinguiriders.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.NotificationManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.View;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.ProgressBar;

public class MainActivity extends Activity {
    static final String BASE_URL = "https://pinguiriders.totalh.net/";
    static final String WEB_VERSION = "108";
    static final String PREFS = "pinguiriders";
    private static final int NOTIFICATION_PERMISSION = 41;
    private static final int LOCATION_PERMISSION = 42;

    private WebView webView;
    private ProgressBar progress;
    private String pendingGeoOrigin;
    private GeolocationPermissions.Callback pendingGeoCallback;
    private boolean notificationSettingsPrompted = false;
    private boolean fullScreenDialogShown = false;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        NotificationService.ensureChannels(this);
        requestNotificationPermission(false);
        if ("driver".equals(prefs().getString("role", ""))) maybeEnableFullScreenIntent();
        if (!sessionToken().isEmpty()) requestLocationPermission();

        webView = findViewById(R.id.webview);
        progress = findViewById(R.id.progress);

        if (!WEB_VERSION.equals(prefs().getString("web_cache_version", ""))) {
            webView.clearCache(true);
            prefs().edit().putString("web_cache_version", WEB_VERSION).apply();
        }

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setUserAgentString(settings.getUserAgentString() + " PinguiRidersAndroid/1.1");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        }

        webView.addJavascriptInterface(new Bridge(), "AndroidBridge");
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String host = uri.getHost();
                if (host != null && (host.equals("pinguiriders.totalh.net") || host.equals("h3rnys.github.io"))) {
                    return false;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception ignored) {
                }
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                progress.setVisibility(View.VISIBLE);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                progress.setVisibility(View.GONE);
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                progress.setProgress(newProgress);
                progress.setVisibility(newProgress >= 100 ? View.GONE : View.VISIBLE);
            }

            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                if (hasLocationPermission()) {
                    callback.invoke(origin, true, false);
                    return;
                }
                pendingGeoOrigin = origin;
                pendingGeoCallback = callback;
                requestLocationPermission();
            }
        });

        handleIntent(getIntent());
        if (!sessionToken().isEmpty()) {
            startNotificationService();
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
    }

    @Override
    protected void onResume() {
        super.onResume();
        EmergencyAlert.stop(this);
        try {
            int lastRequestNotification = prefs().getInt("last_request_notification_id", -1);
            if (lastRequestNotification != -1) {
                NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
                if (manager != null) manager.cancel(lastRequestNotification);
                prefs().edit().remove("last_request_notification_id").apply();
            }
        } catch (Exception ignored) {
        }
    }

    private void handleIntent(Intent intent) {
        boolean openNotifications = intent != null && intent.getBooleanExtra("open_notifications", false);
        boolean openDriverAlert = intent != null && intent.getBooleanExtra("open_driver_alert", false);
        int dismissId = intent != null ? intent.getIntExtra("dismiss_notification_id", -1) : -1;
        if (dismissId != -1) {
            try {
                android.app.NotificationManager manager = (android.app.NotificationManager) getSystemService(NOTIFICATION_SERVICE);
                if (manager != null) manager.cancel(dismissId);
            } catch (Exception ignored) {
            }
        }
        if (openDriverAlert) {
            String alertId = intent != null ? intent.getStringExtra("alert_notification_id") : null;
            String alertRideId = intent != null ? intent.getStringExtra("alert_ride_id") : null;
            String url = BASE_URL + "?v=" + WEB_VERSION + "&native_alert=1";
            if (alertId != null && !alertId.isEmpty()) {
                url += "&notification_id=" + Uri.encode(alertId);
            }
            if (alertRideId != null && !alertRideId.isEmpty()) {
                url += "&native_ride_id=" + Uri.encode(alertRideId);
            }
            webView.loadUrl(url + "#/conductor");
        } else if (openNotifications) {
            webView.loadUrl(BASE_URL + "?v=" + WEB_VERSION + "#/notificaciones");
        } else {
            webView.loadUrl(BASE_URL + "?v=" + WEB_VERSION);
        }
    }

    private void requestNotificationPermission(boolean fromUserAction) {
        if (Build.VERSION.SDK_INT < 33) return;
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return;
        if (fromUserAction && prefs().getBoolean("notification_denied", false)) {
            if (!notificationSettingsPrompted) {
                notificationSettingsPrompted = true;
                openNotificationSettings();
            }
            return;
        }
        requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, NOTIFICATION_PERMISSION);
    }

    private void openNotificationSettings() {
        try {
            Intent settings = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
            settings.putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
            settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(settings);
        } catch (Exception error) {
            try {
                Intent details = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()));
                details.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(details);
            } catch (Exception ignored) {
            }
        }
    }

    private void maybeEnableFullScreenIntent() {
        if (Build.VERSION.SDK_INT < 34 || fullScreenDialogShown || isFinishing()) return;
        try {
            NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (manager != null && !manager.canUseFullScreenIntent()) {
                fullScreenDialogShown = true;
                new AlertDialog.Builder(this)
                        .setTitle("Activa las alertas de llamada")
                        .setMessage("Para que las solicitudes de servicio suenen y aparezcan sobre la pantalla bloqueada, activa el permiso de pantalla completa para PinguiRiders.")
                        .setPositiveButton("Abrir ajustes", (dialog, which) -> openFullScreenSettings())
                        .setNegativeButton("Ahora no", null)
                        .show();
            }
        } catch (Exception ignored) {
        }
    }

    private void openFullScreenSettings() {
        try {
            Intent settings = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:" + getPackageName()));
            settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(settings);
        } catch (Exception error) {
            try {
                Intent details = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()));
                details.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(details);
            } catch (Exception ignored) {
            }
        }
    }

    private boolean hasLocationPermission() {
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private void requestLocationPermission() {
        if (Build.VERSION.SDK_INT >= 23 && !hasLocationPermission()) {
            requestPermissions(new String[]{
                    Manifest.permission.ACCESS_FINE_LOCATION,
                    Manifest.permission.ACCESS_COARSE_LOCATION
            }, LOCATION_PERMISSION);
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == NOTIFICATION_PERMISSION) {
            boolean granted = Build.VERSION.SDK_INT < 33
                    || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
            prefs().edit().putBoolean("notification_denied", !granted).apply();
        }
        if (requestCode == LOCATION_PERMISSION) {
            boolean granted = hasLocationPermission();
            if (pendingGeoCallback != null) {
                pendingGeoCallback.invoke(pendingGeoOrigin, granted, false);
                pendingGeoCallback = null;
                pendingGeoOrigin = null;
            }
        }
    }

    private SharedPreferences prefs() {
        return getSharedPreferences(PREFS, MODE_PRIVATE);
    }

    private String sessionToken() {
        return prefs().getString("token", "");
    }

    private void startNotificationService() {
        Intent intent = new Intent(this, NotificationService.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            startForegroundService(intent);
        } else {
            startService(intent);
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    public class Bridge {
        @JavascriptInterface
        public void setSession(String token) {
            prefs().edit().putString("token", token == null ? "" : token).apply();
            runOnUiThread(() -> {
                if (token == null || token.isEmpty()) {
                    stopService(new Intent(MainActivity.this, NotificationService.class));
                } else {
                    startNotificationService();
                }
            });
        }

        @JavascriptInterface
        public void clearSession() {
            prefs().edit().remove("token").apply();
            runOnUiThread(() -> stopService(new Intent(MainActivity.this, NotificationService.class)));
        }

        @JavascriptInterface
        public String getSession() {
            return sessionToken();
        }

        @JavascriptInterface
        public void prepareAlerts(String role) {
            prefs().edit().putString("role", role == null ? "" : role).apply();
            runOnUiThread(() -> {
                requestNotificationPermission(true);
                if ("driver".equals(role)) maybeEnableFullScreenIntent();
                if (!sessionToken().isEmpty()) startNotificationService();
            });
        }

        @JavascriptInterface
        public void notifyAlert(String id, String kind, String title, String body) {
            runOnUiThread(() -> NotificationService.deliverAlert(MainActivity.this, sessionToken(), id, kind, title, body));
        }

        @JavascriptInterface
        public void notifyAlertDetails(String id, String kind, String title, String body,
                                       String rideId, String clientName, String clientPhone) {
            runOnUiThread(() -> NotificationService.deliverAlert(MainActivity.this, sessionToken(), id, kind,
                    title, body, rideId, clientName, clientPhone));
        }
    }
}
