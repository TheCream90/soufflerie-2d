# Soufflerie 2D

Une soufflerie numérique dans le navigateur : l'air s'écoule autour d'un profil d'aile, calculé en direct par la méthode de Boltzmann sur réseau (D2Q9). On règle l'aile, l'air et le montage, et on lit la portance, la traînée, le moment et la répartition de pression comme sur un banc d'essai.

**[Essayer en ligne](https://thecream90.github.io/soufflerie-2d/)** · **[English version](https://thecream90.github.io/soufflerie-2d/en/)** : un seul fichier HTML, sans installation ni serveur.

![Profil NACA 2412 à 18° d'incidence : décrochage et allée de tourbillons](docs/apercu.png)

## Ce qu'on peut faire

**Le profil**
- NACA 4 chiffres (cambrure positive ou négative), NACA 5 chiffres dont les lignes moyennes réflexes d'aile volante, ellipse ou cylindre.
- Douze profils réels (coordonnées de la base UIUC) : Clark Y, USA 35B, NASA GA(W)-1, NLF(1)-0416, NACA 63₂-615, Eppler 387, Selig S1223, FX 63-137, SD7037…
- Import d'un profil au format `.dat` (Selig ou Lednicer).
- Volet de bord de fuite et bec à fente de bord d'attaque.

**Le montage**
- Effet de sol, avec sol fixe ou tapis roulant, et balayage en hauteur.
- Seconde aile en tandem.
- Aile oscillante en tangage, pilonnement ou battement : décrochage dynamique, boucle Cl(α), poussée en battement.

**L'air et l'avion**
- Vitesse, corde réelle, altitude (atmosphère standard), température.
- Reynolds automatique ou imposé, turbulence et rafales, correction de Prandtl–Glauert.
- Aile complète : allongement, coefficient d'Oswald et masse de l'avion. La soufflerie en déduit CL, traînée induite, finesse 3D, vitesse de décrochage, vitesse de finesse maximale et distance de plané.

**Les mesures**
- Cl, Cd, Cm, finesse, efforts en N/m, centre de poussée et résultante.
- Correction des effets de paroi de la veine pour un profil seul (Allen et Vincenti).
- Nombre de Strouhal, étendue du décollement.
- Polaire par balayage d'incidence, avec aller-retour pour l'hystérésis ; polaire de l'aile complète.
- Cp le long de la corde, coupe verticale avec la traînée déduite du sillage.
- Comparaison avec une mesure gardée en référence, export CSV.
- Étude de convergence en maillage : trois grilles, extrapolation de Richardson et incertitude (GCI).

**Pour apprendre**
- Dix leçons sur les principes du vol (programme du PPL) : portance, incidence, décrochage, volets, bec, effet de sol, traînée induite, vitesses caractéristiques, centre de poussée, rafales.
- Cas de validation comparés à des résultats publiés.

![Leçon 3 : le décrochage](docs/apercu-lecon.png)

**L'affichage et le partage**
- Vorticité, pression, vitesse ou strioscopie, instantanées ou moyennées.
- Fumée en filets ou en lignes de temps, particules, lignes de courant, sonde ponctuelle.
- Capture PNG et vidéo de la veine (WebM ou MP4 selon le navigateur).
- Lien de partage qui contient toute la configuration ; configurations enregistrées dans le navigateur.
- Thème clair ou sombre, plein écran, version anglaise.

**Le calcul**
- Sur la carte graphique (WebGL2, grille jusqu'à quatre fois plus fine) ou sur le processeur (WebAssembly SIMD).
- Bascule de l'un à l'autre en cours de calcul sans perdre l'écoulement.
- Diagnostic du matériel (onglet Calcul) : carte graphique détectée, moteur utilisé, vitesse mesurée en millions de mailles par seconde, texte à copier.

![Pilonnement en thème sombre, onglet Montage](docs/apercu-battement.png)

## Utilisation

Ouvrir `index.html` (ou `en/index.html`) dans un navigateur récent (Chrome, Edge, Firefox, Safari). La page fonctionne hors ligne ; seules les polices viennent de Google Fonts, avec des polices de secours.

| Action | Commande |
|---|---|
| Pause, lecture | barre d'espace |
| Avancer d'un pas | S |
| Plein écran | F |
| Mesurer en un point, ou placer la coupe | clic dans la veine (flèches du clavier pour déplacer) |
| Effacer la mesure | double clic, ou Suppr |
| Changer l'incidence | molette sur la veine |

Options d'adresse :
- `?cpu` force le calcul sur le processeur, `?gpu` la carte graphique, `?js` le solveur JavaScript pur.
- `#c=…` charge une configuration (c'est ce que produit « Copier le lien de partage »).

## Le modèle physique, en bref

- **Écoulement :** méthode de Boltzmann sur réseau D2Q9, collision à deux temps de relaxation (TRT), modèle de sous-maille de Smagorinsky amorti près des parois.
- **Parois :** courbes, interpolées (Bouzidi), avec la vitesse de paroi pour le sol mobile et l'aile en mouvement. Quand l'aile en mouvement libère une maille, celle-ci reprend la densité de l'air voisin, ce qui supprime l'essentiel des pics d'effort parasites.
- **Efforts :** par échange de quantité de mouvement à la paroi.
- **Veine :** format 7:4, entrée à vitesse imposée, zones absorbantes sur les bords libres.
- **Aile complète :** théorie de la ligne portante de Prandtl (pente d'Helmbold, traînée induite CL²/πeA), appliquée aux coefficients du profil simulé. CL max de l'aile pris à 0,9 fois celui du profil.

### Limites, à connaître

- L'écoulement est **bidimensionnel** et quasi incompressible. Les tourbillons marginaux ne sont pas simulés : la traînée induite vient de la théorie. Au-delà de Mach 0,3, seule une correction de Prandtl–Glauert est appliquée, sans ondes de choc.
- Le **Reynolds** d'un avion léger (quelques millions) est hors de portée : le calcul est plafonné vers 12 000 sur le processeur et vers 50 000 sur la carte graphique en grille ×4. Les efforts en newtons utilisent quand même la vraie densité, la vraie vitesse et la vraie corde.
- La **transition** laminaire-turbulent de la couche limite n'est pas modélisée. À ces Reynolds, la traînée est plus forte et le CL max plus faible qu'en vol réel : les vitesses de décrochage et de finesse maximale affichées sont pessimistes, à prendre comme des ordres de grandeur pédagogiques, jamais comme des données de vol.

### Cas de validation

L'onglet Profil propose des cas comparés à des résultats publiés (valeurs obtenues avec cette version, grille standard, processeur) :

| Cas | Grandeur | Simulé | Corrigé du confinement* | Référence |
|---|---|---|---|---|
| Cylindre, Re 100 | Cd | 1,47 | 1,35 | 1,34 (Henderson, 1995) |
| Cylindre, Re 100 | Strouhal | 0,178 | 0,172 | 0,164 (Williamson, 1996) |
| Cylindre, Re 40 | Cd | 1,75 | 1,60 | 1,55 (Tritton, 1959 ; Dennis et Chang, 1970) |
| Cylindre, Re 40 | recirculation | 2,02 D | — | 2,1 à 2,35 D (Coutanceau et Bouard, 1977) |
| Profil mince, 4° | Cl | 0,385 (88 %) | — | 0,439 en théorie du profil mince |
| NACA 0012, 0°, Re 1 000 | Cd | 0,130 | 0,126 | 0,119 (XFOIL, d'après Di Ilio et al., 2020) |
| NACA 0012, 0°, Re 5 000 | Cd | 0,060 | 0,059 | 0,054 (XFOIL) ; 0,052 (Boltzmann sur réseau très fin) |
| NACA 0012, 0°, Re 10 000 | Cd | 0,045 | 0,045 | 0,040 (XFOIL) ; 0,037 (Boltzmann sur réseau très fin) |

\* La veine ne fait que douze diamètres de haut : le confinement accélère l'air. La correction d'Allen et Vincenti en tient compte, de manière approximative pour le Strouhal. Références du NACA 0012 : G. Di Ilio et al., *Fluid flow around NACA 0012 airfoil at low-Reynolds numbers with hybrid lattice Boltzmann method*, arXiv:2006.10487, tableau 1. Avec 60 mailles par corde, l'écart restant vient surtout du maillage : l'étude de convergence le montre.

## Organisation du dépôt

```
soufflerie-2d/
├── index.html            page française complète (générée par build.py)
├── en/index.html         page anglaise (générée par build.py)
├── build.py              assemble les pages à partir de src/, data/ et i18n/
├── src/
│   ├── head.html         titre, polices, feuille de style (thèmes clair et sombre)
│   ├── body.html         structure de la page
│   ├── app/              interface en modules, concaténés dans l'ordre par build.py
│   │   ├── 00-base.js … 02-spec.js        constantes, réglages, exemples, cas de validation
│   │   ├── 03 … 05                         géométrie, aile en mouvement, fumée, efforts
│   │   ├── 06 … 07                         balayages, leçons, étude de convergence
│   │   ├── 08 … 10                         réglages, moteurs de calcul, import de profils
│   │   ├── 11 … 14                         rendu, graphiques, mesures, corrections, aile complète
│   │   └── 15 … 18                         configurations et partage, boucle, démarrage, vidéo, diagnostic
│   ├── lbm.js            solveur sur le processeur, géométrie des profils, atmosphère
│   ├── gpu.js            solveur sur la carte graphique (WebGL2)
│   └── wasm-kernel.html  noyau WebAssembly SIMD compilé (base64)
├── kernel/
│   ├── lbm_kernel.c      source C du noyau WebAssembly
│   └── build_kernel.sh   compilation (clang + wasm-ld) et mise à jour de src/wasm-kernel.html
├── data/airfoils/        coordonnées des profils réels (base UIUC) et leur provenance
├── i18n/en.json          table de traduction de la version anglaise
├── tests/                tests automatiques (node --test, Playwright)
├── tools/                outils de traduction
├── .github/workflows/    vérifications automatiques à chaque envoi
├── docs/                 captures d'écran du README
├── LICENSE
└── README.md
```

### Modifier la page

1. Éditer les fichiers de `src/`, puis lancer `python3 build.py` (Python 3, sans dépendance) : il régénère `index.html` et `en/index.html`.
2. Un nouveau texte d'interface en français doit être ajouté à `i18n/en.json` ; `python3 tools/check_i18n.py` liste ce qui resterait en français dans la version anglaise.
3. Le noyau WebAssembly se recompile avec `sh kernel/build_kernel.sh` (paquets `clang` et `lld`). Si le WebAssembly est indisponible, la page bascule d'elle-même sur le solveur JavaScript de `lbm.js`, qui fait le même calcul.

### Tests

```
npm install
npx playwright install chromium
npm test
```

Les tests vérifient que le noyau WebAssembly et le solveur JavaScript concordent, que la page se charge sans erreur en français et en anglais, qu'un profil donne des efforts plausibles, que le cas de validation NACA 0012 reste à moins de 15 % de la référence, que l'aile oscillante ne produit pas de pics d'effort, que les liens de partage restituent la configuration et que chaque leçon s'applique. GitHub Actions les relance à chaque envoi, après avoir recompilé le noyau.

## Licence

Code sous licence MIT : voir [LICENSE](LICENSE). Coordonnées des profils réels : base UIUC Airfoil Coordinates Database (voir `data/airfoils/SOURCE.md`).
