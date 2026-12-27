// Prépare le dossier www/ copié dans l'app Android par « npx cap sync » :
// les fichiers du site (inchangés) + la tâche de fond runners/weekend.js assemblée avec core.js.
import { cpSync, mkdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
const OUT = 'www';
rmSync(OUT, { recursive: true, force: true });
mkdirSync(`${OUT}/runners`, { recursive: true });
for (const f of ['index.html', 'style.css', 'version.js', 'core.js', 'native.js', 'app.js', 'manifest.webmanifest']) cpSync(f, `${OUT}/${f}`);
for (const d of ['vendor', 'icons', 'data']) cpSync(d, `${OUT}/${d}`, { recursive: true });
writeFileSync(`${OUT}/runners/weekend.js`,
  '/* Généré par scripts/build-www.mjs : core.js puis runners/weekend.js. Ne pas modifier ici. */\n'
  + readFileSync('core.js', 'utf8') + '\n' + readFileSync('runners/weekend.js', 'utf8'));
console.log('www/ prêt');
