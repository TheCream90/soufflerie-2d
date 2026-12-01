# Soufflerie 2D

Une soufflerie numérique dans le navigateur : l'air s'écoule autour d'un profil d'aile, calculé en direct par la méthode de Boltzmann sur réseau (D2Q9). On règle l'aile, l'air et le montage, et on lit la portance, la traînée, le moment et la répartition de pression comme sur un banc d'essai.

**[Essayer en ligne](https://TON-PSEUDO.github.io/soufflerie-2d/)** : un seul fichier HTML, sans installation ni serveur.

![Profil NACA 2412 à 18° d'incidence : décrochage et allée de tourbillons](docs/apercu.png)

## Ce qu'on peut faire

**Le profil**
- NACA 4 chiffres (cambrure positive ou négative), NACA 5 chiffres dont les lignes moyennes réflexes d'aile volante, ellipse ou cylindre.
- Import d'un profil réel au format `.dat` (Selig ou Lednicer).
- Volet de bord de fuite et bec à fente de bord d'attaque.

**Le montage**
- Effet de sol, avec sol fixe ou tapis roulant, et balayage en hauteur.
- Seconde aile en tandem.
- Aile oscillante en tangage, pilonnement ou battement. On voit le décrochage dynamique et la boucle Cl(α) ; en battement, on mesure la poussée.

**L'air**
- Vitesse, corde réelle, altitude (atmosphère standard), température.
- Reynolds automatique ou imposé, turbulence et rafales.
- Correction de compressibilité de Prandtl–Glauert.

**Les mesures**
- Cl, Cd, Cm, finesse, efforts en N/m, centre de poussée et résultante.
- Nombre de Strouhal, étendue du décollement.
- Polaire par balayage d'incidence, avec aller-retour pour l'hystérésis.
- Cp le long de la corde.
- Coupe verticale avec la traînée déduite du sillage.
- Comparaison avec une mesure gardée en référence, export CSV.

**L'affichage**
- Vorticité, pression, vitesse ou strioscopie, instantanées ou moyennées dans le temps.
- Fumée en filets ou en lignes de temps, particules, lignes de courant.
- Sonde ponctuelle, échelle de couleurs en vraies unités.

**Le calcul**
- Sur la carte graphique (WebGL2, grille jusqu'à trois fois plus fine) ou sur le processeur (WebAssembly SIMD).
- On passe de l'un à l'autre en cours de calcul sans perdre l'écoulement.

**Le reste**
- Thème clair ou sombre, plein écran (touche F), configurations enregistrées dans le navigateur.

![Pilonnement en thème sombre, onglet Montage](docs/apercu-battement.png)

## Utilisation

Ouvrir `index.html` dans un navigateur récent (Chrome, Edge, Firefox, Safari) : c'est tout. La page fonctionne aussi hors ligne ; seules les polices viennent de Google Fonts, avec des polices de secours si elles ne chargent pas.

| Action | Commande |
|---|---|
| Pause, lecture | barre d'espace |
| Avancer d'un pas | S |
| Plein écran | F |
| Mesurer en un point, ou placer la coupe | clic dans la veine (flèches du clavier pour déplacer) |
| Effacer la mesure | double clic, ou Suppr |
| Changer l'incidence | molette sur la veine |

Options d'adresse, à ajouter après `index.html` :
- `?cpu` force le calcul sur le processeur (utile si la carte graphique pose problème).
- `?gpu` force la carte graphique.
- `?js` désactive le WebAssembly (solveur JavaScript pur, plus lent).

## Le modèle physique, en bref

- **Écoulement :** méthode de Boltzmann sur réseau D2Q9, collision à deux temps de relaxation (TRT). Modèle de sous-maille de Smagorinsky, amorti près des parois.
- **Parois :** courbes, interpolées (Bouzidi), avec la vitesse de paroi pour le sol mobile et l'aile en mouvement.
- **Efforts :** par échange de quantité de mouvement à la paroi.
- **Bords de la veine :** entrée à vitesse imposée, zones absorbantes sur les bords libres.
- **Limites :**
  - L'écoulement est bidimensionnel et quasi incompressible. Au-delà de Mach 0,3, seule une correction de Prandtl–Glauert est appliquée, sans ondes de choc.
  - Le Reynolds réel d'un avion (des millions) est hors de portée de la grille : il est plafonné vers 10⁴, tandis que les efforts en newtons utilisent les vraies densité, vitesse et corde.

### Cas de validation

L'onglet Profil propose des cas comparés à des résultats publiés (mesures obtenues avec la version actuelle) :

| Cas | Grandeur | Simulé | Corrigé du confinement* | Référence |
|---|---|---|---|---|
| Cylindre, Re 100 | Cd | 1,48 | 1,35 | 1,34 (Henderson, 1995) |
| Cylindre, Re 100 | Strouhal | 0,180 | 0,173 | 0,164 (Williamson, 1996) |
| Cylindre, Re 40 | Cd | 1,78 | 1,59 | 1,55 (Tritton, 1959 ; Dennis et Chang, 1970) |
| Cylindre, Re 40 | recirculation | 1,93 D | — | 2,1 à 2,35 D (Coutanceau et Bouard, 1977) |
| Profil mince, 4° | Cl | 0,420 | — | 0,439 en théorie du profil mince |

\* La veine ne fait que dix diamètres de haut : le confinement accélère l'air autour du cylindre. La correction de soufflerie d'Allen et Vincenti en tient compte, de manière approximative pour le Strouhal.

## Organisation du dépôt

```
soufflerie-2d/
├── index.html          page complète, prête à ouvrir (générée par build.py)
├── build.py            assemble index.html à partir de src/
├── src/
│   ├── head.html       titre, polices et feuille de style (thèmes clair et sombre)
│   ├── body.html       structure de la page
│   ├── app.js          interface, mesures, graphiques, rendu, aile en mouvement
│   ├── lbm.js          solveur sur le processeur, géométrie des profils, atmosphère
│   ├── gpu.js          solveur sur la carte graphique (WebGL2)
│   └── wasm-kernel.html  noyau de calcul WebAssembly SIMD (binaire encodé en base64)
├── docs/               captures d'écran du README
├── LICENSE
└── README.md
```

Pour modifier la page : éditer les fichiers de `src/`, puis lancer `python3 build.py`, qui régénère `index.html`. Aucune autre dépendance n'est nécessaire. Le noyau WebAssembly est livré sous forme compilée ; si le WebAssembly est indisponible, la page bascule d'elle-même sur le solveur JavaScript de `lbm.js`, qui fait le même calcul.

## Licence

MIT : voir [LICENSE](LICENSE).
