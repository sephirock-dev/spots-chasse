// Prépare ce que l'appli ira chercher sur la branche « apk » : maj.json, les fichiers de la version (www-<n>/) et l'APK.
// Un dossier par version : pas de mélange avec des fichiers plus anciens gardés en mémoire par le serveur.
// Usage : node scripts/publier-maj.mjs <fichier.apk> <dossier>
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const [apk, out] = process.argv.slice(2), nom = 'spots-chasse-debug.apk';
const m = JSON.parse(readFileSync('www/maj.json', 'utf8')), b = readFileSync(apk);
mkdirSync(out, { recursive: true });
cpSync(apk, `${out}/${nom}`);
cpSync('www', `${out}/www-${m.n}`, { recursive: true });
m.apk = { nom, octets: b.length, sha256: createHash('sha256').update(b).digest('hex') };
writeFileSync(`${out}/maj.json`, JSON.stringify(m));
console.log(`version ${m.n} : ${Object.keys(m.fichiers).length} fichiers, APK de ${b.length} octets`);
