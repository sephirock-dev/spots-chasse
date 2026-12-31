# Spots chasse – Cotentin

Web app installable (PWA) pour la chasse sous-marine et le ramassage de coquilles Saint-Jacques en apnée dans le Cotentin : côte ouest du havre de Saint-Germain-sur-Ay à Goury, côte nord jusqu'à Barfleur, côte est jusqu'à la baie des Veys (Utah Beach, pointe de Brévands) et aux îles Saint-Marcouf. Les eaux de Jersey (Écréhou) et la côte du Calvados ne sont pas couvertes.

**Adresse :** https://sephirock-dev.github.io/spots-chasse/
Sur Android, ouvrez l'adresse dans Chrome puis menu ⋮ → « Installer l'application » (ou « Ajouter à l'écran d'accueil »).

## Fonctions

- **Carte des spots** : 2 855 zones classées Saint-Jacques, homard ou poisson, et par niveau (débutant, intermédiaire, confirmé). En haut, le **jour et l'heure affichés** : courbe de marée du jour à faire glisser, choix parmi 7 jours, chacun avec la note de son meilleur créneau (favoris, sinon spots à l'écran) ; choisir un jour place la carte à l'heure de ce créneau. Raccourcis « Meilleur », basse mer et pleine mer ; bouton « Maintenant ». Les étiquettes, la profondeur au doigt, le trajet, les flèches de courant et la fiche du spot suivent cette heure ; « Voir sur la carte » depuis le Conseil ouvre la carte à l'heure du meilleur créneau. Une ligne de types (Saint-Jacques, Homard, Poisson) et un bouton **Filtres** : niveau, favoris, vérifiés, faible profondeur (moins de 2 m à l'heure affichée) et **étiquettes sur les zones** : visibilité estimée en mètres (par défaut), profondeur à l'heure affichée, score du Conseil, ou aucune ; les zones gardent la couleur de leur type. Fond photo aérienne IGN ou OpenStreetMap, couches Shom (relief Litto3D, natures de fond), balisage OpenSeaMap, zones réglementées, épaves, câbles.
- **Conseil : distance de chez moi** : filtre « Distance de chez moi » (moins de 10, 20, 30 ou 45 km, à vol d'oiseau) et distance affichée sur chaque résultat. Le domicile se règle dans Réglages › Domicile (recherche d'adresse dans la Base Adresse Nationale via le service de géocodage de l'IGN, ou position actuelle) ; il reste dans le téléphone et n'est jamais écrit dans le dépôt.
- **Fiche spot** : profondeur réelle maintenant et à la prochaine basse mer (sonde + marée), courant heure par heure avec les étales du jour, visibilité estimée en mètres, navigation (bande des 300 m, chenal proche), accès depuis la terre, webcams proches, composition du fond, relief, courant maximal, exposition au vent. Boutons « Je pars ici », « Favori », « Préparer hors ligne ».
- **Bande des 300 m et chenaux** : la bande littorale se compte depuis le bord de l'eau. Pour chaque spot, distance au bord de l'eau selon la hauteur de marée (trait de côte Shom à pleine mer, estran Litto3D relié à la côte jusqu'à 0, 1,5, 3, 4,5 et 6 m au-dessus du zéro) ; la fiche et le Conseil signalent un spot hors de la bande à l'heure dite (bateaux non tenus de ralentir). Couche « Bande des 300 m et chenaux » : limites à pleine mer et à basse mer de vives-eaux, chenaux d'accès aux ports (marques latérales Shom reliées entre elles, passes de Cherbourg) et zones portuaires. Un spot situé dans un chenal ou un port est signalé et pénalisé dans le Conseil.
- **Courants sur la carte** : couche « Courants de marée (flèches) » : flèches de l'atlas Shom à l'heure affichée (vers où va le courant, couleur selon la force, vitesse en nœuds en zoomant), sans panneau : faire glisser la courbe de marée en haut les fait tourner. Légende des couleurs dans Couches.
- **Courants** : atlas de courants de marée 2D du Shom (Manche, maille 2 km, pleine mer de Cherbourg ± 6 h, coefficients 45 et 95 interpolés), ramené sur chaque spot à la vitesse maximale Shom de l'endroit. Graphique de 6 h à 22 h, sens du courant et étales ; le Conseil en tient compte à l'heure du créneau.
- **Profondeur au doigt** : toucher la carte donne la profondeur maintenant, à la prochaine basse mer et à la prochaine pleine mer. « Tracer un trajet » donne la distance, le temps de palmes et le profil du fond. Données : Litto3D (laser, 5 m) et, dans les trous ou plus au large, sondes des levés bathymétriques du Shom (1900-2019) recalées sur Litto3D.
- **Accès depuis la terre** : plage ou cale la plus proche du spot, parking, toilettes, douche et point d'eau (OpenStreetMap, interrogé en ligne et gardé 60 jours) ; l'itinéraire mène au parking.
- **Je pars** : message tout prêt (lieu avec lien de carte, heure de retour, binôme, consigne d'alerte avec le 196) envoyé par SMS ou une autre appli ; bandeau « Retour prévu » et bouton « Je suis rentré ».
- **Hors ligne** : marées, courants, profondeurs et spots marchent sans réseau ; « Préparer hors ligne » télécharge la photo aérienne IGN sur 2,5 km autour, la météo et les accès.
- **Favoris et alerte du week-end** : étoile dans la fiche, filtre « ★ Favoris », résumé du week-end en haut du Conseil du jeudi au dimanche, notification le jeudi soir (synchronisation périodique, app installée).
- **Après plongée** : on note le fond observé, ce qu'on a vu, la visibilité ; le spot passe en « vérifié » et le conseil en tient compte.
- **Compte-rendu de sortie** : à la fin d'une sortie GPS (ou après l'import d'un GPX), résumé (durée, distance, prises) et, pour chaque spot traversé (temps passé d'après la trace), visibilité, fond et courant en deux touches. Les réponses deviennent des observations du spot (vérifié, visibilité, calage satellite). Aussi accessible depuis la sortie dans l'onglet Sorties.
- **Visibilité estimée en mètres** (fiche, conseil, bouton « Visibilité » de la carte) : base satellite (profondeur de Secchi, voir ci-dessous) multipliée par un rapport visibilité horizontale / Secchi (0,6 par défaut, calé ensuite sur vos relevés), prolongée jusqu'à l'heure dite par le modèle de l'app : houle des 72 h passées sur le spot (selon son exposition, sa profondeur et son fond), pluie des 48 h, coefficient de marée et saison du plancton. Le poids du satellite baisse avec l'âge de l'image. Les visibilités notées après plongée (même spot ou spots voisins, pendant 4 jours) corrigent ensuite l'estimation. Catégories : bonne (> 5 m), moyenne (3 à 5 m), médiocre (1,5 à 3 m), mauvaise (< 1,5 m).
- **Clarté satellite** : la tâche GitHub `.github/workflows/clarte.yml` (`satellite/clarte.py`) tourne trois fois par jour. Elle lit la profondeur de Secchi (ZSD) de Copernicus Marine par son service WMTS public (sans compte) : produit Atlantique 1 km (OCEANCOLOUR_ATL_BGC_L3_NRT_009_111), sinon mondial 4 km, sinon mondial 4 km « sans trous » (L4). Les tuiles de la zone sont décodées (niveaux de gris étalonnés à chaque passage par GetFeatureInfo, écart type de quelques cm), puis chaque spot reçoit la valeur du pixel le plus proche (3 km au plus) pour les derniers jours. Résultat : `clarte.json` sur la branche `clarte`, lu par l'app et par la tâche de fond. Couche « Transparence de l'eau (satellite) » pour voir l'image.
- **Mes spots** : appui long sur la carte pour créer un spot perso.
- **Conseil** : classement des spots sur 7 jours selon la cible et le niveau, avec le meilleur créneau. Combine profondeur réelle, vent et houle (Open-Meteo : Météo-France jusqu'à 4 jours, puis ECMWF), exposition du spot, courant à l'heure dite, visibilité estimée et vos prises passées. Créneaux de jour uniquement. En haut, bandeau des 7 jours (vert = score de 50 ou plus, orange 30 à 50, rouge en dessous) sur vos favoris, ou sur la cible et le niveau choisis, avec le prochain bon créneau ; un appui sur un jour l'affiche.
- **Quoi chasser ce mois-ci** : sous les résultats du Conseil, les espèces de la cible pour le mois du jour choisi (présence près des côtes : rare, possible, bonne période, pleine saison), avec maille, quota, période de fermeture (d'après les règles des réglages) et vos prises du même mois ; calendrier de l'année pour toutes les espèces.
- **Alerte « ça passe au vert »** : dès qu'un créneau favorable apparaît sur un favori dans les 4 jours, n'importe quel jour, une notification (une seule par spot et par jour).
- **Notification touchée** : l'app s'ouvre sur une fenêtre avec le contenu complet de la notification (titre, texte entier, puis chaque créneau : jour, heure, spot, note, visibilité). Toucher un spot l'ouvre à l'heure du créneau. Le contenu voyage avec la notification (champ `actionTypeId` de la tâche de fond, `data` du service worker dans la version web), y compris quand l'app était fermée.
- **Webcams** : les webcams publiques les plus proches du spot (Windy, Windfinder…), listées dans `data/webcams.json`.
- **Espèces** (onglet) : 32 fiches (coquillages et céphalopodes, crustacés, poissons, espèces à éviter), à filtrer par « En apnée » ou « À pied » (`mode` : apnee, pied, deux), avec une photo sous licence libre (Wikimedia Commons, auteur et licence sur la fiche), les critères pour reconnaître l'espèce et ne pas la confondre, la réglementation de la Manche et son état du jour (taille minimale et façon de mesurer, quantité par jour, période, marquage, RecFishing), l'habitat, la profondeur, la saison mois par mois, la technique, vos prises (nombre, plus grande, meilleurs spots et mois) et les liens DORIS et Wikipédia ; boutons « Voir les spots » (la carte n'affiche que les zones qui conviennent à l'espèce, par type de zone ou par nature du fond — sable ou vase pour la sole et la plie, sable ou gravier pour le turbot, roche et sable mêlés pour la dorade grise, le rouget et la seiche —, en une seule couleur, avec un bouton ✕ pour revenir aux types) et « Ajouter une prise ». Les fiches de pêche à pied (coque, palourde, amande de mer, couteau, moule, huîtres, bigorneau, patelle, bouquet, crevette grise, crabe vert) ajoutent où l'espèce est signalée dans le Cotentin et, pour les coquillages, une carte « Avant d'en manger » (interdictions permanentes de l'ARS, sens du classement sanitaire A, B, C ou non classé, liens vers l'atlas et les alertes). `apnee` ajoute une carte de consignes sous l'eau (huîtres : parcs, quotas avec les Saint-Jacques) ; `poids_min_g` remplace la taille quand la règle est un poids (poulpe, 750 g). En tête : les règles générales de la chasse sous-marine et de la pêche à pied, avec leurs sources. Réglementation vérifiée le 26/12/2026 (`RULES_CHECKED` dans app.js) : périodes, quantités et outils (`outils`, `outils_pied`) dans le texte signé de l'arrêté préfectoral Manche n° 116/2026, tailles de l'arrêté du 26/10/2012 modifié le 6/1/2026, classement sanitaire du 4/11/2026 ; règles 2026 du bar et du lieu jaune et marquage vérifiés le 21/12/2026 ; à revérifier chaque année. Le bigorneau et la patelle ne sont pas cités par l'arrêté. Photos : workflow `especes.yml` (`pipeline/especes.py`, choix dans `pipeline/especes_choix.json`, branche `especes`), puis `pipeline/especes_build.py` assemble `data/especes.json` et `data/especes/*.jpg` à partir de `pipeline/especes_textes.json`.
- **Prise pendant une sortie** : bouton « + Ajouter une prise » (vue Sorties, et « + Prise » sur la carte) tant qu'une sortie est en cours : espèce, nombre, Enregistrer. La prise reçoit la position GPS du moment et la hauteur d'eau sur le fond à cette heure (relief + marée) ; elle est étiquetée sur la carte et listée dans la sortie. À la fin de la sortie, elle est recalée sur la trace.
- **Pêche à pied, en famille** (bouton « Pêche à pied » du Conseil) : avec de jeunes enfants, outil des parents. Prochains créneaux de tous les jours, ou des mercredis et week-ends seulement, de jour (arrivée 1 h avant la basse mer, on remonte à la basse mer, consigne des Sauveteurs en mer ; si la nuit ou 18h30 arrive avant, créneau avancé de 1 h 30 au plus, mer descendante et plage d'au moins 50 m), les jours sans créneau étant expliqués dans la liste, sur 12 plages en pente douce. Une sortie n'est proposée que si au moins une des espèces recherchées (liste « Vous cherchez », réglage `famGouts`) est à portée, de saison, ouverte et bonne à garder ; sa note sur 100 (`famInteret`) compte ces espèces (coefficient juste suffisant ou large, saison, certitude ; les espèces de toutes les marées, comme le bigorneau, comptent moins : `FAM_POIDS`), puis la météo (ressenti, vent, pluie, orage, vagues sur la plage). Les plages sont classées par note, puis selon la distance du domicile ; les jours sans intérêt tiennent en une ligne, avec « Voir quand même ». Au-delà de 7 jours, la marée seule, avec la date où la météo arrive. Fiche de plage : carte avec la zone où rester (vert) et les endroits que la mer entoure en premier (rouge), position actuelle, ce qu'on peut trouver ce jour-là selon le sol, le mois et le coefficient, chaque nom ouvrant sa fiche espèce (à portée, mer pas assez basse avec la prochaine date suffisante, ou pas la saison ; déduit du sol et des espèces signalées par secteur, pas inventorié), dangers, parking, toilettes et jeux proches (relevé OpenStreetMap fourni avec l'appli, rafraîchi en ligne tous les 60 jours), quoi emporter, règles et liens sanitaires de l'ARS. « M'alerter » programme une longue vibration à l'heure de remonter (app Android), avec un rappel 10 min après sans réponse.
- **Coefficient par espèce** (`Core.COEF`) : coefficient de marée à partir duquel chaque espèce se ramasse à pied, affiché dans la liste « À pied », dans les fiches et dans le tableau « Quel coefficient pour quoi ? », avec la prochaine basse mer de jour suffisante, hors fermeture. Ce sont des repères tirés de guides (la-peche-a-pied.fr, monestran.fr), sauf l'ormeau (100, arrêté n° 116/2026). Quand on remonte avant la basse mer, la hauteur d'eau à cette heure est ramenée au coefficient équivalent (`Core.coefSea` : droite ajustée par port, écart habituel de 2 à 5 points).
- **Pêche à pied, Saint-Jacques et huîtres** (second onglet) : entre adultes, aux grandes marées. Prochains jours possibles à Saint-Vaast (plage de la Hougue) et Portbail : heure d'arrivée, heure où l'on remonte (basse mer, ou avant la nuit), coefficient, météo ; carte avec le bas de plage atteignable (vert), les rochers à huîtres (orange) et les bancs isolés par la mer (rouge), dangers du lieu, vérifications de la veille, règles, alerte « on remonte ». Le prochain jour est mis en avant en haut du Conseil et dans la liste « En famille ». Alertes trois jours avant chaque grande marée et la veille du meilleur jour, à 18 h (app Android : notifications datées d'avance, reprogrammées à chaque ouverture, sans réseau ni tâche de fond).
- **Gisements de Saint-Jacques ouverts ou fermés** : `data/gisements.json`, relu en ligne à chaque ouverture (la version la plus récente gagne, champ `maj`). Un spot en zone fermée est gris, étiqueté « fermé », sans note, et sa fiche le dit.
- **Version** : numéro et date en haut des Réglages, avec ce qui a changé et la comparaison avec la version en ligne. `version.js` est la seule source : infos Android (`versionCode`, `versionName`) et cache du site en découlent. À augmenter à chaque livraison.
- **Carnet de prises** : espèce, nombre, taille, photo, spot ; alertes taille minimale, quota du jour et période de fermeture. Règles modifiables dans les réglages. Chaque prise est placée sur la trace GPS de la sortie (ou du GPX importé ensuite) et garde les conditions du moment (coefficient, marée, vent, houle, courant, visibilité) ; couche « Mes prises » et statistiques (espèces, meilleurs spots, conditions de réussite à partir de 5 prises).
- **Sorties** : trace GPS du téléphone (écran allumé) ou import d'un GPX (montre Garmin, mode nage en eau libre) ; spots traversés et prises associées.
- **Sauvegarde** : stockage protégé contre le nettoyage automatique de Chrome, rappel quand des données ne sont pas sauvegardées, « Sauvegarder » vers Drive ou une messagerie (fichier .txt au format JSON), export/import JSON complet, export CSV des prises.

Les données personnelles (prises, photos, sorties, observations) restent dans le téléphone (IndexedDB). Le dépôt et le site sont publics : ils ne contiennent que le code et des données publiques.

## App Android (Capacitor)

Le même code (`index.html`, `core.js`, `native.js`, `app.js`, données) tourne aussi dans une app Android native. Une modification du site passe dans l'app à la compilation suivante. Ce que l'app ajoute par rapport au site :

- **Sortie GPS écran éteint** : service au premier plan, notification « Sortie en cours » ; le téléphone peut rester dans un boîtier étanche sur la bouée. Au début de chaque sortie (et dans Réglages › Trace GPS écran éteint), l'app vérifie les réglages d'Android qui peuvent couper la trace (optimisation de la batterie, batterie « Restreinte », économie d'énergie, position approximative, notifications) et ouvre en une touche la fenêtre qui les corrige ; module natif `FiabilitePlugin` (MainActivity). Si l'app est fermée pendant une sortie, la trace reprend à la réouverture (sortie restée ouverte moins de 3 h).
- **Alertes fiables** : tâche de fond (Background Runner) lancée par Android toutes les 6 h environ : alerte du week-end (entre jeudi 17h et samedi 9h) et alerte « ça passe au vert ». Elle télécharge les spots, marées et courants depuis le site GitHub Pages, la clarté satellite depuis la branche `clarte` et la météo depuis Open-Meteo.
- **Rappel « heure de retour dépassée »** : notification programmée 10 min après l'heure de retour indiquée dans « Je pars ».
- **Alerte « on remonte »** (En famille) : alarme de type réveil (`setAlarmClock`, permission `USE_EXACT_ALARM`), exacte écran éteint et en veille profonde ; environ 7 s de vibration avec l'usage « alarme », donc aussi en mode silencieux, puis notification avec le bouton « On est remontés » et un seul rappel. Alarme remise en place après un redémarrage. Module natif `RetourPlugin`, `Retour`, `RetourReceiver`. Essayée à chaque changement du code Android dans un téléphone simulé par `.github/workflows/essai-alerte.yml` (`scripts/essai-alerte.mjs`, résultat sur la branche `essais`).
- **Sauvegarde automatique** dans `Documents/SpotsChasse` du téléphone (`sauvegarde-auto.json` et une copie datée par jour), conservée même si l'app est désinstallée.
- Bouton retour d'Android, itinéraires ouverts dans Maps, partage natif, fonds de carte gardés en cache sans service worker.

### Compiler et installer depuis le PC

1. Installer **Node.js 24** (LTS) et **Android Studio**.
2. `git clone https://github.com/sephirock-dev/spots-chasse.git`, puis dans le dossier : `npm ci`.
3. Sur le téléphone : Paramètres → À propos du téléphone → appuyer 7 fois sur « Numéro de build » ; puis Options pour les développeurs → « Débogage USB ». Brancher le téléphone en USB et accepter l'empreinte du PC.
4. `npm run android` : prépare `www/`, synchronise le projet Android et ouvre Android Studio. Choisir le téléphone puis ▶ Run.
5. Au premier lancement : autoriser la position (« Pendant l'utilisation de l'appli » suffit, le suivi écran éteint passe par la notification) et les notifications. Dans Paramètres → Applications → Spots chasse → Batterie : « Non restreinte », sinon certains téléphones arrêtent le suivi et la tâche de fond.

Mise à jour depuis le PC : `git pull`, `npm ci`, `npm run android`, ▶ Run. Les données de l'app sont conservées : toutes les compilations de test portent la même signature (clé `android/app/debug.keystore`, mot de passe public « android » ; pour une diffusion sur le Play Store, créer une clé privée gardée hors du dépôt).

### APK compilé par GitHub

À chaque modification, `.github/workflows/android.yml` compile l'APK de test et le publie sur la branche `apk` (`spots-chasse-debug.apk`, avec `STATUT.txt` et le journal `build-log.txt`). Lien direct : https://github.com/sephirock-dev/spots-chasse/raw/apk/spots-chasse-debug.apk — pour l'installer sans PC, autoriser le navigateur ou l'appli Fichiers à installer des applis inconnues.

### Mise à jour par l'appli (à partir de la version 28)

L'appli lit `maj.json` sur la branche `apk` à l'ouverture (au plus une fois par demi-heure) et compare le numéro publié au sien.

- **Version légère**, le cas courant : seuls des fichiers du site embarqué changent. L'appli télécharge ces fichiers seulement (dossier `www-<n>/`), vérifie l'empreinte SHA-256 de chacun, puis s'ouvre sur cette version au lancement suivant, au retour après dix minutes d'absence, ou tout de suite avec « Utiliser ». Jamais pendant une sortie.
- **Version complète** : la partie Android a changé (`android/`, `capacitor.config.json`, `package-lock.json` ou `runners/amorce.js` ; empreinte `natif` calculée par `scripts/build-www.mjs`). L'appli affiche « à installer » : le bouton télécharge l'APK et l'ouvre avec l'installateur d'Android, qui demande une fois l'autorisation d'installer.
- **Version qui ne démarre pas** (pas de confirmation 15 s après l'ouverture, ou deux lancements de suite) : l'appli revient à la précédente et ne la reprend plus toute seule. Retour possible à la main : Réglages → « ce qui a changé » → « Revenir à la version … ».
- La tâche de fond lit son script dans l'APK. `Maj.java` lui laisse le code des alertes de la version en service (`runners/alertes.js`), que `runners/amorce.js` préfère s'il est plus récent.

Pour livrer : augmenter `n` dans `version.js` et ajouter une ligne à l'historique, puis pousser sur `main` ; sans nouveau numéro, l'appli ne voit rien. Code : `Maj.java`, `MajPlugin.java`, et `majCheck` dans `app.js`. Essai complet dans un Android simulé : `.github/workflows/essai-maj.yml` (résultat sur la branche `essais-maj`), aussi lancé en poussant sur une branche `essai-maj`.

### Passer du site à l'app

Le site et l'app ont chacun leur stockage. Sur le site : Réglages → Sauvegarder ; dans l'app : Réglages → Importer, puis n'utiliser que l'app.

### Organisation du code

- Racine : le site (GitHub Pages). `native.js` regroupe les appels aux modules Android ; `app.js` ne s'en sert que si `Native.isNative`.
- `runners/weekend.js` : tâche de fond. Moteur QuickJS, sans DOM, Intl ni atob : `core.js` a des solutions de repli (heure d'été de Paris, décodage base64) testées dans QuickJS.
- `scripts/build-www.mjs` copie le site dans `www/`, assemble `core.js` + la tâche de fond et écrit `maj.json` (empreintes) ; `npx cap sync android` copie `www/` dans le projet `android/`.
- Modules : `@capacitor-community/background-geolocation`, `@capacitor/background-runner`, `@capacitor/local-notifications`, `@capacitor/filesystem`, `@capacitor/share`, `@capacitor/app`, `@capacitor/app-launcher` (Capacitor 9).

## Comment les spots sont calculés

Script `pipeline/spots.py`, à partir des données ouvertes du Shom :

1. Relief Litto3D Normandie (lidar 2016-2018, maille 5 m), altitudes IGN69 converties en sondes sous le zéro hydrographique avec les Références Altimétriques Maritimes du port le plus proche.
2. Natures de fond au 1/50 000 (roche, cailloutis, gravier, sable, sable fin, vase).
3. Rugosité du relief (écart à la surface lissée sur ~25 m) : sert à corriger la carte des fonds (roche dans une zone « sable », fond lisse dans une zone « roche »). Seuils calés sur la carte des fonds.
4. Classement :
   - **Saint-Jacques** : fond meuble (sable, gravier) peu rugueux, de 0,5 à 14 m sous le zéro.
   - **Homard** : fond rocheux rugueux, de 0 à 10 m.
   - **Poisson** : roche avec relief (pente > 8° ou forte rugosité), de 1 à 15 m.
5. Exclusions : cultures marines + 150 m (la pêche sous-marine est interdite à moins de 100 m), rade de Cherbourg, passes, zones où la pêche ou la plongée sont interdites (réglementation Shom), et 50 m autour des digues et des forts de Cherbourg (arrêté n° 09 du 28 février 2019, `pipeline/interdits.py`). Un spot qui déborde sur une zone fermée est recoupé ; s'il y est pour plus de 30 %, il est retiré et son nom reste dans `meta.retires`.
6. Découpage en spots de 500 m maximum, niveau selon la profondeur à basse mer moyenne, le courant maximal (Shom, courants 2D) et la distance au rivage ; exposition calculée par lancer de rayons sur 16 directions.

**Extension (déc. 2026)** : `pipeline/spots_ext.py ouest|est` applique les mêmes règles à la côte ouest (cap de Flamanville → havre de Saint-Germain-sur-Ay) et à la côte est (Quinéville → baie des Veys, îles Saint-Marcouf, et la bande au large de Réville et Tatihou que le premier passage n'avait pas). Les cellules déjà traitées sont écartées ; `pipeline/spots_merge.py` ajoute les 1 609 nouveaux spots à la suite (identifiants `type-1255` à `type-2863`) sans toucher aux 1 254 premiers, donc favoris, prises et notes restent valables. Différences : seuil de rugosité bas calé sur la région (le relief laser y est plus lisse), seuil haut repris du premier passage, et la rugosité seule ne fait plus « roche » quand le relief forme des rides parallèles (cohérence du tenseur de structure ≥ 0,75 : rides et dunes de sable de la Déroute). Exclusions supplémentaires : eaux de Jersey (délimitation Shom, accord de Saint-Hélier), spots plus proches de la côte du Calvados que de celle de la Manche, sud du havre de Saint-Germain-sur-Ay, cantonnement à crustacés de Saint-Germain-sur-Ay, île de Terre (Saint-Marcouf). `pipeline/ram_ext.py` estime le zéro des cartes en IGN69 des îles Saint-Marcouf et de Saint-Germain-sur-Ay (absent des RAM) d'après le niveau moyen des ports voisins.

**Plages « En famille »** : `pipeline/famille.py` (liste et textes dans `pipeline/famille_plages.json`, avec les sources des informations pratiques ; parkings, toilettes et jeux dans `pipeline/famille_osm.json`) écrit `data/famille.json`. Pour chaque cellule de l'estran, on calcule par reconstruction morphologique le point le plus bas du meilleur chemin vers la terre : une cellule plus haute que ce point d'au moins 30 cm est encerclée avant d'être couverte (rouge). La zone conseillée (vert) est la bande de moins de 300 m du haut de plage (`max` dans `famille_plages.json` : 150 m à la Sambière, 200 m à la Potinière, où la mer isole vite des rochers et des bancs de sable), découverte à une basse mer moyenne, reliée à la terre et à plus de 10 m d'une cellule encerclée. `bas` donne la distance du bas de plage en sable découvert aux grandes marées (couteaux), s'il est dans la même limite avec un retour direct. Écartées pour leurs bancs de sable ou rochers vite encerclés : Barneville-plage, Portbail, Saint-Germain-sur-Ay, pointe de Saire.

Un contour **pointillé** indique un fond déduit seulement du relief : à vérifier en plongée.

**Lieux « Saint-Jacques et huîtres »** : `pipeline/apied.py` (lieux, textes et sources dans `pipeline/apied_lieux.json`) écrit `data/apied.json` avec les mêmes outils de relief. `especes.*.h` est la hauteur d'eau à ne pas dépasser à la basse mer (0,9 m à Saint-Vaast et 1,3 m à Portbail pour la Saint-Jacques, environ coef. 95 ; 1,3 m à Saint-Vaast pour les huîtres, environ coef. 80) : une estimation, à ajuster avec les sorties réelles. Le côté ouest de la Hougue (Cul de Loup, zone 50.06.01, alerte sanitaire depuis le 23 septembre 2026) et Tatihou (retour coupé) sont exclus.

**Saison des Saint-Jacques** : une zone fermée aux professionnels l'est aussi à la pêche de loisir (code rural et de la pêche maritime, art. R. 921-84). En 2026-2027, la baie de Seine est ouverte depuis le 2 novembre 2026, sauf la partie au sud du parallèle 49°32' N, laissée au repos toute la saison (bulletin du comité des pêches de Normandie du 29 octobre 2026) ; en 2025-2026, c'était la partie nord. Elle peut fermer avant le 14 mai : le 19 mars en 2026. Une vérification programmée passe le 1er et le 15 du mois, de janvier à avril, soit 3 à 7 jours avant chaque grande marée de la saison. Elle lit les publications officielles et met à jour `data/gisements.json` avec `scripts/gisements.mjs` (aide : `node scripts/gisements.mjs aide`), le seul moyen de modifier ce fichier : `verifie` (rien n'a changé), `fin` (fermeture annoncée, dernier jour ouvert), `ferme`, `rouvre`, `alerte` et `fin-alerte` (interdiction sanitaire). Les téléphones reçoivent le changement à l'ouverture suivante de l'appli, sans nouvel APK (ce fichier seul ne déclenche pas de compilation). `doute` : date à partir de laquelle l'ouverture est « à confirmer », repoussée à chaque passage.

**Cantonnements aux limites inconnues** : l'arrêté n° 116/2026 (article 7) rappelle que les cantonnements à crustacés de Cosqueville (arrêté n° 2311 du 18 mai 1965) et de Quinéville, dit aussi Saint-Floxel (5 février 1980), restent applicables, mais les données du Shom ne les contiennent pas et une recherche approfondie (26 décembre 2026) n'a trouvé leurs limites nulle part. Celui de Diélette (arrêté n° 36/99 du 16 novembre 1999) entoure la centrale de Flamanville ; ses repères à terre sont décrits sans coordonnées. Ceux de Pirou et de Saint-Germain-sur-Ay sont dans les données du Shom et correspondent aux bouées du comité régional des pêches. `pipeline/cantonnements.py` ajoute un secteur « à vérifier » à `data/zones.geojson` (contour en tirets et « ? ») et marque les spots concernés (`canton`) : avertissement dans la fiche et le Conseil, note divisée par deux. À remplacer par les vraies zones dès que la DDTM les aura données.

## Marée

`pipeline/tides_ports.py` : analyse harmonique (68 composantes) de trois ans d'observations horaires des marégraphes de Cherbourg, Diélette et Brest (Shom, REFMAR), calée sur le niveau moyen officiel. Omonville, Barfleur et Saint-Vaast sont déduits de Cherbourg par les corrections de ports rattachés ; Goury de Diélette (heures approximatives). Carteret, Portbail et Saint-Germain-sur-Ay sont déduits de Diélette, les îles Saint-Marcouf et la baie des Veys (entrée du chenal de Carentan) de Cherbourg, par des corrections calées (`pipeline/tides_calib.py`) sur les prédictions publiées du Shom de décembre 2026 ; Saint-Vaast a été recalé de la même façon (son heure de pleine mer avait 8 min de retard en médiane). Écart des nouvelles séries avec les prédictions publiées : médiane ≤ 5 min et ≤ 7 cm, au plus 18 min et 29 cm. Coefficients estimés à partir du marnage de Brest. Contrôle : écart de 1 à 4 min et de moins de 10 cm avec l’annuaire officiel pour Cherbourg (déc. 2026). Prédictions valables jusqu'à fin 2029. **Estimation non officielle : vérifiez avec l'annuaire des marées du Shom.**

## Régénérer les données

```
pip install numpy scipy shapely pyproj rasterio py7zr utide
python3 pipeline/get_l3d.py      # MNT 5 m Litto3D (lecture partielle des archives par HTTP Range)
python3 pipeline/get_refmar.py   # observations marégraphiques
# + couches WFS du Shom (natures de fond, limite terre-mer, RAM, réglementation, épaves, câbles, courants)
python3 pipeline/spots.py
python3 pipeline/tides_ports.py
python3 pipeline/layers.py
pip install netCDF4 pandas pillow
python3 pipeline/currents.py     # atlas de courants Shom (ATLASCOURANTS2D_NETCDF_MANCHE) -> data/currents.json
python3 pipeline/mosaic.py       # grille Litto3D 5 m en cache
python3 pipeline/soundings.py    # levés bathymétriques Shom de la zone (paquets LEVES_BATHY_*) -> grille 5 m
python3 pipeline/crosscheck.py   # comparaison levés / Litto3D
python3 pipeline/depth_tiles.py  # data/depth/*.png (profondeur au doigt)
# + couches WFS du Shom : balisage latéral (BALISAGE_BDD_WFS boylat/bcnlat), zones portuaires (INFORMATIONS_PORTUAIRES_BDD_WFS:hrbare_polygon)
python3 pipeline/navigation.py   # bande des 300 m, chenaux -> data/navigation.geojson, champs edge et chenal_m des spots
# extension (déc. 2026)
python3 pipeline/get_l3d.py ext                                  # dalles Litto3D des nouvelles côtes
python3 pipeline/get_wfs.py /home/claude/data/ext -2.0 49.15 -1.0 49.80   # couches WFS du Shom sur l'emprise étendue
python3 pipeline/ram_ext.py                                      # zéro des cartes estimé (îles Saint-Marcouf, Saint-Germain-sur-Ay)
python3 pipeline/spots_ext.py ouest && python3 pipeline/spots_ext.py est
python3 pipeline/navigation_ext.py                               # bord de l'eau, chenal, bande des 300 m des nouvelles zones
python3 pipeline/spots_merge.py                                  # ajout à data/spots.geojson
python3 pipeline/depth_tiles_ext.py                              # profondeur au doigt des nouvelles zones
SPOTS_DATA=/home/claude/data/ext/ python3 pipeline/layers.py     # zones réglementées, épaves, câbles sur l'emprise étendue
python3 pipeline/interdits.py                                    # digues de Cherbourg (50 m) et spots recoupés hors des zones fermées (après spots_merge.py, navigation*.py et layers.py)
python3 pipeline/cantonnements.py                                # secteurs à vérifier : Cosqueville, Quinéville, Diélette (après interdits.py)
python3 pipeline/famille.py                                      # plages du mode « En famille »
python3 pipeline/tides_calib.py                                  # calage des ports rattachés (tables publiées, non diffusées)
```

### Contrôle des profondeurs

`pipeline/crosscheck.py` compare les sondes des levés du Shom avec les profondeurs de l'app (Litto3D converti au zéro hydrographique). Sur les levés postérieurs à 2000 (113 000 cellules de 5 m, surtout entre Diélette et Flamanville), les levés sont en médiane 22 cm moins profonds, et la moitié des écarts tient dans ±19 cm autour de cette médiane. Par secteur : Cherbourg −0,19 m, Diélette −0,21 m, Saint-Vaast −0,36 m, Barfleur −0,75 m.

## Sources et licences

- Natures de fond au 1/50 000, Litto3D NHDF 2016-2018, limite terre-mer, Références Altimétriques Maritimes, réglementation, toponymes : © Shom, Licence Ouverte 2.0.
- Épaves et obstructions, câbles et conduites : © Shom, CC BY-SA 4.0 (les fichiers `data/epaves.geojson` et `data/cables.geojson` sont redistribués sous la même licence).
- Observations marégraphiques : © Shom (REFMAR).
- Courants de marée 2D (vitesses maximales) : © Shom, utilisés uniquement pour un indicateur.
- Atlas de courants de marée 2D au format netcdf : Shom, 2026, https://dx.doi.org/10.17183/ATLASCOURANTS2D_NETCDF, Licence Ouverte 2.0.
- Levés bathymétriques : © Shom, Licence Ouverte 2.0 (DOI http://dx.doi.org/10.17183/S + numéro du levé).
- Accès (plages, cales, parkings, sanitaires) : © contributeurs OpenStreetMap, ODbL, interrogés en ligne via l'API Overpass.
- Parkings, toilettes et jeux des plages « En famille » (`pipeline/famille_osm.json`, repris dans `data/famille.json`) : extrait d'OpenStreetMap du 25/12/2026, © contributeurs OpenStreetMap, ODbL.
- Balisage et zones portuaires : © Shom, Licence Ouverte 2.0.
- Clarté de l'eau (profondeur de Secchi) : E.U. Copernicus Marine Service Information.
- Météo et vagues : Open-Meteo (Météo-France AROME et ARPEGE, ECMWF IFS, modèles de vagues), CC BY 4.0.
- Webcams : sites externes (Windy, Windfinder et autres), simples liens.
- Fonds de carte : © IGN, © contributeurs OpenStreetMap ; balisage © OpenSeaMap.
- Leaflet 1.9.4 (BSD-2-Clause).

**Ne pas utiliser pour la navigation.** Les zones sont générées automatiquement et doivent être confirmées sur place. La réglementation (tailles, quotas, périodes, zones interdites) évolue : vérifiez-la auprès de la DDTM de la Manche.
