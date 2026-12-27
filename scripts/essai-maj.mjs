// Essai de la mise à jour dans un téléphone Android simulé (GitHub Actions, .github/workflows/essai-maj.yml), en deux temps :
//   node scripts/essai-maj.mjs preparer   compile la version N du dépôt et fabrique les suivantes, servies ensuite par ce poste :
//                                         N+1 légère, N+2 qui ne démarre pas, N+3 légère, N+4 complète (partie Android changée, nouvel APK)
//                                         et, si la partie Android est la même, une version plus ancienne que celle publiée, qui lit la vraie adresse
//   node scripts/essai-maj.mjs            le déroulé, dans le simulateur
// Résultats dans essais-maj/ : RESULTAT.txt et captures.
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const PKG = 'io.github.sephirockdev.spotschasse', OUT = 'essais-maj/', TMP = 'maj-essai/', PORT = 8099;
const APK = 'android/app/build/outputs/apk/debug/app-debug.apk';
const numero = () => +/APP_VERSION = \{ n: (\d+)/.exec(readFileSync('version.js', 'utf8'))[1];
const faire = (cmd, args, o = {}) => { const r = spawnSync(cmd, args, { stdio: 'inherit', ...o }); if (r.status) process.exit(r.status || 1); };

if (process.argv[2] === 'preparer') {
  const N = numero(), v0 = readFileSync('version.js', 'utf8'), a0 = readFileSync('app.js', 'utf8'), g0 = readFileSync('android/variables.gradle', 'utf8');
  mkdirSync(TMP, { recursive: true });
  const compiler = (...o) => { faire('npx', ['cap', 'sync', 'android']); faire('./gradlew', [':app:assembleDebug', ...o], { cwd: 'android' }); }, ici = `-PmajBase=http://10.0.2.2:${PORT}/`;
  const version = n => writeFileSync('version.js', v0.replace(/APP_VERSION = \{ n: \d+/, `APP_VERSION = { n: ${n}`).replace('APP_HISTORIQUE = [', `APP_HISTORIQUE = [\n  [${n}, '2026-12-28', ['Version ${n}, pour l\\'essai.']],`));
  const publier = (n, apk) => { faire('npm', ['run', 'build']); faire('node', ['scripts/publier-maj.mjs', apk, `${TMP}${n}`]); };
  faire('npm', ['run', 'build']); compiler(ici); copyFileSync(APK, `${TMP}base.apk`);
  const vrai = await fetch('https://raw.githubusercontent.com/sephirock-dev/spots-chasse/apk/maj.json').then(r => r.ok ? r.json() : null).catch(() => null);
  if (vrai?.natif === JSON.parse(readFileSync('www/maj.json', 'utf8')).natif) {
    version(vrai.n - 1); faire('npm', ['run', 'build']); compiler(); copyFileSync(APK, `${TMP}reel.apk`); writeFileSync(`${TMP}reel.txt`, String(vrai.n));
  } else console.log('version publiée :', vrai?.n || 'aucune', '; autre partie Android, pas d\'essai avec la vraie adresse');
  version(N + 1); publier(N + 1, `${TMP}base.apk`);
  version(N + 2); writeFileSync('app.js', "throw new Error('version cassée, pour l\\'essai');\n"); publier(N + 2, `${TMP}base.apk`);
  version(N + 3); writeFileSync('app.js', a0); publier(N + 3, `${TMP}base.apk`);
  version(N + 4); writeFileSync('android/variables.gradle', g0 + '\n// essai : partie Android changée\n'); faire('npm', ['run', 'build']); compiler(ici); publier(N + 4, APK);
  writeFileSync('version.js', v0); writeFileSync('android/variables.gradle', g0);
  process.exit(0);
}

mkdirSync(OUT, { recursive: true });
let ko = 0, cible = null;
const log = (...a) => { const l = a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' '); console.log(l); appendFileSync(OUT + 'RESULTAT.txt', l + '\n'); };
const ck = (n, ok, i = '') => { if (!ok) ko++; log(ok ? 'OK ' : 'ÉCHEC', n, i); return ok; };
const adb = (...a) => { const r = spawnSync('adb', a, { encoding: 'utf8', timeout: a[0] === 'install' ? 180000 : 25000, maxBuffer: 5e7 }); return (r.stdout || '') + (r.stderr || ''); };
const sh = c => adb('shell', c), wait = ms => new Promise(r => setTimeout(r, ms));
const limite = (p, ms, quoi) => { let t; return Promise.race([p, new Promise((_, ko) => { t = setTimeout(() => ko(new Error(`trop long : ${quoi}`)), ms); })]).finally(() => clearTimeout(t)); };
const etape = async (nom, fn) => { try { log('\n# ' + nom, `(${new Date().toISOString().slice(11, 19)})`); await limite(fn(), 240000, nom); } catch (e) { ck(nom + ' : arrêt', false, String(e && e.stack || e).slice(0, 900)); await shot('arret'); } };
const shot = async n => { const r = spawnSync('adb', ['exec-out', 'screencap', '-p'], { timeout: 25000, maxBuffer: 5e7 }); if (r.stdout?.length > 1000) writeFileSync(OUT + n + '.png', r.stdout); else log('capture impossible', n); };

// serveur de ce poste : la version « en ligne » est le dossier choisi
const N = numero(); let enLigne = null, demandes = [];
createServer((q, r) => {
  const f = enLigne && `${TMP}${enLigne}/${decodeURIComponent(q.url.split('?')[0]).replaceAll('..', '')}`; demandes.push(q.url);
  if (!f || !existsSync(f)) { r.writeHead(404); return r.end(); }
  const b = readFileSync(f); r.writeHead(200, { 'Content-Length': b.length }); r.end(b);
}).listen(PORT, '0.0.0.0');

const pret = n => `self.APP_VERSION && self.APP_VERSION.n === ${n} && window.__app && window.__app.S.shown && window.__app.S.shown.length > 0`;
// pilotage de l'interface par le protocole de Chrome, une connexion par question : rien ne reste accroché à une page rechargée ou fermée
async function brancher() {
  for (let k = 0; k < 120; k++) {
    const pid = sh(`pidof ${PKG}`).trim();
    if (pid) {
      adb('forward', 'tcp:9333', `localabstract:webview_devtools_remote_${pid}`);
      try {
        const l = await (await fetch('http://127.0.0.1:9333/json', { signal: AbortSignal.timeout(4000) })).json(), p = l.find(x => x.type === 'page' && x.url.startsWith('https://localhost'));
        if (p) { cible = p.webSocketDebuggerUrl; return; }
      } catch { }
    }
    await wait(700);
  }
  throw new Error('interface introuvable');
}
const js = (expression, ms = 60000) => limite(new Promise((oui, non) => {
  const w = new WebSocket(cible); let fini = false;
  w.onopen = () => w.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
  w.onmessage = m => { const r = JSON.parse(m.data); if (r.id !== 1) return; fini = true; w.close(); const x = r.result?.exceptionDetails; if (r.error || x) non(new Error(r.error?.message || x.exception?.description || x.text)); else oui(r.result.result.value); };
  w.onerror = () => non(new Error('connexion refusée')); w.onclose = () => { if (!fini) non(new Error('page fermée')); };
}), ms, expression.slice(0, 70));
async function attendre(expr, ms = 60000) { // les erreurs passagères (page en cours de rechargement) sont ignorées
  const t = Date.now(); let e = null;
  while (Date.now() - t < ms) { try { if (await js(expr, 8000)) return; e = null; } catch (x) { e = x; if (/refusée|fermée/.test(x.message)) await brancher().catch(() => { }); } await wait(400); }
  throw new Error(`pas obtenu en ${Math.round(ms / 1000)} s : ${expr.slice(0, 90)} ${e ? '· ' + e.message : ''}`);
}
const etat = () => js('Native.majState()');
async function ouvrir(n) { const t = Date.now(); sh(`am start -n ${PKG}/.MainActivity`); await brancher(); if (n) await attendre(pret(n), 90000); return Date.now() - t; }
const fermer = async () => { sh(`am force-stop ${PKG}`); await wait(1500); };
const chercher = async () => { await js('window.__app.majCheck(true)'); await wait(300); return etat(); };
const code = () => +/versionCode=(\d+)/.exec(sh(`dumpsys package ${PKG}`))?.[1];
const dossiers = () => sh(`run-as ${PKG} ls no_backup/maj`).trim().split(/\s+/).join(' ');
const bandeau = () => js("(() => { const e = document.querySelector('#depart-banner'); return e.classList.contains('hidden') ? '' : e.innerText.replace(/\\s+/g, ' '); })()");
const donnees = async quand => { const d = await js("(async () => { const r = indexedDB.open('spots-chasse', 1); await new Promise(o => r.onsuccess = o); const g = s => new Promise(o => { const q = r.result.transaction(s).objectStore(s).get('essai'); q.onsuccess = () => o(q.result); }); return { prise: (await g('catches'))?.note, local: localStorage.getItem('essai') }; })()"); ck('données gardées ' + quand, d.prise === 'à garder' && d.local === '1', d); };
const alertes = async (n, quand) => { const r = await js("Native.runnerTest('version')").catch(e => String(e)); ck(`alertes : code de la version ${n} ${quand}`, r?.body === String(n), r); };
async function toucher(re, nom, tours = 14) { // texte à l'écran, dans une fenêtre d'Android
  let x = '';
  for (let k = 0; k < tours; k++) {
    sh('uiautomator dump /sdcard/ui.xml'); x = sh('cat /sdcard/ui.xml');
    for (const m of x.matchAll(/<node [^>]*>/g)) {
      const t = /\btext="([^"]*)"/.exec(m[0])?.[1] || /content-desc="([^"]*)"/.exec(m[0])?.[1] || '', b = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(m[0]);
      if (b && re.test(t)) { await shot(nom); sh(`input tap ${(+b[1] + +b[3]) >> 1} ${(+b[2] + +b[4]) >> 1}`); await wait(1500); return t; }
    }
    await wait(1500);
  }
  writeFileSync(OUT + nom + '.xml', x); await shot(nom); return null;
}

log('Android', sh('getprop ro.build.version.release').trim(), 'API', sh('getprop ro.build.version.sdk').trim(), '· version de départ', N);
log(adb('install', '-r', '-g', `${TMP}base.apk`).trim());

await etape(`Départ : version ${N}, celle de l'APK`, async () => {
  const t = await ouvrir(N); await wait(3500); log('ouverture :', t, 'ms'); await shot('01_depart');
  const e = await etat(); ck('fichiers de l\'APK', e && e.apk === N && e.actif === 0 && e.pret === 0, e);
  await attendre('window.__app.Maj.err === true', 20000); ck('rien en ligne : pas de message', (await bandeau()) === '');
  await js("(async () => { const r = indexedDB.open('spots-chasse', 1); await new Promise(o => r.onsuccess = o); const t = r.result.transaction('catches', 'readwrite'); t.objectStore('catches').put({ id: 'essai', t: Date.now(), species: 'bar', n: 1, note: 'à garder' }); await new Promise(o => t.oncomplete = o); localStorage.setItem('essai', '1'); })()");
  await alertes(N, 'au départ');
});

await etape(`Version ${N + 1}, légère`, async () => {
  enLigne = N + 1; demandes = []; const t = Date.now(), e = await chercher(), d = Date.now() - t;
  ck('téléchargée et prête', e.pret === N + 1 && e.actif === 0, e); log(`${demandes.length} demandes en ${d} ms :`, demandes);
  ck('seulement les fichiers changés', demandes.length > 1 && demandes.length <= 6 && demandes.every(u => /maj\.json|version\.js|runners\//.test(u)));
  ck('bandeau', /^Version \d+ prête Utiliser/.test(await bandeau()), await bandeau()); await shot('02_prete');
  await js("document.querySelector('#db-maj').click()"); await attendre(pret(N + 1), 60000); await wait(3500);
  const f = await etat(); ck('en service, confirmée', f.actif === N + 1 && f.pret === 0 && f.avant === N && f.refus === 0, f); ck('l\'APK n\'a pas bougé', code() === N, code());
  ck('nouveautés annoncées', (await bandeau()).startsWith(`Version ${N + 1} installée`), await bandeau()); await shot('03_installee');
  await donnees('après la mise à jour légère'); await alertes(N + 1, 'après la mise à jour légère'); log('dossiers :', dossiers());
});

await etape('Fermeture et réouverture', async () => {
  await fermer(); const t = await ouvrir(N + 1); await wait(3000); log('ouverture depuis le dossier reçu :', t, 'ms'); const e = await etat(); ck('toujours là', e.actif === N + 1, e);
  await js("document.querySelector('#btn-settings').click()"); await wait(2500); await shot('04_reglages'); const s = await js("document.querySelector('#s-version').innerText.replace(/\\s+/g, ' ')"); ck('réglages : à jour', s.includes(`Version ${N + 1} du`) && s.includes('à jour'), s);
});

await etape('Retour à la version précédente, puis reprise', async () => {
  await js('Native.majBack()'); await attendre(pret(N), 60000); await wait(4000);
  let e = await etat(); ck(`version ${N}, sans reprise automatique`, e.actif === 0 && e.refus === N + 1 && e.pret === 0 && e.cause === 'choix', e); await alertes(N, 'après le retour');
  await js("document.querySelector('#btn-settings').click()"); await wait(2500); await shot('05_revenu'); await js("document.querySelector('#s-version [data-act=again]').click()");
  await attendre(pret(N + 1), 60000); await wait(3000); e = await etat(); ck('reprise à la demande', e.actif === N + 1 && e.refus === 0, e); await donnees('après le retour et la reprise');
});

await etape(`Version ${N + 2}, qui ne démarre pas : appli ouverte`, async () => {
  enLigne = N + 2; const e = await chercher(); ck('prête', e.pret === N + 2, e);
  const t = Date.now(); await js('window.__app.majUse()').catch(() => { }); await attendre(`self.APP_VERSION && self.APP_VERSION.n === ${N + 2}`, 30000); await wait(1500); await shot('06_cassee');
  await attendre(pret(N + 1), 60000); log('retour après', Math.round((Date.now() - t) / 1000), 's'); await wait(1500); const m = await js("document.querySelector('#toast').textContent"); ck('expliqué', m.includes(`La version ${N + 2} n'a pas démarré`), m); await wait(3500);
  const f = await etat(); ck(`revenue seule à la version ${N + 1}`, f.actif === N + 1 && f.refus === N + 2 && f.cause === 'demarrage', f); ck('pas retéléchargée', f.pret === 0 && (await chercher()).pret === 0);
  await js("document.querySelector('#btn-settings').click()"); await wait(2500); await shot('07_ecartee'); await donnees('après la version cassée'); await alertes(N + 1, 'après la version cassée');
});

await etape(`Version ${N + 2} : appli fermée aussitôt, deux fois`, async () => {
  await js('Native.majGet()'); ck('de nouveau prête', (await etat()).pret === N + 2);
  for (let k = 1; k <= 2; k++) { await fermer(); await ouvrir(); await attendre(`self.APP_VERSION && self.APP_VERSION.n === ${N + 2}`, 30000); log('lancement', k, ': version', N + 2, 'sans démarrage'); }
  await fermer(); await ouvrir(N + 1); await wait(3000); const e = await etat(); ck(`troisième lancement : version ${N + 1}`, e.actif === N + 1 && e.refus === N + 2, e);
});

await etape(`Version ${N + 3}, légère, après une version cassée ; sortie en cours`, async () => {
  enLigne = N + 3; const e = await chercher(); ck('prête', e.pret === N + 3, e);
  await js('Native.majHold(true)'); await fermer(); await ouvrir(N + 1); await wait(2500); let f = await etat(); ck('pas de changement pendant une sortie', f.actif === N + 1 && f.pret === N + 3, f);
  await fermer(); await ouvrir(N + 3); await wait(3000); f = await etat(); ck('au lancement suivant', f.actif === N + 3 && f.avant === N + 1 && f.refus === 0, f); log('dossiers :', dossiers()); await donnees('au lancement suivant'); await alertes(N + 3, 'au lancement suivant');
});

await etape('Sans réseau', async () => {
  sh('svc wifi disable'); sh('svc data disable'); await wait(3000); await fermer(); await ouvrir(N + 3); await attendre('window.__app.Maj.err === true', 30000); ck('démarre, sans message', (await bandeau()) === ''); await shot('08_sans_reseau');
  sh('svc wifi enable'); sh('svc data enable'); await wait(8000);
});

await etape(`Version ${N + 4}, complète : autorisation, téléchargement, installation`, async () => {
  enLigne = N + 4; let e; for (let k = 0; k < 8 && !(await js('window.__app.Maj.d?.n') === N + 4); k++) { e = await chercher(); await wait(1500); }
  ck('annoncée, rien de téléchargé', (await bandeau()).startsWith(`Version ${N + 4} à installer`) && e.pret === 0, await bandeau());
  await js("document.querySelector('#db-maj').click()"); await wait(800); await shot('09_fenetre'); js("document.querySelector('#maj-go').click()").catch(() => { }); await wait(3000);
  const a = await toucher(/allow from this source|autoriser cette source/i, '10_autorisation'); ck('autorisation demandée par Android', !!a, a); await shot('11_autorisee'); sh('input keyevent KEYCODE_BACK'); await wait(1500);
  const u = await toucher(/^(update|install|mettre à jour|installer)$/i, '12_confirmer', 30); ck('Android demande confirmation', !!u, u);
  for (let k = 0; k < 40 && code() !== N + 4; k++) await wait(1500);
  ck('APK installé', code() === N + 4, code()); await wait(2000); const o = await toucher(/^(open|ouvrir)$/i, '13_installe', 6); log('bouton d\'ouverture :', o || 'absent'); if (!o) sh(`am start -n ${PKG}/.MainActivity`);
  await wait(3000); await brancher(); await attendre(pret(N + 4), 90000); await wait(3500);
  const f = await etat(); ck('fichiers du nouvel APK', f.apk === N + 4 && f.actif === 0 && f.pret === 0, f); log('dossiers :', dossiers() || '(aucun)'); await shot('14_nouvel_apk'); await donnees('après le nouvel APK'); await alertes(N + 4, 'après le nouvel APK');
});

if (existsSync(`${TMP}reel.apk`)) await etape('Vraie adresse : version publiée, sans rien toucher', async () => {
  const n = +readFileSync(`${TMP}reel.txt`, 'utf8'); adb('uninstall', PKG); log(adb('install', '-g', `${TMP}reel.apk`).trim());
  await ouvrir(n - 1); await attendre(`window.__app.Maj.e?.pret === ${n}`, 60000); ck(`version ${n} téléchargée toute seule`, true, await etat()); await wait(1000); await shot('15_vraie_adresse');
  await fermer(); await ouvrir(n); await wait(3000); const e = await etat(); ck(`version ${n} au lancement suivant`, e.apk === n - 1 && e.actif === n && e.refus === 0, e); await shot('16_vraie_version'); await alertes(n, 'venu de la vraie adresse');
}); else log('\npas d\'essai avec la vraie adresse');

writeFileSync(OUT + 'journal.txt', adb('logcat', '-d', '-s', 'Maj', 'AndroidRuntime'));
log(`\n${ko ? ko + ' ÉCHEC(S)' : 'TOUT EST BON'}`);
process.exit(ko ? 1 : 0);
