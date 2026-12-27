/* Point d'entrée de la tâche de fond : le module Background Runner lit ce script dans l'APK (assemblé par scripts/build-www.mjs).
 * Après une mise à jour légère, l'appli est plus récente que son APK : Maj.java laisse alors le code des alertes de cette version
 * dans les préférences de la tâche (clé « code »), pour que les alertes et l'appli calculent de la même façon. */
(function () {
  var recu = null;
  try { var r = CapacitorKV.get('code'); recu = JSON.parse((r && typeof r === 'object' ? r.value : r) || 'null'); } catch (e) { }
  if (recu && recu.n > VERSION_APK) {
    try { (0, eval)(recu.js); return; } catch (e) { console.error('alertes : code reçu inutilisable, ' + (e && e.message || e)); }
  }
  CODE_APK();
})();
