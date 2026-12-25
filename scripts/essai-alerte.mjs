// Essai dans un téléphone Android simulé (GitHub Actions, .github/workflows/essai-alerte.yml) :
// - l'écran « En famille » avec les vraies données en ligne (météo, photo aérienne, OpenStreetMap) ;
// - l'alerte « on remonte » écran éteint, en veille profonde et en mode silencieux, son rappel, la réponse depuis la notification ;
// - l'alarme remise en place après un redémarrage.
// Résultats dans essais/ : RESULTAT.txt, captures et relevés d'Android.
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { _android } from 'playwright-core';

const PKG = 'io.github.sephirockdev.spotschasse', OUT = 'essais/';
mkdirSync(OUT, { recursive: true });
let ko = 0;
const log = (...a) => { const l = a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' '); console.log(l); appendFileSync(OUT + 'RESULTAT.txt', l + '\n'); };
const ck = (n, ok, i = '') => { if (!ok) ko++; log(ok ? 'OK ' : 'ÉCHEC', n, i); return ok; };
const adb = (...a) => { const r = spawnSync('adb', a, { encoding: 'utf8', timeout: 120000, maxBuffer: 5e7 }); return (r.stdout || '') + (r.stderr || ''); };
const sh = c => adb('shell', c);
const wait = ms => new Promise(r => setTimeout(r, ms));
const dump = (name, cmd) => { const t = sh(cmd); writeFileSync(OUT + name, t); return t; };
const vibs = () => sh('dumpsys vibrator_manager').split('\n').filter(l => l.includes(PKG));
const alarms = () => sh('dumpsys alarm').split('\n').filter((l, i, t) => /RETOUR/.test(l) && /Alarm\{.*spotschasse/.test(t[i - 1] || ''));   // alarmes en attente, pas l'historique
const ringer = () => sh('dumpsys audio').split('\n').filter(l => /^- mode \((internal|external)\)|ringer mode:/i.test(l.trim())).map(l => l.trim()).join(' ');
const signals = () => adb('logcat', '-d', '-s', 'Retour').split('\n').filter(l => l.includes('signal'));

async function etape(nom, fn) { try { log('\n# ' + nom); await fn(); } catch (e) { ck(nom + ' : arrêt', false, String(e && e.stack || e).slice(0, 700)); } }

log('Android', sh('getprop ro.build.version.release').trim(), 'API', sh('getprop ro.build.version.sdk').trim());
log(adb('install', '-r', '-g', process.env.APK || 'android/app/build/outputs/apk/debug/app-debug.apk').trim());
sh(`am start -n ${PKG}/.MainActivity`);
let [device] = await _android.devices(), page;
const shot = async n => { try { writeFileSync(OUT + n + '.png', await device.screenshot()); } catch (e) { log('capture impossible', n, String(e).slice(0, 120)); } };
async function ouvrir() {
  const wv = await device.webView({ pkg: PKG }, { timeout: 90000 });
  page = await wv.page();
  await page.waitForFunction('window.__app && window.__app.S.shown && window.__app.S.shown.length > 0', null, { timeout: 90000 });
}

await etape('Appli', async () => {
  await ouvrir(); await wait(3000); await shot('01_carte');
  ck('module Retour présent', await page.evaluate('Native.isNative && !!Capacitor.Plugins.Retour'));
  const st = await page.evaluate('Native.retourState()'); ck('alarme exacte autorisée, vibreur présent', !!st && st.exacte && st.vibreur, st);
});

await etape('En famille, données en ligne', async () => {
  await page.evaluate("window.__app.S.settings.home = { lat: 49.625, lon: -1.645, label: 'Essai' }; window.__app.showView('v-famille'); void 0");
  await wait(12000); await shot('02_famille');
  const m = await page.evaluate(`(() => { const d = window.__app.Wx.data, k = d && Object.keys(d)[3], x = d && d[k]; return { statut: document.querySelector('#fa-status').textContent, n: x && x.t.length, vent: x && x.ws.filter(v => v != null).length, temps: x && x.wc.filter(v => v != null).length, temp: x && x.t2.filter(v => v != null).length }; })()`);
  ck('météo reçue, avec le code de temps (orage)', m.vent > 100 && m.temps > 100, m);
  log('dates :', await page.evaluate("[...document.querySelectorAll('.fam-day')].map(x => x.innerText.replace(/\\n+/g, ' | '))"));
  const n = await page.evaluate("(document.querySelector('#fa-beaches').textContent.match(/parking/g) || []).length"); ck('parkings affichés pour les 12 plages', n === 12, n);
  const osm = await page.evaluate('window.__app.famOsm()'); log('   OpenStreetMap en ligne :', osm ? 'réponse reçue' : 'pas de réponse, relevé fourni avec l\'appli');
  for (const [k, o] of Object.entries(osm || {})) log('  ', k, o);
  const ids = await page.evaluate('window.__app.Fam.data.plages.map(b => b.id)');
  for (const id of ids) {
    const acc = await page.evaluate(`(async () => { const b = window.__app.Fam.data.plages.find(x => x.id === '${id}'); try { const v = await window.__app.Access.get({ id: 'essai-' + b.id, lat: b.lat, lon: b.lon, shore_m: 0 }); return v.entry; } catch (e) { return String(e); } })()`);
    log('   plage OpenStreetMap la plus proche de', id, ':', acc);
    await page.evaluate(`window.__app.famDialog('${id}'); void 0`); await wait(600);
    await page.evaluate(`document.querySelector('.fam-map-bar [data-m=big]').click(); document.querySelector('.fam-map').scrollIntoView(); void 0`);
    await wait(4500); await shot('plage_' + id);
  }
  await page.evaluate("window.__app.famDialog('querqueville'); void 0"); await wait(3500); await shot('03_fiche');
  await page.evaluate("document.querySelector('#modal [data-close]').click()");
});

await etape('Essayer la vibration', async () => {
  const n = vibs().length; await page.evaluate('Native.retourTest()'); await wait(9000);
  const v = vibs(); dump('vibreur_essai.txt', 'dumpsys vibrator_manager'); ck('le téléphone vibre', v.length > n, v.slice(-2));
});

const programmer = (at, rappel) => page.evaluate(`(async () => { window.__app.S.fam = { id: 'querqueville', nom: 'Querqueville', arr: ${at} - 3600000, ret: ${at} }; return Native.retourSet({ at: ${at}, rappel: ${rappel}, titre: 'On remonte !', texte: "C'est la basse mer à Querqueville : la mer va revenir.", titreRappel: 'On remonte maintenant', texteRappel: 'La mer remonte à Querqueville.' }); })()`);
const horloge = () => +sh('date +%s%3N').trim();

await etape('Écran éteint, veille profonde, mode silencieux', async () => {
  adb('logcat', '-c');
  log('sonnerie avant :', ringer());
  log(sh('cmd audio set-ringer-mode SILENT').trim().slice(0, 200)); await wait(1500);
  if (!/SILENT/.test(ringer())) { for (let k = 0; k < 2; k++) { sh('cmd media_session volume --stream 2 --set 0'); await wait(800); } }
  ck('téléphone en silencieux', /SILENT|VIBRATE/.test(ringer()) && !/NORMAL/.test(ringer()), ringer());
  const at = horloge() + 75000, n0 = vibs().length;
  log('programmée :', await programmer(at, 60000));
  dump('alarmes.txt', 'dumpsys alarm'); ck('alarme de type réveil enregistrée par Android', alarms().length > 0 && sh('dumpsys alarm').includes(`time:${at}`), alarms().slice(0, 3));
  sh('input keyevent KEYCODE_SLEEP'); sh('dumpsys battery unplug'); await wait(1500);
  log(sh('dumpsys deviceidle force-idle deep').trim(), '| veille :', sh('dumpsys deviceidle get deep').trim(), '| écran :', sh('dumpsys power | grep mWakefulness=').trim());
  while (horloge() < at + 4000) await wait(1000);
  const s1 = signals(); ck('signal à l\'heure', s1.length === 1 && Math.abs(+(/retard (-?\d+)/.exec(s1[0]) || [0, 1e9])[1]) < 5000, s1);
  await wait(6000);
  ck('vibration malgré le mode silencieux', vibs().length > n0, vibs().slice(-1));
  const nt = dump('notification.txt', 'dumpsys notification --noredact'); ck('notification affichée', nt.includes('On remonte !'));
  while (horloge() < at + 68000) await wait(1000);
  await wait(6000);
  const s2 = signals(); ck('un rappel', s2.length === 2, s2); ck('texte du rappel', dump('notification_rappel.txt', 'dumpsys notification --noredact').includes('On remonte maintenant'));
  await wait(62000); ck('pas de troisième signal', signals().length === 2, signals().length);
  dump('vibreur.txt', 'dumpsys vibrator_manager');
  sh('dumpsys deviceidle unforce'); sh('dumpsys battery reset'); sh('input keyevent KEYCODE_WAKEUP'); sh('wm dismiss-keyguard'); await wait(2000);
});

await etape('Réponse depuis la notification', async () => {
  sh('cmd audio set-ringer-mode NORMAL'); adb('logcat', '-c'); sh(`am start -n ${PKG}/.MainActivity`); await wait(3000); await ouvrir();
  const at = horloge() + 30000; await programmer(at, 45000); sh('input keyevent KEYCODE_HOME');
  while (horloge() < at + 3000) await wait(500);
  await shot('04_signal'); sh('cmd statusbar expand-notifications'); await wait(2500); await shot('05_notification');
  let x = ''; for (let k = 0; k < 4 && !/remontés/i.test(x); k++) { sh('uiautomator dump /sdcard/ui.xml'); x = sh('cat /sdcard/ui.xml'); await wait(1000); }
  writeFileSync(OUT + 'ui.xml', x);
  const m = /text="On est remontés"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/i.exec(x);
  if (!ck('bouton « On est remontés »', !!m)) return;
  sh(`input tap ${(+m[1] + +m[3]) >> 1} ${(+m[2] + +m[4]) >> 1}`); await wait(2500);
  log(sh(`run-as ${PKG} cat shared_prefs/retour.xml`).trim());
  const actives = sh('dumpsys notification --noredact').split('Notification attention state')[0];   // notifications affichées, sans l'historique
  ck('plus d\'alarme ni de notification', alarms().length === 0 && !actives.includes('id=4250'), alarms());
  sh('cmd statusbar collapse'); while (horloge() < at + 52000) await wait(1000);
  ck('pas de rappel après la réponse', signals().length === 1, signals().length);
  sh(`am start -n ${PKG}/.MainActivity`); await wait(4000);
  ck('l\'appli a compris la réponse', await page.evaluate('window.__app.famSync().then(() => window.__app.S.fam === null)'), await page.evaluate('Native.retourState()'));
});

await etape('Redémarrage du téléphone', async () => {
  const at = horloge() + 15 * 60000; await programmer(at, 60000); await wait(1500);
  adb('reboot'); await wait(15000); spawnSync('adb', ['wait-for-device'], { timeout: 240000 });
  for (let k = 0; k < 90 && sh('getprop sys.boot_completed').trim() !== '1'; k++) await wait(2000);
  await wait(45000); dump('alarmes_redemarrage.txt', 'dumpsys alarm');
  ck('alarme remise en place sans ouvrir l\'appli', alarms().length > 0 && sh('dumpsys alarm').includes(`time:${at}`), alarms().slice(0, 3));
});

log(`\n${ko ? ko + ' ÉCHEC(S)' : 'TOUT EST BON'}`);
process.exit(ko ? 1 : 0);
