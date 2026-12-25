package io.github.sephirockdev.spotschasse;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;

/** Reçoit l'alarme « on remonte », la réponse donnée depuis la notification et le redémarrage du téléphone. */
public class RetourReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent != null ? intent.getAction() : null;
        if (action == null) return;
        Context c = context.getApplicationContext();
        switch (action) {
            case Retour.ACTION_ALARME:
                Retour.sonner(c);
                // garde l'appli en vie le temps de la vibration (Android laisse 10 s à un récepteur)
                final PendingResult attente = goAsync();
                new Handler(Looper.getMainLooper()).postDelayed(attente::finish, Retour.duree() + 200);
                break;
            case Retour.ACTION_FINI:
                Retour.fini(c);
                break;
            case Intent.ACTION_BOOT_COMPLETED:
            case Intent.ACTION_MY_PACKAGE_REPLACED:
                Retour.redemarrage(c);
                break;
            default:
        }
    }
}
