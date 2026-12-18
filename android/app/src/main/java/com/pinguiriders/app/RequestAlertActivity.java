package com.pinguiriders.app;

import android.app.Activity;
import android.app.KeyguardManager;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.TextView;

public class RequestAlertActivity extends Activity {
    private String notificationId = "";
    private String rideId = "";
    private String clientName = "";
    private String clientPhone = "";
    private int dismissNotificationId = -1;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(
                    WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                            | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
            );
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setContentView(R.layout.activity_request_alert);
        bind(findViewById(android.R.id.content), getIntent());
        EmergencyAlert.startRequestAlert(this);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        bind(findViewById(android.R.id.content), intent);
        EmergencyAlert.startRequestAlert(this);
    }

    private void bind(View root, Intent intent) {
        String title = intent != null ? intent.getStringExtra("title") : null;
        String body = intent != null ? intent.getStringExtra("body") : null;
        notificationId = intent != null && intent.getStringExtra("notification_id") != null
                ? intent.getStringExtra("notification_id") : "";
        rideId = intent != null && intent.getStringExtra("ride_id") != null
                ? intent.getStringExtra("ride_id") : "";
        clientName = intent != null && intent.getStringExtra("client_name") != null
                ? intent.getStringExtra("client_name") : "";
        clientPhone = intent != null && intent.getStringExtra("client_phone") != null
                ? intent.getStringExtra("client_phone") : "";
        dismissNotificationId = intent != null ? intent.getIntExtra("dismiss_notification_id", -1) : -1;

        TextView titleView = root.findViewById(R.id.alert_title);
        TextView bodyView = root.findViewById(R.id.alert_body);
        TextView clientView = root.findViewById(R.id.alert_client);
        Button action = root.findViewById(R.id.alert_action);
        Button call = root.findViewById(R.id.alert_call);
        if (titleView != null) {
            titleView.setText(title != null && !title.isEmpty() ? title : getString(R.string.request_alert_title));
        }
        if (bodyView != null) {
            bodyView.setText(body != null && !body.isEmpty() ? body : getString(R.string.request_alert_body));
        }
        if (clientView != null) {
            if (clientName.isEmpty()) {
                clientView.setVisibility(View.GONE);
            } else {
                clientView.setVisibility(View.VISIBLE);
                clientView.setText(getString(R.string.request_alert_client, clientName));
            }
        }
        if (action != null) {
            action.setText(R.string.request_alert_action);
            action.setOnClickListener(v -> openService());
        }
        if (call != null) {
            String dialNumber = clientPhone.replaceAll("[^0-9+]", "");
            if (dialNumber.isEmpty()) {
                call.setVisibility(View.GONE);
            } else {
                call.setVisibility(View.VISIBLE);
                call.setOnClickListener(v -> {
                    try {
                        startActivity(new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + dialNumber)));
                    } catch (Exception ignored) {
                    }
                });
            }
        }
    }

    private void openService() {
        EmergencyAlert.stop(this);
        cancelNotification();
        KeyguardManager keyguard = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && keyguard != null && keyguard.isKeyguardLocked()) {
            keyguard.requestDismissKeyguard(this, null);
        }
        Intent main = new Intent(this, MainActivity.class);
        main.putExtra("open_driver_alert", true);
        main.putExtra("alert_notification_id", notificationId);
        main.putExtra("alert_ride_id", rideId);
        main.putExtra("alert_client_name", clientName);
        main.putExtra("alert_client_phone", clientPhone);
        main.setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        startActivity(main);
        finish();
    }

    private void cancelNotification() {
        if (dismissNotificationId == -1) return;
        try {
            NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (manager != null) manager.cancel(dismissNotificationId);
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onBackPressed() {
        // La alerta de emergencia solo se cierra al presionar "Ver servicio".
    }
}
