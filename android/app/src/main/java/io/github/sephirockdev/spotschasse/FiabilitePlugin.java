package io.github.sephirockdev.spotschasse;

import android.Manifest;
import android.app.ActivityManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Réglages d'Android qui peuvent couper la trace GPS écran éteint : optimisation de la batterie,
 * batterie « Restreinte », économie d'énergie, position approximative, notifications.
 * Ouvre aussi les fenêtres système qui permettent de les corriger, puis renvoie le nouvel état
 * quand l'utilisateur revient dans l'appli.
 */
@CapacitorPlugin(name = "Fiabilite")
public class FiabilitePlugin extends Plugin {

    private JSObject etat() {
        Context ctx = getContext();
        String pkg = ctx.getPackageName();
        PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
        ActivityManager am = (ActivityManager) ctx.getSystemService(Context.ACTIVITY_SERVICE);
        JSObject r = new JSObject();
        r.put("ignoring", pm != null && pm.isIgnoringBatteryOptimizations(pkg));
        boolean restricted = false;
        int locationSaveMode = 0;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            restricted = am != null && am.isBackgroundRestricted();
            // comportement du GPS quand l'économie d'énergie est active (0 = inchangé)
            locationSaveMode = pm != null ? pm.getLocationPowerSaveMode() : 0;
        }
        r.put("restricted", restricted);
        r.put("powerSave", pm != null && pm.isPowerSaveMode());
        r.put("locationSaveMode", locationSaveMode);
        r.put("fine", granted(ctx, Manifest.permission.ACCESS_FINE_LOCATION));
        r.put("coarse", granted(ctx, Manifest.permission.ACCESS_COARSE_LOCATION));
        r.put("notifications", NotificationManagerCompat.from(ctx).areNotificationsEnabled());
        r.put("manufacturer", Build.MANUFACTURER);
        r.put("sdk", Build.VERSION.SDK_INT);
        return r;
    }

    private static boolean granted(Context ctx, String permission) {
        return ContextCompat.checkSelfPermission(ctx, permission) == PackageManager.PERMISSION_GRANTED;
    }

    /** Ouvre la première fenêtre disponible ; l'appel est résolu au retour dans l'appli (méthode retour). */
    private void ouvrir(PluginCall call, Intent... fenetres) {
        for (Intent fenetre : fenetres) {
            try {
                startActivityForResult(call, fenetre, "retour");
                return;
            } catch (Exception e) {
                // fenêtre absente sur ce téléphone : on essaie la suivante
            }
        }
        call.reject("Réglage introuvable sur ce téléphone", "UNAVAILABLE");
    }

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(etat());
    }

    /** Fenêtre système « Autoriser l'appli à toujours fonctionner en arrière-plan ? ». */
    @PluginMethod
    public void requestIgnore(PluginCall call) {
        Context ctx = getContext();
        PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
        if (pm != null && pm.isIgnoringBatteryOptimizations(ctx.getPackageName())) {
            call.resolve(etat());
            return;
        }
        ouvrir(call,
            new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + ctx.getPackageName())),
            new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
    }

    /** Page « Infos sur l'application » : Batterie, Autorisations, Notifications. */
    @PluginMethod
    public void openAppSettings(PluginCall call) {
        ouvrir(call, new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName())));
    }

    @PluginMethod
    public void openBatterySaver(PluginCall call) {
        ouvrir(call, new Intent(Settings.ACTION_BATTERY_SAVER_SETTINGS), new Intent(Settings.ACTION_SETTINGS));
    }

    @ActivityCallback
    private void retour(PluginCall call, ActivityResult result) {
        if (call == null) {
            return;
        }
        call.resolve(etat());
    }
}
