package io.github.sephirockdev.spotschasse;

import android.content.Context;
import android.os.Vibrator;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Pont entre l'interface et l'alerte « on remonte » (voir Retour). */
@CapacitorPlugin(name = "Retour")
public class RetourPlugin extends Plugin {

    private static final long RAPPEL = 10 * 60000L;

    /** Les nombres du pont arrivent en entier, long ou décimal selon leur taille. */
    private static long nombre(PluginCall call, String nom, long defaut) {
        Object v = call.getData().opt(nom);
        return v instanceof Number ? ((Number) v).longValue() : defaut;
    }

    private JSObject etatActuel() {
        Context c = getContext();
        Vibrator v = c.getSystemService(Vibrator.class);
        JSObject r = new JSObject();
        r.put("at", Retour.prefs(c).getLong("at", 0));
        r.put("fini", Retour.prefs(c).getLong("fini", 0));
        r.put("exacte", Retour.exacte(c));
        r.put("vibreur", v != null && v.hasVibrator());
        return r;
    }

    @PluginMethod
    public void programmer(PluginCall call) {
        long at = nombre(call, "at", 0);
        if (at <= System.currentTimeMillis()) {
            call.reject("l'heure de remonter est déjà passée");
            return;
        }
        Retour.programmer(getContext(), at, nombre(call, "rappel", RAPPEL), call.getString("titre"), call.getString("texte"),
            call.getString("titreRappel"), call.getString("texteRappel"));
        call.resolve(etatActuel());
    }

    @PluginMethod
    public void annuler(PluginCall call) {
        Retour.annuler(getContext());
        call.resolve(etatActuel());
    }

    /** « Essayer la vibration » : le même signal, tout de suite. */
    @PluginMethod
    public void essayer(PluginCall call) {
        JSObject e = etatActuel();
        if (!Boolean.TRUE.equals(e.getBool("vibreur"))) {
            call.reject("ce téléphone n'a pas de vibreur");
            return;
        }
        Retour.vibrer(getContext());
        call.resolve(e);
    }

    @PluginMethod
    public void etat(PluginCall call) {
        call.resolve(etatActuel());
    }
}
