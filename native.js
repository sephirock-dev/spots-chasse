/* Spots chasse – fonctions propres à l'app Android (Capacitor).
 * Dans le navigateur, Native.isNative vaut false et rien ici n'est utilisé : app.js garde alors son fonctionnement web.
 * Les modules natifs sont appelés par le pont Capacitor (window.Capacitor), sans outil de compilation. */
'use strict';
(() => {
  const C = window.Capacitor;
  const isNative = !!(C && typeof C.isNativePlatform === 'function' && C.isNativePlatform());
  const cache = {};
  // noms des modules natifs tels que le pont Capacitor les expose (Capacitor.Plugins[nom])
  const NAMES = { BackgroundRunner: ['CapacitorBackgroundRunner', 'BackgroundRunner'] };
  const P = name => {
    if (!isNative) return null;
    if (!cache[name]) {
      const names = NAMES[name] || [name];
      for (const n of names) if (C.Plugins && C.Plugins[n]) { cache[name] = C.Plugins[n]; break; }
      if (!cache[name] && C.registerPlugin) cache[name] = C.registerPlugin(names[0]);
    }
    return cache[name] || null;
  };
  // appel sans exception immédiate : toujours une promesse, rejetée avec un message clair si le module manque
  const call = (name, method, args) => {
    try {
      const pl = P(name);
      if (!pl || typeof pl[method] !== 'function') return Promise.reject(new Error(`module ${name} introuvable dans l'app`));
      return Promise.resolve(pl[method](args));
    } catch (e) { return Promise.reject(e); }
  };
  const withTimeout = (pr, ms, msg) => Promise.race([pr, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);
  const RUNNER = 'io.github.sephirockdev.spotschasse.weekend';
  const DIR = 'SpotsChasse/';

  const Native = {
    isNative,
    RUNNER,

    // ---------------------------------------------------------------- GPS en arrière-plan (service au premier plan)
    async startTrack(onPos, onErr) {
      return P('BackgroundGeolocation').addWatcher({
        backgroundTitle: 'Sortie en cours',
        backgroundMessage: 'Enregistrement de la trace GPS. Touchez pour ouvrir Spots chasse.',
        requestPermissions: true,
        stale: false,
        distanceFilter: 3,
      }, (loc, err) => {
        if (err) { if (onErr) onErr(err); return; }
        if (loc) onPos({ lat: loc.latitude, lon: loc.longitude, acc: loc.accuracy, t: loc.time || Date.now() });
      });
    },
    stopTrack(id) { return id != null ? P('BackgroundGeolocation').removeWatcher({ id }) : Promise.resolve(); },
    openAppSettings() { return P('BackgroundGeolocation').openSettings(); },

    // ---------------------------------------------------------------- trace écran éteint : réglages d'Android (module local Fiabilite)
    // état : { ignoring, restricted, powerSave, locationSaveMode, fine, coarse, notifications, manufacturer, sdk }, ou null sans le module
    reliability() { return withTimeout(call('Fiabilite', 'status'), 5000, 'délai dépassé').catch(() => null); },
    requestBatteryExemption() { return call('Fiabilite', 'requestIgnore'); },   // résolu au retour, avec le nouvel état
    openAppDetails() { return call('Fiabilite', 'openAppSettings').catch(() => call('BackgroundGeolocation', 'openSettings')); },
    openBatterySaver() { return call('Fiabilite', 'openBatterySaver'); },

    // ---------------------------------------------------------------- notifications locales
    async notifPermission() {
      const LN = P('LocalNotifications');
      let s = await LN.checkPermissions();
      if (s.display !== 'granted') s = await LN.requestPermissions();
      return s.display === 'granted';
    },
    async notifyAt(id, title, body, at) {
      const n = { id, title, body, largeBody: body, smallIcon: 'ic_stat_spots', iconColor: '#0b3954', autoCancel: true };
      if (at) n.schedule = { at: new Date(at), allowWhileIdle: true };
      return P('LocalNotifications').schedule({ notifications: [n] });
    },
    async notifGranted() { try { return (await P('LocalNotifications').checkPermissions()).display === 'granted'; } catch (e) { return false; } },   // sans rien demander
    // alertes datées d'avance (grandes marées) : remplace celles qui attendent dans cette plage de numéros. Le module garde aussi celles déjà parties :
    // on les laisse deux jours, pour ne pas effacer une notification pas encore lue.
    async notifPlan([lo, hi], list) {
      const LN = P('LocalNotifications'), now = Date.now();
      const old = ((await LN.getPending()).notifications || []).filter(n => { const at = n.extra && n.extra.at; return n.id >= lo && n.id <= hi && !(at <= now && at > now - 2 * 864e5); });
      if (old.length) await LN.cancel({ notifications: old.map(n => ({ id: n.id })) });
      if (list.length) await LN.schedule({ notifications: list.map(x => ({ id: x.id, title: x.title, body: x.body, largeBody: x.body, smallIcon: 'ic_stat_spots', iconColor: '#0b3954', autoCancel: true,
        schedule: { at: new Date(x.at), allowWhileIdle: true }, extra: x.extra })) });
    },
    cancelNotif(id) { return P('LocalNotifications').cancel({ notifications: [{ id }] }).catch(() => { }); },
    // notification touchée : fn(contenu). Alertes de la tâche de fond : contenu complet dans actionTypeId (Core.notifData),
    // rendu par l'évènement du module, gardé jusqu'à l'écoute (app lancée par la notification). Notifications locales : titre et texte.
    onNotifTap(fn) {
      const R = P('BackgroundRunner'), LN = P('LocalNotifications');
      if (R && R.addListener) R.addListener('backgroundRunnerNotificationReceived', e => {
        let d = null;
        try { d = JSON.parse(e && e.actionTypeId || ''); } catch (x) { }
        if (d && d.v) fn(d);
      });
      if (LN && LN.addListener) LN.addListener('localNotificationActionPerformed', e => {
        const n = e && e.notification; if (!n) return;
        const x = n.extra && typeof n.extra === 'object' ? n.extra : null, at = x && x.at || (n.schedule && n.schedule.at ? new Date(n.schedule.at).getTime() : Date.now());
        fn({ v: 1, kind: x && x.kind || 'local', at, title: n.title, body: n.largeBody || n.body, items: [], extra: x });
      });
    },

    // ---------------------------------------------------------------- alerte « on remonte » des sorties en famille (module local Retour)
    // alarme exacte (écran éteint, mode silencieux ou économie d'énergie compris) : longue vibration et notification, un rappel si personne ne répond
    retourSet(o) { return call('Retour', 'programmer', o); },   // { at, titre, texte, rappel (ms), titreRappel, texteRappel }
    retourCancel() { return call('Retour', 'annuler').catch(() => { }); },
    retourTest() { return call('Retour', 'essayer'); },
    retourState() { return withTimeout(call('Retour', 'etat'), 5000, 'délai dépassé').catch(() => null); },   // { at, fini, exacte, vibreur }, ou null sans le module

    // ---------------------------------------------------------------- mise à jour de l'appli (module local Maj)
    // état : { apk, actif, avant, pret, refus, cause }, ou null sans le module ; en ligne : { n, date, legere, octets, nouveautes }
    majState() { return withTimeout(call('Maj', 'etat'), 5000, 'délai dépassé').catch(() => null); },
    majOnline() { return withTimeout(call('Maj', 'verifier'), 40000, 'pas de réponse'); },
    majGet() { return call('Maj', 'preparer'); },                              // version légère : fichiers téléchargés et vérifiés
    majUse() { return call('Maj', 'appliquer'); },                             // l'interface se recharge avec cette version
    majOk() { return call('Maj', 'confirmer').catch(() => { }); },             // cette version a démarré
    majBack() { return call('Maj', 'revenir'); },
    majHold(on) { return call('Maj', 'sortie', { en: !!on }).catch(() => { }); },   // sortie en cours : pas de changement de version
    async majInstall(onProg) {   // version complète : autorisation, téléchargement, puis installateur d'Android
      const M = P('Maj'), l = await M.addListener('progres', onProg);
      try { return await M.installer(); } finally { l?.remove?.(); }
    },

    // ---------------------------------------------------------------- fichiers (dossier Documents/SpotsChasse du téléphone)
    async saveFile(name, text) {
      const FS = P('Filesystem');
      if (!this._fsOk) {   // Android 10 et moins : autorisation d'écrire dans Documents
        try { const p = await FS.checkPermissions(); if (p.publicStorage !== 'granted') await FS.requestPermissions(); } catch (e) { }
        this._fsOk = true;
      }
      const r = await FS.writeFile({ path: DIR + name, data: text, directory: 'DOCUMENTS', encoding: 'utf8', recursive: true });
      return r.uri;
    },
    async shareFile(name, text, title) {
      const uri = await this.saveFile(name, text);
      try { await P('Share').share({ title: title || name, files: [uri] }); } catch (e) { if (!/cancel/i.test(String(e?.message || e))) throw e; }
      return uri;
    },
    async shareText(text) {
      try { await P('Share').share({ text }); return true; } catch (e) { return false; }
    },
    openUrl(url) { return P('AppLauncher').openUrl({ url }).catch(() => window.open(url, '_blank')); },

    // ---------------------------------------------------------------- alerte du week-end (tâche de fond Background Runner)
    runnerConfig(details) { return withTimeout(call('BackgroundRunner', 'dispatchEvent', { label: RUNNER, event: 'config', details }), 20000, 'pas de réponse de la tâche de fond'); },
    runnerTest(what = 'weekend') { return withTimeout(call('BackgroundRunner', 'dispatchEvent', { label: RUNNER, event: 'test', details: { what } }), 120000, 'pas de réponse de la tâche de fond en 2 min'); },
    runnerAvailable() { return !!P('BackgroundRunner'); },

    // ---------------------------------------------------------------- barres système : icônes claires sur l'en-tête bleu nuit, sombres sur les onglets blancs
    systemBars() {
      const SB = P('SystemBars'); if (!SB) return;
      SB.setStyle({ style: 'DARK', bar: 'StatusBar' }).catch(() => { });
      SB.setStyle({ style: 'LIGHT', bar: 'NavigationBar' }).catch(() => { });
    },

    // ---------------------------------------------------------------- appli quittée ou reprise, bouton retour d'Android
    onActive(fn) { P('App').addListener('appStateChange', s => fn(!!s.isActive)); },
    onBack(fn) { P('App').addListener('backButton', fn); },
    minimize() { const A = P('App'); return A.minimizeApp ? A.minimizeApp() : A.exitApp(); },
  };
  window.Native = Native;
})();
