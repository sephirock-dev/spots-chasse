package io.github.sephirockdev.spotschasse;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.Bridge;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/** Pont entre l'interface et la mise à jour de l'appli (voir Maj). */
@CapacitorPlugin(name = "Maj")
public class MajPlugin extends Plugin {

    /** Temps laissé à une nouvelle version pour démarrer, appli à l'écran, avant de revenir à la précédente. */
    private static final long DELAI = 15000;

    private final Handler principal = new Handler(Looper.getMainLooper());
    private final ExecutorService travail = Executors.newSingleThreadExecutor();
    private final Runnable retour = () -> {
        if (!Maj.aConfirmer(getContext())) return;
        Maj.ecarter(getContext(), "demarrage");
        servir();
    };
    private volatile JSONObject derniere;   // maj.json lu par le dernier « verifier »

    @Override
    protected void handleOnResume() {
        surveiller();
    }

    @Override
    protected void handleOnPause() {
        principal.removeCallbacks(retour);
    }

    private void surveiller() {
        principal.removeCallbacks(retour);
        if (Maj.aConfirmer(getContext())) principal.postDelayed(retour, DELAI);
    }

    /** Recharge l'interface depuis les fichiers en service. */
    private void servir() {
        File d = Maj.enService(getContext());
        if (d != null) getBridge().setServerBasePath(d.getPath());
        else getBridge().setServerAssetPath(Bridge.DEFAULT_WEB_ASSET_DIR);
        surveiller();
    }

    private JSObject etatActuel() {
        Context c = getContext();
        SharedPreferences p = Maj.prefs(c);
        int apk = Maj.versionApk(c), actif = p.getInt("actif", 0), avant = p.getInt("avant", 0);
        JSObject r = new JSObject();
        r.put("apk", apk);
        r.put("actif", actif);                                    // 0 : fichiers de l'APK
        r.put("avant", actif == 0 ? 0 : avant > 0 ? avant : apk); // version où « revenir » ramène
        r.put("pret", p.getInt("pret", 0));
        r.put("refus", p.getInt("refus", 0));
        r.put("cause", p.getString("cause", ""));
        return r;
    }

    private Maj.Suivi suivi() {
        return new Maj.Suivi() {
            private long dernier;

            @Override
            public void avance(long fait, long total) {
                long t = SystemClock.elapsedRealtime();
                if (t - dernier < 200 && fait < total) return;
                dernier = t;
                JSObject r = new JSObject();
                r.put("fait", fait);
                r.put("total", total);
                notifyListeners("progres", r);
            }
        };
    }

    private interface Tache {
        void faire() throws Exception;
    }

    private void lancer(PluginCall call, Tache t) {
        travail.execute(() -> {
            try {
                t.faire();
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : e.toString(), e);
            }
        });
    }

    @PluginMethod
    public void etat(PluginCall call) {
        call.resolve(etatActuel());
    }

    /** Dernière version publiée : { n, date, legere, octets, nouveautes }. */
    @PluginMethod
    public void verifier(PluginCall call) {
        lancer(call, () -> {
            JSONObject m = Maj.enLigne();
            JSObject r = new JSObject();
            r.put("n", m.getInt("n"));
            r.put("date", m.optString("date"));
            r.put("legere", Maj.legere(getContext(), m));
            r.put("octets", Maj.poids(getContext(), m));
            r.put("nouveautes", m.optJSONArray("nouveautes"));
            derniere = m;
            call.resolve(r);
        });
    }

    /** Télécharge la version légère trouvée par « verifier ». */
    @PluginMethod
    public void preparer(PluginCall call) {
        lancer(call, () -> {
            if (derniere == null) derniere = Maj.enLigne();
            Maj.preparer(getContext(), derniere, suivi());
            call.resolve(etatActuel());
        });
    }

    /** Passe tout de suite à la version téléchargée : l'interface se recharge. */
    @PluginMethod
    public void appliquer(PluginCall call) {
        if (!Maj.promouvoir(getContext())) {
            call.reject("aucune version prête");
            return;
        }
        call.resolve(etatActuel());
        principal.post(this::servir);
    }

    /** L'interface a fini de démarrer. */
    @PluginMethod
    public void confirmer(PluginCall call) {
        principal.removeCallbacks(retour);
        lancer(call, () -> {
            Maj.confirmer(getContext());
            call.resolve(etatActuel());
        });
    }

    @PluginMethod
    public void revenir(PluginCall call) {
        Maj.ecarter(getContext(), "choix");
        call.resolve(etatActuel());
        principal.post(this::servir);
    }

    /** Sortie en cours : pas de changement de version si l'appli redémarre. Écrit tout de suite, au cas où Android la fermerait. */
    @PluginMethod
    public void sortie(PluginCall call) {
        Maj.prefs(getContext()).edit().putBoolean("sortie", Boolean.TRUE.equals(call.getBoolean("en", false))).commit();
        call.resolve();
    }

    // ---------------------------------------------------------------- version complète : autorisation, téléchargement, installateur d'Android

    @PluginMethod
    public void installer(PluginCall call) {
        if (getContext().getPackageManager().canRequestPackageInstalls()) {
            telechargerApk(call);
            return;
        }
        try {   // page « Installer des applis inconnues » de Spots chasse ; la suite au retour
            startActivityForResult(call, new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName())), "autorisation");
        } catch (ActivityNotFoundException e) {
            call.reject("réglage introuvable sur ce téléphone", "AUTORISATION");
        }
    }

    @ActivityCallback
    private void autorisation(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (getContext().getPackageManager().canRequestPackageInstalls()) telechargerApk(call);
        else call.reject("autorisation refusée", "AUTORISATION");
    }

    private void telechargerApk(PluginCall call) {
        lancer(call, () -> {
            if (derniere == null) derniere = Maj.enLigne();
            File f = Maj.apk(getContext(), derniere, suivi());
            Uri u = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            Intent i = new Intent(Intent.ACTION_VIEW).setDataAndType(u, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        });
    }
}
