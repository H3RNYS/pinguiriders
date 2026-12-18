package com.pinguiriders.app;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.media.ToneGenerator;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.provider.Settings;
import android.util.Log;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

public final class EmergencyAlert {
    private static final String TAG = "PinguiRidersAlert";
    private static final long[] REQUEST_VIBRATION = new long[]{0, 600, 300, 600, 300, 1000};
    private static final long[] NOTIFICATION_VIBRATION = new long[]{0, 250, 150, 250};

    private static MediaPlayer loopingPlayer;
    private static MediaPlayer oneShotPlayer;
    private static ToneGenerator toneGenerator;
    private static Handler toneHandler;
    private static Runnable toneRunnable;
    private static Vibrator vibrator;
    private static PowerManager.WakeLock wakeLock;
    private static boolean requestActive = false;

    private EmergencyAlert() {
    }

    public static synchronized void startRequestAlert(Context context) {
        if (requestActive) return;
        requestActive = true;
        acquireWakeLock(context);
        startLoopingSound(context);
        startVibration(context, REQUEST_VIBRATION, true);
    }

    public static synchronized void playNotificationSound(Context context) {
        if (requestActive) return;
        startOneShotSound(context);
        startVibration(context, NOTIFICATION_VIBRATION, false);
    }

    public static synchronized void stop(Context context) {
        requestActive = false;
        releaseWakeLock();
        if (loopingPlayer != null) {
            try {
                loopingPlayer.stop();
            } catch (Exception ignored) {
            }
            try {
                loopingPlayer.release();
            } catch (Exception ignored) {
            }
            loopingPlayer = null;
        }
        if (oneShotPlayer != null) {
            try {
                oneShotPlayer.stop();
            } catch (Exception ignored) {
            }
            try {
                oneShotPlayer.release();
            } catch (Exception ignored) {
            }
            oneShotPlayer = null;
        }
        if (toneHandler != null && toneRunnable != null) {
            toneHandler.removeCallbacks(toneRunnable);
        }
        toneRunnable = null;
        if (toneGenerator != null) {
            try {
                toneGenerator.stopTone();
                toneGenerator.release();
            } catch (Exception ignored) {
            }
            toneGenerator = null;
        }
        if (vibrator != null) {
            try {
                vibrator.cancel();
            } catch (Exception ignored) {
            }
            if (Build.VERSION.SDK_INT < 31) {
                vibrator = null;
            }
        }
    }

    public static Uri notificationSoundUri(Context context) {
        List<Uri> uris = new ArrayList<>();
        uris.add(RingtoneManager.getActualDefaultRingtoneUri(context, RingtoneManager.TYPE_NOTIFICATION));
        uris.add(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION));
        uris.add(Settings.System.DEFAULT_NOTIFICATION_URI);
        uris.add(RingtoneManager.getActualDefaultRingtoneUri(context, RingtoneManager.TYPE_RINGTONE));
        uris.add(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE));
        return firstUri(uris, Settings.System.DEFAULT_NOTIFICATION_URI);
    }

    public static Uri requestSoundUri(Context context) {
        List<Uri> uris = new ArrayList<>();
        uris.add(RingtoneManager.getActualDefaultRingtoneUri(context, RingtoneManager.TYPE_ALARM));
        uris.add(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM));
        uris.add(Settings.System.DEFAULT_ALARM_ALERT_URI);
        uris.add(RingtoneManager.getActualDefaultRingtoneUri(context, RingtoneManager.TYPE_RINGTONE));
        uris.add(Settings.System.DEFAULT_RINGTONE_URI);
        uris.add(RingtoneManager.getActualDefaultRingtoneUri(context, RingtoneManager.TYPE_NOTIFICATION));
        uris.add(Settings.System.DEFAULT_NOTIFICATION_URI);
        return firstUri(uris, Settings.System.DEFAULT_ALARM_ALERT_URI);
    }

    private static Uri firstUri(List<Uri> candidates, Uri fallback) {
        Set<Uri> unique = new LinkedHashSet<>();
        for (Uri uri : candidates) {
            if (uri != null) unique.add(uri);
        }
        for (Uri uri : unique) {
            return uri;
        }
        return fallback;
    }

    private static List<Uri> alertUris(Context context) {
        List<Uri> uris = new ArrayList<>();
        uris.add(RingtoneManager.getActualDefaultRingtoneUri(context, RingtoneManager.TYPE_ALARM));
        uris.add(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM));
        uris.add(Settings.System.DEFAULT_ALARM_ALERT_URI);
        uris.add(RingtoneManager.getActualDefaultRingtoneUri(context, RingtoneManager.TYPE_RINGTONE));
        uris.add(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE));
        uris.add(Settings.System.DEFAULT_RINGTONE_URI);
        uris.add(RingtoneManager.getActualDefaultRingtoneUri(context, RingtoneManager.TYPE_NOTIFICATION));
        uris.add(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION));
        uris.add(Settings.System.DEFAULT_NOTIFICATION_URI);
        Set<Uri> unique = new LinkedHashSet<>();
        for (Uri uri : uris) {
            if (uri != null) unique.add(uri);
        }
        return new ArrayList<>(unique);
    }

    private static void startLoopingSound(Context context) {
        for (Uri uri : alertUris(context)) {
            MediaPlayer player = tryCreatePlayer(context, uri, true, AudioAttributes.USAGE_ALARM);
            if (player != null) {
                loopingPlayer = player;
                return;
            }
        }
        startToneLoop(context);
    }

    private static void startOneShotSound(Context context) {
        if (oneShotPlayer != null) {
            try {
                oneShotPlayer.release();
            } catch (Exception ignored) {
            }
            oneShotPlayer = null;
        }
        for (Uri uri : alertUris(context)) {
            MediaPlayer player = tryCreatePlayer(context, uri, false, AudioAttributes.USAGE_NOTIFICATION);
            if (player != null) {
                oneShotPlayer = player;
                final MediaPlayer finished = player;
                player.setOnCompletionListener(mp -> {
                    synchronized (EmergencyAlert.class) {
                        if (oneShotPlayer == finished) oneShotPlayer = null;
                    }
                    try {
                        mp.release();
                    } catch (Exception ignored) {
                    }
                });
                return;
            }
        }
        try {
            final ToneGenerator generator = new ToneGenerator(AudioManager.STREAM_NOTIFICATION, ToneGenerator.MAX_VOLUME);
            generator.startTone(ToneGenerator.TONE_PROP_BEEP2, 700);
            Handler handler = new Handler(Looper.getMainLooper());
            handler.postDelayed(() -> {
                try {
                    generator.release();
                } catch (Exception ignored) {
                }
            }, 900);
        } catch (Exception error) {
            Log.w(TAG, "tone fallback failed: " + error.getMessage());
        }
    }

    private static void startToneLoop(Context context) {
        try {
            if (toneGenerator != null) {
                toneGenerator.release();
            }
            toneGenerator = new ToneGenerator(AudioManager.STREAM_ALARM, ToneGenerator.MAX_VOLUME);
            toneHandler = new Handler(Looper.getMainLooper());
            toneRunnable = new Runnable() {
                @Override
                public void run() {
                    if (!requestActive) return;
                    try {
                        toneGenerator.startTone(ToneGenerator.TONE_CDMA_ALERT_CALL_GUARD, 1300);
                    } catch (Exception ignored) {
                    }
                    if (toneHandler != null) toneHandler.postDelayed(this, 1600);
                }
            };
            toneHandler.post(toneRunnable);
        } catch (Exception error) {
            Log.w(TAG, "tone loop failed: " + error.getMessage());
        }
    }

    private static MediaPlayer tryCreatePlayer(Context context, Uri uri, boolean loop, int usage) {
        MediaPlayer player = null;
        try {
            player = new MediaPlayer();
            player.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(usage)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build());
            player.setWakeMode(context, PowerManager.PARTIAL_WAKE_LOCK);
            player.setDataSource(context, uri);
            player.setLooping(loop);
            player.prepare();
            player.start();
            return player;
        } catch (Exception error) {
            if (player != null) {
                try {
                    player.release();
                } catch (Exception ignored) {
                }
            }
            Log.w(TAG, "sound failed " + uri + ": " + error.getMessage());
            return null;
        }
    }

    private static void acquireWakeLock(Context context) {
        try {
            if (wakeLock == null) {
                PowerManager manager = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
                if (manager == null) return;
                wakeLock = manager.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "PinguiRiders:RequestAlert");
                wakeLock.setReferenceCounted(false);
            }
            if (!wakeLock.isHeld()) {
                wakeLock.acquire(15L * 60L * 1000L);
            }
        } catch (Exception error) {
            Log.w(TAG, "wake lock failed: " + error.getMessage());
        }
    }

    private static void releaseWakeLock() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        } catch (Exception ignored) {
        }
    }

    private static void startVibration(Context context, long[] pattern, boolean repeat) {
        try {
            Vibrator v = getVibrator(context);
            if (v == null || !v.hasVibrator()) return;
            if (vibrator != null) {
                try {
                    vibrator.cancel();
                } catch (Exception ignored) {
                }
            }
            vibrator = v;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                VibrationEffect effect = repeat
                        ? VibrationEffect.createWaveform(pattern, 0)
                        : VibrationEffect.createWaveform(pattern, -1);
                v.vibrate(effect);
            } else {
                v.vibrate(pattern, repeat ? 0 : -1);
            }
        } catch (Exception error) {
            Log.w(TAG, "vibration failed: " + error.getMessage());
        }
    }

    private static Vibrator getVibrator(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            VibratorManager manager = (VibratorManager) context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
            return manager != null ? manager.getDefaultVibrator() : null;
        }
        return (Vibrator) context.getSystemService(Context.VIBRATOR_SERVICE);
    }
}
