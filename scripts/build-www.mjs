// Prépare le dossier www/ copié dans l'app Android par « npx cap sync » :
// les fichiers du site (inchangés), la tâche de fond (core.js + runners/weekend.js, lancés par runners/amorce.js)
// et maj.json, qui permet à l'appli de se mettre à jour par elle-même (Maj.java).
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
const OUT = 'www';
rmSync(OUT, { recursive: true, force: true });
mkdirSync(`${OUT}/runners`, { recursive: true });
for (const f of ['index.html', 'style.css', 'version.js', 'core.js', 'native.js', 'app.js', 'manifest.webmanifest']) cpSync(f, `${OUT}/${f}`);
for (const d of ['vendor', 'icons', 'data']) cpSync(d, `${OUT}/${d}`, { recursive: true });

const { APP_VERSION: { n, date }, APP_HISTORIQUE } = new Function(`const self = {}; ${readFileSync('version.js', 'utf8')}; return self;`)();
const code = `const VERSION_ALERTES = ${n};\n` + readFileSync('core.js', 'utf8') + '\n' + readFileSync('runners/weekend.js', 'utf8');
writeFileSync(`${OUT}/runners/alertes.js`, code);
writeFileSync(`${OUT}/runners/weekend.js`, `/* Généré par scripts/build-www.mjs : runners/amorce.js, core.js et runners/weekend.js. Ne pas modifier ici. */
const VERSION_APK = ${n};\nfunction CODE_APK() {\n${code}\n}\n` + readFileSync('runners/amorce.js', 'utf8'));

// empreintes : l'appli ne télécharge que les fichiers qui changent, et vérifie chacun
const sha = b => createHash('sha256').update(b).digest('hex');
const noms = readdirSync(OUT, { recursive: true, withFileTypes: true }).filter(d => d.isFile()).map(d => `${d.parentPath}/${d.name}`.slice(OUT.length + 1).replaceAll('\\', '/')).sort();
const fichiers = Object.fromEntries(noms.map(f => { const b = readFileSync(`${OUT}/${f}`); return [f, [sha(b), b.length]]; }));
// partie Android : quand cette empreinte change, la version demande un nouvel APK
const natifs = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z', 'android', 'capacitor.config.json', 'package-lock.json', 'runners/amorce.js']).toString().split('\0').filter(Boolean).sort();
const natif = sha(natifs.map(f => `${f} ${sha(readFileSync(f))}`).join('\n')).slice(0, 16);
writeFileSync(`${OUT}/maj.json`, JSON.stringify({ n, date, natif, nouveautes: APP_HISTORIQUE.slice(0, 12), fichiers }));
console.log(`www/ prêt : version ${n}, partie Android ${natif}`);
