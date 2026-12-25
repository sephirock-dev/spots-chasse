package io.github.sephirockdev.spotschasse;

import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.os.Build;
import android.os.VibrationAttributes;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

/**
 * Alerte « on remonte » des sorties de pêche à pied en famille : à l'heure de la basse mer, le téléphone vibre
 * longuement dans la poche (écran éteint, mode silencieux ou économie d'énergie compris) et affiche une notification.
 * Un seul rappel suit si personne n'a répondu. L'alarme est gardée dans les préférences pour survivre à un redémarrage.
 */
final class Retour {

    static final String ACTION_ALARME = "io.github.sephirockdev.spotschasse.RETOUR";
    static final String ACTION_FINI = "io.github.sephirockdev.spotschasse.RETOUR_FINI";
    static final String CANAL = "retour";
    static final int ID = 4250;
    /** Deux séries de trois longues vibrations, environ 7 secondes. */
    static final long[] MOTIF = { 0, 900, 250, 900, 250, 900, 700, 900, 250, 900, 250, 900 };
    private static final long RETARD_MAX = 20 * 60000L;   // après un redémarrage, une alarme manquée depuis moins longtemps sonne aussitôt
    private static final String TAG = "Retour";

    private Retour() {}

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("retour", Context.MODE_PRIVATE);
    }

    static long duree() {
        long d = 0;
        for (long x : MOTIF) d += x;
        return d;
    }

    // ---------------------------------------------------------------- programmation

    static void programmer(Context c, long at, long rappel, String titre, String texte, String titreRappel, String texteRappel) {
        effacerNotification(c);
        prefs(c).edit().clear().putLong("at", at).putLong("prochain", at).putInt("n", 0).putLong("rappel", rappel)
            .putString("titre", titre).putString("texte", texte)
            .putString("titreRappel", titreRappel).putString("texteRappel", texteRappel).apply();
        armer(c, at);
    }

    private static PendingIntent alarme(Context c) {
        Intent i = new Intent(c, RetourReceiver.class).setAction(ACTION_ALARME).addFlags(Intent.FLAG_RECEIVER_FOREGROUND);
        return PendingIntent.getBroadcast(c, ID, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent ouvrir(Context c) {
        Intent i = new Intent(c, MainActivity.class).setAction(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(c, ID, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static boolean exacte(Context c) {
        AlarmManager am = c.getSystemService(AlarmManager.class);
        return am != null && (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms());
    }

    /** Alarme de type réveil : exacte même en veille profonde, et annoncée par l'icône de réveil d'Android. */
    private static void armer(Context c, long at) {
        AlarmManager am = c.getSystemService(AlarmManager.class);
        if (am == null) return;
        try {
            am.setAlarmClock(new AlarmManager.AlarmClockInfo(at, ouvrir(c)), alarme(c));
        } catch (SecurityException e) {
            Log.w(TAG, "alarme exacte refusée, alarme approchée", e);
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarme(c));
        }
    }

    static void annuler(Context c) {
        AlarmManager am = c.getSystemService(AlarmManager.class);
        if (am != null) am.cancel(alarme(c));
        effacerNotification(c);
        prefs(c).edit().clear().apply();
    }

    /** Bouton « On est remontés » de la notification : plus de rappel ; l'appli l'apprend à son ouverture. */
    static void fini(Context c) {
        long at = prefs(c).getLong("at", 0);
        annuler(c);
        prefs(c).edit().putLong("fini", at).apply();
    }

    /** Android efface les alarmes au redémarrage : l'alarme en attente est remise en place. */
    static void redemarrage(Context c) {
        long prochain = prefs(c).getLong("prochain", 0), now = System.currentTimeMillis();
        if (prochain == 0 || now - prochain > RETARD_MAX) return;
        armer(c, Math.max(prochain, now + 5000));
    }

    // ---------------------------------------------------------------- signal

    static void sonner(Context c) {
        SharedPreferences p = prefs(c);
        long at = p.getLong("at", 0), rappel = p.getLong("rappel", 0);
        if (at == 0) return;
        int n = p.getInt("n", 0);
        Log.i(TAG, "signal " + n + ", retard " + (System.currentTimeMillis() - p.getLong("prochain", 0)) + " ms");
        vibrer(c);
        if (n == 0 && rappel > 0) {
            long suite = Math.max(at, System.currentTimeMillis() - 60000) + rappel;
            p.edit().putInt("n", 1).putLong("prochain", suite).apply();
            armer(c, suite);
        } else {
            p.edit().putInt("n", n + 1).putLong("prochain", 0).apply();
        }
        String titre = p.getString(n == 0 ? "titre" : "titreRappel", null), texte = p.getString(n == 0 ? "texte" : "texteRappel", null);
        notifier(c, titre != null ? titre : "On remonte !", texte != null ? texte : "La mer va revenir.");
    }

    static void vibrer(Context c) {
        Vibrator v;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            VibratorManager vm = c.getSystemService(VibratorManager.class);
            v = vm != null ? vm.getDefaultVibrator() : null;
        } else {
            v = c.getSystemService(Vibrator.class);
        }
        if (v == null || !v.hasVibrator()) {
            Log.w(TAG, "pas de vibreur");
            return;
        }
        VibrationEffect e = VibrationEffect.createWaveform(MOTIF, -1);
        // usage « alarme » : vibre aussi en mode silencieux, et depuis l'arrière-plan
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            v.vibrate(e, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_ALARM));
        } else {
            v.vibrate(e, new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build());
        }
    }

    private static void notifier(Context c, String titre, String texte) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null) return;
        NotificationChannel canal = new NotificationChannel(CANAL, "En famille : heure de remonter", NotificationManager.IMPORTANCE_HIGH);
        canal.setDescription("À l'heure de la basse mer, pendant une sortie en famille");
        canal.enableVibration(false);   // la vibration est faite par vibrer(), plus longue et insensible au mode silencieux
        canal.setSound(null, null);
        canal.setLockscreenVisibility(NotificationCompat.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(canal);
        PendingIntent fini = PendingIntent.getBroadcast(c, ID, new Intent(c, RetourReceiver.class).setAction(ACTION_FINI),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CANAL)
            .setSmallIcon(R.drawable.ic_stat_spots).setColor(0xFF0B3954)
            .setContentTitle(titre).setContentText(texte).setStyle(new NotificationCompat.BigTextStyle().bigText(texte))
            .setCategory(NotificationCompat.CATEGORY_ALARM).setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC).setContentIntent(ouvrir(c)).setAutoCancel(false).setTimeoutAfter(2 * 3600000L)
            .addAction(0, "On est remontés", fini);
        try {
            NotificationManagerCompat.from(c).notify(ID, b.build());
        } catch (SecurityException e) {
            Log.w(TAG, "notifications refusées : vibration seule", e);
        }
    }

    private static void effacerNotification(Context c) {
        NotificationManagerCompat.from(c).cancel(ID);
    }
}
