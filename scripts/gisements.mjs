// État des zones de Saint-Jacques et alertes sanitaires (data/gisements.json) : lecture et modifications sûres.
// Utilisé par la vérification programmée du 1er et du 15 du mois. L'appli relit ce fichier en ligne à chaque ouverture.
const AIDE = `
  node scripts/gisements.mjs                                       état du fichier et prochains jours possibles à pied
  node scripts/gisements.mjs verifie                               rien n'a changé : met à jour la date de vérification
  node scripts/gisements.mjs fin <zone> <AAAA-MM-JJ> "<note>"      fermeture annoncée : dernier jour où la pêche est ouverte
  node scripts/gisements.mjs ferme <zone> "<note>"                 zone fermée dès maintenant
  node scripts/gisements.mjs rouvre <zone> "<note>"                zone ouverte de nouveau
  node scripts/gisements.mjs alerte <lieu> <especes> <AAAA-MM-JJ> "<texte>"   ramassage interdit pour raison sanitaire depuis ce jour (especes : sj, huitre ou sj,huitre)
  node scripts/gisements.mjs fin-alerte <lieu> <AAAA-MM-JJ>        dernier jour de l'alerte sanitaire

  zones : b1n (Saint-Vaast, Réville, Barfleur), b1s (sud de Quinéville), nord, ouest (Portbail)
  lieux : gm-hougue (Saint-Vaast), gm-portbail (Portbail)
  La note est lue par l'utilisateur dans l'appli : une ou deux phrases courtes, en français, avec la date et la source.
  Option --jour AAAA-MM-JJ : fait comme si on était ce jour-là (essais).`;
import { readFileSync, writeFileSync } from 'node:fs';
const R = new URL('..', import.meta.url), F = new URL('data/gisements.json', R), J = p => JSON.parse(readFileSync(new URL(p, R), 'utf8'));
globalThis.self = globalThis; (0, eval)(readFileSync(new URL('core.js', R), 'utf8'));
const C = globalThis.Core, H = C.H, args = process.argv.slice(2), k = args.indexOf('--jour');
let now = Date.now(); if (k >= 0) { now = C.midnight(args[k + 1]) + 10 * H; args.splice(k, 2); }
const jour = C.ymd(now), [cmd, ...a] = args, stop = m => { console.error('Erreur : ' + m + '\n' + AIDE); process.exit(1); };
const date = s => { if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '') || C.ymd(C.midnight(s) + 12 * H) !== s) stop(`date invalide : ${s}`); return s; };
const j = J('data/gisements.json'), lieux = J('data/apied.json').lieux;
C.Tides.init(J('data/tides.json'));
const zone = id => j.zones[id] || stop(`zone inconnue : ${id}`), lieu = id => lieux.find(l => l.id === id) || stop(`lieu inconnu : ${id}`);
const note = s => { if (!s || s.length < 15 || s.length > 260) stop('note absente, trop courte ou trop longue (15 à 260 caractères)'); return s; };
const prochaine = () => { for (let d = 1; d < 40; d++) { const s = C.ymd(C.midnight(jour) + (12 + 24 * d) * H); if (/-(01|15)$/.test(s)) return s; } };   // prochain passage de la vérification
const plus = (s, n) => C.ymd(C.midnight(s) + (12 + 24 * n) * H);

if (cmd === 'aide' || cmd === '--aide') { console.log(AIDE); process.exit(0); }
if (cmd) {
  if (cmd === 'fin') { const z = zone(a[0]); z.fin = date(a[1]); if (z.fin > z.au || z.fin < z.du) stop('date hors de la saison'); z.note = note(a[2]); delete z.doute; delete z.ferme; }
  else if (cmd === 'ferme') { const z = zone(a[0]); z.ferme = true; z.note = note(a[1]); delete z.doute; delete z.fin; }
  else if (cmd === 'rouvre') { const z = zone(a[0]); delete z.ferme; delete z.fin; z.note = note(a[1]); z.doute = plus(prochaine(), 1); }
  else if (cmd === 'alerte') {
    lieu(a[0]); const e = (a[1] || '').split(','); if (!e.length || e.some(x => !['sj', 'huitre'].includes(x))) stop('espèces : sj, huitre ou sj,huitre');
    j.alertes = (j.alertes || []).filter(x => !(x.lieu === a[0] && !x.au)).concat({ lieu: a[0], especes: e, du: date(a[2]), txt: note(a[3]) });
  } else if (cmd === 'fin-alerte') { lieu(a[0]); const x = (j.alertes || []).filter(x => x.lieu === a[0] && !x.au); if (!x.length) stop('pas d\'alerte en cours pour ce lieu'); for (const y of x) y.au = date(a[1]); }
  else if (cmd !== 'verifie') stop(`commande inconnue : ${cmd}`);
  // chaque passage confirme les zones ouvertes jusqu'au lendemain du passage suivant ; au-delà, l'appli dit « ouverture à confirmer »
  for (const z of Object.values(j.zones)) if (!z.ferme && !z.fin && z.doute) { const d = plus(prochaine(), 1); if (d > z.doute) z.doute = d; }
  j.verifie = jour; j.maj = `${jour}T${C.fmtTime(now).replace('h', ':')}`;
  if (!C.Gis.init(j)) stop('fichier incohérent');
  for (const id of ['b1n', 'b1s', 'nord', 'ouest']) if (!j.zones[id]) stop(`zone manquante : ${id}`);
  writeFileSync(F, JSON.stringify(j, null, 1) + '\n');
  console.log(`data/gisements.json enregistré (${cmd}), daté du ${j.maj}.\n`);
}
C.Gis.init(j);
console.log(`Vérifié le ${j.verifie}, saison ${j.saison}. Prochain passage : ${prochaine()}.`);
for (const id of Object.keys(j.zones)) { const g = C.Gis.state(id, now); console.log(`- ${id} (${g.z.nom}) : ${g.s}${g.z.fin ? `, dernier jour ouvert ${g.z.fin}` : ''}${g.z.doute ? `, sûr jusqu'au ${plus(g.z.doute, -1)}` : ''}\n    « ${g.z.note} »`); }
console.log(j.alertes?.length ? 'Alertes sanitaires :\n' + j.alertes.map(x => `- ${x.lieu} (${x.especes}) du ${x.du} au ${x.au || '…'} : ${x.txt}`).join('\n') : 'Alertes sanitaires : aucune.');
console.log('Prochains jours possibles :');
for (const d of C.piedDays(lieux, now, 14)) console.log(`- ${C.dayLabel(C.midnight(d.day) + 12 * H)} (${d.day}) : ` + d.items.map(s => `${s.l.nom} ${C.fmtTime(s.arr)} → ${C.fmtTime(s.ret)}, ${s.esp.map(e => C.PIED_ESP[e]).join(' et ')}, coef. ${s.coef}${s.doute ? ', à confirmer' : ''}`).join(' | '));
