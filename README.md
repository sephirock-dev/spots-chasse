# Spots chasse – Nord-Cotentin

Web app installable (PWA) pour la chasse sous-marine et le ramassage de coquilles Saint-Jacques en apnée dans le Nord-Cotentin, de Flamanville à Saint-Vaast-la-Hougue.

**Adresse :** https://sephirock-dev.github.io/spots-chasse/
Sur Android, ouvrez l'adresse dans Chrome puis menu ⋮ → « Installer l'application » (ou « Ajouter à l'écran d'accueil »).

## Fonctions

- **Carte des spots** : 1 254 zones classées Saint-Jacques, homard ou poisson, et par niveau (débutant, intermédiaire, confirmé). Filtres par type, « faible profondeur » et « vérifiés ». Fond photo aérienne IGN ou OpenStreetMap, couches Shom (relief Litto3D, natures de fond), balisage OpenSeaMap, zones réglementées, épaves, câbles.
- **Fiche spot** : profondeur réelle maintenant et à la prochaine basse mer (sonde + marée), composition du fond, relief, courant maximal, exposition au vent.
- **Après plongée** : on note le fond observé, ce qu'on a vu, la visibilité ; le spot passe en « vérifié » et le conseil en tient compte.
- **Visibilité estimée** (fiche, conseil, bouton « Visibilité » de la carte) : aucune prévision de visibilité sous-marine n'existe, l'app l'estime à partir de la houle des 72 h passées sur le spot (selon son exposition, sa profondeur et son fond), de la pluie des 48 h, du coefficient de marée et de la saison du plancton, puis la corrige avec les visibilités notées après plongée (même spot ou spots voisins, pendant 4 jours). Catégories : bonne (> 5 m), moyenne (3 à 5 m), médiocre (1,5 à 3 m), mauvaise (< 1,5 m).
- **Transparence satellite** : couche « Transparence de l'eau (satellite) » et valeur dans la fiche, d'après la profondeur de Secchi Copernicus Marine (OCEANCOLOUR_ATL_BGC_L3_NRT_009_111, maille 1 km, image quotidienne, trous sous les nuages).
- **Mes spots** : appui long sur la carte pour créer un spot perso.
- **Conseil** : classement des spots pour aujourd'hui, demain ou après-demain selon la cible et le niveau, avec le meilleur créneau. Combine profondeur réelle, vent et houle (Open-Meteo, modèle AROME), exposition du spot, courant (coefficient) et houle des 48 h passées (risque d'eau trouble). Créneaux de jour uniquement.
- **Carnet de prises** : espèce, nombre, taille, photo, spot ; alertes taille minimale, quota du jour et période de fermeture. Règles modifiables dans les réglages.
- **Sorties** : trace GPS du téléphone (écran allumé) ou import d'un GPX (montre Garmin, mode nage en eau libre) ; spots traversés et prises associées.
- **Sauvegarde** : export/import JSON complet, export CSV des prises.

Les données personnelles (prises, photos, sorties, observations) restent dans le téléphone (IndexedDB). Le dépôt et le site sont publics : ils ne contiennent que le code et des données publiques.

## Comment les spots sont calculés

Script `pipeline/spots.py`, à partir des données ouvertes du Shom :

1. Relief Litto3D Normandie (lidar 2016-2018, maille 5 m), altitudes IGN69 converties en sondes sous le zéro hydrographique avec les Références Altimétriques Maritimes du port le plus proche.
2. Natures de fond au 1/50 000 (roche, cailloutis, gravier, sable, sable fin, vase).
3. Rugosité du relief (écart à la surface lissée sur ~25 m) : sert à corriger la carte des fonds (roche dans une zone « sable », fond lisse dans une zone « roche »). Seuils calés sur la carte des fonds.
4. Classement :
   - **Saint-Jacques** : fond meuble (sable, gravier) peu rugueux, de 0,5 à 14 m sous le zéro.
   - **Homard** : fond rocheux rugueux, de 0 à 10 m.
   - **Poisson** : roche avec relief (pente > 8° ou forte rugosité), de 1 à 15 m.
5. Exclusions : cultures marines + 150 m, rade de Cherbourg, passes, zones où la pêche ou la plongée sont interdites (réglementation Shom).
6. Découpage en spots de 500 m maximum, niveau selon la profondeur à basse mer moyenne, le courant maximal (Shom, courants 2D) et la distance au rivage ; exposition calculée par lancer de rayons sur 16 directions.

Un contour **pointillé** indique un fond déduit seulement du relief : à vérifier en plongée.

## Marée

`pipeline/tides_ports.py` : analyse harmonique (68 composantes) de trois ans d'observations horaires des marégraphes de Cherbourg, Diélette et Brest (Shom, REFMAR), calée sur le niveau moyen officiel. Omonville, Barfleur et Saint-Vaast sont déduits de Cherbourg par les corrections de ports rattachés ; Goury de Diélette (heures approximatives). Coefficients estimés à partir du marnage de Brest. Contrôle : écart de 1 à 4 min et de moins de 10 cm avec l’annuaire officiel pour Cherbourg (déc. 2026). Prédictions valables jusqu'à fin 2029. **Estimation non officielle : vérifiez avec l'annuaire des marées du Shom.**

## Régénérer les données

```
pip install numpy scipy shapely pyproj rasterio py7zr utide
python3 pipeline/get_l3d.py      # MNT 5 m Litto3D (lecture partielle des archives par HTTP Range)
python3 pipeline/get_refmar.py   # observations marégraphiques
# + couches WFS du Shom (natures de fond, limite terre-mer, RAM, réglementation, épaves, câbles, courants)
python3 pipeline/spots.py
python3 pipeline/tides_ports.py
python3 pipeline/layers.py
```

## Sources et licences

- Natures de fond au 1/50 000, Litto3D NHDF 2016-2018, limite terre-mer, Références Altimétriques Maritimes, réglementation, toponymes : © Shom, Licence Ouverte 2.0.
- Épaves et obstructions, câbles et conduites : © Shom, CC BY-SA 4.0 (les fichiers `data/epaves.geojson` et `data/cables.geojson` sont redistribués sous la même licence).
- Observations marégraphiques : © Shom (REFMAR).
- Courants de marée 2D (vitesses maximales) : © Shom, utilisés uniquement pour un indicateur.
- Météo et vagues : Open-Meteo (Météo-France AROME et modèles de vagues), CC BY 4.0.
- Fonds de carte : © IGN, © contributeurs OpenStreetMap ; balisage © OpenSeaMap.
- Leaflet 1.9.4 (BSD-2-Clause).

**Ne pas utiliser pour la navigation.** Les zones sont générées automatiquement et doivent être confirmées sur place. La réglementation (tailles, quotas, périodes, zones interdites) évolue : vérifiez-la auprès de la DDTM de la Manche.
