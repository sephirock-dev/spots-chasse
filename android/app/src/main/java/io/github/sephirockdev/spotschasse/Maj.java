package io.github.sephirockdev.spotschasse;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.util.Log;
import androidx.core.content.pm.PackageInfoCompat;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Iterator;
import java.util.Locale;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Mise à jour de l'appli par elle-même. Tout vient de la branche « apk » du dépôt, publiée à chaque compilation :
 * maj.json (numéro, empreintes SHA-256), www-&lt;n&gt;/ (fichiers du site embarqué) et l'APK.
 *
 * Version légère, le cas courant : seuls des fichiers du site embarqué changent. Ils sont téléchargés dans no_backup/maj/&lt;n&gt;,
 * à côté d'une copie de ceux qui n'ont pas changé, puis l'appli s'ouvre sur ce dossier au lieu de celui de l'APK.
 * Si une version ne démarre pas, l'appli revient à la précédente (voir demarrage, et la surveillance de MajPlugin).
 *
 * Version complète : la partie Android a changé (empreinte « natif » différente). L'APK est téléchargé, puis confié
 * à l'installateur d'Android.
 */
final class Maj {

    /** Suivi d'un téléchargement, en octets. */
    interface Suivi {
        void avance(long fait, long total);
    }

    private static final String TAG = "Maj";
    private static final String BASE = BuildConfig.MAJ_BASE;
    /** Préférences de la tâche de fond (label de capacitor.config.json) : elle y trouve le code des alertes le plus récent. */
    private static final String ALERTES = "io.github.sephirockdev.spotschasse.weekend";
    private static final int ESSAIS = 2;   // lancements sans confirmation avant d'écarter une version

    private Maj() {}

    // ---------------------------------------------------------------- état

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("maj", Context.MODE_PRIVATE);
    }

    private static PackageInfo paquet(Context c) {
        try {
            return c.getPackageManager().getPackageInfo(c.getPackageName(), 0);
        } catch (PackageManager.NameNotFoundException e) {
            throw new IllegalStateException(e);
        }
    }

    static int versionApk(Context c) {
        return (int) PackageInfoCompat.getLongVersionCode(paquet(c));
    }

    /** Hors de la sauvegarde Google : ces fichiers se retrouvent en ligne, et dépasseraient la place prévue pour les données. */
    private static File racine(Context c) {
        return new File(c.getNoBackupFilesDir(), "maj");
    }

    private static File dossier(Context c, int n) {
        return new File(racine(c), String.valueOf(n));
    }

    private static boolean present(Context c, int n) {
        return n > versionApk(c) && new File(dossier(c, n), "maj.json").isFile();
    }

    /** Dossier de la version en service, ou null si c'est celle de l'APK. */
    static File enService(Context c) {
        int n = prefs(c).getInt("actif", 0);
        return n > 0 ? dossier(c, n) : null;
    }

    static boolean aConfirmer(Context c) {
        return prefs(c).getInt("actif", 0) > 0 && !prefs(c).getBoolean("confirme", false);
    }

    // ---------------------------------------------------------------- choix de la version, au lancement et sur demande

    /** Au lancement : dossier à ouvrir, ou null pour les fichiers de l'APK. */
    static synchronized File demarrage(Context c) {
        SharedPreferences p = prefs(c);
        long installe = paquet(c).lastUpdateTime;
        if (p.getLong("installe", 0) != installe) {   // APK installé depuis : ses fichiers remplacent ceux déjà reçus
            effacer(racine(c));
            alertes(c, 0);
            p.edit().clear().putLong("installe", installe).commit();
            return null;
        }
        if (!p.getBoolean("sortie", false)) promouvoir(c);   // jamais de nouvelle version au milieu d'une sortie
        int actif = p.getInt("actif", 0);
        if (actif == 0) return null;
        if (!present(c, actif) || (aConfirmer(c) && p.getInt("essais", 0) >= ESSAIS)) ecarter(c, "demarrage");
        else if (aConfirmer(c)) p.edit().putInt("essais", p.getInt("essais", 0) + 1).commit();
        return enService(c);
    }

    /** La version téléchargée passe en service ; la précédente reste sur le téléphone. */
    static synchronized boolean promouvoir(Context c) {
        SharedPreferences p = prefs(c);
        int pret = p.getInt("pret", 0);
        if (pret == 0) return false;
        boolean ok = present(c, pret);
        SharedPreferences.Editor e = p.edit().putInt("pret", 0);
        if (ok) {
            if (!aConfirmer(c)) e.putInt("avant", p.getInt("actif", 0));
            e.putInt("actif", pret).putBoolean("confirme", false).putInt("essais", 0);
        }
        e.commit();
        Log.i(TAG, ok ? "version " + pret + " en service" : "version " + pret + " incomplète");
        return ok;
    }

    /** L'appli a démarré : la version est gardée, les anciens dossiers sont effacés et les alertes prennent le même code. */
    static synchronized void confirmer(Context c) {
        if (!aConfirmer(c)) return;
        SharedPreferences p = prefs(c);
        int actif = p.getInt("actif", 0), avant = p.getInt("avant", 0), pret = p.getInt("pret", 0);
        SharedPreferences.Editor e = p.edit().putBoolean("confirme", true).putInt("essais", 0);
        if (p.getInt("refus", 0) <= actif) e.remove("refus").remove("cause");   // version écartée puis reprise, ou dépassée
        e.commit();
        alertes(c, actif);
        File[] l = racine(c).listFiles();
        if (l != null) for (File f : l) {
            String nom = f.getName();
            if (!nom.equals("" + actif) && !nom.equals("" + avant) && !nom.equals("" + pret) && !nom.endsWith(".part")) effacer(f);
        }
        Log.i(TAG, "version " + actif + " confirmée");
    }

    /** Retour à la version d'avant : celle en service ne démarre pas, ou on n'en veut plus. */
    static synchronized void ecarter(Context c, String cause) {
        SharedPreferences p = prefs(c);
        int actif = p.getInt("actif", 0), avant = p.getInt("avant", 0);
        if (actif == 0) return;
        if (!present(c, avant)) avant = 0;
        p.edit().putInt("actif", avant).putInt("avant", 0).putBoolean("confirme", true).putInt("essais", 0)
            .putInt("refus", actif).putString("cause", cause).commit();
        alertes(c, avant);
        effacer(dossier(c, actif));
        Log.w(TAG, "version " + actif + " écartée (" + cause + "), retour à " + (avant > 0 ? "la version " + avant : "celle de l'APK"));
    }

    /** La tâche de fond lit son script dans l'APK ; runners/amorce.js lui préfère le code laissé ici s'il est plus récent. */
    private static void alertes(Context c, int n) {
        SharedPreferences.Editor e = c.getSharedPreferences(ALERTES, Context.MODE_PRIVATE).edit().remove("code");
        if (n > 0) {
            try (InputStream in = new FileInputStream(new File(dossier(c, n), "runners/alertes.js"))) {
                e.putString("code", new JSONObject().put("n", n).put("js", texte(in)).toString());
            } catch (IOException | JSONException x) {
                Log.w(TAG, "code des alertes illisible, celui de l'APK reste en place", x);
            }
        }
        e.apply();
    }

    // ---------------------------------------------------------------- lecture en ligne

    static JSONObject enLigne() throws IOException, JSONException {
        HttpURLConnection h = ouvrir(BASE + "maj.json");
        try (InputStream in = h.getInputStream()) {
            return new JSONObject(texte(in));
        } finally {
            h.disconnect();
        }
    }

    /** maj.json des fichiers en service : numéro, partie Android attendue, empreintes. */
    private static JSONObject enPlace(Context c) throws IOException, JSONException {
        try (InputStream in = local(c, "maj.json")) {
            return new JSONObject(texte(in));
        }
    }

    private static InputStream local(Context c, String nom) throws IOException {
        File d = enService(c);
        return d != null ? new FileInputStream(new File(d, nom)) : c.getAssets().open("public/" + nom);
    }

    static boolean legere(Context c, JSONObject m) throws IOException, JSONException {
        return enPlace(c).getString("natif").equals(m.getString("natif"));
    }

    /** Octets à télécharger pour passer à cette version. */
    static long poids(Context c, JSONObject m) throws IOException, JSONException {
        if (!legere(c, m)) return m.getJSONObject("apk").getLong("octets");
        JSONObject ici = enPlace(c).getJSONObject("fichiers"), la = m.getJSONObject("fichiers");
        long t = 0;
        for (Iterator<String> i = la.keys(); i.hasNext(); ) {
            String nom = i.next();
            if (!empreinte(la, nom).equals(empreinte(ici, nom))) t += la.getJSONArray(nom).getLong(1);
        }
        return t;
    }

    private static String empreinte(JSONObject fichiers, String nom) throws JSONException {
        return fichiers.has(nom) ? fichiers.getJSONArray(nom).getString(0) : "";
    }

    // ---------------------------------------------------------------- téléchargements

    /** Version légère : dossier complet, vérifié fichier par fichier, prêt pour le prochain lancement. */
    static void preparer(Context c, JSONObject m, Suivi s) throws IOException, JSONException {
        int n = m.getInt("n");
        if (n <= versionApk(c) || !legere(c, m)) throw new IOException("cette version demande un nouvel APK");
        JSONObject ici = enPlace(c).getJSONObject("fichiers"), la = m.getJSONObject("fichiers");
        File part = new File(racine(c), n + ".part"), but = dossier(c, n);
        effacer(part);
        String limite = part.getCanonicalPath() + File.separator;
        long total = poids(c, m), fait = 0;
        for (Iterator<String> i = la.keys(); i.hasNext(); ) {
            String nom = i.next(), sha = empreinte(la, nom);
            File f = new File(part, nom);
            if (!f.getCanonicalPath().startsWith(limite)) throw new IOException("nom de fichier refusé : " + nom);
            File parent = f.getParentFile();
            if (parent != null && !parent.isDirectory() && !parent.mkdirs()) throw new IOException("dossier impossible à créer");
            if (sha.equals(empreinte(ici, nom))) {
                try (InputStream in = local(c, nom)) {
                    if (sha.equals(copier(in, f, null))) continue;
                } catch (FileNotFoundException e) {
                    Log.w(TAG, nom + " absent, repris en ligne");
                }
            }
            final long avant = fait;
            telecharger(BASE + "www-" + n + "/" + Uri.encode(nom, "/"), f, sha, (k, t) -> s.avance(avant + k, total));
            fait += f.length();
        }
        try (OutputStream o = new FileOutputStream(new File(part, "maj.json"))) {
            o.write(m.toString().getBytes(StandardCharsets.UTF_8));
        }
        synchronized (Maj.class) {
            if (n == prefs(c).getInt("actif", 0)) throw new IOException("version déjà en service");
            effacer(but);
            if (!part.renameTo(but)) throw new IOException("dossier impossible à mettre en place");
            prefs(c).edit().putInt("pret", n).commit();
        }
        Log.i(TAG, "version " + n + " prête, " + fait + " octets téléchargés");
    }

    /** Version complète : l'APK, gardé dans le cache le temps de l'installation. */
    static File apk(Context c, JSONObject m, Suivi s) throws IOException, JSONException {
        JSONObject a = m.getJSONObject("apk");
        File d = new File(c.getCacheDir(), "maj"), f = new File(d, "spots-chasse-" + m.getInt("n") + ".apk");
        String sha = a.getString("sha256");
        if (f.isFile() && f.length() == a.getLong("octets")) {
            try (InputStream in = new FileInputStream(f)) {
                if (sha.equals(copier(in, null, null))) return f;
            }
        }
        effacer(d);
        if (!d.mkdirs()) throw new IOException("dossier impossible à créer");
        telecharger(BASE + Uri.encode(a.getString("nom"), "/"), f, sha, (k, t) -> s.avance(k, a.optLong("octets", t)));
        return f;
    }

    private static HttpURLConnection ouvrir(String url) throws IOException {
        HttpURLConnection h = (HttpURLConnection) new URL(url).openConnection();
        h.setConnectTimeout(15000);
        h.setReadTimeout(30000);
        h.setUseCaches(false);
        int code = h.getResponseCode();
        if (code != 200) {
            h.disconnect();
            throw new IOException("réponse " + code + " du serveur");
        }
        return h;
    }

    private static void telecharger(String url, File f, String sha, Suivi s) throws IOException {
        HttpURLConnection h = ouvrir(url);
        try (InputStream in = h.getInputStream()) {
            if (!sha.equals(copier(in, f, s))) {
                effacer(f);
                throw new IOException("fichier reçu incomplet : " + f.getName());
            }
        } finally {
            h.disconnect();
        }
    }

    /** Copie (ou lit seulement, sans fichier) et renvoie l'empreinte SHA-256 de ce qui est passé. */
    private static String copier(InputStream in, File f, Suivi s) throws IOException {
        MessageDigest d;
        try {
            d = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IOException(e);
        }
        byte[] b = new byte[65536];
        long fait = 0;
        try (OutputStream o = f != null ? new FileOutputStream(f) : null) {
            for (int k; (k = in.read(b)) > 0; ) {
                d.update(b, 0, k);
                if (o != null) o.write(b, 0, k);
                fait += k;
                if (s != null) s.avance(fait, 0);
            }
        }
        StringBuilder h = new StringBuilder();
        for (byte x : d.digest()) h.append(String.format(Locale.ROOT, "%02x", x));
        return h.toString();
    }

    private static String texte(InputStream in) throws IOException {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        byte[] b = new byte[16384];
        for (int k; (k = in.read(b)) > 0; ) o.write(b, 0, k);
        return new String(o.toByteArray(), StandardCharsets.UTF_8);
    }

    private static void effacer(File f) {
        File[] l = f.listFiles();
        if (l != null) for (File x : l) effacer(x);
        if (f.exists() && !f.delete()) Log.w(TAG, "non effacé : " + f);
    }
}
