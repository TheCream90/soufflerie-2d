/* ------------------------------------------------------------------
   Soufflerie 2D : interface, rendu, mesures.
   Dépend de createLBM / buildAirfoil / alphaL0 / atmosphere (lbm.js).
------------------------------------------------------------------ */
(function () {
  'use strict';

  const RES = { fast: [336, 168], std: [420, 210], fine: [560, 280], ultra: [700, 350] };
  let NX = 420, NY = 210, N = NX * NY;
  const ULAT = 0.12;
  let PIVX = Math.round(NX * 0.27), PIVY = NY / 2;
  let PIV2X = 0, PIV2Y = 0;          // pivot (quart de corde) de l'aile arrière
  const GY = 8.5;                    // surface du sol, en coordonnées de grille
  const RE_AUTO_CAP = 12000;         // à la résolution standard ; proportionnel à la hauteur de la grille
  let WA = null;                     // exports WebAssembly (null : solveur JavaScript)
  const csz = () => (P.size * NY) / 210;          // corde en mailles
  const cs0 = csz;
  const csz2 = () => csz() * P.w2s;              // corde de l'aile arrière en mailles
  const SAMPLE = 20;            // pas de calcul par point des courbes
  const HN = 520;               // longueur de l'historique

  const $ = (s, r) => (r || document).querySelector(s);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const nfCache = {};
  function fr(v, d) {
    d = d === undefined ? 2 : d;
    if (!isFinite(v)) return '—';
    const nf = nfCache[d] || (nfCache[d] = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }));
    return nf.format(v);
  }
  function big(v) {
    if (v >= 1e6) return fr(v / 1e6, 2) + ' M';
    return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(v);
  }

  /* ---------------- paramètres ------------------------------------ */
  const WING_DEF = { type: 'naca', m: 2, p: 40, t: 12, le: 1, sharp: true, alpha: 8, flapLen: 25, flapAng: 0, size: 70, l5: 0.3, p5: 15, r5: false };
  const SETUP_DEF = {
    gnd: false, gh: 0.5, gMove: true, w2on: false, w2x: 1.7, w2y: 0.12, w2a: 4, w2s: 1, w2same: true, w2m: 2, w2p: 40, w2t: 12, w2f: 0,
    slat: false, slatC: 18, slatAng: 26, slatGap: 2.5,
    osc: 'off', oscA: 8, oscH: 0.35, oscK: 0.15,
  };
  const DEF = Object.assign({}, WING_DEF, SETUP_DEF, {
    U: 15, c: 1, alt: 0, dT: 0, pg: true, reAuto: true, reMan: 3000, tu: 0, gust: 0, gustAng: 0, gustPer: 6,
    field: 'vort', fmean: false, gain: 1, cbar: true, smoke: true, sMode: 'filets', tlPer: 0.5, emit: 26, span: 1.6, sOpa: 0.8, sCol: 'white',
    look: 'smoke', parts: false, pN: 2500, pTrail: 0.55, pSize: 1.3, pCol: 'speed',
    streams: false, slN: 28, slMode: 'inst', slCol: 'speed',
    arrows: true, forces: true, cpRes: true, marks: true, sep: true,
    maxSteps: 40, cs2: 0.02, res: 'std', engine: 'auto', gk: 'auto',
  });
  const P = Object.assign({}, DEF);

  const PRESETS = [
    { name: 'NACA 2412', sub: 'profil classique', v: { alpha: 6 } },
    { name: 'NACA 0012', sub: 'symétrique', v: { m: 0, alpha: 6 } },
    { name: 'NACA 23012', sub: '5 chiffres', v: { type: 'naca5', l5: 0.3, p5: 15, r5: false, t: 12, alpha: 6 } },
    { name: 'Aile volante', sub: 'réflexe, moment nul', v: { type: 'naca5', l5: 0.3, p5: 15, r5: true, t: 12, alpha: 5 } },
    { name: 'Décrochage', sub: 'incidence 18°', v: { alpha: 18 } },
    { name: 'Bec et volet', sub: 'hypersustentation', v: { m: 4, alpha: 14, flapLen: 30, flapAng: 25 }, ex: { slat: true } },
    { name: 'Volets sortis', sub: 'atterrissage', v: { m: 4, alpha: 4, flapLen: 30, flapAng: 30 } },
    { name: 'Aile inversée', sub: 'appui, type F1', v: { m: -6, p: 45, t: 9, alpha: -2 } },
    { name: 'Plaque plane', sub: 'très mince', v: { m: 0, t: 2, alpha: 10, le: 1 } },
    { name: 'Cylindre', sub: 'allée de Kármán', v: { type: 'ellipse', t: 100, alpha: 0, size: 36 }, air: { reAuto: false, reMan: 150 } },
    { name: 'Insecte', sub: 'Reynolds 300', v: { m: 4, p: 30, t: 3, alpha: 18 }, air: { reAuto: false, reMan: 300 } },
    { name: 'Effet de sol', sub: 'aile près du sol', v: { m: 4, p: 40, t: 12, alpha: 4 }, ex: { gnd: true, gh: 0.35 } },
    { name: 'Aileron F1', sub: 'appui, sol mobile', v: { m: -7, p: 40, t: 9, alpha: -3 }, ex: { gnd: true, gh: 0.22 } },
    { name: 'Tandem', sub: 'deux ailes en ligne', v: { m: 3, p: 40, t: 10, alpha: 5 }, ex: { w2on: true, w2x: 1.6, w2y: 0.18, w2a: 4 } },
    { name: 'Biplan', sub: 'ailes décalées', v: { m: 4, p: 40, t: 10, alpha: 6 }, ex: { w2on: true, w2x: 1.0, w2y: 0.55, w2a: 6, w2s: 0.9 } },
    { name: 'Décrochage dynamique', sub: 'tangage, k = 0,1', v: { m: 0, alpha: 12, size: 60 }, ex: { osc: 'pitch', oscA: 10, oscK: 0.1 } },
    { name: 'Battement', sub: 'pilonnement, poussée', v: { m: 0, alpha: 0, size: 55 }, ex: { osc: 'plunge', oscH: 0.4, oscK: 0.6 }, air: { reAuto: false, reMan: 1000 } },
  ];

  // Cas de validation : valeurs de référence publiées, comparées à la mesure
  const VALID = [
    {
      name: 'Cylindre, Re 40', sub: 'stationnaire', v: { type: 'ellipse', t: 100, alpha: 0, size: 20 }, air: { reAuto: false, reMan: 40, tu: 0, gust: 0, gustAng: 0, cs2: 0 },
      ref: { cd: 1.55, lr: 2.2 },
      src: 'Tritton (1959) et Dennis et Chang (1970) pour Cd, Coutanceau et Bouard (1977) pour la recirculation',
      note: 'Écoulement stationnaire : deux tourbillons restent attachés derrière le cylindre. Les références valent pour un cylindre isolé ; la veine, haute de dix diamètres seulement, accélère l\'air autour du cylindre (confinement) : la traînée est aussi donnée corrigée par la méthode d\'Allen et Vincenti, et la recirculation mesurée est un peu plus courte.',
    },
    {
      name: 'Cylindre, Re 100', sub: 'allée de Kármán', v: { type: 'ellipse', t: 100, alpha: 0, size: 20 }, air: { reAuto: false, reMan: 100, tu: 0, gust: 0, gustAng: 0, cs2: 0 },
      ref: { cd: 1.34, st: 0.164 },
      src: 'Williamson (1996) pour St, Henderson (1995) pour Cd',
      note: 'Les tourbillons se détachent alternativement ; le nombre de Strouhal mesure leur fréquence. Les références valent pour un cylindre isolé : la veine, haute de dix diamètres, accélère l\'air (confinement), d\'où des valeurs corrigées par la méthode d\'Allen et Vincenti. La correction de St reste approximative.',
    },
    {
      name: 'Profil mince, 4°', sub: 'théorie de Glauert', v: { type: 'naca', m: 0, t: 6, alpha: 4, le: 1, flapAng: 0 }, air: { reAuto: true },
      ref: { cl: 'thin' },
      src: 'théorie du profil mince, Cl = 2π (α − α0)',
      note: 'La théorie néglige la viscosité. À ces Reynolds modérés, on attend en général entre 80 et 100 % de la valeur théorique.',
    },
  ];

  /* ---------------- description des réglages ---------------------- */
  const isNaca = () => P.type === 'naca' || P.type === 'naca5';
  const SPEC = {
    wing: [
      { k: 'type', t: 'seg', label: 'Famille de profil', opts: [['naca', 'NACA 4 chiffres'], ['naca5', 'NACA 5 chiffres'], ['ellipse', 'Ellipse']], geom: 1 },
      { k: 'alpha', label: "Angle d'attaque", min: -25, max: 30, step: 0.5, unit: '°', dec: 1, geom: 1 },
      { k: 'm', label: 'Cambrure (négative : profil inversé)', min: -12, max: 12, step: 0.5, unit: ' %', dec: 1, geom: 1, show: 'naca' },
      { k: 'p', label: 'Position de la cambrure', min: 10, max: 90, step: 5, unit: ' % corde', geom: 1, show: 'naca' },
      { k: 'l5', label: 'Portance de conception', min: 0.05, max: 0.6, step: 0.05, dec: 2, geom: 1, show: 'naca5', fmt: (v) => 'Cl ' + fr(v, 2) },
      { k: 'p5', label: 'Position de la cambrure maximale', min: 5, max: 25, step: 5, unit: ' % corde', geom: 1, show: 'naca5' },
      { k: 'r5', t: 'toggle', label: 'Ligne moyenne réflexe (aile volante)', geom: 1, show: 'naca5' },
      { k: 't', label: 'Épaisseur', min: 2, max: 40, step: 1, unit: ' %', geom: 1, show: ['naca', 'naca5', 'ellipse'] },
      { k: 'le', label: "Rayon du bord d'attaque", min: 0.3, max: 1.8, step: 0.05, unit: ' ×', dec: 2, geom: 1, show: ['naca', 'naca5'] },
      { k: 'sharp', t: 'toggle', label: 'Bord de fuite pointu', geom: 1, show: ['naca', 'naca5'] },
      { k: 'flapLen', label: 'Longueur du volet', min: 0, max: 40, step: 1, unit: ' % corde', geom: 1, show: ['naca', 'naca5'] },
      { k: 'flapAng', label: 'Braquage du volet', min: -30, max: 40, step: 1, unit: '°', geom: 1, show: ['naca', 'naca5'] },
      { k: 'size', label: 'Taille dans la veine', min: 20, max: 100, step: 5, geom: 1, fmt: (v) => fr((v / 210) * 100, 0) + ' % de la hauteur' },
    ],
    air: [
      { k: 'U', label: 'Vitesse du vent', min: 0.5, max: 150, log: 1, air: 1, fmt: (v) => fr(v, v < 10 ? 1 : 0) + ' m/s (' + fr(v * 3.6, 0) + ' km/h)' },
      { k: 'c', label: 'Corde réelle', min: 0.02, max: 5, log: 1, air: 1, fmt: (v) => (v < 1 ? fr(v * 100, 0) + ' cm' : fr(v, 2) + ' m') },
      { k: 'alt', label: 'Altitude', min: 0, max: 15000, step: 100, unit: ' m', air: 1 },
      { k: 'dT', label: 'Écart de température', min: -40, max: 40, step: 1, unit: ' °C', air: 1 },
      { k: 'pg', t: 'toggle', label: 'Correction de compressibilité (Prandtl–Glauert)', air: 1 },
      { k: 'reAuto', t: 'toggle', label: 'Reynolds automatique', air: 1 },
      { k: 'reMan', label: 'Reynolds imposé', min: 20, max: 20000, log: 1, air: 1, fmt: (v) => big(v), enabled: () => !P.reAuto },
      { k: 'tu', label: "Turbulence de l'air entrant", min: 0, max: 12, step: 0.5, unit: ' %', dec: 1 },
      { k: 'gust', label: 'Rafales de vitesse', min: 0, max: 30, step: 1, unit: ' %' },
      { k: 'gustAng', label: 'Rafales verticales', min: 0, max: 15, step: 0.5, unit: '°', dec: 1 },
      { k: 'gustPer', label: 'Période des rafales', min: 1, max: 20, step: 0.5, unit: ' cordes', dec: 1 },
    ],
    view: [
      { t: 'sect', label: 'Champ de fond' },
      { k: 'field', t: 'seg', label: 'Champ affiché', opts: [['vort', 'Vorticité'], ['press', 'Pression'], ['speed', 'Vitesse'], ['schl', 'Strioscopie'], ['none', 'Aucun']] },
      { k: 'fmean', t: 'toggle', label: 'Moyenne dans le temps (sillage moyen)' },
      { k: 'gain', label: 'Contraste', min: 0.4, max: 3, step: 0.05, unit: ' ×', dec: 2 },
      { k: 'cbar', t: 'toggle', label: 'Échelle de couleurs' },
      { t: 'sect', label: "Visualiser l'écoulement" },
      { k: 'look', t: 'seg', label: 'Style rapide', opts: [['smoke', 'Fumée'], ['parts', 'Particules'], ['lines', 'Lignes'], ['all', 'Tout'], ['none', 'Rien']] },
      { k: 'span', label: 'Hauteur de la nappe', min: 0.4, max: 3.2, step: 0.1, unit: ' cordes', dec: 1, show2: () => P.smoke || P.parts || P.streams },
      { t: 'sect', label: 'Fumée' },
      { k: 'smoke', t: 'toggle', label: 'Fumée' },
      { k: 'sMode', t: 'seg', label: 'Injection', opts: [['filets', 'Filets'], ['temps', 'Lignes de temps'], ['mixte', 'Les deux']], show2: () => P.smoke },
      { k: 'tlPer', label: 'Intervalle des lignes de temps', min: 0.2, max: 2, step: 0.05, unit: ' corde', dec: 2, show2: () => P.smoke && P.sMode !== 'filets' },
      { k: 'emit', label: 'Nombre de filets', min: 6, max: 80, step: 1, show2: () => P.smoke && P.sMode !== 'temps' },
      { k: 'sOpa', label: 'Opacité de la fumée', min: 0.2, max: 1, step: 0.05, dec: 2, show2: () => P.smoke },
      { k: 'sCol', t: 'seg', label: 'Teinte de la fumée', opts: [['white', 'Blanche'], ['tag', 'Par hauteur']], show2: () => P.smoke },
      { t: 'sect', label: 'Particules' },
      { k: 'parts', t: 'toggle', label: 'Particules avec traînées' },
      { k: 'pN', label: 'Nombre de particules', min: 200, max: 8000, step: 100, show2: () => P.parts },
      { k: 'pTrail', label: 'Longueur des traînées', min: 0.05, max: 1, step: 0.05, dec: 2, show2: () => P.parts },
      { k: 'pSize', label: 'Épaisseur du trait', min: 0.6, max: 3, step: 0.1, dec: 1, unit: ' px', show2: () => P.parts },
      { k: 'pCol', t: 'seg', label: 'Couleur des particules', opts: [['speed', 'Vitesse'], ['white', 'Blanche'], ['tag', 'Par hauteur']], show2: () => P.parts },
      { t: 'sect', label: 'Lignes de courant' },
      { k: 'streams', t: 'toggle', label: 'Lignes de courant' },
      { k: 'slN', label: 'Nombre de lignes', min: 6, max: 70, step: 1, show2: () => P.streams },
      { k: 'slMode', t: 'seg', label: 'Écoulement utilisé', opts: [['inst', 'Instantané'], ['mean', 'Moyenné']], show2: () => P.streams },
      { k: 'slCol', t: 'seg', label: 'Teinte des lignes', opts: [['speed', 'Vitesse'], ['white', 'Blanche']], show2: () => P.streams },
      { t: 'sect', label: 'Annotations' },
      { k: 'arrows', t: 'toggle', label: 'Pression sur le profil' },
      { k: 'forces', t: 'toggle', label: 'Portance et traînée' },
      { k: 'cpRes', t: 'toggle', label: 'Résultante au centre de poussée' },
      { k: 'sep', t: 'toggle', label: 'Marquer le décollement' },
      { k: 'marks', t: 'toggle', label: 'Repères : vent et échelle' },
    ],
    setup: [
      { t: 'sect', label: 'Effet de sol' },
      { k: 'gnd', t: 'toggle', label: 'Sol sous le profil', geom: 1 },
      { k: 'gh', label: 'Garde au sol (point le plus bas)', min: 0.08, max: 1.3, step: 0.02, unit: ' corde', dec: 2, geom: 1, show2: () => P.gnd },
      { k: 'gMove', t: 'toggle', label: 'Sol mobile (tapis roulant à la vitesse du vent)', geom: 1, show2: () => P.gnd },
      { t: 'sect', label: "Bec de bord d'attaque" },
      { k: 'slat', t: 'toggle', label: "Ajouter un bec à fente devant l'aile", geom: 1, enabled: () => isNaca() },
      { k: 'slatC', label: 'Corde du bec', min: 10, max: 25, step: 1, unit: ' % corde', geom: 1, show2: () => P.slat },
      { k: 'slatAng', label: 'Braquage du bec', min: 0, max: 40, step: 1, unit: '°', geom: 1, show2: () => P.slat },
      { k: 'slatGap', label: 'Largeur de la fente', min: 0.8, max: 5, step: 0.1, unit: ' % corde', dec: 1, geom: 1, show2: () => P.slat },
      { t: 'sect', label: 'Seconde aile en tandem' },
      { k: 'w2on', t: 'toggle', label: 'Ajouter une aile derrière', geom: 1 },
      { k: 'w2x', label: 'Distance entre les ailes (quarts de corde)', min: 0.8, max: 2.8, step: 0.05, unit: ' cordes', dec: 2, geom: 1, show2: () => P.w2on },
      { k: 'w2y', label: 'Décalage vertical (haut positif)', min: -0.8, max: 0.8, step: 0.02, unit: ' corde', dec: 2, geom: 1, show2: () => P.w2on },
      { k: 'w2a', label: "Incidence de l'aile arrière", min: -20, max: 30, step: 0.5, unit: '°', dec: 1, geom: 1, show2: () => P.w2on },
      { k: 'w2s', label: "Taille de l'aile arrière", min: 0.4, max: 1.3, step: 0.05, unit: ' × la première', dec: 2, geom: 1, show2: () => P.w2on },
      { k: 'w2same', t: 'toggle', label: 'Même profil que la première aile', geom: 1, show2: () => P.w2on },
      { k: 'w2m', label: 'Cambrure arrière', min: -12, max: 12, step: 0.5, unit: ' %', dec: 1, geom: 1, show2: () => P.w2on && !P.w2same },
      { k: 'w2p', label: 'Position de la cambrure arrière', min: 10, max: 90, step: 5, unit: ' % corde', geom: 1, show2: () => P.w2on && !P.w2same },
      { k: 'w2t', label: 'Épaisseur arrière', min: 2, max: 30, step: 1, unit: ' %', geom: 1, show2: () => P.w2on && !P.w2same },
      { k: 'w2f', label: 'Volet arrière (braquage)', min: -30, max: 40, step: 1, unit: '°', geom: 1, show2: () => P.w2on && !P.w2same },
      { t: 'sect', label: "Mouvement de l'aile avant" },
      { k: 'osc', t: 'seg', label: 'Oscillation', opts: [['off', 'Fixe'], ['pitch', 'Tangage'], ['plunge', 'Pilonnement'], ['both', 'Battement complet']], motion: 1 },
      { k: 'oscA', label: "Amplitude d'incidence", min: 1, max: 20, step: 0.5, unit: '°', dec: 1, motion: 1, show2: () => P.osc === 'pitch' || P.osc === 'both' },
      { k: 'oscH', label: 'Amplitude verticale', min: 0.05, max: 1, step: 0.05, unit: ' corde', dec: 2, motion: 1, show2: () => P.osc === 'plunge' || P.osc === 'both' },
      { k: 'oscK', label: 'Fréquence réduite k = πfc/U', min: 0.02, max: 1, step: 0.01, dec: 2, motion: 1, show2: () => P.osc !== 'off' },
    ],
    sim: [
      { k: 'engine', t: 'seg', label: 'Moteur de calcul', opts: [['gpu', 'Carte graphique'], ['cpu', 'Processeur']], show2: () => gpuInfo.ok },
      { k: 'gk', t: 'seg', label: 'Finesse de la grille de calcul (carte graphique)', opts: [['auto', 'Auto'], ['1', '×1'], ['2', '×2'], ['3', '×3']], show2: () => gpuInfo.ok && P.engine === 'gpu' },
      { k: 'res', t: 'seg', label: 'Résolution de la grille', opts: [['fast', 'Rapide'], ['std', 'Standard'], ['fine', 'Fine'], ['ultra', 'Très fine']] },
      { k: 'maxSteps', label: 'Plafond de pas par image', min: 1, max: 40, step: 1, unit: ' pas' },
      { k: 'cs2', label: 'Viscosité turbulente (Smagorinsky)', min: 0, max: 0.06, step: 0.005, dec: 3 },
    ],
  };
  const specByKey = {};
  Object.keys(SPEC).forEach((g) => SPEC[g].forEach((s) => { if (s.k) specByKey[s.k] = s; }));

  /* ---------------- état du calcul -------------------------------- */
  let lbm = null;
  let gpuInfo = { ok: false };
  let poly = null;
  let geomDirty = true, airDirty = true;
  let Ph = null;
  let running = true, stepOnce = false;
  let stepsPerSec = 0;

  // fumée sur le processeur : sm = densité, hu = étiquette de hauteur PRÉMULTIPLIÉE par la densité (comme sur la carte graphique)
  let sm, sm2, smA, smB, hu, hu2, huA, huB, val, uxm, uym, rhom, meanN = 0;
  function allocBuffers() {
    N = NX * NY;
    if (lbm && lbm.gpu) {
      sm = hu = sm2 = smA = smB = hu2 = huA = huB = null;
    } else if (lbm && lbm.wasm) {
      sm = new Float32Array(WA.memory.buffer, WA.p_sm(), N); hu = new Float32Array(WA.memory.buffer, WA.p_hu(), N);
      sm2 = smA = smB = null;
      hu2 = new Float32Array(N); huA = new Float32Array(N); huB = new Float32Array(N);
    } else {
      sm = new Float32Array(N); sm2 = new Float32Array(N); smA = new Float32Array(N); smB = new Float32Array(N);
      hu = new Float32Array(N); hu2 = new Float32Array(N); huA = new Float32Array(N); huB = new Float32Array(N);
    }
    val = new Float32Array(N);
    uxm = new Float32Array(N).fill(ULAT); uym = new Float32Array(N); rhom = new Float32Array(N).fill(1);
    meanN = 0;
  }

  /* ---------------- stabilité : détection de divergence ------------ */
  let boost = 0, reFac = 1, failCount = 0, lastFailStep = 0, noticeTimer = 0, chkCount = 0;
  function showNotice(msg, ms) {
    const el = document.getElementById('notice');
    if (!el) return;
    el.textContent = msg; el.hidden = !msg;
    clearTimeout(noticeTimer);
    if (msg && ms) noticeTimer = setTimeout(() => { el.hidden = true; }, ms);
  }
  function resetStability() { boost = 0; reFac = 1; failCount = 0; }
  function stabilityCheck() {
    if (!lbm.wasm && !lbm.gpu && (++chkCount & 3)) return false;
    if (lbm.gpu && !macroFresh) return false;          // champs relus seulement une image sur deux
    if (!lbm.check()) {
      if (failCount > 0 && lbm.steps - lastFailStep > 5000) failCount = 0;
      return false;
    }
    failCount++;
    boost = Math.min(0.06, boost + 0.02);
    if (failCount >= 2) reFac = Math.max(0.15, reFac * 0.65);
    airDirty = true;
    resetFlow();
    lastFailStep = 0;
    physics();
    if (failCount >= 9) {
      running = false; syncTransport();
      showNotice("Calcul instable malgré les corrections : simplifiez le profil (épaisseur, cambrure) ou baissez l'incidence.", 0);
    } else {
      showNotice(reFac < 1
        ? 'Réglage extrême : le calcul divergeait. Relance avec plus de viscosité numérique et un Reynolds réduit à ' + big(Math.round(Ph ? Ph.ReSim : 0)) + '.'
        : 'Réglage extrême : le calcul divergeait. Relance avec plus de viscosité numérique.', 9000);
    }
    return true;
  }

  function physics() {
    const atm = atmosphere(P.alt, P.dT);
    const ReReal = (atm.rho * P.U * P.c) / atm.mu;
    const reCap = (RE_AUTO_CAP * NY * (lbm && lbm.gpu ? lbm.K : 1)) / 210;
    const ReSim = Math.max(20, (P.reAuto ? Math.min(ReReal, reCap) : P.reMan) * reFac);
    const capped = P.reAuto && ReReal > reCap;
    const nu = (ULAT * csz()) / ReSim;
    const dx = P.c / csz();
    const Ma = P.U / atm.a;
    Ph = {
      atm, ReReal, ReSim, capped, nu, tau0: 3 * nu + 0.5,
      Ma, q: 0.5 * atm.rho * P.U * P.U,
      dt: (ULAT * dx) / P.U,
      pgk: P.pg && Ma > 0.05 && Ma < 0.88 ? 1 / Math.sqrt(1 - Ma * Ma) : 1,      // Prandtl–Glauert
      dampLen: clamp((7.5 * cs0()) / Math.sqrt(ReSim), 3, 10),                    // amortissement du modèle de sous-maille près de la paroi
    };
    if (lbm && Math.abs(lbm.dampLen - Ph.dampLen) > 0.05) lbm.applyDamp(Ph.dampLen);
    airDirty = false;
    updateAirInfo();
  }

  let poly2 = null;
  function wing2Params() {
    const cs2 = csz2();
    if (P.w2same) return Object.assign({}, P, { alpha: P.w2a, size: cs2 });
    return Object.assign({}, P, { type: 'naca', m: P.w2m, p: P.w2p, t: P.w2t, le: 1, sharp: true, flapLen: P.w2f ? 25 : 0, flapAng: P.w2f, alpha: P.w2a, size: cs2 });
  }
  function tcellsOf(par, cells) { const tpct = par.type === 'custom' ? (par.customT || 10) : par.t; return (tpct / 100) * cells; }
  function inflOf(par, cells) { return clamp((1.6 - tcellsOf(par, cells)) / 2, 0, 0.8); }
  function minY(pl) { let m = 1e9; for (let k = 1; k < pl.length; k += 2) if (pl[k] < m) m = pl[k]; return m; }
  function maxY(pl) { let m = -1e9; for (let k = 1; k < pl.length; k += 2) if (pl[k] > m) m = pl[k]; return m; }
  function shiftY(pl, d) { for (let k = 1; k < pl.length; k += 2) pl[k] += d; }
  /* ---------------- géométrie de l'aile avant (repère de l'aile) -----
     Les contours sont construits à incidence nulle autour du quart de corde (0, 0), puis tournés et
     placés : cela sert au profil fixe comme à l'aile en mouvement (corps rigide). */
  function xformPoly(pb, a, pvx, pvy) {
    const ca = Math.cos(a), sa = Math.sin(a), out = new Float64Array(pb.length);
    for (let k = 0; k < pb.length; k += 2) { const x = pb[k], y = pb[k + 1]; out[k] = pvx + x * ca + y * sa; out[k + 1] = pvy - x * sa + y * ca; }
    return out;
  }
  // hauteur de l'extrados du profil (repère de l'aile, en mailles) à l'abscisse xb
  function upperAt(pb, xb) {
    let best = -1e9;
    for (let k = 0, n = pb.length / 2, m = n - 1; k < n; m = k++) {
      const ax = pb[2 * m], ay = pb[2 * m + 1], bx = pb[2 * k], by = pb[2 * k + 1];
      if ((ax <= xb) !== (bx <= xb)) { const y = ay + ((xb - ax) / (bx - ax)) * (by - ay); if (y > best) best = y; }
    }
    return best > -1e8 ? best : 0;
  }
  const SLAT_SHAPE = { type: 'naca', m: 11, p: 45, t: 12, le: 1.4, sharp: true, flapLen: 0, flapAng: 0 };
  // composants de l'aile avant dans son repère : profil + bec éventuel
  function wingComps() {
    const cs = csz(), par1 = Object.assign({}, P, { size: cs, alpha: 0 });
    const pb = buildAirfoil(par1, NX, NY, 0, 0);
    const comps = [{ pb, inflate: inflOf(par1, cs), tcells: tcellsOf(par1, cs), main: true }];
    if (P.slat && isNaca()) {
      const cS = (P.slatC / 100) * cs, d = (P.slatAng * Math.PI) / 180;
      // bord de fuite du bec juste au-dessus du nez (1,5 % de corde), séparé de l'extrados par la fente ;
      // braqué vers le bas, le bec enveloppe le bord d'attaque comme sur une aile d'avion de ligne
      const xT = (0.015 - 0.25) * cs, yT = upperAt(pb, xT) + (P.slatGap / 100) * cs + 0.6;
      const qx = xT - 0.75 * cS * Math.cos(d), qy = yT - 0.75 * cS * Math.sin(d);
      const parS = Object.assign({}, SLAT_SHAPE, { size: cS, alpha: -P.slatAng });
      comps.push({ pb: buildAirfoil(parS, NX, NY, qx, qy), inflate: inflOf(parS, cS), tcells: tcellsOf(parS, cS), main: false });
    }
    return comps;
  }
  function shapeKey() {
    return JSON.stringify([P.type, P.m, P.p, P.t, P.le, P.sharp, P.flapLen, P.flapAng, P.size, P.l5, P.p5, P.r5, P.customName, P.slat, P.slatC, P.slatAng, P.slatGap, NY]);
  }

  /* ---------------- aile en mouvement : cache de distance signée ------ */
  let rigid = null;
  function polySdf(pb, x, y) {
    let d2 = 1e18, inside = false;
    for (let k = 0, n = pb.length / 2, m = n - 1; k < n; m = k++) {
      const ax = pb[2 * m], ay = pb[2 * m + 1], bx = pb[2 * k], by = pb[2 * k + 1];
      const ex = bx - ax, ey = by - ay, wx = x - ax, wy = y - ay, l2 = ex * ex + ey * ey;
      let t = l2 > 0 ? (wx * ex + wy * ey) / l2 : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
      const dx = wx - t * ex, dy = wy - t * ey, dd = dx * dx + dy * dy;
      if (dd < d2) d2 = dd;
      if ((ay > y) !== (by > y) && x < ax + ((y - ay) / (by - ay)) * ex) inside = !inside;
    }
    const d = Math.sqrt(d2);
    return inside ? -d : d;
  }
  function rigidCache() {
    const h = lbm.gpu && lbm.K > 1 ? 1 / 3 : 0.5, key = shapeKey() + h;
    if (rigid && rigid.key === key) return rigid;
    const comps = wingComps().map((c) => {
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (let k = 0; k < c.pb.length; k += 2) { x0 = Math.min(x0, c.pb[k]); x1 = Math.max(x1, c.pb[k]); y0 = Math.min(y0, c.pb[k + 1]); y1 = Math.max(y1, c.pb[k + 1]); }
      const pad = 34; x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
      const nx = Math.ceil((x1 - x0) / h) + 2, ny = Math.ceil((y1 - y0) / h) + 2, g = new Float32Array(nx * ny);
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) g[i + j * nx] = polySdf(c.pb, x0 + i * h, y0 + j * h);
      return Object.assign({ g, nx, ny, x0, y0, h, bb: [x0 + pad, x1 - pad, y0 + pad, y1 - pad] }, c);
    });
    rigid = { key, comps };
    return rigid;
  }
  function cacheSample(c, xb, yb) {
    const fx = (xb - c.x0) / c.h, fy = (yb - c.y0) / c.h;
    if (fx < 0 || fy < 0 || fx > c.nx - 1.001 || fy > c.ny - 1.001) return 30;
    const i = fx | 0, j = fy | 0, tx = fx - i, ty = fy - j, k = i + j * c.nx, g = c.g;
    return (g[k] * (1 - tx) + g[k + 1] * tx) * (1 - ty) + (g[k + c.nx] * (1 - tx) + g[k + c.nx + 1] * tx) * ty;
  }

  /* ---------------- mouvement imposé (tangage, pilonnement) ---------- */
  // La phase avance pas à pas et les amplitudes rejoignent leur consigne en douceur : démarrer, arrêter
  // ou modifier le mouvement en cours de calcul ne fait jamais sauter l'aile.
  const mot = { a: 0, h: 0, dadt: 0, vh: 0, la: null, lh: null, ph: 0, lastT: null, A: 0, H: 0, off: 0 };
  const oscOn = () => P.osc && P.osc !== 'off';
  const motionActive = () => oscOn() || mot.A > 0.02 || mot.H > 0.05;
  function motionTargets() {
    const on = oscOn(), pitch = on && (P.osc === 'pitch' || P.osc === 'both'), plunge = on && (P.osc === 'plunge' || P.osc === 'both');
    return { A: pitch ? P.oscA : 0, H: plunge ? P.oscH * csz() * hScale : 0, off: P.osc === 'both' ? Math.PI / 2 : 0 };
  }
  function motionReset() {
    const tg = motionTargets();
    mot.ph = 0; mot.lastT = null; mot.A = tg.A; mot.H = tg.H; mot.off = tg.off; mot.la = null;
  }
  function motionAt(t) {
    const w = (2 * Math.max(P.oscK, 0.02) * ULAT) / csz(), tg = motionTargets();
    if (mot.lastT === null || t < mot.lastT) mot.lastT = t;
    const dt = t - mot.lastT; mot.lastT = t;
    mot.ph += w * dt;
    if (dt > 0) {
      const k = 1 - Math.exp(-dt / Math.max(150, (0.15 * 2 * Math.PI) / w));    // environ un sixième de période
      mot.A += (tg.A - mot.A) * k; mot.H += (tg.H - mot.H) * k; mot.off += (tg.off - mot.off) * k;
    }
    const pa = mot.ph + mot.off, Ar = (mot.A * Math.PI) / 180;
    mot.a = P.alpha + mot.A * Math.sin(pa);
    mot.dadt = Ar * w * Math.cos(pa);
    mot.h = mot.H * Math.sin(mot.ph);
    mot.vh = mot.H * w * Math.cos(mot.ph);
  }
  let hScale = 1, PIVY0 = 0;          // amplitude verticale réduite si le sol ou le plafond l'imposent
  // avance le mouvement ; reconstruit la paroi quand elle s'est déplacée d'environ un quart de maille
  function stepMotion(force) {
    if (!motionActive() || !poly) return;
    motionAt(lbm.steps);
    if (!oscOn() && mot.A <= 0.02 && mot.H <= 0.05) {
      // mouvement éteint : l'aile est revenue au repos, on repasse à la géométrie fixe
      mot.A = mot.H = 0; lbm.motion = null; geomDirty = true; return;
    }
    const reach = 0.85 * csz() * (1 + (P.slat ? 0.2 : 0));
    const moved = mot.la === null ? 1e9 : Math.abs(((mot.a - mot.la) * Math.PI) / 180) * reach + Math.abs(mot.h - mot.lh);
    if (force || moved > 0.25) buildMovingWing();
    lbm.motion = { om: mot.dadt, px: PIVX, py: PIVY, vy: mot.vh };
  }
  let comps1 = [], poly1b = null, polySlat = null;
  function buildMovingWing() {
    const rc = rigidCache(), a = (mot.a * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
    PIVY = PIVY0 + mot.h;
    const bodies = rc.comps.map((c) => {
      const pvx = PIVX, pvy = PIVY;
      const tp = xformPoly(c.pb, a, pvx, pvy);
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (let k = 0; k < tp.length; k += 2) { x0 = Math.min(x0, tp[k]); x1 = Math.max(x1, tp[k]); y0 = Math.min(y0, tp[k + 1]); y1 = Math.max(y1, tp[k + 1]); }
      if (c.main) poly = tp; else polySlat = tp;
      return {
        sdfFn: (i, j) => { const dx = i - pvx, dy = j - pvy; return cacheSample(c, dx * ca - dy * sa, dx * sa + dy * ca); },
        box: [x0, x1, y0, y1], inflate: c.inflate, tcells: c.tcells, owner: 0,
      };
    });
    mot.la = mot.a; mot.lh = mot.h;
    lbm.pivots[0] = [PIVX, PIVY];
    lbm.setBodies(bodies.concat(staticBodies));
    // stations de pression : suivent le profil, sans effacer les valeurs lissées
    const st1 = stationsFor(poly, PIVX, PIVY, mot.a, csz(), 0);
    for (let s = 0; s < st1.length; s++) stations[s] = st1[s];
  }

  let staticBodies = [];
  function rebuildGeometry() {
    const cs = csz(), gOn = !!P.gnd, WT = lbm.spongeWT, WR = lbm.spongeWR;
    const yTop = NY - WT - 4;
    // aile 1 (et bec) : contours dans le repère de l'aile, puis placement
    comps1 = wingComps();
    const a1 = (P.alpha * Math.PI) / 180;
    const placed = comps1.map((c) => xformPoly(c.pb, a1, PIVX, 0));
    let lo = 1e9, hi = -1e9;
    placed.forEach((tp) => { lo = Math.min(lo, minY(tp)); hi = Math.max(hi, maxY(tp)); });
    if (gOn) {
      let py = GY + P.gh * cs - lo;
      const over = hi + py - yTop;
      if (over > 0) py = Math.max(GY + 2.5 - lo, py - over);
      PIVY = py;
    } else PIVY = NY / 2;
    placed.forEach((tp) => shiftY(tp, PIVY));
    poly = placed[0]; polySlat = placed[1] || null;
    poly1b = comps1[0].pb;
    PIVY0 = PIVY;
    const bodies = comps1.map((c, k) => ({ poly: placed[k], inflate: c.inflate, tcells: c.tcells, owner: 0 }));
    // aile 2 (tandem)
    staticBodies = [];
    poly2 = null;
    if (P.w2on) {
      const par2 = wing2Params(), cs2 = csz2();
      PIV2X = Math.min(PIVX + P.w2x * cs, NX - WR - 4 - 0.75 * cs2);
      PIV2Y = PIVY + P.w2y * cs;
      poly2 = buildAirfoil(par2, NX, NY, PIV2X, 0);
      let py = PIV2Y;
      if (gOn) py = Math.max(py, GY + 3 - minY(poly2)); else py = Math.max(py, 14 - minY(poly2));
      py = Math.min(py, yTop - maxY(poly2)); if (gOn) py = Math.max(py, GY + 3 - minY(poly2));
      PIV2Y = py; shiftY(poly2, py);
      const key2 = 'w2:' + [P.w2x, P.w2y, P.w2a, P.w2s, P.w2same, P.w2m, P.w2p, P.w2t, P.w2f, shapeKey(), PIV2X.toFixed(3), PIV2Y.toFixed(3), NX, NY].join('|');
      staticBodies.push({ poly: poly2, inflate: inflOf(par2, cs2), tcells: tcellsOf(par2, cs2), owner: 1, key: key2 });
    }
    if (gOn) staticBodies.push({ plane: GY, owner: 2 });
    // amplitude du pilonnement limitée par le sol et le haut de la veine
    hScale = 1;
    if (P.osc === 'plunge' || P.osc === 'both') {
      const H = P.oscH * cs, room = Math.min(lo + PIVY - (gOn ? GY + 3 : 14), yTop - (hi + PIVY));
      if (H > 0 && room < H) hScale = Math.max(0, room / H);
    }
    lbm.pivots[0] = [PIVX, PIVY]; lbm.pivots[1] = [PIV2X, PIV2Y];
    lbm.wallU = gOn && P.gMove ? ULAT : 0;
    lbm.groundOn = gOn;
    lbm.setSponge(!gOn);
    if (motionActive()) {
      buildStations();
      mot.la = null;
      motionAt(lbm.steps);
      buildMovingWing();
      lbm.motion = { om: mot.dadt, px: PIVX, py: PIVY, vy: mot.vh };
    } else {
      lbm.motion = null;
      lbm.setBodies(bodies.concat(staticBodies));
      buildStations();
    }
    updateEmitters(); slPaths = null;
    // une géométrie modifiée par l'utilisateur ouvre une nouvelle série d'efforts (bug 4 de l'audit)
    accN = accFx = accFy = accMz = accFx2 = accFy2 = accMz2 = 0;
    geomDirty = false;
  }

  /* ---------------- stations de pression sur le profil ------------ */
  const NST = 64;
  let stations = [];
  const cpS = new Float32Array(NST * 2), sepS = new Float32Array(NST * 2).fill(1), SEP_T = 0.07;
  let sepInfo = { frac: 0, side: '', x: 1 }, sepInfo2 = { frac: 0, side: '', x: 1 };
  function stationsFor(pl, pvx, pvy, alphaDeg, cs, w) {
    const np = pl.length / 2;
    const a = (alphaDeg * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
    const out = [];
    for (let s = 0; s < NST; s++) {
      const k = Math.min(np - 1, Math.round((s / NST) * np));
      const a0 = (k - 1 + np) % np, b0 = (k + 1) % np;
      const tx = pl[2 * b0] - pl[2 * a0], ty = pl[2 * b0 + 1] - pl[2 * a0 + 1];
      const l = Math.hypot(tx, ty) || 1;
      const x = pl[2 * k], y = pl[2 * k + 1], nx = -ty / l, ny = tx / l;
      const dx = x - pvx, dy = y - pvy;
      // repère du profil : xc le long de la corde (0 = bord d'attaque), normale vers l'extrados si nyb > 0
      const xc = 0.25 + (dx * ca - dy * sa) / cs;
      const nyb = nx * sa + ny * ca;
      // sens de l'écoulement le long de la paroi (vers l'aval)
      const tb = (tx * ca - ty * sa);
      const fs = tb >= 0 ? 1 : -1;
      out.push({ x, y, nx, ny, xc, up: nyb > 0, tx: (fs * tx) / l, ty: (fs * ty) / l, w });
    }
    return out;
  }
  function buildStations() {
    stations = stationsFor(poly, PIVX, PIVY, P.alpha, csz(), 0);
    if (poly2) stations = stations.concat(stationsFor(poly2, PIV2X, PIV2Y, P.w2a, csz2(), 1));
    cpS.fill(0); sepS.fill(1);
  }
  function sampleRho(x, y) {
    x = clamp(x, 0, NX - 1.001); y = clamp(y, 0, NY - 1.001);
    const i = x | 0, j = y | 0, fx = x - i, fy = y - j, k = i + j * NX;
    const s = lbm.solid;
    if (s[k] || s[k + 1] || s[k + NX] || s[k + NX + 1]) return null;
    const r = lbm.rho;
    return (r[k] * (1 - fx) + r[k + 1] * fx) * (1 - fy) + (r[k + NX] * (1 - fx) + r[k + NX + 1] * fx) * fy;
  }
  function sampleVel(x, y) {
    x = clamp(x, 0, NX - 1.001); y = clamp(y, 0, NY - 1.001);
    const i = x | 0, j = y | 0, fx = x - i, fy = y - j, k = i + j * NX;
    const s = lbm.solid;
    if (s[k] || s[k + 1] || s[k + NX] || s[k + NX + 1]) return null;
    const bl = (a) => (a[k] * (1 - fx) + a[k + 1] * fx) * (1 - fy) + (a[k + NX] * (1 - fx) + a[k + NX + 1] * fx) * fy;
    return [bl(lbm.ux), bl(lbm.uy)];
  }
  function updateStations() {
    for (let s = 0; s < stations.length; s++) {
      const st = stations[s];
      let r = null, d = 1.8;
      while (r === null && d < 6) { r = sampleRho(st.x + st.nx * d, st.y + st.ny * d); d += 0.8; }
      if (r !== null) {
        const cp = (r - 1) / (1.5 * ULAT * ULAT);
        cpS[s] += (clamp(cp, -8, 3) - cpS[s]) * 0.06;
      }
      // décollement : vitesse tangentielle inversée juste au-dessus de la paroi
      const v = sampleVel(st.x + st.nx * 2.4, st.y + st.ny * 2.4);
      if (v) {
        // vitesse tangentielle moyenne (en fraction du vent) juste au-dessus de la paroi : proche de 0 ou négative = décollé
        const ut = (v[0] * st.tx + v[1] * st.ty) / ULAT;
        sepS[s] += (ut - sepS[s]) * 0.04;
      }
    }
    sepInfo = sepOf(0); sepInfo2 = poly2 ? sepOf(1) : { frac: 0, side: '', x: 1 };
  }
  // étendue du décollement : on remonte depuis le bord de fuite tant que l'écoulement est inversé
  function sepOf(w) {
    let best = { frac: 0, side: '', x: 1 };
    for (const up of [true, false]) {
      const list = [];
      for (let i = 0; i < stations.length; i++) if (stations[i].w === w && stations[i].up === up && stations[i].xc > 0.02) list.push({ xc: stations[i].xc, i });
      list.sort((p, q) => q.xc - p.xc);
      let xs = 1, run = 0, tot = 0;
      for (let k = 0; k < list.length; k++) {
        tot++;
        const sepd = sepS[list[k].i] < SEP_T;
        if (sepd) run++;
        if (sepd && run / tot >= 0.7) xs = list[k].xc;
        else if (tot >= 8 && run / tot < 0.45) break;
      }
      run = xs < 1 ? Math.max(run, 2) : 0;
      if (run >= 2 && 1 - xs > best.frac) best = { frac: 1 - xs, side: up ? 'extrados' : 'intrados', x: xs };
    }
    return best;
  }

  /* ---------------- fumée (scalaire passif, BFECC) ---------------- */
  function slAdvect(dst, src, dt, sign, lim) {
    const u = lbm.ux, v = lbm.uy;
    const W = NX, mx = NX - 1.001, my = NY - 1.001;
    for (let j = 0; j < NY; j++) {
      for (let i = 0; i < NX; i++) {
        const idx = i + j * W;
        let x = i - sign * dt * u[idx], y = j - sign * dt * v[idx];
        x = x < 0 ? 0 : x > mx ? mx : x; y = y < 0 ? 0 : y > my ? my : y;
        const i0 = x | 0, j0 = y | 0, fx = x - i0, fy = y - j0, k = i0 + j0 * W;
        const a = src[k], b = src[k + 1], c = src[k + W], d = src[k + W + 1];
        let r = (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
        if (lim) {
          const la = lim[k], lb = lim[k + 1], lc = lim[k + W], ld = lim[k + W + 1];
          const lo = Math.min(la, lb, lc, ld), hi = Math.max(la, lb, lc, ld);
          r = r < lo ? lo : r > hi ? hi : r;
        }
        dst[idx] = r;
      }
    }
  }
  let emitRows = [];
  function updateEmitters() {
    emitRows = [];
    const half = (P.span * csz()) / 2;
    const lo = P.gnd ? GY + 3 : 12;
    const y0 = clamp(PIVY0 - half, lo, NY - 13), y1 = clamp(PIVY0 + half, lo, NY - 13);
    for (let k = 0; k < P.emit; k++) {
      const tt = P.emit === 1 ? 0.5 : k / (P.emit - 1);
      emitRows.push({ j: Math.round(y0 + (y1 - y0) * tt), tag: tt });
    }
  }
  // lignes de temps : barre verticale injectée périodiquement (période en pas, largeur ~3 mailles)
  function tlInfo() {
    if (!P.smoke || P.sMode === 'filets') return null;
    const half = (P.span * csz()) / 2, lo = P.gnd ? GY + 3 : 12;
    return { y0: clamp(PIVY0 - half, lo, NY - 13), y1: clamp(PIVY0 + half, lo, NY - 13), per: Math.max(20, (P.tlPer * csz()) / ULAT), width: 2.5 / ULAT };
  }
  function injectSmoke(t, tl) {
    if (P.sMode !== 'temps') {
      for (const r of emitRows) {
        for (let i = 1; i <= 3; i++) {
          const idx = i + r.j * NX;
          sm[idx] = 1; hu[idx] = r.tag;
          let a = idx + NX, v = Math.max(sm[a], 0.35); sm[a] = v; hu[a] = r.tag * v;
          a = idx - NX; v = Math.max(sm[a], 0.35); sm[a] = v; hu[a] = r.tag * v;
        }
      }
    }
    if (tl && ((t % tl.per) + tl.per) % tl.per < tl.width) {
      const j0 = Math.ceil(tl.y0), j1 = Math.floor(tl.y1), span = Math.max(1, tl.y1 - tl.y0);
      for (let j = j0; j <= j1; j++) for (let i = 1; i <= 3; i++) { const idx = i + j * NX; sm[idx] = 1; hu[idx] = (j - tl.y0) / span; }
    }
  }
  function smokeStep(dt, t, tl) {
    injectSmoke(t, tl);
    const tagged = P.sCol === 'tag';
    if (lbm.wasm) WA.smoke_step(dt, 0);           // densité seule dans le noyau WebAssembly
    else {
      slAdvect(smA, sm, dt, 1, null);
      slAdvect(smB, smA, dt, -1, null);
      for (let k = 0; k < N; k++) smB[k] = sm[k] + 0.5 * (sm[k] - smB[k]);
      slAdvect(sm2, smB, dt, 1, sm);
      const sol = lbm.solid;
      for (let k = 0; k < N; k++) {
        let s = sm2[k] * 0.9995;
        if (sol[k] || s < 0.002) s = 0;
        sm[k] = s;
      }
    }
    if (tagged) {
      // étiquette prémultipliée : même schéma BFECC borné que la densité, donc pas de délavage des bords
      slAdvect(huA, hu, dt, 1, null);
      slAdvect(huB, huA, dt, -1, null);
      for (let k = 0; k < N; k++) huB[k] = hu[k] + 0.5 * (hu[k] - huB[k]);
      slAdvect(hu2, huB, dt, 1, hu);
      for (let k = 0; k < N; k++) { const s = sm[k]; let q = hu2[k] * 0.9995; if (s === 0) q = 0; else if (q > s) q = s; else if (q < 0) q = 0; hu[k] = q; }
    }
  }
  function advectSmoke(n) {
    const tl = tlInfo();
    if (lbm.gpu) {
      lbm.smokeStep(n * lbm.K, P.sMode === 'temps' ? [] : emitRows, tl ? Object.assign({ tEnd: lbm.steps }, tl) : null);
      return;
    }
    // la fumée avance d'autant de pas que l'écoulement (sous-pas de 12 au plus pour rester stable)
    const m = Math.min(n, 48), sub = Math.max(1, Math.ceil(m / 12)), t1 = lbm.steps;
    for (let s = 0; s < sub; s++) smokeStep(m / sub, t1 - m + ((s + 1) * m) / sub, tl);
  }
  function clearSmoke() { if (lbm.gpu) { lbm.clearSmoke(); return; } sm.fill(0); hu.fill(0); if (sm2) sm2.fill(0); if (hu2) hu2.fill(0); }

  /* ---------------- historique, efforts, Strouhal ------------------ */
  const hCl = new Float32Array(HN), hCd = new Float32Array(HN), hCl2 = new Float32Array(HN), hCd2 = new Float32Array(HN), hStep = new Float64Array(HN);
  let hHead = 0, hCount = 0;
  let accN = 0, accFx = 0, accFy = 0, accMz = 0, accFx2 = 0, accFy2 = 0, accMz2 = 0;
  let clS = 0, cdS = 0, cmS = 0, clS2 = 0, cdS2 = 0, cmS2 = 0, sampleCount = 0;
  let stVal = null, fHz = null;
  // boucle Cl(α) de l'aile en mouvement : (incidence instantanée, Cl, Cd) à chaque échantillon
  const LOOPN = 1600, lA = new Float32Array(LOOPN), lCl = new Float32Array(LOOPN), lCd = new Float32Array(LOOPN);
  let lHead = 0, lCount = 0;

  const sweep = { active: false, mode: 'alpha', vals: [], i: 0, phase: 'settle', t0: 0, sCl: 0, sCd: 0, sCm: 0, dirs: [], n: 0, orig: null, settle: 2500, measure: 2500, refOnly: false };
  let polar = [];
  let polarSig = '', polarMode = 'alpha';
  let refFree = null;               // portance et traînée de l'aile 1 hors sol (référence de l'effet de sol)

  // reps : nombre de tranches de SAMPLE pas couvertes par cette moyenne (1 sur le processeur ;
  // sur la carte graphique, une image peut couvrir plusieurs tranches -> axe temps régulier)
  function pushSample(reps) {
    reps = reps || 1;
    const q = 0.5 * ULAT * ULAT * csz(), q2 = 0.5 * ULAT * ULAT * csz2();
    const cd = accFx / accN / q, cl = accFy / accN / q, cm = -accMz / accN / (q * csz());   // positif : cabreur
    const cd2 = accFx2 / accN / q2, cl2 = accFy2 / accN / q2, cm2 = -accMz2 / accN / (q2 * csz2());
    accN = 0; accFx = 0; accFy = 0; accMz = 0; accFx2 = 0; accFy2 = 0; accMz2 = 0;
    if (!isFinite(cl) || !isFinite(cd)) return;
    // la courbe temporelle porte la même correction de Prandtl–Glauert que le HUD et la polaire
    const pg = Ph ? Ph.pgk : 1;
    for (let r = 0; r < reps; r++) {
      hCl[hHead] = cl * pg; hCd[hHead] = cd; hCl2[hHead] = isFinite(cl2) ? cl2 * pg : 0; hCd2[hHead] = isFinite(cd2) ? cd2 : 0;
      hStep[hHead] = lbm.steps - (reps - 1 - r) * SAMPLE;
      hHead = (hHead + 1) % HN; if (hCount < HN) hCount++;
    }
    if (hCount < 3) { clS = cl; cdS = cd; cmS = cm; clS2 = cl2 || 0; cdS2 = cd2 || 0; cmS2 = cm2 || 0; }
    else {
      const a = 1 - Math.pow(0.96, reps);
      clS += (cl - clS) * a; cdS += (cd - cdS) * a; cmS += (cm - cmS) * a;
      if (isFinite(cl2)) { clS2 += (cl2 - clS2) * a; cdS2 += (cd2 - cdS2) * a; cmS2 += (cm2 - cmS2) * a; }
    }
    if (motionActive()) { lA[lHead] = mot.a; lCl[lHead] = cl * pg; lCd[lHead] = cd; lHead = (lHead + 1) % LOOPN; if (lCount < LOOPN) lCount++; }
    const before = sampleCount;
    sampleCount += reps;
    if (sweep.active && sweep.phase === 'measure') { sweep.sCl += cl * pg * reps; sweep.sCd += cd * reps; sweep.sCm += cm * pg * reps; sweep.n += reps; }
    if (Math.floor(sampleCount / 25) !== Math.floor(before / 25)) detectStrouhal();
  }
  function detectStrouhal() {
    const n = Math.min(hCount, 500);
    if (n < 160) { stVal = null; return; }
    const arr = new Float32Array(n), stp = new Float64Array(n);
    let mean = 0, mn = 1e9, mxx = -1e9;
    for (let k = 0; k < n; k++) { const i = (hHead - n + k + HN) % HN, v = hCl[i]; arr[k] = v; stp[k] = hStep[i]; mean += v; mn = Math.min(mn, v); mxx = Math.max(mxx, v); }
    mean /= n;
    const amp = (mxx - mn) / 2;
    if (amp < 0.03) { stVal = null; return; }
    const cross = []; let below = arr[0] < mean;
    for (let k = 1; k < n; k++) {
      if (below && arr[k] > mean + 0.25 * amp) { cross.push(k); below = false; }
      else if (!below && arr[k] < mean - 0.25 * amp) below = true;
    }
    if (cross.length < 3) { stVal = null; return; }
    const per = (stp[cross[cross.length - 1]] - stp[cross[0]]) / (cross.length - 1);
    let varc = 0;
    for (let k = 1; k < cross.length; k++) varc += Math.pow(stp[cross[k]] - stp[cross[k - 1]] - per, 2);
    varc = Math.sqrt(varc / (cross.length - 1)) / per;
    if (!(per > 0) || varc > 0.3) { stVal = null; return; }
    stVal = csz() / (per * ULAT);
    fHz = Ph ? 1 / (per * Ph.dt) : null;
  }

  function resetHistory() {
    lHead = 0; lCount = 0;
    hHead = 0; hCount = 0; accN = 0; accFx = 0; accFy = 0; accMz = 0; accFx2 = 0; accFy2 = 0; accMz2 = 0; stVal = null; fHz = null; sampleCount = 0;
  }

  /* ---------------- entrée d'air ---------------------------------- */
  function applyInlet() {
    let U = ULAT, V = 0;
    if (P.gust > 0 || P.gustAng > 0) {
      const ph = (2 * Math.PI * lbm.steps) / ((P.gustPer * csz()) / ULAT);
      U = ULAT * (1 + (P.gust / 100) * Math.sin(ph));
      V = ULAT * Math.tan(((P.gustAng * Math.PI) / 180) * Math.sin(ph + 1.3));
    }
    lbm.Ux = U; lbm.Uy = V; lbm.turb = P.tu / 100;
  }

  function runSteps(maxN, budgetMs) {
    if (lbm.gpu) return runStepsGPU(maxN);
    macroFresh = true;
    const t0 = performance.now();
    let n = 0;
    lbm.tau0 = Ph.tau0; lbm.cs2 = P.cs2 + boost;
    const moving = motionActive();
    while (n < maxN) {
      applyInlet();
      if (moving) stepMotion();
      lbm.step();
      accFx += lbm.Fx; accFy += lbm.Fy; accMz += lbm.MZ; accFx2 += lbm.F2x; accFy2 += lbm.F2y; accMz2 += lbm.M2z; accN++;
      if (accN >= SAMPLE) pushSample();
      n++;
      if (performance.now() - t0 > budgetMs) break;
    }
    return n;
  }
  // carte graphique : un lot de pas fins, puis une seule relecture (efforts et champs) par image
  let gpuNF = 8, gpuMs = 0, gpuFine = 0;
  const GPU_TARGET = 13, GPU_TARGET_SWEEP = 25;
  function runStepsGPU(maxN) {
    const K = lbm.K;
    lbm.tau0 = Ph.tau0; lbm.cs2 = P.cs2 + boost;
    const cap = Math.max(1, Math.round(maxN * K));
    const nF = stepOnce ? K : clamp(Math.round(gpuNF), 1, cap);
    // efforts : échantillonnés sur la carte graphique tous les SAMPLE/4 pas grossiers, puis moyennés dans l'image
    const every = window.__sfEvery || Math.max(1, Math.round((K * SAMPLE) / 4));
    const t0 = performance.now();
    const moving = motionActive();
    lbm.meanOn = !!P.fmean;
    lbm.meanAlpha = clamp((nF / K) * ULAT / (3 * csz()), 0.0005, 0.5);
    for (let s = 0; s < nF; s++) {
      applyInlet();
      if (moving) stepMotion();
      lbm.stepOnce();
      if (++gpuFine % every === 0) lbm.sampleForces();
    }
    // la relecture complète des champs n'est faite que si l'interface en a besoin à chaque image
    const need = P.parts || P.streams || !!probe || !!rake || !!valCase || oscOn() || stepOnce || sweep.active || roFrame % 2 === 0;
    lbm.finishFrame(need);
    macroFresh = need;
    const el = performance.now() - t0;
    gpuMs += (el - gpuMs) * 0.2;
    const target = sweep.active ? GPU_TARGET_SWEEP : GPU_TARGET;
    if (!stepOnce) gpuNF = clamp(gpuNF * clamp(target / Math.max(el, 1), 0.7, 1.25), 1, 4000);
    // moyenne pondérée par le nombre de pas grossiers écoulés : même cadence d'échantillonnage que le processeur
    const w = nF / K;
    accFx += lbm.Fx * w; accFy += lbm.Fy * w; accMz += lbm.MZ * w; accFx2 += lbm.F2x * w; accFy2 += lbm.F2y * w; accMz2 += lbm.M2z * w; accN += w;
    if (accN >= SAMPLE) pushSample(Math.floor(accN / SAMPLE));
    return w;
  }

  /* ---------------- balayage de polaire ---------------------------- */
  function wingSig() {
    return [P.type, P.m, P.p, P.t, P.le, P.sharp, P.flapLen, P.flapAng, P.size, P.res, P.reAuto ? 'a' : P.reMan, P.type === 'custom' ? P.customName : '', Ph ? Math.round(Ph.ReSim) : 0, P.cs2, P.pg, Ph ? Math.round(Ph.Ma * 40) : 0,
      P.w2on ? [P.w2x, P.w2y, P.w2a, P.w2s, P.w2same, P.w2m, P.w2p, P.w2t, P.w2f] : 0];
  }
  // signature d'une mesure : ce qui ne varie pas pendant le balayage
  function sigNow(mode) {
    mode = mode || polarMode;
    return JSON.stringify(mode === 'h' ? [wingSig(), P.alpha, P.gMove] : [wingSig(), P.gnd ? [P.gh, P.gMove] : 0]);
  }
  function sigRef() { return JSON.stringify([wingSig(), P.alpha]); }
  function sweepValue(v) {
    if (sweep.mode === 'alpha') setParam('alpha', v, true);
    else if (!isFinite(v)) setParam('gnd', false, true);
    else { setParam('gnd', true, true); setParam('gh', v, true); }
    syncUI();
  }
  function startSweep(mode, refOnly) {
    mode = mode || 'alpha';
    if (oscOn()) { showNotice("L'aile est en mouvement : choisissez « Fixe » dans Montage avant de lancer un balayage.", 6000); return; }
    const prec = $('#swPrec').value;
    const vals = [], dirs = [];
    if (refOnly) { vals.push(Infinity); dirs.push(1); }
    else if (mode === 'alpha') {
      const a0 = parseFloat($('#swA0').value), a1 = parseFloat($('#swA1').value), st = parseFloat($('#swSt').value);
      if (!(a1 > a0) || !(st > 0)) { showNotice("Le balayage demande une incidence de fin plus grande que celle de départ.", 5000); return; }
      for (let a = a0; a <= a1 + 1e-6; a += st) { vals.push(Math.round(a * 10) / 10); dirs.push(1); }
      // aller-retour : on redescend sans repartir de l'écoulement attaché, pour voir l'hystérésis du décrochage
      if ($('#swRet').checked) for (let k = vals.length - 2; k >= 0; k--) { vals.push(vals[k]); dirs.push(-1); }
    } else {
      const h0 = parseFloat($('#swH0').value), h1 = parseFloat($('#swH1').value), st = parseFloat($('#swHSt').value);
      if (!(h1 > h0) || !(st > 0)) return;
      vals.push(Infinity); dirs.push(1);
      for (let h = h1; h >= h0 - 1e-6; h -= st) { vals.push(Math.round(h * 100) / 100); dirs.push(1); }
    }
    sweep.vals = vals; sweep.dirs = dirs; sweep.mode = mode; sweep.refOnly = !!refOnly;
    sweep.settle = (prec === 'fast' ? 1500 : prec === 'fine' ? 4000 : 2500) * (mode === 'h' ? 1.4 : 1);
    sweep.measure = Math.round(sweep.settle / (mode === 'h' ? 1.4 : 1));
    sweep.orig = { alpha: P.alpha, gnd: P.gnd, gh: P.gh };
    sweep.i = 0; sweep.active = true; sweep.phase = 'settle';
    if (!refOnly) { polar = []; polarMode = mode; polarSig = sigNow(mode); }
    running = true; syncTransport();
    sweepValue(vals[0]);
    sweep.t0 = lbm.steps;
    setSweepUI();
  }
  function stopSweep(restore) {
    if (!sweep.active) return;
    sweep.active = false;
    if (restore) {
      if (sweep.mode === 'alpha') setParam('alpha', sweep.orig.alpha);
      else { setParam('gnd', sweep.orig.gnd, true); setParam('gh', sweep.orig.gh, true); syncUI(); }
    }
    setSweepUI(); updateRefNote();
  }
  function updateSweep() {
    if (!sweep.active) return;
    const d = lbm.steps - sweep.t0;
    if (sweep.phase === 'settle') {
      if (d >= sweep.settle) { sweep.phase = 'measure'; sweep.t0 = lbm.steps; sweep.sCl = 0; sweep.sCd = 0; sweep.sCm = 0; sweep.n = 0; }
    } else if (d >= sweep.measure && sweep.n > 5) {
      const v = sweep.vals[sweep.i], cl = sweep.sCl / sweep.n, cd = sweep.sCd / sweep.n, cm = sweep.sCm / sweep.n;
      if (sweep.mode === 'h' && !isFinite(v)) refFree = { cl, cd, sig: sigRef() };
      if (!sweep.refOnly) polar.push({ a: v, cl, cd, cm, dir: sweep.dirs[sweep.i] || 1 });
      sweep.i++;
      if (sweep.i >= sweep.vals.length) { stopSweep(true); return; }
      sweep.phase = 'settle';
      sweepValue(sweep.vals[sweep.i]);
      sweep.t0 = lbm.steps;
    }
    setSweepUI();
  }
  function updateRefNote() {
    const el = document.getElementById('refNote');
    if (!el) return;
    if (sweep.active && sweep.refOnly) el.textContent = 'Mesure hors sol en cours…';
    else if (refFree && refFree.sig === sigRef()) el.textContent = 'Référence hors sol : Cl ' + fr(refFree.cl, 2) + ' · Cd ' + fr(refFree.cd, 3) + '. Le cadre de mesure affiche l\'écart quand le sol est en place.';
    else el.textContent = 'Aucune référence pour ce réglage. La mesure coupe le sol un instant, puis le remet.';
  }

  /* ================================================================
     Interface : construction des réglages
  ================================================================ */
  const ctl = {};  // k -> { row, input, out }
  function decimals(s) { return s.dec !== undefined ? s.dec : (s.step && s.step < 1 ? 1 : 0); }
  function fmtVal(s, v) {
    if (s.fmt) return s.fmt(v);
    return fr(v, decimals(s)) + (s.unit || '');
  }
  function toSlider(s, v) { return s.log ? Math.round((Math.log(v / s.min) / Math.log(s.max / s.min)) * 1000) : v; }
  function fromSlider(s, x) { return s.log ? s.min * Math.pow(s.max / s.min, x / 1000) : x; }

  function buildGroup(host, list) {
    list.forEach((s) => {
      if (s.t === 'sect') {
        const h = document.createElement('div'); h.className = 'ctl-sect'; h.textContent = s.label; host.appendChild(h); return;
      }
      const row = document.createElement('div');
      row.className = 'ctl ' + (s.t === 'toggle' ? 'ctl-toggle' : s.t === 'seg' ? 'ctl-seg' : 'ctl-range');
      const id = 'c_' + s.k;
      if (s.t === 'toggle') {
        row.innerHTML = '<label for="' + id + '">' + s.label + '</label><span class="sw"><input type="checkbox" id="' + id + '"><i></i></span>';
        const inp = row.querySelector('input');
        inp.addEventListener('change', () => setParam(s.k, inp.checked));
        ctl[s.k] = { row, input: inp, spec: s };
      } else if (s.t === 'seg') {
        row.innerHTML = '<div class="lab">' + s.label + '</div><div class="seg" role="group" aria-label="' + s.label + '">' +
          s.opts.map((o) => '<button type="button" data-v="' + o[0] + '">' + o[1] + '</button>').join('') + '</div>';
        row.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => setParam(s.k, b.dataset.v)));
        ctl[s.k] = { row, spec: s };
      } else {
        const lo = s.log ? 0 : s.min, hi = s.log ? 1000 : s.max, st = s.log ? 1 : s.step;
        row.innerHTML = '<label for="' + id + '"><span>' + s.label + '</span><output id="o_' + s.k + '"></output></label>' +
          '<input type="range" id="' + id + '" min="' + lo + '" max="' + hi + '" step="' + st + '">';
        const inp = row.querySelector('input'), out = row.querySelector('output');
        inp.addEventListener('input', () => {
          let v = fromSlider(s, parseFloat(inp.value));
          if (!s.log) v = parseFloat(v);
          setParam(s.k, v);
        });
        ctl[s.k] = { row, input: inp, out, spec: s };
      }
      host.appendChild(row);
    });
  }

  function paintSlider(c) {
    const s = c.spec;
    const v = P[s.k];
    const lo = s.log ? 0 : s.min, hi = s.log ? 1000 : s.max;
    c.input.value = toSlider(s, v);
    const pct = ((toSlider(s, v) - lo) / (hi - lo)) * 100;
    c.input.style.setProperty('--p', clamp(pct, 0, 100) + '%');
    c.out.textContent = fmtVal(s, v);
  }

  function syncUI() {
    for (const k in ctl) {
      const c = ctl[k], s = c.spec;
      if (s.t === 'toggle') c.input.checked = !!P[k];
      else if (s.t === 'seg') c.row.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === P[k])));
      else paintSlider(c);
      let vis = true;
      if (s.show) vis = Array.isArray(s.show) ? s.show.includes(P.type) : P.type === s.show;
      if (s.show2) vis = vis && s.show2();
      c.row.hidden = !vis;
      if (s.enabled) { c.row.classList.toggle('off', !s.enabled()); c.input.disabled = !s.enabled(); }
    }
    // l'épaisseur maximale dépend de la famille de profil
    const tc = ctl.t;
    const tmax = P.type === 'ellipse' ? 100 : 40;
    if (tc.spec.max !== tmax) { tc.spec.max = tmax; tc.input.max = tmax; }
    if (P.t > tmax) P.t = tmax;
    paintSlider(tc);
    // finesse GPU : les valeurs au-delà du plafond de mailles sont grisées, le bouton actif montre la finesse effective
    if (ctl.gk) {
      const mk = maxGpuK(), kEff = String(gpuK());
      ctl.gk.row.querySelectorAll('button').forEach((b) => {
        const off = +b.dataset.v > mk;
        b.disabled = off; b.title = off ? 'Indisponible à cette résolution : plafond de 1,7 million de mailles fines' : '';
        b.setAttribute('aria-pressed', String(P.gk === 'auto' ? b.dataset.v === 'auto' : b.dataset.v === kEff));
      });
      // note visible : finesse demandée plafonnée, ou finesse retenue par le mode automatique
      let nt = ctl.gk.note;
      if (!nt) { nt = ctl.gk.note = document.createElement('p'); nt.className = 'note'; ctl.gk.row.appendChild(nt); }
      const asked = parseInt(P.gk, 10), cur = lbm && lbm.gpu ? lbm.K : kEff;
      if (P.gk === 'auto') nt.textContent = 'Retenue : ×' + cur + (gpuPend ? ', ×' + gpuPend.K + ' en préparation' : autoTune.done ? '' : ', mesure de la vitesse en cours') + '.';
      else if (asked > mk) nt.textContent = '×' + asked + ' demandé, limité à ×' + mk + ' à cette résolution (1,7 million de mailles fines au plus). Il reviendra à une résolution plus faible.';
      else nt.textContent = '';
      nt.hidden = !nt.textContent;
    }
    syncQuick();
    const lockA = sweep.active && sweep.mode === 'alpha', lockH = sweep.active && sweep.mode === 'h';
    ctl.alpha.input.disabled = lockA; ctl.alpha.row.classList.toggle('off', lockA);
    ['gnd', 'gh'].forEach((k) => { ctl[k].input.disabled = lockH; ctl[k].row.classList.toggle('off', lockH); });
  }

  function setParam(k, v, quiet) {
    const s = specByKey[k];
    if (s && s.step && !s.log) v = Math.round(v / s.step) * s.step;
    if (P[k] === v && !quiet) { /* rien */ }
    P[k] = v;
    if (s && (s.geom || s.motion)) geomDirty = true;
    if (k === 'osc') { lHead = 0; lCount = 0; if (v !== 'off' && sweep.active) stopSweep(true); setTimeout(setSweepUI, 0); }
    if (k === 'sCol' && v === 'tag' && hu && sm && !lbm.gpu) for (let i = 0; i < N; i++) hu[i] = sm[i] * 0.5;
    if (k === 'fmean') { meanN = 0; if (lbm.gpu) lbm.resetMean(); }
    if (s && s.air) airDirty = true;
    if (k === 'size') airDirty = true;
    if ((s && (s.geom || s.air)) || k === 'size' || k === 'cs2') { if (boost || reFac < 1) { resetStability(); airDirty = true; } }
    if (k === 'res') { setResolution(v, true); syncUI(); return; }
    if (k === 'engine' || k === 'gk') {
      if (k === 'engine' && v === 'gpu' && !gpuInfo.ok) { P.engine = 'cpu'; syncUI(); return; }
      if (k === 'gk') { resetAutoTune(); if (v === 'auto') autoK = lbm && lbm.gpu ? lbm.K : 2; }
      // même grille, autre finesse : la carte graphique actuelle continue jusqu'à ce que la nouvelle soit prête
      if (k === 'gk' && lbm.gpu && P.engine === 'gpu') { if (gpuK() !== lbm.K) startGPU(); else if (gpuPend) { disposeGPU(gpuPend); gpuPend = null; gpuMark('ok'); updateBadge(); } syncUI(); updateSimNote(); return; }
      setResolution(P.res, true); syncUI(); return;
    }
    if (k === 'look') {
      const was = P.parts;
      P.smoke = v === 'smoke' || v === 'all'; P.parts = v === 'parts' || v === 'all'; P.streams = v === 'lines' || v === 'all';
      P.look = v; if (P.parts && !was) resetParticles();
      slPaths = null; syncUI(); return;
    }
    if (k === 'smoke' || k === 'parts' || k === 'streams') { if (k === 'parts' && v) resetParticles(); slPaths = null; P.look = deriveLook(); syncUI(); return; }
    if (k === 'slN' || k === 'slMode') slPaths = null;
    if (s && (s.t === 'toggle' || s.t === 'seg')) { syncUI(); if (k === 'type' || k === 'gnd' || k === 'w2on' || k === 'w2same') updateRefNote(); }
    else if (k === 'reAuto') { syncUI(); updateRefNote(); }
    else if (ctl[k]) {
      const c = ctl[k];
      if (s.t === 'toggle') c.input.checked = !!v;
      else if (s.t === 'seg') c.row.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === v)));
      else paintSlider(c);
    }
    if (k === 'emit' || k === 'span' || k === 'size') updateEmitters();
  }

  function applyPreset(pr) {
    if (sweep.active) stopSweep(true);
    resetStability();
    valCase = null;
    const w = Object.assign({}, WING_DEF, pr.v);
    Object.keys(w).forEach((k) => (P[k] = w[k]));
    const a = Object.assign({ reAuto: true }, pr.air || {});
    Object.keys(a).forEach((k) => (P[k] = a[k]));
    Object.assign(P, SETUP_DEF, pr.ex || {});
    geomDirty = true; airDirty = true;
    lHead = 0; lCount = 0;
    syncUI(); updateEmitters(); updateRefNote();
    polar = []; polarSig = ''; setSweepUI();
    if (pr.ref) { physics(); rebuildGeometry(); resetFlow(); valCase = { pr, sig: valSig() }; }
    document.querySelectorAll('.chips button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.name === pr.name)));
  }

  function resetFlow() {
    // aile en mouvement : on la remet d'abord à sa position de départ, puis l'écoulement repart de l'équilibre
    if (oscOn() && poly) { lbm.steps = 0; motionReset(); stepMotion(true); }
    else if (!oscOn()) { mot.A = mot.H = 0; if (lbm.motion) { lbm.motion = null; geomDirty = true; } }
    lbm.initFlow(ULAT, 0);
    clearSmoke(); resetHistory(); noParticleTrail();
    uxm.fill(ULAT); uym.fill(0); rhom.fill(1); meanN = 0;
    if (lbm.gpu) lbm.resetMean();
    if (sweep.active) { sweep.phase = 'settle'; sweep.t0 = 0; }
  }
  function deriveLook() {
    const a = P.smoke, b = P.parts, c = P.streams;
    if (a && !b && !c) return 'smoke';
    if (!a && b && !c) return 'parts';
    if (!a && !b && c) return 'lines';
    if (a && b && c) return 'all';
    if (!a && !b && !c) return 'none';
    return '';
  }

  /* ---------------- moteurs, résolution, transfert d'état ----------- */
  const glHost = () => $('#glv');
  function newGLCanvas() {
    const nu = document.createElement('canvas');
    nu.setAttribute('aria-hidden', 'true'); nu.className = 'glv';
    return nu;                                   // hors du document tant que le moteur n'a pas pris le relais
  }
  function mountGLCanvas(cv) {
    const old = glHost();
    if (old === cv) return;
    cv.id = 'glv';
    if (old) old.replaceWith(cv);
  }
  // finesse effective de la grille GPU : plafonnée à 1,7 M mailles fines ; « auto » choisit selon la vitesse mesurée
  function maxGpuK(key) { const r = RES[key || P.res] || RES.std; return Math.max(1, Math.min(3, Math.floor(Math.sqrt(1.7e6 / (r[0] * r[1]))))); }
  let autoK = 2;
  function gpuK() {
    const mk = maxGpuK();
    if (P.gk === 'auto') return clamp(autoK, 1, mk);
    return Math.max(1, Math.min(parseInt(P.gk, 10) || 2, mk));
  }
  /* Démarrage de la carte graphique sans bloquer la page :
     - le calcul démarre sur le processeur (ou continue sur la carte graphique actuelle) ;
     - le nouveau moteur GPU est créé à côté et ses shaders compilent en tâche de fond ;
     - quand il est prêt, il prend le relais en reprenant l'écoulement en cours (transfert d'état) ;
     - un témoin dans le stockage local repère un lancement qui a planté : la fois suivante, le mode
       automatique reste sur le processeur (on peut réessayer dans l'onglet Calcul). */
  const GPU_KEY = 'soufflerie2d.gpu';
  function gpuMark(v) { try { if (v) localStorage.setItem(GPU_KEY, v); else localStorage.removeItem(GPU_KEY); } catch (e) { } }
  function gpuMarkGet() { try { return localStorage.getItem(GPU_KEY) || ''; } catch (e) { return ''; } }
  let gpuPend = null, gpuPendT = 0, gpuTrialT = 0;
  window.addEventListener('pagehide', () => { if (gpuPend || gpuTrialT) gpuMark(''); });   // fermeture normale : pas un plantage
  function disposeGPU(g) { if (!g) return; g.disposed = true; try { g.dispose(); } catch (e) { } }
  function startGPU() {
    if (gpuPend) { disposeGPU(gpuPend); gpuPend = null; }
    try {
      const cv = newGLCanvas();
      cv.width = Math.max(2, W); cv.height = Math.max(2, H);
      const g = createGPULBM(NX, NY, gpuK(), cv);
      g.canvasEl = cv;
      g.setLuts(LUT_DIV, LUT_SPEED, LUT_SCHL);
      cv.addEventListener('webglcontextlost', (ev) => {
        ev.preventDefault();
        if (g.disposed) return;
        if (lbm === g) gpuLost(); else if (gpuPend === g) gpuFail('contexte graphique perdu pendant la préparation');
      });
      gpuPend = g; gpuPendT = performance.now();
      gpuMark('essai:' + Date.now());
    } catch (e) { gpuFail(e.message); }
    updateBadge(); updateSimNote();
  }
  function gpuFail(why) {
    console.warn('GPU indisponible : ' + why);
    const pendK = gpuPend ? gpuPend.K : 0;
    disposeGPU(gpuPend); gpuPend = null;
    if (lbm && lbm.gpu && !lbm.disposed) {
      // la carte graphique actuelle fonctionne : seule la nouvelle finesse est abandonnée
      if (P.gk === 'auto') { autoK = lbm.K; autoTune.done = true; } else P.gk = String(lbm.K);
      gpuMark('ok');
      showNotice('La finesse ×' + pendK + ' n\'a pas pu être préparée (' + why + ') : la grille reste à ×' + lbm.K + '.', 8000);
      updateBadge(); syncUI(); updateSimNote();
      return;
    }
    gpuTrialT = 0;
    gpuInfo = { ok: false, why }; P.engine = 'cpu';
    gpuMark('bloque');
    showNotice('La carte graphique n\'a pas pu être utilisée (' + why + ') : calcul sur le processeur.', 9000);
    updateBadge(); syncUI(); updateSimNote();
  }
  // appelé à chaque image : bascule sur la carte graphique dès que ses shaders sont prêts
  function pollGPU() {
    if (gpuTrialT && lbm.gpu && performance.now() - gpuTrialT > 4000) { gpuTrialT = 0; gpuMark('ok'); }
    if (!gpuPend || roFrame < 12) return;
    let ok = false;
    try { ok = gpuPend.poll(); } catch (e) { gpuFail(e.message); return; }
    if (ok) {
      gpuPend.ready = true;
      setResolution(P.res, true);
      syncUI(); gpuTrialT = performance.now();
      autoTune.t0 = performance.now(); autoTune.s0 = lbm.steps;
    } else if (performance.now() - gpuPendT > 30000) gpuFail('préparation des shaders trop longue');
  }
  function makeEngine() {
    const want = P.engine === 'gpu' && gpuInfo.ok, K = gpuK();
    if (gpuPend && (!want || gpuPend.NX !== NX || gpuPend.NY !== NY || gpuPend.K !== K)) { disposeGPU(gpuPend); gpuPend = null; }
    if (!want) { gpuTrialT = 0; if (gpuMarkGet().indexOf('essai') === 0) gpuMark(''); }
    if (want && gpuPend && gpuPend.ready) {
      if (lbm && lbm.gpu) disposeGPU(lbm);
      const g = gpuPend; gpuPend = null;
      mountGLCanvas(g.canvasEl);
      glHost().hidden = false;
      updateBadge();
      return g;
    }
    if (lbm && lbm.gpu) disposeGPU(lbm);
    if (want && !gpuPend) startGPU();
    if (glHost()) glHost().hidden = true;
    updateBadge();
    return createLBM(NX, NY, WA);
  }
  function gpuLost() {
    gpuInfo = { ok: false, why: 'contexte perdu' }; P.engine = 'cpu'; gpuTrialT = 0;
    gpuMark('bloque');
    showNotice('Le contexte graphique a été perdu : retour au calcul sur le processeur.', 8000);
    setResolution(P.res); syncUI();
  }
  // réglage automatique de la finesse GPU : la plus fine qui garde au moins ~400 pas par seconde
  const autoTune = { t0: 0, s0: 0, moves: 0, done: false };
  function autoTuneStep() {
    const now = performance.now();
    const gapped = now - (autoTune.last || now) > 250;
    autoTune.last = now;
    if (!(lbm.gpu && P.gk === 'auto' && !gpuPend && running && !sweep.active && !document.hidden) || autoTune.done) { autoTune.t0 = 0; return; }
    if (!autoTune.t0 || gapped) { autoTune.t0 = now; autoTune.s0 = lbm.steps; return; }
    if (now - autoTune.t0 < 3500) return;
    const sps = ((lbm.steps - autoTune.s0) / (now - autoTune.t0)) * 1000, K = lbm.K, mk = maxGpuK();
    autoTune.t0 = now; autoTune.s0 = lbm.steps;
    let nk = K;
    if (sps < 250 && K > 1) nk = K - 1;
    else if (sps > 1350 && K < mk && autoTune.moves === 0) nk = K + 1;
    if (nk === K || autoTune.moves >= 2) { autoTune.done = true; syncUI(); return; }
    autoTune.moves++; autoK = nk;
    startGPU();                                   // la grille actuelle continue jusqu'à ce que la nouvelle soit prête
  }
  function resetAutoTune() { autoTune.t0 = 0; autoTune.moves = 0; autoTune.done = false; }

  // état de l'écoulement, pour le reprendre sur un autre moteur ou une autre résolution
  function captureState() {
    if (!lbm) return null;
    try {
      if (lbm.gpu) {
        if (lbm.disposed || lbm.glContext.isContextLost()) return null;
        lbm.finishFrame(true);
        const s2 = lbm.readSmoke();
        return { NX, NY, rho: lbm.rho.slice(), ux: lbm.ux.slice(), uy: lbm.uy.slice(), sm: s2.sm, hu: s2.hu, steps: lbm.steps };
      }
      // étiquette de fumée tenue à jour seulement en mode « par hauteur » ; sinon, teinte neutre
      const h2 = hu && P.sCol === 'tag' ? hu.slice() : sm ? sm.map((v) => v * 0.5) : null;
      return { NX, NY, rho: lbm.rho.slice(), ux: lbm.ux.slice(), uy: lbm.uy.slice(), sm: sm ? sm.slice() : null, hu: h2, steps: lbm.steps };
    } catch (e) { return null; }
  }
  function stateOk(st) {
    if (!st) return false;
    let lo = 9, hi = -9;
    for (let k = 0; k < st.rho.length; k += 7) { const r = st.rho[k]; if (!(r === r)) return false; if (r < lo) lo = r; if (r > hi) hi = r; }
    return lo > 0.4 && hi < 2 && hi > 0.5;
  }
  // rééchantillonnage bilinéaire : la géométrie est proportionnelle à la grille, donc les coordonnées normalisées concordent
  function resample(a, nx0, ny0, nx1, ny1) {
    if (!a) return null;
    if (nx0 === nx1 && ny0 === ny1) return a;
    const out = new Float32Array(nx1 * ny1), fx = nx0 / nx1, fy = ny0 / ny1;
    for (let j = 0; j < ny1; j++) {
      const y = clamp((j + 0.5) * fy - 0.5, 0, ny0 - 1.001), j0 = y | 0, ty = y - j0;
      for (let i = 0; i < nx1; i++) {
        const x = clamp((i + 0.5) * fx - 0.5, 0, nx0 - 1.001), i0 = x | 0, tx = x - i0, k = i0 + j0 * nx0;
        out[i + j * nx1] = (a[k] * (1 - tx) + a[k + 1] * tx) * (1 - ty) + (a[k + nx0] * (1 - tx) + a[k + nx0 + 1] * tx) * ty;
      }
    }
    return out;
  }
  function applyState(st) {
    const R = (a) => resample(a, st.NX, st.NY, NX, NY);
    const s1 = { rho: R(st.rho), ux: R(st.ux), uy: R(st.uy), sm: R(st.sm), hu: R(st.hu), steps: st.steps };
    if (lbm.gpu) lbm.initFrom(s1);
    else {
      lbm.initFromMacro(s1.rho, s1.ux, s1.uy);
      lbm.steps = s1.steps;
      if (s1.sm) sm.set(s1.sm); else sm.fill(0);
      if (s1.hu) hu.set(s1.hu); else for (let k = 0; k < N; k++) hu[k] = sm[k] * 0.5;
    }
    uxm.set(s1.ux); uym.set(s1.uy); rhom.set(s1.rho); meanN = 1;
  }

  function setResolution(key, keep) {
    const r = RES[key] || RES.std;
    const st = keep ? captureState() : null;
    const nx0 = NX;
    P.res = RES[key] ? key : 'std';
    NX = r[0]; NY = r[1]; N = NX * NY;
    PIVX = Math.round(NX * 0.27); PIVY = NY / 2;
    lbm = makeEngine();
    allocBuffers(); allocRender();
    resizeView();
    geomDirty = true; airDirty = true; slPaths = null;
    gpuNF = 8;
    updateEmitters();
    physics();
    const okSt = stateOk(st);
    if (okSt) lbm.steps = st.steps;            // l'aile en mouvement est placée à la bonne phase
    rebuildGeometry();
    if (okSt) {
      applyState(st);
      accN = accFx = accFy = accMz = accFx2 = accFy2 = accMz2 = 0;
      if (NX !== nx0) resetParticles(); else noParticleTrail();
    } else {
      for (let k = 0; k < NST * 2; k++) { cpS[k] = 0; sepS[k] = 1; }
      resetFlow(); resetParticles();
      polar = []; polarSig = '';
      if (sweep.active) stopSweep(true);
    }
    if (NX !== nx0) resetAutoTune();
    updateSimNote(); updateBadge();
  }
  function updateBadge() {
    const b = document.getElementById('gpuBadge');
    if (!b) return;
    const show = !!gpuPend;
    b.hidden = !show;
    if (show) b.textContent = lbm && lbm.gpu ? 'Préparation de la grille ×' + gpuPend.K + '…' : 'Carte graphique en préparation, calcul sur le processeur en attendant';
  }
  function updateSimNote() {
    const el = document.getElementById('simNote');
    if (!el || !lbm) return;
    const grid = lbm.gpu ? 'Grille de calcul de ' + lbm.NXf + ' × ' + lbm.NYf + ' mailles (' + lbm.K + ' × la grille d\'affichage de ' + NX + ' × ' + NY + ')' : 'Grille de ' + NX + ' × ' + NY + ' mailles';
    const kern = lbm.gpu ? 'carte graphique (WebGL2, un seul passage par pas de temps' + (gpuInfo.soft ? ', rendu logiciel : lent' : '') + ')' : (lbm.wasm ? 'WebAssembly SIMD' : 'JavaScript') + (gpuPend ? ' en attendant la carte graphique, en préparation' : '');
    el.textContent = grid + ', schéma D2Q9 à deux temps de relaxation, parois courbes interpolées, efforts obtenus par échange de quantité de mouvement sur la paroi. Noyau de calcul : ' + kern + '. L\'écoulement est 2D : les forces sont données par mètre d\'envergure.';
  }


  /* ---------------- import d'un profil (.dat) ---------------------- */
  const NUM_RE = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;
  function parseAirfoil(text) {
    const nums = [];
    text.split(/\r?\n/).forEach((l) => {
      const m = l.trim().replace(/[,;]/g, ' ').split(/\s+/);
      if (m.length >= 2 && NUM_RE.test(m[0]) && NUM_RE.test(m[1])) {
        const x = parseFloat(m[0]), y = parseFloat(m[1]);
        if (isFinite(x) && isFinite(y)) nums.push([x, y]);
      }
    });
    if (nums.length < 12) return null;
    let pts;
    if (nums[0][0] > 1.5 && nums[0][1] > 1.5) {          // format Lednicer : extrados puis intrados, du bord d'attaque au bord de fuite
      const nu = Math.round(nums[0][0]), nl = Math.round(nums[0][1]), body = nums.slice(1);
      if (body.length < nu + nl) return null;
      pts = body.slice(0, nu).concat(body.slice(nu, nu + nl).reverse());
    } else pts = nums;                                     // format Selig : bord de fuite, extrados, bord d'attaque, intrados
    let x0 = 1e9, x1 = -1e9;
    pts.forEach((p) => { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); });
    const c = x1 - x0;
    if (!(c > 0)) return null;
    pts = pts.map((p) => [(p[0] - x0) / c, p[1] / c]);
    const out = [pts[0]];
    for (let k = 1; k < pts.length; k++) { const q = out[out.length - 1]; if (Math.hypot(pts[k][0] - q[0], pts[k][1] - q[1]) > 1e-5) out.push(pts[k]); }
    let A = 0;
    for (let k = 0; k < out.length; k++) { const p = out[k], q = out[(k + 1) % out.length]; A += p[0] * q[1] - q[0] * p[1]; }
    if (A > 0) out.reverse();                              // sens horaire, y vers le haut
    const B = 40, lo = new Array(B).fill(1e9), hi = new Array(B).fill(-1e9);
    out.forEach((p) => { const b = Math.min(B - 1, Math.max(0, (p[0] * B) | 0)); lo[b] = Math.min(lo[b], p[1]); hi[b] = Math.max(hi[b], p[1]); });
    let tmax = 0;
    for (let b = 0; b < B; b++) if (hi[b] > lo[b]) tmax = Math.max(tmax, hi[b] - lo[b]);
    return { pts: out, t: tmax * 100 };
  }
  function loadAirfoilFile(file) {
    const st = $('#importState');
    const rd = new FileReader();
    rd.onload = () => {
      const r = parseAirfoil(String(rd.result));
      if (!r) { st.textContent = 'Fichier illisible : deux colonnes x y attendues (formats Selig ou Lednicer).'; return; }
      if (sweep.active) stopSweep(true);
      P.customPts = r.pts; P.customT = r.t; P.customName = file.name.replace(/\.[^.]+$/, '');
      P.type = 'custom'; P.flapAng = 0;
      geomDirty = true; syncUI();
      polar = []; polarSig = '';
      document.querySelectorAll('.chips button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
      st.textContent = 'Profil importé : ' + P.customName + ', épaisseur ' + fr(r.t, 1) + ' %, ' + r.pts.length + ' points.';
    };
    rd.onerror = () => { st.textContent = 'Lecture du fichier impossible.'; };
    rd.readAsText(file);
  }

  /* ---------------- panneau d'informations ------------------------- */
  function updateAirInfo() {
    if (!Ph) return;
    const a = Ph.atm;
    $('#airInfo').innerHTML =
      '<dt>Densité</dt><dd>' + fr(a.rho, 3) + ' kg/m³</dd>' +
      '<dt>Viscosité</dt><dd>' + fr(a.mu * 1e5, 3) + ' ×10⁻⁵ Pa·s</dd>' +
      '<dt>Température</dt><dd>' + fr(a.T - 273.15, 1) + ' °C</dd>' +
      '<dt>Pression</dt><dd>' + fr(a.p / 100, 0) + ' hPa</dd>' +
      '<dt>Son</dt><dd>' + fr(a.a, 0) + ' m/s</dd>' +
      '<dt>Pression dynamique</dt><dd>' + fr(Ph.q, 0) + ' Pa</dd>';
    const cap = $('#reNote');
    if (P.reAuto && Ph.capped)
      cap.textContent = 'Le Reynolds réel (' + big(Ph.ReReal) + ') dépasse ce que la grille peut résoudre. Le calcul est plafonné à ' + big(Ph.ReSim) + '. Les efforts en newtons utilisent quand même la vraie densité, la vraie vitesse et la vraie corde.';
    else if (P.reAuto) cap.textContent = 'Reynolds réel simulé sans approximation.';
    else cap.textContent = 'Reynolds imposé à ' + big(Ph.ReSim) + ' (réel : ' + big(Ph.ReReal) + '). Les efforts en newtons restent calculés avec les vraies grandeurs.';
  }

  /* ================================================================
     Rendu
  ================================================================ */
  const view = $('#view');
  const vctx = view.getContext('2d');
  const fieldCv = document.createElement('canvas');
  const fctx = fieldCv.getContext('2d');
  let imgData, px32;
  function allocRender() {
    fieldCv.width = NX; fieldCv.height = NY;
    imgData = fctx.createImageData(NX, NY);
    px32 = new Uint32Array(imgData.data.buffer);
  }
  let W = 1, H = 1, sxp = 1, syp = 1;

  function pack(r, g, b) { return ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0; }
  function makeLUT(stops, n) {
    const lut = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      let k = 0;
      while (k < stops.length - 2 && t > stops[k + 1][0]) k++;
      const a = stops[k], b = stops[k + 1];
      const u = clamp((t - a[0]) / (b[0] - a[0]), 0, 1);
      lut[i] = pack(Math.round(a[1][0] + (b[1][0] - a[1][0]) * u), Math.round(a[1][1] + (b[1][1] - a[1][1]) * u), Math.round(a[1][2] + (b[1][2] - a[1][2]) * u));
    }
    return lut;
  }
  const LUT_DIV = makeLUT([[0, [72, 196, 255]], [0.2, [28, 100, 224]], [0.375, [14, 42, 96]], [0.5, [8, 12, 19]], [0.625, [100, 30, 22]], [0.8, [226, 88, 30]], [1, [255, 200, 100]]], 512);
  const LUT_SPEED = makeLUT([[0, [8, 12, 22]], [0.3, [17, 44, 100]], [0.59, [28, 104, 158]], [0.78, [206, 190, 84]], [1, [255, 244, 214]]], 512);
  const LUT_SCHL = makeLUT([[0, [8, 10, 14]], [0.5, [92, 102, 116]], [1, [236, 242, 248]]], 512);
  const TAGC = [];
  (function () {
    const st = [[0, [96, 206, 255]], [0.5, [240, 246, 255]], [1, [255, 176, 88]]];
    for (let i = 0; i < 256; i++) {
      const t = i / 255; const k = t < 0.5 ? 0 : 1; const a = st[k], b = st[k + 1];
      const u = (t - a[0]) / (b[0] - a[0]);
      TAGC.push([a[1][0] + (b[1][0] - a[1][0]) * u, a[1][1] + (b[1][1] - a[1][1]) * u, a[1][2] + (b[1][2] - a[1][2]) * u]);
    }
  })();
  const C_SOLID = pack(3, 5, 8), C_GROUND = pack(8, 12, 19);

  const MODES = { vort: 0, press: 1, speed: 2, schl: 3, none: 4 };
  const VTAB = new Float32Array(1024);
  for (let i = 0; i < 1024; i++) VTAB[i] = Math.pow(i / 1023, 0.72);
  function renderField() {
    const mean = P.fmean && meanN > 0;
    const rho = mean ? rhom : lbm.rho, ux = mean ? uxm : lbm.ux, uy = mean ? uym : lbm.uy, sol = lbm.solid;
    const mode = P.field, gain = P.gain;
    const inv = csz() / ULAT;
    let lut = LUT_DIV;
    if (mode === 'vort') {
      const sc = (inv * gain) / 14;
      for (let j = 1; j < NY - 1; j++) for (let i = 1; i < NX - 1; i++) {
        const k = i + j * NX;
        const w = (uy[k + 1] - uy[k - 1] - (ux[k + NX] - ux[k - NX])) * 0.5 * sc;
        const a = (Math.abs(w) - 0.03) * 1.0309;
        if (a <= 0) val[k] = 0;
        else { const t = VTAB[a >= 1 ? 1023 : (a * 1023) | 0]; val[k] = w < 0 ? -t : t; }
      }
    } else if (mode === 'press') {
      const sc = (1 / (1.5 * ULAT * ULAT)) * gain;
      for (let k = 0; k < N; k++) {
        const cp = (rho[k] - 1) * sc;
        const x = cp >= 0 ? cp / 1.2 : cp / 2.6;
        val[k] = clamp(x, -1, 1);
      }
    } else if (mode === 'speed') {
      lut = LUT_SPEED;
      const sc = (gain / (ULAT * 1.7));
      for (let k = 0; k < N; k++) val[k] = clamp(Math.sqrt(ux[k] * ux[k] + uy[k] * uy[k]) * sc, 0, 1);
    } else if (mode === 'schl') {
      lut = LUT_SCHL;
      const sc = 300 * gain;
      for (let j = 2; j < NY - 2; j++) for (let i = 2; i < NX - 2; i++) {
        const k = i + j * NX;
        const gxr = (rho[k + 2] + rho[k + 1] - rho[k - 1] - rho[k - 2]) * (1 / 6);
        const gyr = (rho[k + 2 * NX] + rho[k + NX] - rho[k - NX] - rho[k - 2 * NX]) * (1 / 6);
        val[k] = 0.5 + clamp((gxr + 0.5 * gyr) * sc, -0.5, 0.5);
      }
    }
    if (mode === 'vort' || mode === 'schl' || mode === 'press') {
      const neutral = mode === 'schl' ? 0.5 : 0;
      for (let i = 0; i < NX; i++) { val[i] = neutral; val[i + (NY - 1) * NX] = neutral; }
      for (let j = 0; j < NY; j++) { val[j * NX] = neutral; val[NX - 1 + j * NX] = neutral; }
    }
    const useSmoke = P.smoke;
    const opa = P.sOpa * 1.5, tag = P.sCol === 'tag';
    const wr = 236, wg = 244, wb = 255;
    const dv = mode === 'vort' || mode === 'press';
    for (let j = 0; j < NY; j++) {
      const row = (NY - 1 - j) * NX;
      for (let i = 0; i < NX; i++) {
        const k = i + j * NX;
        if (sol[k]) { px32[row + i] = C_SOLID; continue; }
        let c;
        if (mode === 'none') c = C_GROUND;
        else c = lut[dv ? ((val[k] * 0.5 + 0.5) * 511) | 0 : (val[k] * 511) | 0];
        if (useSmoke) {
          const s = sm[k];
          if (s > 0.01) {
            let a = s * opa; if (a > 1) a = 1;
            let tr = wr, tg = wg, tb = wb;
            if (tag) { const t = TAGC[clamp(((hu[k] / s) * 255) | 0, 0, 255)]; tr = t[0]; tg = t[1]; tb = t[2]; }
            const cr = c & 255, cg = (c >> 8) & 255, cb = (c >> 16) & 255;
            c = pack((cr + (tr - cr) * a) | 0, (cg + (tg - cg) * a) | 0, (cb + (tb - cb) * a) | 0);
          }
        }
        px32[row + i] = c;
      }
    }
    fctx.putImageData(imgData, 0, 0);
  }

  const gx = (x) => (x + 0.5) * sxp;
  const gy = (y) => (NY - 1 - y + 0.5) * syp;

  function arrow(x0, y0, x1, y1, col, lw, head) {
    const dx = x1 - x0, dy = y1 - y0, l = Math.hypot(dx, dy);
    if (l < 2) return;
    const ux = dx / l, uy = dy / l;
    const h = Math.min(head, l * 0.6);
    vctx.strokeStyle = col; vctx.fillStyle = col; vctx.lineWidth = lw;
    vctx.beginPath(); vctx.moveTo(x0, y0); vctx.lineTo(x1 - ux * h * 0.6, y1 - uy * h * 0.6); vctx.stroke();
    vctx.beginPath(); vctx.moveTo(x1, y1);
    vctx.lineTo(x1 - ux * h - uy * h * 0.42, y1 - uy * h + ux * h * 0.42);
    vctx.lineTo(x1 - ux * h + uy * h * 0.42, y1 - uy * h - ux * h * 0.42);
    vctx.closePath(); vctx.fill();
  }

  function drawWing(pl, pvy, cs, second) {
    if (!pl) return;
    const np = pl.length / 2;
    vctx.beginPath();
    for (let k = 0; k < np; k++) { const x = gx(pl[2 * k]), y = gy(pl[2 * k + 1]); k ? vctx.lineTo(x, y) : vctx.moveTo(x, y); }
    vctx.closePath();
    const g = vctx.createLinearGradient(0, gy(pvy + cs * 0.3), 0, gy(pvy - cs * 0.3));
    if (second) { g.addColorStop(0, '#5f7f7a'); g.addColorStop(1, '#1a2926'); } else { g.addColorStop(0, '#5a6e88'); g.addColorStop(1, '#1b2635'); }
    vctx.fillStyle = g; vctx.fill();
    vctx.lineJoin = 'round'; vctx.lineWidth = Math.max(1.2, W / 900); vctx.strokeStyle = second ? '#cfeee6' : '#d5e2f2'; vctx.stroke();
  }
  function drawGround(ui) {
    if (!P.gnd) return;
    const y0 = gy(GY), h = H - y0;
    if (h < 2) return;
    const g = vctx.createLinearGradient(0, y0, 0, H);
    g.addColorStop(0, '#26364b'); g.addColorStop(0.35, '#131c29'); g.addColorStop(1, '#0a1019');
    vctx.fillStyle = g; vctx.fillRect(0, y0, W, h);
    // bandes du tapis : elles défilent à la vitesse du vent quand le sol est mobile
    const period = 26 * sxp, off = P.gMove ? ((lbm.steps * ULAT * sxp) % period) : 0;
    vctx.fillStyle = P.gMove ? 'rgba(160,190,225,0.20)' : 'rgba(160,190,225,0.08)';
    const by = y0 + Math.min(h * 0.32, 9 * ui), bh = Math.max(2, Math.min(h * 0.16, 4 * ui));
    for (let x = -period + off; x < W; x += period) vctx.fillRect(x, by, period * 0.42, bh);
    vctx.fillStyle = 'rgba(190,212,238,0.92)'; vctx.fillRect(0, y0 - 0.5, W, Math.max(1.5, 1.8 * ui));
    const f = Math.max(10, 11 * ui);
    vctx.font = '400 ' + f + 'px B612, "Atkinson Hyperlegible", sans-serif'; vctx.textBaseline = 'middle'; vctx.textAlign = 'left';
    vctx.fillStyle = 'rgba(190,212,238,0.7)';
    if (h > f * 2) vctx.fillText(P.gMove ? 'Sol mobile : tapis à la vitesse du vent' : 'Sol fixe : sa couche limite se développe', 12, y0 + Math.min(h * 0.68, 24 * ui));
    // cote de la garde au sol
    const yb = gy(minY(poly));
    if (y0 - yb > 10) {
      vctx.strokeStyle = 'rgba(255,209,92,0.75)'; vctx.lineWidth = 1.2; vctx.setLineDash([3, 3]);
      const xx = gx(PIVX + 0.05 * csz());
      vctx.beginPath(); vctx.moveTo(xx, y0); vctx.lineTo(xx, yb); vctx.stroke(); vctx.setLineDash([]);
      vctx.fillStyle = 'rgba(255,209,92,0.95)'; vctx.textAlign = 'left';
      vctx.fillText('h/c ' + fr(P.gh, 2), xx + 6, (y0 + yb) / 2);
    }
    vctx.textAlign = 'left';
  }
  function drawSepLabel(info, pvx, pvy, alphaDeg, cs, ui, prefix) {
    if (!(info.frac > 0.12 && lbm.steps > 4500)) return;
    const f = Math.max(11, 12 * ui);
    vctx.font = '400 ' + f + 'px B612, "Atkinson Hyperlegible", sans-serif'; vctx.textBaseline = 'middle'; vctx.fillStyle = 'rgba(255,120,96,1)';
    const ca = Math.cos((alphaDeg * Math.PI) / 180), sa = Math.sin((alphaDeg * Math.PI) / 180);
    const bx = pvx + 0.75 * cs * ca, by = pvy - 0.75 * cs * sa;
    vctx.fillText((prefix ? prefix + 'décollement ' : 'Décollement ') + fr(info.frac * 100, 0) + ' %', gx(bx) + 14 * Math.max(ui, 0.8), gy(by) + (info.side === 'extrados' ? -22 : 22) * Math.max(ui, 0.8));
  }
  function drawForceVectors(cx, cy, cl, cd, ui, tag, labels) {
    const Ll = clamp(cl * (Ph ? Ph.pgk : 1) * 110 * ui, -230 * ui, 230 * ui), Dl = clamp(cd * 380 * ui, 0, 230 * ui);
    const lw = 2.4 * Math.max(ui, 0.8), hd = 11 * Math.max(ui, 0.8);
    vctx.lineCap = 'round';
    if (Math.abs(Ll) > 4) arrow(cx, cy, cx, cy - Ll, '#ffb14e', lw, hd);
    if (Dl > 4) arrow(cx, cy, cx + Dl, cy, '#b892ff', lw, hd);
    vctx.font = '400 ' + Math.max(11, 12 * ui) + 'px B612, "Atkinson Hyperlegible", sans-serif';
    vctx.textBaseline = 'middle';
    if (!labels) return;
    if (Math.abs(Ll) > 4) { vctx.fillStyle = '#ffb14e'; vctx.fillText(tag + 'Portance', cx + 8, cy - Ll * 0.5); }
    if (Dl > 4) { vctx.fillStyle = '#b892ff'; vctx.fillText(tag + 'Traînée', cx + Dl + 8, cy + 2); }
  }


  // résultante aérodynamique appliquée au centre de poussée (sur la corde)
  function drawResultant(ui) {
    const c = cpInfo();
    if (!c) return;
    const a = ((motionActive() ? mot.a : P.alpha) * Math.PI) / 180, cs = csz();
    const xb = (c.x - 0.25) * cs;
    const px = PIVX + xb * Math.cos(a), py = PIVY - xb * Math.sin(a);
    const X = gx(px), Y = gy(py), pg = 1;
    const Ll = clamp(c.cl * pg * 110 * ui, -230 * ui, 230 * ui), Dl = clamp(c.cd * 380 * ui, -230 * ui, 230 * ui);
    const L = Math.hypot(Ll, Dl);
    const r = 5 * Math.max(ui, 0.8), lw = 2 * Math.max(ui, 0.8);
    vctx.lineCap = 'round';
    if (L > 6) arrow(X, Y, X + Dl, Y - Ll, 'rgba(236,244,255,0.95)', lw, 10 * Math.max(ui, 0.8));
    // repère du centre de poussée : cercle partagé en quarts
    vctx.fillStyle = 'rgba(236,244,255,0.95)'; vctx.strokeStyle = 'rgba(4,7,11,0.9)'; vctx.lineWidth = 1.2;
    vctx.beginPath(); vctx.arc(X, Y, r, 0, 6.2832); vctx.fill(); vctx.stroke();
    vctx.fillStyle = 'rgba(4,7,11,0.9)';
    vctx.beginPath(); vctx.moveTo(X, Y); vctx.arc(X, Y, r, 0, Math.PI / 2); vctx.closePath(); vctx.fill();
    vctx.beginPath(); vctx.moveTo(X, Y); vctx.arc(X, Y, r, Math.PI, Math.PI * 1.5); vctx.closePath(); vctx.fill();
    if (L > 6) {
      vctx.font = '400 ' + Math.max(11, 12 * ui) + 'px B612, "Atkinson Hyperlegible", sans-serif'; vctx.textBaseline = 'middle'; vctx.fillStyle = 'rgba(236,244,255,0.95)';
      vctx.fillText('R', X + Dl + 7, Y - Ll);
    }
  }
  function drawRakeLine(ui) {
    const X = gx(rake.x), y0 = gy(P.gnd ? GY : lbm.spongeWT), y1 = gy(NY - 1 - lbm.spongeWT);
    vctx.save();
    vctx.strokeStyle = 'rgba(255,214,107,0.9)'; vctx.lineWidth = 1.4; vctx.setLineDash([4, 4]);
    vctx.beginPath(); vctx.moveTo(X, y0); vctx.lineTo(X, y1); vctx.stroke(); vctx.setLineDash([]);
    // petit profil u(y) dessiné le long de la ligne
    if (rakeData) {
      const sc = 0.35 * csz() * sxp;
      vctx.strokeStyle = 'rgba(255,214,107,0.95)'; vctx.lineWidth = 1.6; vctx.beginPath();
      let st = false;
      for (let k = 0; k < rakeData.ys.length; k++) {
        const u = rakeData.us[k]; if (!isFinite(u)) { st = false; continue; }
        const yy = gy(rakeData.ys[k] * csz() + PIVY0), xx = X + u * sc;
        st ? vctx.lineTo(xx, yy) : vctx.moveTo(xx, yy); st = true;
      }
      vctx.stroke();
    }
    vctx.restore();
  }

  /* ---------------- vitesse interpolée (particules, lignes de courant) */
  let sU = 0, sV = 0;
  function sampleUV(ax, ay, x, y) {
    x = x < 0 ? 0 : x > NX - 1.001 ? NX - 1.001 : x; y = y < 0 ? 0 : y > NY - 1.001 ? NY - 1.001 : y;
    const i = x | 0, j = y | 0, fx = x - i, fy = y - j, k = i + j * NX;
    const a = (ax[k] * (1 - fx) + ax[k + 1] * fx) * (1 - fy) + (ax[k + NX] * (1 - fx) + ax[k + NX + 1] * fx) * fy;
    const b = (ay[k] * (1 - fx) + ay[k + 1] * fx) * (1 - fy) + (ay[k + NX] * (1 - fx) + ay[k + NX + 1] * fx) * fy;
    sU = a; sV = b;
  }

  /* ---------------- particules (traceurs avec traînées) ------------ */
  const MAXP = 8000;
  const ppx = new Float32Array(MAXP), ppy = new Float32Array(MAXP), ptag = new Float32Array(MAXP), page = new Uint16Array(MAXP);
  const pox = new Float32Array(MAXP), poy = new Float32Array(MAXP), pbk = new Uint8Array(MAXP);
  const trCv = document.createElement('canvas'), tctx = trCv.getContext('2d');
  function spawnParticle(k, anywhere) {
    const half = (P.span * csz()) / 2;
    const lo = P.gnd ? GY + 2 : 6;
    const y0 = clamp(PIVY0 - half, lo, NY - 7), y1 = clamp(PIVY0 + half, lo, NY - 7);
    const t = Math.random();
    ppy[k] = y0 + (y1 - y0) * t; ptag[k] = t;
    ppx[k] = anywhere ? 2 + Math.random() * (NX - 9) : 1 + Math.random() * 2;
    page[k] = (Math.random() * 500) | 0;
    pox[k] = NaN;
  }
  function resetParticles() {
    for (let k = 0; k < MAXP; k++) spawnParticle(k, true);
    if (trCv.width) tctx.clearRect(0, 0, trCv.width, trCv.height);
  }
  function stepParticles(n) {
    const m = Math.min(n, 16), sub = m > 6 ? 2 : 1, h = m / sub;
    const ax = lbm.ux, ay = lbm.uy, sol = lbm.solid, cnt = P.pN;
    for (let k = 0; k < cnt; k++) {
      let x = ppx[k], y = ppy[k];
      for (let s = 0; s < sub; s++) {
        sampleUV(ax, ay, x, y);
        const u1 = sU, v1 = sV;
        sampleUV(ax, ay, x + 0.5 * h * u1, y + 0.5 * h * v1);
        x += h * sU; y += h * sV;
      }
      page[k]++;
      if (x < 0.5 || x > NX - 6 || y < 2 || y > NY - 3 || page[k] > 2600 || sol[(x | 0) + (y | 0) * NX]) { spawnParticle(k, false); continue; }
      ppx[k] = x; ppy[k] = y;
    }
  }
  const PCOL = ['rgba(90,170,255,', 'rgba(96,206,255,', 'rgba(150,230,255,', 'rgba(220,244,255,', 'rgba(255,244,214,', 'rgba(255,214,140,', 'rgba(255,170,90,', 'rgba(255,120,70,'];
  function drawParticles(n) {
    const TS = Math.min(1, 700 / W), TW = Math.max(2, Math.round(W * TS)), TH = Math.max(2, Math.round(H * TS));
    if (trCv.width !== TW || trCv.height !== TH) { trCv.width = TW; trCv.height = TH; pox.fill(NaN); }
    const m = Math.min(n, 16), cnt = P.pN;
    if (m > 0) {
      const L = 3 + 40 * P.pTrail;
      const a = 1 - Math.pow(0.05, m / 8 / L);
      tctx.globalCompositeOperation = 'destination-out';
      tctx.fillStyle = 'rgba(0,0,0,' + a.toFixed(3) + ')';
      tctx.fillRect(0, 0, TW, TH);
      tctx.globalCompositeOperation = 'source-over';
      const ax = lbm.ux, ay = lbm.uy, ui = Math.max(W / 1200, 0.8);
      const mode = P.pCol;
      for (let k = 0; k < cnt; k++) {
        if (pox[k] === pox[k]) {
          let b = 3;
          if (mode === 'speed') {
            sampleUV(ax, ay, ppx[k], ppy[k]);
            const rel = Math.hypot(sU, sV) / ULAT;
            b = clamp(((rel - 0.15) / 1.9) * 8, 0, 7) | 0;
          } else if (mode === 'tag') b = 8 + ((ptag[k] * 7.99) | 0);
          pbk[k] = b;
        } else pbk[k] = 255;
      }
      tctx.lineCap = 'round'; tctx.lineWidth = P.pSize * ui * TS;
      const nb = mode === 'tag' ? 16 : 8;
      for (let b = 0; b < nb; b++) {
        let any = false;
        tctx.beginPath();
        for (let k = 0; k < cnt; k++) {
          if (pbk[k] !== b) continue;
          tctx.moveTo(pox[k], poy[k]); tctx.lineTo(gx(ppx[k]) * TS, gy(ppy[k]) * TS); any = true;
        }
        if (!any) continue;
        tctx.strokeStyle = mode === 'white' ? 'rgba(235,244,255,0.8)' : mode === 'tag' ? tagCol(b - 8) : PCOL[b] + '0.88)';
        tctx.stroke();
      }
      for (let k = 0; k < cnt; k++) { pox[k] = gx(ppx[k]) * TS; poy[k] = gy(ppy[k]) * TS; }
    }
    vctx.drawImage(trCv, 0, 0, W, H);
  }
  function tagCol(i) { const t = TAGC[clamp(((i + 0.5) / 8 * 255) | 0, 0, 255)]; return 'rgba(' + (t[0] | 0) + ',' + (t[1] | 0) + ',' + (t[2] | 0) + ',0.88)'; }
  function noParticleTrail() { pox.fill(NaN); if (trCv.width) tctx.clearRect(0, 0, trCv.width, trCv.height); }

  /* ---------------- lignes de courant ------------------------------ */
  let slPaths = null, slSteps = -1, slFrame = 0;
  const SLC = ['rgba(90,170,255,', 'rgba(96,206,255,', 'rgba(150,230,255,', 'rgba(220,244,255,', 'rgba(255,244,214,', 'rgba(255,214,140,', 'rgba(255,170,90,', 'rgba(255,120,70,'];
  // moyenne temporelle glissante (fenêtre d'environ trois cordes de parcours) : champ moyen, lignes de courant
  // moyennes, coupe verticale et cas de validation
  let meanAcc = 0;
  function needMean() { return P.fmean || (P.streams && P.slMode === 'mean') || !!rake || !!valCase; }
  function updateMean(n) {
    meanAcc += n;
    if (!needMean() || !macroFresh || meanAcc <= 0) return;
    const ux = lbm.ux, uy = lbm.uy, r = lbm.rho;
    const a = meanN === 0 ? 1 : clamp((meanAcc * ULAT) / (3 * csz()), 0.0005, 0.5);
    for (let k = 0; k < N; k++) { uxm[k] += (ux[k] - uxm[k]) * a; uym[k] += (uy[k] - uym[k]) * a; rhom[k] += (r[k] - rhom[k]) * a; }
    meanN++; meanAcc = 0;
  }
  function buildStreamlines() {
    const ax = P.slMode === 'mean' ? uxm : lbm.ux, ay = P.slMode === 'mean' ? uym : lbm.uy, sol = lbm.solid;
    const half = (P.span * csz()) / 2;
    const lo = P.gnd ? GY + 2.5 : 8;
    const y0 = clamp(PIVY0 - half, lo, NY - 9), y1 = clamp(PIVY0 + half, lo, NY - 9);
    const nL = P.slN, buckets = [];
    for (let b = 0; b < 8; b++) buckets.push(new Path2D());
    const ds = 1.2, maxIt = Math.ceil((NX * 1.15) / ds);
    for (let l = 0; l < nL; l++) {
      const t = nL === 1 ? 0.5 : l / (nL - 1);
      let x = 5, y = y0 + (y1 - y0) * t;
      let prev = -1, px_ = gx(x), py_ = gy(y);
      for (let it = 0; it < maxIt; it++) {
        sampleUV(ax, ay, x, y);
        let u1 = sU, v1 = sV, sp = Math.hypot(u1, v1);
        if (sp < 0.006) break;
        sampleUV(ax, ay, x + 0.5 * ds * u1 / sp, y + 0.5 * ds * v1 / sp);
        const sp2 = Math.hypot(sU, sV);
        if (sp2 < 0.006) break;
        x += ds * sU / sp2; y += ds * sV / sp2;
        if (x > NX - 7 || x < 1 || y < 3 || y > NY - 4 || sol[(x | 0) + (y | 0) * NX]) break;
        const b = P.slCol === 'speed' ? clamp(((sp2 / ULAT - 0.15) / 1.9) * 8, 0, 7) | 0 : 3;
        const X = gx(x), Y = gy(y);
        const pth = buckets[b];
        if (b !== prev || it === 0) pth.moveTo(px_, py_);
        pth.lineTo(X, Y);
        prev = b; px_ = X; py_ = Y;
      }
    }
    slPaths = buckets;
  }
  function drawStreamlines(ui) {
    if (!slPaths || (lbm.steps !== slSteps && (slFrame++ & 1) === 0)) { buildStreamlines(); slSteps = lbm.steps; }
    vctx.lineWidth = Math.max(1.05, 1.15 * ui); vctx.lineCap = 'round'; vctx.lineJoin = 'round';
    for (let b = 0; b < 8; b++) {
      vctx.strokeStyle = P.slCol === 'speed' ? SLC[b] + '0.82)' : 'rgba(232,242,255,0.7)';
      vctx.stroke(slPaths[b]);
    }
  }

  function drawOverlays() {
    if (P.streams) drawStreamlines(W / 1200);
    // zone d'absorption : dégradés discrets sur les bords libres
    const WRc = Math.round(NX * 0.14) * sxp, WTc = Math.round(NY * 0.12) * syp;
    let g = vctx.createLinearGradient(W - WRc, 0, W, 0);
    g.addColorStop(0, 'rgba(7,11,17,0)'); g.addColorStop(1, 'rgba(7,11,17,0.82)');
    vctx.fillStyle = g; vctx.fillRect(W - WRc, 0, WRc, H);
    g = vctx.createLinearGradient(0, 0, 0, WTc);
    g.addColorStop(0, 'rgba(7,11,17,0.82)'); g.addColorStop(1, 'rgba(7,11,17,0)');
    vctx.fillStyle = g; vctx.fillRect(0, 0, W, WTc);
    if (!P.gnd) {
      g = vctx.createLinearGradient(0, H - WTc, 0, H);
      g.addColorStop(0, 'rgba(7,11,17,0)'); g.addColorStop(1, 'rgba(7,11,17,0.82)');
      vctx.fillStyle = g; vctx.fillRect(0, H - WTc, W, WTc);
    }

    const ui = W / 1200;
    drawGround(ui);
    drawWing(poly, PIVY, csz(), false);
    if (polySlat) drawWing(polySlat, PIVY, csz() * 0.3, false);
    if (poly2) drawWing(poly2, PIV2Y, csz2(), true);

    if (P.sep && stations.length) {
      vctx.fillStyle = 'rgba(255,96,72,0.95)';
      for (let s = 0; s < stations.length; s++) {
        if (sepS[s] >= SEP_T || stations[s].xc < 0.02) continue;
        const st = stations[s];
        vctx.beginPath(); vctx.arc(gx(st.x), gy(st.y), 2.4 * Math.max(ui, 0.8), 0, 6.2832); vctx.fill();
      }
      drawSepLabel(sepInfo, PIVX, PIVY, motionActive() ? mot.a : P.alpha, csz(), ui, '');
      if (poly2) drawSepLabel(sepInfo2, PIV2X, PIV2Y, P.w2a, csz2(), ui, 'Aile arrière, ');
    }

    if (P.arrows && stations.length) {
      const k = 26 * ui;
      vctx.lineCap = 'round';
      for (let s = 0; s < stations.length; s++) {
        const st = stations[s], cp = cpS[s];
        const L = clamp(Math.abs(cp) * k, 0, 90 * ui);
        if (L < 3) continue;
        const x = gx(st.x), y = gy(st.y), nx = st.nx, ny = -st.ny;
        if (cp < 0) arrow(x + nx * 2, y + ny * 2, x + nx * (L + 2), y + ny * (L + 2), 'rgba(84,170,255,0.92)', 1.4 * Math.max(ui, 0.8), 7 * Math.max(ui, 0.8));
        else arrow(x + nx * (L + 2), y + ny * (L + 2), x + nx * 2, y + ny * 2, 'rgba(255,112,80,0.92)', 1.4 * Math.max(ui, 0.8), 7 * Math.max(ui, 0.8));
      }
    }

    if (P.forces && Ph) {
      drawForceVectors(gx(PIVX), gy(PIVY), clS, cdS, ui, '', true);
      if (poly2) drawForceVectors(gx(PIV2X), gy(PIV2Y), clS2, cdS2, ui, '', false);
    }
    if (P.cpRes && Ph) drawResultant(ui);
    if (rake) drawRakeLine(ui);

    if (P.marks && Ph) {
      const f = Math.max(10, 11 * ui);
      vctx.font = '400 ' + f + 'px B612, "Atkinson Hyperlegible", sans-serif';
      vctx.textBaseline = 'alphabetic';
      // vent
      const base = P.gnd ? Math.min(H, gy(GY) - 6) : H;
      const wy = base - 30 * ui - 18;
      arrow(14, wy, 14 + 46 * Math.max(ui, 0.8), wy, 'rgba(219,230,240,0.85)', 1.6, 8);
      vctx.fillStyle = 'rgba(219,230,240,0.85)';
      vctx.fillText(fr(P.U, P.U < 10 ? 1 : 0) + ' m/s', 14 + 46 * Math.max(ui, 0.8) + 8, wy + 4);
      // échelle : la corde
      const cw = csz() * sxp, sy = base - 14;
      vctx.strokeStyle = 'rgba(219,230,240,0.85)'; vctx.lineWidth = 1.2;
      vctx.beginPath();
      vctx.moveTo(14, sy); vctx.lineTo(14 + cw, sy);
      vctx.moveTo(14, sy - 4); vctx.lineTo(14, sy + 4);
      vctx.moveTo(14 + cw, sy - 4); vctx.lineTo(14 + cw, sy + 4);
      vctx.stroke();
      vctx.fillStyle = 'rgba(219,230,240,0.85)';
      vctx.fillText('corde ' + (P.c < 1 ? fr(P.c * 100, 0) + ' cm' : fr(P.c, 2) + ' m'), 14 + cw + 8, sy + 4);
    }

    if (probe) drawProbe(ui);
  }

  /* ---------------- sonde ------------------------------------------ */
  let probe = null;
  function sampleField(x, y) {
    x = clamp(x, 0, NX - 1.001); y = clamp(y, 0, NY - 1.001);
    const i = x | 0, j = y | 0, fx = x - i, fy = y - j, k = i + j * NX;
    const bl = (a) => (a[k] * (1 - fx) + a[k + 1] * fx) * (1 - fy) + (a[k + NX] * (1 - fx) + a[k + NX + 1] * fx) * fy;
    return { u: bl(lbm.ux), v: bl(lbm.uy), r: bl(lbm.rho), s: lbm.solid[Math.round(x) + Math.round(y) * NX] };
  }
  function drawProbe(ui) {
    const x = gx(probe.x), y = gy(probe.y);
    const s = sampleField(probe.x, probe.y);
    vctx.strokeStyle = '#ffffff'; vctx.lineWidth = 1.4;
    vctx.beginPath(); vctx.arc(x, y, 6, 0, 6.2832); vctx.moveTo(x - 11, y); vctx.lineTo(x - 3, y); vctx.moveTo(x + 3, y); vctx.lineTo(x + 11, y);
    vctx.moveTo(x, y - 11); vctx.lineTo(x, y - 3); vctx.moveTo(x, y + 3); vctx.lineTo(x, y + 11); vctx.stroke();
    let lines;
    if (s.s) lines = ['dans le profil'];
    else {
      const sp = (Math.hypot(s.u, s.v) / ULAT) * P.U;
      const cp = (s.r - 1) / (1.5 * ULAT * ULAT);
      lines = ['V ' + fr(sp, 1) + ' m/s', 'Cp ' + fr(cp, 2), 'Δp ' + fr(cp * (Ph ? Ph.q : 0), 0) + ' Pa'];
    }
    const f = Math.max(10.5, 11.5 * ui);
    vctx.font = '400 ' + f + 'px B612, "Atkinson Hyperlegible", sans-serif';
    const wbox = Math.max(...lines.map((l) => vctx.measureText(l).width)) + 14, hbox = lines.length * (f + 4) + 8;
    let bx = x + 14, by = y - hbox - 8;
    if (bx + wbox > W - 4) bx = x - wbox - 14;
    if (by < 4) by = y + 12;
    vctx.fillStyle = 'rgba(7,11,17,0.86)'; vctx.fillRect(bx, by, wbox, hbox);
    vctx.strokeStyle = 'rgba(120,150,185,0.5)'; vctx.lineWidth = 1; vctx.strokeRect(bx + 0.5, by + 0.5, wbox, hbox);
    vctx.fillStyle = '#e6eef8'; vctx.textBaseline = 'top';
    lines.forEach((l, i) => vctx.fillText(l, bx + 7, by + 5 + i * (f + 4)));
  }

  function pointerToGrid(e) {
    const r = view.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * NX - 0.5, y = NY - 1 - (((e.clientY - r.top) / r.height) * NY - 0.5);
    return { x: clamp(x, 0, NX - 1), y: clamp(y, 0, NY - 1) };
  }
  let dragging = false;
  function pointAt(e) {
    const g = pointerToGrid(e);
    if (tool === 'rake') { rake = { x: clamp(g.x, 2, NX - lbm.spongeWR - 2) }; computeRake(); }
    else probe = g;
  }
  view.addEventListener('pointerdown', (e) => { dragging = true; try { view.setPointerCapture(e.pointerId); } catch (_) { } pointAt(e); });
  view.addEventListener('pointermove', (e) => { if (dragging) pointAt(e); });
  view.addEventListener('pointerup', () => { dragging = false; });
  view.addEventListener('pointercancel', () => { dragging = false; });
  view.addEventListener('dblclick', () => { if (tool === 'rake') { rake = null; rakeData = null; cdWakeS = null; } else probe = null; });
  // clavier : flèches pour déplacer la sonde ou la coupe (Maj : pas plus grand), Suppr ou Échap pour l'effacer
  view.addEventListener('keydown', (e) => {
    const st = e.shiftKey ? 10 : 2;
    const dx = e.key === 'ArrowLeft' ? -st : e.key === 'ArrowRight' ? st : 0, dy = e.key === 'ArrowUp' ? st : e.key === 'ArrowDown' ? -st : 0;
    if (dx || dy) {
      e.preventDefault();
      if (tool === 'rake') { rake = { x: clamp((rake ? rake.x : PIVX + csz()) + dx, 2, NX - lbm.spongeWR - 2) }; computeRake(); }
      else probe = { x: clamp((probe ? probe.x : PIVX + csz()) + dx, 0, NX - 1), y: clamp((probe ? probe.y : PIVY) + dy, 0, NY - 1) };
    } else if (e.key === 'Delete' || e.key === 'Backspace' || e.key === 'Escape') {
      if (tool === 'rake') { rake = null; rakeData = null; cdWakeS = null; } else probe = null;
    }
  });
  // molette : incidence, par pas de 0,5°
  view.addEventListener('wheel', (e) => {
    if (sweep.active && sweep.mode === 'alpha') return;
    e.preventDefault();
    const d = e.deltaY < 0 ? 0.5 : -0.5;
    setParam('alpha', clamp(Math.round((P.alpha + d) * 10) / 10, -25, 30));
    document.querySelectorAll('.chips button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
  }, { passive: false });

  /* ---------------- dimensionnement du canevas --------------------- */
  function resizeView() {
    const r = view.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    W = Math.max(2, Math.round(r.width * dpr)); H = Math.max(2, Math.round(r.height * dpr));
    if (view.width !== W || view.height !== H) { view.width = W; view.height = H; }
    const gv = glHost();
    if (gv && (gv.width !== W || gv.height !== H)) { gv.width = W; gv.height = H; }
    sxp = W / NX; syp = H / NY;
    slPaths = null;
  }
  if (window.ResizeObserver) new ResizeObserver(() => { resizeView(); sizeCharts(); }).observe($('.stage'));
  window.addEventListener('resize', () => { resizeView(); sizeCharts(); });

  /* ================================================================
     Courbes
  ================================================================ */
  const chT = $('#chTime'), chP = $('#chPolar'), chC = $('#chCp'), chR = $('#chRake');
  const cT = chT.getContext('2d'), cP = chP.getContext('2d'), cC = chC.getContext('2d'), cR = chR.getContext('2d');
  const COL = { grid: 'rgba(120,150,185,0.16)', axis: 'rgba(160,180,205,0.55)', text: '#8b9bad', lift: '#ffb14e', drag: '#b892ff', now: 'rgba(219,230,240,0.35)', theory: 'rgba(160,180,205,0.5)' };
  let cw = { t: [1, 1, 1], p: [1, 1, 1], c: [1, 1, 1], r: [1, 1, 1] };
  function fitCanvas(cv) {
    const r = cv.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(2, Math.round(r.width * dpr)), h = Math.max(2, Math.round(r.height * dpr));
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    return [w, h, dpr];
  }
  function sizeCharts() { cw.t = fitCanvas(chT); cw.p = fitCanvas(chP); cw.c = fitCanvas(chC); cw.r = fitCanvas(chR); }

  function niceRange(lo, hi, minSpan) {
    if (hi - lo < minSpan) { const m = (hi + lo) / 2; lo = m - minSpan / 2; hi = m + minSpan / 2; }
    const pad = (hi - lo) * 0.12;
    return [lo - pad, hi + pad];
  }
  function drawSeries(c, x0, y0, w, h, data, col, label, dec, dpr, zeroAt, data2) {
    c.save();
    let lo = 1e9, hi = -1e9;
    for (let k = 0; k < data.length; k++) { lo = Math.min(lo, data[k]); hi = Math.max(hi, data[k]); }
    if (data2) for (let k = 0; k < data2.length; k++) { lo = Math.min(lo, data2[k]); hi = Math.max(hi, data2[k]); }
    if (!data.length) { lo = 0; hi = 1; }
    if (zeroAt !== undefined) { lo = Math.min(lo, zeroAt); hi = Math.max(hi, zeroAt); }
    const rg = niceRange(lo, hi, label.indexOf('Cl') === 0 ? 0.4 : 0.06);
    const Y = (v) => y0 + h - ((v - rg[0]) / (rg[1] - rg[0])) * h;
    c.strokeStyle = COL.grid; c.lineWidth = dpr;
    c.font = '400 ' + 10 * dpr + 'px B612, sans-serif'; c.fillStyle = COL.text; c.textBaseline = 'middle';
    for (let g = 0; g <= 3; g++) {
      const v = rg[0] + ((rg[1] - rg[0]) * g) / 3, yy = Y(v);
      c.beginPath(); c.moveTo(x0, yy); c.lineTo(x0 + w, yy); c.stroke();
      c.textAlign = 'right'; c.fillText(fr(v, dec), x0 - 6 * dpr, yy);
    }
    if (zeroAt !== undefined && rg[0] < 0 && rg[1] > 0) { c.strokeStyle = COL.axis; c.beginPath(); c.moveTo(x0, Y(0)); c.lineTo(x0 + w, Y(0)); c.stroke(); }
    if (data2 && data2.length > 1) {
      c.beginPath();
      for (let k = 0; k < data2.length; k++) { const xx = x0 + (k / (HN - 1)) * w, yy = Y(data2[k]); k ? c.lineTo(xx, yy) : c.moveTo(xx, yy); }
      c.strokeStyle = col; c.globalAlpha = 0.62; c.lineWidth = 1.5 * dpr; c.setLineDash([5 * dpr, 3 * dpr]); c.lineJoin = 'round'; c.stroke();
      c.setLineDash([]); c.globalAlpha = 1;
    }
    if (data.length > 1) {
      c.beginPath();
      for (let k = 0; k < data.length; k++) { const xx = x0 + (k / (HN - 1)) * w, yy = Y(data[k]); k ? c.lineTo(xx, yy) : c.moveTo(xx, yy); }
      c.strokeStyle = col; c.lineWidth = 1.7 * dpr; c.lineJoin = 'round'; c.stroke();
      const lx = x0 + ((data.length - 1) / (HN - 1)) * w, ly = Y(data[data.length - 1]);
      c.fillStyle = col; c.beginPath(); c.arc(lx, ly, 2.6 * dpr, 0, 6.2832); c.fill();
    }
    c.fillStyle = col; c.textAlign = 'left'; c.textBaseline = 'top';
    c.font = '700 ' + 12 * dpr + 'px "Atkinson Hyperlegible", system-ui, sans-serif';
    c.fillText(label, x0 + 6 * dpr, y0 + 4 * dpr);
    c.restore();
  }
  function drawTimeChart() {
    const [w, h, dpr] = cw.t;
    cT.clearRect(0, 0, w, h);
    const mL = 44 * dpr, mR = 10 * dpr, mT = 6 * dpr, mB = 20 * dpr, gap = 14 * dpr;
    const ph = (h - mT - mB - gap) / 2, pw = w - mL - mR;
    const cl = [], cd = [], cl2 = [], cd2 = [], two = P.w2on && poly2;
    for (let k = 0; k < hCount; k++) { const i = (hHead - hCount + k + HN) % HN; cl.push(hCl[i]); cd.push(hCd[i]); if (two) { cl2.push(hCl2[i]); cd2.push(hCd2[i]); } }
    drawSeries(cT, mL, mT, pw, ph, cl, COL.lift, two ? 'Cl, aile arrière en pointillé' : 'Cl', 2, dpr, 0, two ? cl2 : null);
    drawSeries(cT, mL, mT + ph + gap, pw, ph, cd, COL.drag, 'Cd', 3, dpr, 0, two ? cd2 : null);
    cT.fillStyle = COL.text; cT.font = '400 ' + 10 * dpr + 'px B612, sans-serif'; cT.textBaseline = 'alphabetic';
    cT.textAlign = 'right'; cT.fillText('maintenant', mL + pw, h - 4 * dpr);
    cT.textAlign = 'left';
    const iO = (hHead - hCount + HN) % HN, iN = (hHead - 1 + HN) % HN;
    const chords = hCount > 1 ? ((hStep[iN] - hStep[iO]) * ULAT) / csz() : 0;
    cT.fillText('−' + fr(chords, 0) + ' cordes parcourues', mL, h - 4 * dpr);
  }
  function drawHeightChart() {
    const [w, h, dpr] = cw.p;
    const mL = 44 * dpr, mR = 46 * dpr, mT = 10 * dpr, mB = 26 * dpr;
    const pw = w - mL - mR, ph = h - mT - mB;
    const pts = polar.filter((p) => isFinite(p.a)).sort((p, q) => p.a - q.a), free = polar.find((p) => !isFinite(p.a));
    const rpts = polRef && polRef.mode === 'h' ? polRef.pts.filter((p) => isFinite(p.a)).sort((p, q) => p.a - q.a) : [];
    let x1 = 1.2; pts.concat(rpts).forEach((p) => { x1 = Math.max(x1, p.a); }); x1 = Math.ceil(x1 * 5) / 5;
    let clLo = 0, clHi = 1, cdHi = 0.1;
    pts.concat(free ? [free] : [], rpts).forEach((p) => { clLo = Math.min(clLo, p.cl); clHi = Math.max(clHi, p.cl); cdHi = Math.max(cdHi, p.cd); });
    clLo = Math.floor(clLo * 5) / 5; clHi = Math.ceil(clHi * 5) / 5; cdHi = Math.ceil(cdHi * 20) / 20;
    const X = (v) => mL + (v / x1) * pw, Ycl = (v) => mT + ph - ((v - clLo) / (clHi - clLo)) * ph, Ycd = (v) => mT + ph - (v / cdHi) * ph;
    cP.font = '400 ' + 10 * dpr + 'px B612, sans-serif'; cP.lineWidth = dpr;
    for (let v = 0; v <= x1 + 1e-6; v += 0.2) {
      cP.strokeStyle = COL.grid; cP.beginPath(); cP.moveTo(X(v), mT); cP.lineTo(X(v), mT + ph); cP.stroke();
      cP.fillStyle = COL.text; cP.textAlign = 'center'; cP.textBaseline = 'top'; cP.fillText(fr(v, 1), X(v), mT + ph + 6 * dpr);
    }
    for (let g = 0; g <= 4; g++) {
      const v = clLo + ((clHi - clLo) * g) / 4, yy = Ycl(v);
      cP.strokeStyle = Math.abs(v) < 1e-9 ? COL.axis : COL.grid; cP.beginPath(); cP.moveTo(mL, yy); cP.lineTo(mL + pw, yy); cP.stroke();
      cP.fillStyle = COL.lift; cP.textAlign = 'right'; cP.textBaseline = 'middle'; cP.fillText(fr(v, 2), mL - 6 * dpr, yy);
      const v2 = (cdHi * g) / 4; cP.fillStyle = COL.drag; cP.textAlign = 'left'; cP.fillText(fr(v2, 3), mL + pw + 6 * dpr, Ycd(v2));
    }
    if (free) {
      cP.save(); cP.setLineDash([5 * dpr, 4 * dpr]); cP.lineWidth = 1.3 * dpr;
      cP.strokeStyle = COL.lift; cP.globalAlpha = 0.7; cP.beginPath(); cP.moveTo(mL, Ycl(free.cl)); cP.lineTo(mL + pw, Ycl(free.cl)); cP.stroke();
      cP.strokeStyle = COL.drag; cP.beginPath(); cP.moveTo(mL, Ycd(free.cd)); cP.lineTo(mL + pw, Ycd(free.cd)); cP.stroke();
      cP.restore();
      cP.fillStyle = COL.lift; cP.textAlign = 'right'; cP.textBaseline = 'bottom'; cP.font = '400 ' + 11 * dpr + 'px B612, sans-serif';
      cP.fillText('hors sol : Cl ' + fr(free.cl, 2), mL + pw - 4 * dpr, Ycl(free.cl) - 3 * dpr);
    }
    if (P.gnd && P.gh <= x1) { cP.strokeStyle = COL.now; cP.setLineDash([2 * dpr, 3 * dpr]); cP.beginPath(); cP.moveTo(X(P.gh), mT); cP.lineTo(X(P.gh), mT + ph); cP.stroke(); cP.setLineDash([]); }
    const line = (arr, key, Y, col, ref) => {
      if (!arr.length) return;
      cP.save();
      cP.strokeStyle = col; cP.lineWidth = (ref ? 1.4 : 1.8) * dpr; cP.lineJoin = 'round'; if (ref) cP.setLineDash([5 * dpr, 4 * dpr]);
      cP.beginPath(); arr.forEach((p, k) => (k ? cP.lineTo(X(p.a), Y(p[key])) : cP.moveTo(X(p.a), Y(p[key])))); cP.stroke();
      cP.setLineDash([]);
      if (!ref) { cP.fillStyle = col; arr.forEach((p) => { cP.beginPath(); cP.arc(X(p.a), Y(p[key]), 3 * dpr, 0, 6.2832); cP.fill(); }); }
      cP.restore();
    };
    line(rpts, 'cd', Ycd, COL.ref, true); line(rpts, 'cl', Ycl, COL.ref, true);
    line(pts, 'cd', Ycd, COL.drag); line(pts, 'cl', Ycl, COL.lift);
    if (!pts.length) {
      cP.fillStyle = COL.text; cP.textAlign = 'center'; cP.textBaseline = 'middle'; cP.font = '400 ' + 12 * dpr + 'px "Atkinson Hyperlegible", system-ui, sans-serif';
      cP.fillText(sweep.active ? 'Mesure hors sol, puis hauteurs décroissantes…' : 'Lancez un balayage en hauteur', mL + pw / 2, mT + ph / 2 - 10 * dpr);
    }
    cP.fillStyle = COL.text; cP.font = '400 ' + 10 * dpr + 'px B612, sans-serif'; cP.textAlign = 'left'; cP.textBaseline = 'alphabetic';
    cP.fillText('abscisse : garde au sol h/c du point le plus bas, aile avant', mL + 4 * dpr, h - 3 * dpr);
  }
  // aile en mouvement : boucle Cl(α) des derniers cycles, la plus récente en trait plein
  function drawLoopChart() {
    const [w, h, dpr] = cw.p;
    const mL = 44 * dpr, mR = 46 * dpr, mT = 10 * dpr, mB = 26 * dpr;
    const pw = w - mL - mR, ph = h - mT - mB;
    const n = lCount, idx = (k) => (lHead - n + k + LOOPN) % LOOPN;
    let a0 = 1e9, a1 = -1e9, clLo = -0.5, clHi = 1.5, cdLo = 0, cdHi = 0.2;
    for (let k = 0; k < n; k++) { const i = idx(k); a0 = Math.min(a0, lA[i]); a1 = Math.max(a1, lA[i]); clLo = Math.min(clLo, lCl[i]); clHi = Math.max(clHi, lCl[i]); cdLo = Math.min(cdLo, lCd[i]); cdHi = Math.max(cdHi, lCd[i]); }
    if (!(a1 > a0 + 0.5)) { const m = n ? (a0 + a1) / 2 : P.alpha; a0 = m - 5; a1 = m + 5; }
    a0 = Math.floor(a0 / 2) * 2 - 1; a1 = Math.ceil(a1 / 2) * 2 + 1;
    clLo = Math.floor(clLo * 2) / 2; clHi = Math.ceil(clHi * 2) / 2; cdLo = Math.floor(cdLo * 10) / 10; cdHi = Math.ceil(cdHi * 10) / 10;
    const X = (a) => mL + ((a - a0) / (a1 - a0)) * pw, Ycl = (v) => mT + ph - ((v - clLo) / (clHi - clLo)) * ph, Ycd = (v) => mT + ph - ((v - cdLo) / (cdHi - cdLo)) * ph;
    cP.font = '400 ' + 10 * dpr + 'px B612, sans-serif'; cP.lineWidth = dpr;
    const st = a1 - a0 > 24 ? 5 : 2;
    for (let a = Math.ceil(a0 / st) * st; a <= a1; a += st) {
      cP.strokeStyle = a === 0 ? COL.axis : COL.grid; cP.beginPath(); cP.moveTo(X(a), mT); cP.lineTo(X(a), mT + ph); cP.stroke();
      cP.fillStyle = COL.text; cP.textAlign = 'center'; cP.textBaseline = 'top'; cP.fillText(a + '°', X(a), mT + ph + 6 * dpr);
    }
    for (let g = 0; g <= 4; g++) {
      const v = clLo + ((clHi - clLo) * g) / 4, yy = Ycl(v);
      cP.strokeStyle = Math.abs(v) < 1e-9 ? COL.axis : COL.grid; cP.beginPath(); cP.moveTo(mL, yy); cP.lineTo(mL + pw, yy); cP.stroke();
      cP.fillStyle = COL.lift; cP.textAlign = 'right'; cP.textBaseline = 'middle'; cP.fillText(fr(v, 1), mL - 6 * dpr, yy);
      const v2 = cdLo + ((cdHi - cdLo) * g) / 4; cP.fillStyle = COL.drag; cP.textAlign = 'left'; cP.fillText(fr(v2, 2), mL + pw + 6 * dpr, Ycd(v2));
    }
    // polaire statique gardée en référence, si elle existe
    if (polRef && polRef.mode === 'alpha') {
      const rp = polRef.pts.slice().sort((p, q) => p.a - q.a);
      cP.save(); cP.setLineDash([5 * dpr, 4 * dpr]); cP.strokeStyle = COL.ref; cP.lineWidth = 1.3 * dpr; cP.beginPath();
      rp.forEach((p, k) => (k ? cP.lineTo(X(p.a), Ycl(p.cl)) : cP.moveTo(X(p.a), Ycl(p.cl)))); cP.stroke(); cP.restore();
    }
    if (n > 2) {
      // âge du point : les cycles anciens s'effacent
      const seg = (Y, arr, col) => {
        cP.strokeStyle = col; cP.lineWidth = 1.6 * dpr; cP.lineJoin = 'round';
        const chunk = 40;
        for (let s0 = 0; s0 < n - 1; s0 += chunk) {
          cP.globalAlpha = 0.18 + 0.82 * Math.pow((s0 + chunk) / n, 2);
          cP.beginPath();
          for (let k = s0; k <= Math.min(n - 1, s0 + chunk); k++) { const i = idx(k); k === s0 ? cP.moveTo(X(lA[i]), Y(arr[i])) : cP.lineTo(X(lA[i]), Y(arr[i])); }
          cP.stroke();
        }
        cP.globalAlpha = 1;
        const i = idx(n - 1); cP.fillStyle = col; cP.beginPath(); cP.arc(X(lA[i]), Y(arr[i]), 3.4 * dpr, 0, 6.2832); cP.fill();
      };
      seg(Ycd, lCd, COL.drag); seg(Ycl, lCl, COL.lift);
    } else {
      cP.fillStyle = COL.text; cP.textAlign = 'center'; cP.textBaseline = 'middle'; cP.font = '400 ' + 12 * dpr + 'px "Atkinson Hyperlegible", system-ui, sans-serif';
      cP.fillText('La boucle se dessine au fil des oscillations…', mL + pw / 2, mT + ph / 2);
    }
    cP.fillStyle = COL.text; cP.font = '400 ' + 10 * dpr + 'px B612, sans-serif'; cP.textAlign = 'left'; cP.textBaseline = 'alphabetic';
    cP.fillText('Cl et Cd en fonction de l\'incidence instantanée' + (polRef ? ', pointillés : polaire statique de référence' : ''), mL + 4 * dpr, h - 3 * dpr);
  }
  function drawPolarChart() {
    const [w, h, dpr] = cw.p;
    cP.clearRect(0, 0, w, h);
    const ttl = document.getElementById('polarTitle');
    if (oscOn()) { if (ttl) ttl.textContent = 'Boucle Cl(α) de l\'aile en mouvement'; drawLoopChart(); return; }
    const hMode = sweep.active ? sweep.mode === 'h' && !sweep.refOnly : polarMode === 'h' && polar.length > 0;
    if (ttl) ttl.textContent = hMode ? 'Effet de sol : portance selon la hauteur' : 'Polaire du profil';
    if (hMode) { drawHeightChart(); return; }
    const mL = 44 * dpr, mR = 46 * dpr, mT = 10 * dpr, mB = 26 * dpr;
    const pw = w - mL - mR, ph = h - mT - mB;
    const rpts = polRef && polRef.mode === 'alpha' ? polRef.pts : [];
    const all = polar.concat(rpts);
    let a0 = -10, a1 = 25;
    if (all.length) { a0 = Math.min(a0, ...all.map((p) => p.a)); a1 = Math.max(a1, ...all.map((p) => p.a)); }
    if (sweep.active && sweep.mode === 'alpha') { a0 = Math.min(a0, ...sweep.vals); a1 = Math.max(a1, ...sweep.vals); }
    a0 = Math.floor(a0 / 5) * 5; a1 = Math.ceil(a1 / 5) * 5;
    const X = (a) => mL + ((a - a0) / (a1 - a0)) * pw;
    let clLo = -0.6, clHi = 1.6, cdHi = 0.2;
    all.forEach((p) => { clLo = Math.min(clLo, p.cl); clHi = Math.max(clHi, p.cl); cdHi = Math.max(cdHi, p.cd); });
    clLo = Math.floor(clLo * 2) / 2; clHi = Math.ceil(clHi * 2) / 2; cdHi = Math.ceil(cdHi * 10) / 10;
    const Ycl = (v) => mT + ph - ((v - clLo) / (clHi - clLo)) * ph;
    const Ycd = (v) => mT + ph - (v / cdHi) * ph;
    cP.font = '400 ' + 10 * dpr + 'px B612, sans-serif';
    cP.lineWidth = dpr;
    for (let a = a0; a <= a1; a += 5) {
      cP.strokeStyle = a === 0 ? COL.axis : COL.grid;
      cP.beginPath(); cP.moveTo(X(a), mT); cP.lineTo(X(a), mT + ph); cP.stroke();
      cP.fillStyle = COL.text; cP.textAlign = 'center'; cP.textBaseline = 'top'; cP.fillText(a + '°', X(a), mT + ph + 6 * dpr);
    }
    for (let g = 0; g <= 4; g++) {
      const v = clLo + ((clHi - clLo) * g) / 4, yy = Ycl(v);
      cP.strokeStyle = Math.abs(v) < 1e-9 ? COL.axis : COL.grid;
      cP.beginPath(); cP.moveTo(mL, yy); cP.lineTo(mL + pw, yy); cP.stroke();
      cP.fillStyle = COL.lift; cP.textAlign = 'right'; cP.textBaseline = 'middle'; cP.fillText(fr(v, 1), mL - 6 * dpr, yy);
      const v2 = (cdHi * g) / 4;
      cP.fillStyle = COL.drag; cP.textAlign = 'left'; cP.fillText(fr(v2, 2), mL + pw + 6 * dpr, Ycd(v2));
    }
    // théorie du profil mince
    const aL0 = alphaL0(P);
    if (P.type !== 'custom' && P.type !== 'ellipse') {
      cP.save(); cP.setLineDash([2 * dpr, 4 * dpr]); cP.strokeStyle = COL.theory; cP.lineWidth = 1.2 * dpr;
      cP.beginPath(); let started = false;
      for (let a = a0; a <= a1; a += 0.5) {
        const cl = 2 * Math.PI * ((a * Math.PI) / 180 - aL0);
        if (cl < clLo || cl > clHi) continue;
        started ? cP.lineTo(X(a), Ycl(cl)) : cP.moveTo(X(a), Ycl(cl)); started = true;
      }
      cP.stroke(); cP.restore();
    }
    if (P.alpha >= a0 && P.alpha <= a1) {
      cP.strokeStyle = COL.now; cP.setLineDash([2 * dpr, 3 * dpr]);
      cP.beginPath(); cP.moveTo(X(P.alpha), mT); cP.lineTo(X(P.alpha), mT + ph); cP.stroke(); cP.setLineDash([]);
    }
    // branche = suite de points mesurés dans le même sens (aller, puis retour pour l'hystérésis)
    const branch = (arr, dir) => arr.filter((p) => (p.dir || 1) === dir).sort((p, q) => p.a - q.a);
    const line = (pts, key, Y, col, dashed, hollow) => {
      if (!pts.length) return;
      cP.save();
      cP.strokeStyle = col; cP.lineWidth = (dashed ? 1.4 : 1.8) * dpr; cP.lineJoin = 'round';
      if (dashed) cP.setLineDash([6 * dpr, 4 * dpr]);
      cP.beginPath(); pts.forEach((p, k) => (k ? cP.lineTo(X(p.a), Y(p[key])) : cP.moveTo(X(p.a), Y(p[key])))); cP.stroke();
      cP.setLineDash([]);
      pts.forEach((p) => {
        cP.beginPath(); cP.arc(X(p.a), Y(p[key]), 3 * dpr, 0, 6.2832);
        if (hollow) { cP.fillStyle = COL.sheet || '#fff'; cP.fill(); cP.lineWidth = 1.4 * dpr; cP.stroke(); } else { cP.fillStyle = col; cP.fill(); }
      });
      cP.restore();
    };
    // référence (gris pointillé), puis mesure courante
    [1, -1].forEach((d) => { const b = branch(rpts, d); line(b, 'cd', Ycd, COL.ref, true, d < 0); line(b, 'cl', Ycl, COL.ref, true, d < 0); });
    const up = branch(polar, 1), down = branch(polar, -1);
    line(up, 'cd', Ycd, COL.drag, false, false); line(up, 'cl', Ycl, COL.lift, false, false);
    line(down, 'cd', Ycd, COL.drag, true, true); line(down, 'cl', Ycl, COL.lift, true, true);
    const pts = up.concat(down);
    if (pts.length > 2) {
      let best = pts[0]; pts.forEach((p) => { if (p.cl > best.cl) best = p; });
      cP.fillStyle = COL.lift; cP.textAlign = 'center'; cP.textBaseline = 'bottom'; cP.font = '400 ' + 11 * dpr + 'px B612, sans-serif';
      cP.fillText('Cl max ' + fr(best.cl, 2) + ' à ' + fr(best.a, 0) + '°', clamp(X(best.a), mL + 60 * dpr, mL + pw - 60 * dpr), Ycl(best.cl) - 8 * dpr);
    }
    if (!pts.length) {
      cP.fillStyle = COL.text; cP.textAlign = 'center'; cP.textBaseline = 'middle';
      cP.font = '400 ' + 12 * dpr + 'px "Atkinson Hyperlegible", system-ui, sans-serif';
      cP.fillText(sweep.active ? 'Premier point en cours de mesure…' : 'Lancez un balayage pour tracer la polaire du profil', mL + pw / 2, mT + ph / 2 - 10 * dpr);
    }
    cP.fillStyle = COL.text; cP.font = '400 ' + 10 * dpr + 'px B612, sans-serif'; cP.textAlign = 'left'; cP.textBaseline = 'alphabetic';
    const notes = [];
    if (P.type !== 'custom' && P.type !== 'ellipse') notes.push('pointillé fin : théorie du profil mince');
    if (down.length) notes.push('points creux : retour');
    cP.fillText(notes.join(', '), mL + 4 * dpr, h - 3 * dpr);
  }
  function drawCpChart() {
    const [w, h, dpr] = cw.c;
    cC.clearRect(0, 0, w, h);
    const mL = 44 * dpr, mR = 12 * dpr, mT = 10 * dpr, mB = 26 * dpr;
    const pw = w - mL - mR, ph = h - mT - mB;
    let lo = -1.5, hi = 1.2;
    for (let s = 0; s < stations.length; s++) { lo = Math.min(lo, cpS[s]); hi = Math.max(hi, cpS[s]); }
    if (cpRef) cpRef.c.up.concat(cpRef.c.lo).forEach((p) => { lo = Math.min(lo, p[1]); hi = Math.max(hi, p[1]); });
    lo = Math.max(-8, Math.floor(lo)); hi = Math.min(3, Math.ceil(hi * 2) / 2);
    const X = (x) => mL + x * pw, Y = (c) => mT + ((c - lo) / (hi - lo)) * ph;   // Cp négatif en haut (convention)
    cC.font = '400 ' + 10 * dpr + 'px B612, sans-serif'; cC.lineWidth = dpr;
    const step = hi - lo > 6 ? 2 : 1;
    for (let c = Math.ceil(lo / step) * step; c <= hi; c += step) {
      cC.strokeStyle = c === 0 ? COL.axis : COL.grid; cC.beginPath(); cC.moveTo(mL, Y(c)); cC.lineTo(mL + pw, Y(c)); cC.stroke();
      cC.fillStyle = COL.text; cC.textAlign = 'right'; cC.textBaseline = 'middle'; cC.fillText(fr(c, 0), mL - 6 * dpr, Y(c));
    }
    for (let x = 0; x <= 1.0001; x += 0.25) {
      cC.strokeStyle = COL.grid; cC.beginPath(); cC.moveTo(X(x), mT); cC.lineTo(X(x), mT + ph); cC.stroke();
      cC.fillStyle = COL.text; cC.textAlign = 'center'; cC.textBaseline = 'top'; cC.fillText(fr(x, 2), X(x), mT + ph + 6 * dpr);
    }
    const path = (pts, col, lw, dash) => {
      if (pts.length < 2) return;
      cC.save(); cC.strokeStyle = col; cC.lineWidth = lw * dpr; cC.lineJoin = 'round'; if (dash) cC.setLineDash(dash.map((d) => d * dpr));
      cC.beginPath(); pts.forEach((p, k) => (k ? cC.lineTo(X(clamp(p[0], 0, 1)), Y(p[1])) : cC.moveTo(X(clamp(p[0], 0, 1)), Y(p[1])))); cC.stroke(); cC.restore();
    };
    if (cpRef) { path(cpRef.c.up, COL.ref, 1.4, [6, 4]); path(cpRef.c.lo, COL.ref, 1.4, [2, 3]); }
    const draw = (up, col, lab, wi) => {
      const c = cpCurve(wi), pts = up ? c.up : c.lo;
      if (pts.length < 2) return;
      path(pts, col, wi ? 1.4 : 1.9, wi ? [5, 3] : null);
      cC.fillStyle = col; cC.font = '700 ' + 12 * dpr + 'px "Atkinson Hyperlegible", system-ui, sans-serif'; cC.textAlign = 'left'; cC.textBaseline = 'middle';
      const e = pts[Math.floor(pts.length * 0.5)];
      cC.fillText(lab, X(clamp(e[0], 0, 0.9)) + 4 * dpr, Y(e[1]) + (up ? -10 : 10) * dpr);
    };
    draw(true, COL.accent, 'extrados', 0); draw(false, COL.danger, 'intrados', 0);
    if (poly2) { draw(true, COL.accent, 'extrados arrière', 1); draw(false, COL.danger, 'intrados arrière', 1); }
    cC.fillStyle = COL.text; cC.font = '400 ' + 10 * dpr + 'px B612, sans-serif'; cC.textAlign = 'left'; cC.textBaseline = 'alphabetic';
    cC.fillText('Cp selon x/c, dépression en haut' + (poly2 ? ', pointillés : aile arrière' : '') + (cpRef ? ', gris : référence' : ''), mL + 4 * dpr, h - 3 * dpr);
  }
  // coupe verticale : u/U et pression totale selon la hauteur (ordonnée en cordes depuis le quart de corde)
  function drawRakeChart() {
    const [w, h, dpr] = cw.r;
    cR.clearRect(0, 0, w, h);
    const info = $('#rkInfo');
    if (!rakeData) {
      info.textContent = 'Choisissez l\'outil Coupe dans la veine, puis cliquez à l\'endroit à mesurer, par exemple une demi-corde derrière le bord de fuite.';
      return;
    }
    const r = rakeData;
    const cdw = cdWakeS, txt = 'Coupe à x/c = ' + fr(r.xc, 2) + (r.mean ? ', écoulement moyen' : ', écoulement instantané');
    info.textContent = txt + (r.xc > 1.05 && cdw !== null ? '. Traînée déduite du sillage : Cd ≈ ' + fr(cdw, 3) + ' (paroi : ' + fr(cdS, 3) + ').' : r.solidHit ? '. La coupe traverse un solide : déplacez-la dans le sillage pour mesurer la traînée.' : '.');
    const mL = 44 * dpr, mR = 12 * dpr, mT = 10 * dpr, mB = 26 * dpr;
    const pw = w - mL - mR, ph = h - mT - mB;
    let y0 = 1e9, y1 = -1e9; r.ys.forEach((y) => { y0 = Math.min(y0, y); y1 = Math.max(y1, y); });
    let v0 = -0.2, v1 = 1.4;
    r.us.forEach((u) => { if (isFinite(u)) { v0 = Math.min(v0, u); v1 = Math.max(v1, u); } });
    v0 = Math.floor(v0 * 5) / 5; v1 = Math.ceil(v1 * 5) / 5;
    const X = (v) => mL + ((v - v0) / (v1 - v0)) * pw, Y = (y) => mT + ph - ((y - y0) / (y1 - y0)) * ph;
    cR.font = '400 ' + 10 * dpr + 'px B612, sans-serif'; cR.lineWidth = dpr;
    for (let v = Math.ceil(v0 * 5) / 5; v <= v1 + 1e-6; v += 0.2) {
      const isK = Math.abs(v) < 1e-6 || Math.abs(v - 1) < 1e-6;
      cR.strokeStyle = isK ? COL.axis : COL.grid; cR.beginPath(); cR.moveTo(X(v), mT); cR.lineTo(X(v), mT + ph); cR.stroke();
      if (Math.abs(Math.round(v * 5) % 2) === 0) { cR.fillStyle = COL.text; cR.textAlign = 'center'; cR.textBaseline = 'top'; cR.fillText(fr(v, 1), X(v), mT + ph + 6 * dpr); }
    }
    const ys = Math.max(0.25, Math.round((y1 - y0) / 4 * 4) / 4);
    for (let y = Math.ceil(y0 / ys) * ys; y <= y1 + 1e-6; y += ys) {
      cR.strokeStyle = Math.abs(y) < 1e-6 ? COL.axis : COL.grid; cR.beginPath(); cR.moveTo(mL, Y(y)); cR.lineTo(mL + pw, Y(y)); cR.stroke();
      cR.fillStyle = COL.text; cR.textAlign = 'right'; cR.textBaseline = 'middle'; cR.fillText(fr(y, 2), mL - 6 * dpr, Y(y));
    }
    const curve = (arr, col, lw) => {
      cR.strokeStyle = col; cR.lineWidth = lw * dpr; cR.lineJoin = 'round'; cR.beginPath();
      let st = false;
      for (let k = 0; k < arr.length; k++) { const v = arr[k]; if (!isFinite(v)) { st = false; continue; } st ? cR.lineTo(X(v), Y(r.ys[k])) : cR.moveTo(X(v), Y(r.ys[k])); st = true; }
      cR.stroke();
    };
    curve(r.cp0s, COL.drag, 1.4); curve(r.us, COL.accent, 2);
    cR.fillStyle = COL.text; cR.textAlign = 'left'; cR.textBaseline = 'alphabetic';
    cR.fillText('abscisse : u/U (bleu) et pression totale (violet) ; ordonnée : hauteur en cordes', mL + 4 * dpr, h - 3 * dpr);
  }
  function setSweepUI() {
    const osc = oscOn();
    $('#swBox').hidden = osc; $('#swProg').hidden = osc;
    const b = $('#swGo');
    b.textContent = sweep.active ? 'Arrêter' : 'Lancer le balayage';
    b.classList.toggle('stop', sweep.active);
    const st = $('#swState');
    if (sweep.active) {
      const total = sweep.vals.length, doneFrac = (sweep.i + (sweep.phase === 'measure' ? 0.5 + 0.5 * clamp((lbm.steps - sweep.t0) / sweep.measure, 0, 1) : 0.5 * clamp((lbm.steps - sweep.t0) / sweep.settle, 0, 1))) / total;
      const cv = sweep.vals[Math.min(sweep.i, total - 1)];
      const back = sweep.dirs && sweep.dirs[Math.min(sweep.i, total - 1)] < 0;
      st.textContent = 'Point ' + Math.min(sweep.i + 1, total) + ' sur ' + total + ', ' + (sweep.mode === 'alpha' ? fr(cv, 1) + '°' + (back ? ' au retour' : '') : isFinite(cv) ? 'h/c ' + fr(cv, 2) : 'hors sol') + ', ' + (sweep.phase === 'settle' ? 'stabilisation' : 'mesure');
      $('#swBar').style.width = (doneFrac * 100).toFixed(1) + '%';
    } else {
      st.textContent = oscOn() ? 'Aile en mouvement : la courbe montre la boucle Cl(α) des derniers cycles' : polar.length ? polar.length + ' points mesurés' : 'Aucune mesure';
      $('#swBar').style.width = '0%';
    }
    if (ctl.alpha) {
      const lockA = sweep.active && sweep.mode === 'alpha', lockH = sweep.active && sweep.mode === 'h';
      ctl.alpha.input.disabled = lockA; ctl.alpha.row.classList.toggle('off', lockA);
      ['gnd', 'gh'].forEach((k) => { ctl[k].input.disabled = lockH; ctl[k].row.classList.toggle('off', lockH); });
    }
  }

  /* ================================================================
     Affichage des mesures
  ================================================================ */
  const O = {};
  ['oA', 'oXcp', 'oCl', 'oCd', 'oCm', 'oLD', 'oL', 'oD', 'oReR', 'oReS', 'oMa', 'oT', 'oSt', 'oSep', 'oSps', 'warn', 'oExtra'].forEach((id) => (O[id] = document.getElementById(id)));
  let exCache = '';
  function updateReadouts() {
    if (!Ph) return;
    const pg = Ph.pgk;
    O.oCl.textContent = fr(clS * pg, 2);
    O.oCd.textContent = fr(cdS, 3);
    O.oCm.textContent = fr(cmS * pg, 3);
    O.oLD.textContent = Math.abs(cdS) > 0.004 ? fr((clS * pg) / cdS, 1) : '—';
    O.oL.textContent = fr(clS * pg * Ph.q * P.c, Math.abs(clS * pg * Ph.q * P.c) < 100 ? 1 : 0);
    O.oD.textContent = fr(cdS * Ph.q * P.c, Math.abs(cdS * Ph.q * P.c) < 100 ? 1 : 0);
    O.oReR.textContent = big(Ph.ReReal);
    O.oReS.textContent = big(Ph.ReSim);
    O.oMa.textContent = fr(Ph.Ma, 3);
    const t = lbm.steps * Ph.dt;
    O.oT.textContent = t < 1 ? fr(t * 1000, 0) + ' ms' : fr(t, 2) + ' s';
    O.oSt.textContent = stVal ? fr(stVal, 2) + (fHz ? ', ' + fr(fHz, fHz < 10 ? 1 : 0) + ' Hz' : '') : 'stable';
    O.oSep.textContent = sepInfo.frac > 0.05 ? fr(sepInfo.frac * 100, 0) + ' % (' + sepInfo.side + ')' : 'attaché';
    O.oA.innerHTML = fr(motionActive() ? mot.a : P.alpha, 1) + '<small>°</small>';
    const cpi = cpInfo();
    O.oXcp.textContent = cpi ? fr(cpi.x, 2) + ' c' : '—';
    // lignes supplémentaires : seconde aile, effet de sol, mouvement, validation, référence de comparaison
    let ex = '';
    const N_ = (v) => (Math.abs(v) < 100 ? fr(v, 1) : fr(v, 0));
    const line = (t, body) => '<div class="grp-line"><strong>' + t + '</strong>' + body + '</div>';
    if (P.w2on && poly2) {
      const L1 = clS * pg * Ph.q * P.c, D1 = cdS * Ph.q * P.c, c2 = P.c * P.w2s, L2 = clS2 * pg * Ph.q * c2, D2 = cdS2 * Ph.q * c2;
      ex += line('Aile arrière', 'Cl <b>' + fr(clS2 * pg, 2) + '</b>, Cd <b>' + fr(cdS2, 3) + '</b>, ' + (sepInfo2.frac > 0.05 ? 'décollée sur ' + fr(sepInfo2.frac * 100, 0) + ' %' : 'écoulement attaché'));
      ex += line('Les deux ailes', 'portance <b>' + N_(L1 + L2) + '</b> N/m, traînée <b>' + N_(D1 + D2) + '</b> N/m, dont <b>' + fr(Math.abs(L1 + L2) > 1e-9 ? (L2 / (L1 + L2)) * 100 : 0, 0) + ' %</b> de la portance sur l\'aile arrière');
    }
    if (P.gnd) {
      if (refFree && refFree.sig === sigRef()) {
        const dl = refFree.cl !== 0 ? ((clS * pg - refFree.cl) / Math.abs(refFree.cl)) * 100 : 0, dd = refFree.cd !== 0 ? ((cdS - refFree.cd) / refFree.cd) * 100 : 0;
        const sg = (v) => (v >= 0 ? '+' : '−') + fr(Math.abs(v), 0) + ' %';
        ex += line('Effet de sol', 'Cl <b>' + sg(dl) + '</b>, Cd <b>' + sg(dd) + '</b> par rapport à l\'aile hors sol');
      } else ex += line('Effet de sol', 'h/c <b>' + fr(P.gh, 2) + '</b>, référence hors sol à mesurer dans l\'onglet Montage');
    }
    if (oscOn()) {
      const per = (Math.PI * csz()) / (P.oscK * ULAT), perS = per * Ph.dt;
      const kind = P.osc === 'pitch' ? 'tangage de ±' + fr(P.oscA, 1) + '° autour de ' + fr(P.alpha, 1) + '°' : P.osc === 'plunge' ? 'pilonnement de ±' + fr(P.oscH * hScale, 2) + ' corde' : 'battement : pilonnement ±' + fr(P.oscH * hScale, 2) + ' corde et tangage ±' + fr(P.oscA, 1) + '°';
      let cyc = '';
      const nCyc = Math.round(per / SAMPLE);
      if (lCount > nCyc && nCyc > 4) {
        let sl = 0, sd = 0; for (let k = 0; k < nCyc; k++) { const i = (lHead - 1 - k + LOOPN) % LOOPN; sl += lCl[i]; sd += lCd[i]; }
        sl /= nCyc; sd /= nCyc;
        cyc = ' ; sur un cycle : Cl moyen <b>' + fr(sl, 2) + '</b>, Cd moyen <b>' + fr(sd, 3) + '</b>' + (sd < 0 ? ', c\'est une poussée' : '');
      }
      ex += line('Mouvement', kind + ', k = <b>' + fr(P.oscK, 2) + '</b>, période <b>' + (perS < 1 ? fr(perS * 1000, 0) + ' ms' : fr(perS, 2) + ' s') + '</b>' + cyc);
    }
    if (valCase) ex += valReport();
    if (ex !== exCache) { O.oExtra.innerHTML = ex; O.oExtra.hidden = !ex; exCache = ex; }
    O.oSps.textContent = running ? Math.round(stepsPerSec) + ' pas/s, ' + fr((stepsPerSec * Ph.dt), (stepsPerSec * Ph.dt) < 0.1 ? 3 : 2) + ' × le temps réel' : 'en pause';
    let w = '';
    if (Ph.Ma > 1) w = 'Supersonique : ondes de choc non modélisées';
    else if (Ph.Ma > 0.85) w = 'Transsonique : ondes de choc non modélisées, résultats non fiables';
    else if (Ph.Ma > 0.3) w = P.pg ? 'Mach > 0,3 : portance et moment corrigés par Prandtl–Glauert (×' + fr(Ph.pgk, 2) + '), sans ondes de choc' : 'Mach > 0,3 : compressibilité non modélisée';
    else if (sepInfo.frac > 0.45 && lbm.steps > 4500) w = 'Décrochage : l\'écoulement est décollé sur ' + fr(sepInfo.frac * 100, 0) + ' % de la corde';
    else if (boost > 0 || reFac < 1) w = 'Calcul stabilisé automatiquement (réglage extrême)';
    O.warn.textContent = w; O.warn.hidden = !w;
  }

  /* ================================================================
     Mesures complémentaires, références, export, préférences
  ================================================================ */

  /* ---------------- cas de validation ----------------------------- */
  let valCase = null;
  function valSig() { return JSON.stringify([P.type, P.t, P.m, P.alpha, P.size, P.reAuto ? 'a' : Math.round(P.reMan), P.res, P.gnd, P.w2on, P.slat, P.osc, P.flapAng, P.tu, P.gust, P.gustAng]); }
  // longueur de la zone de recirculation derrière le cylindre (en diamètres), sur l'axe, dans l'écoulement moyen
  function recircLength() {
    const cs = csz(), y = Math.round(PIVY), xr = PIVX + 0.75 * cs, x0 = Math.ceil(xr) + 1;
    let neg = false;
    for (let x = x0; x < NX - lbm.spongeWR; x++) {
      const u = uxm[x + y * NX];
      if (u < 0) neg = true;
      else if (neg) { const u0 = uxm[x - 1 + y * NX], xc = x - 1 + -u0 / (u - u0); return (xc - xr) / cs; }
    }
    return neg ? NaN : 0;
  }
  // correction de confinement des souffleries 2D (Allen et Vincenti, repris par Barlow, Rae et Pope) :
  // blocage solide eps_s = (π²/12)(d/h)², blocage de sillage eps_w = (d/h)·Cd/4
  function blockage(cd) {
    const r = csz() / NY, es = ((Math.PI * Math.PI) / 12) * r * r, ew = (r * cd) / 4;
    return { r, es, ew, e: es + ew, cd: cd * (1 - 3 * es - 2 * ew) };
  }
  function valReport() {
    if (!valCase || !Ph) return '';
    const pr = valCase.pr, rf = pr.ref, pg = Ph.pgk;
    const head = '<strong>Validation, ' + pr.name + '</strong>';
    if (valCase.sig !== valSig()) return '<div class="grp-line">' + head + '<span class="off">réglages modifiés, comparaison suspendue</span></div>';
    const chords = (lbm.steps * ULAT) / csz();
    if (chords < 25) return '<div class="grp-line">' + head + 'mise en régime : ' + fr(chords, 0) + ' diamètres ou cordes parcourus sur 25</div>';
    const gap = (v, ref) => { const e = (v / ref - 1) * 100; return '<span class="' + (Math.abs(e) <= 7 ? 'ok' : 'off') + '">écart ' + (e >= 0 ? '+' : '−') + fr(Math.abs(e), 0) + ' %</span>'; };
    const parts = [];
    if (rf.cd) {
      const b = blockage(cdS);
      parts.push('Cd mesuré <b>' + fr(cdS, 2) + '</b>, corrigé du confinement <b>' + fr(b.cd, 2) + '</b>, référence ' + fr(rf.cd, 2) + ', ' + gap(b.cd, rf.cd));
    }
    if (rf.st) {
      if (stVal) { const b = blockage(cdS), stc = stVal / (1 + b.e); parts.push('St mesuré <b>' + fr(stVal, 3) + '</b>, corrigé <b>' + fr(stc, 3) + '</b>, référence ' + fr(rf.st, 3) + ', ' + gap(stc, rf.st)); }
      else parts.push('St : détachement pas encore régulier');
    }
    if (rf.lr) { const L = recircLength(); parts.push('recirculation <b>' + fr(L, 2) + ' D</b>, référence ' + fr(rf.lr, 1) + ' D, ' + gap(L, rf.lr)); }
    if (rf.cl === 'thin') {
      const th = 2 * Math.PI * ((P.alpha * Math.PI) / 180 - alphaL0(P)), r = (clS * pg) / th;
      parts.push('Cl <b>' + fr(clS * pg, 3) + '</b>, théorie ' + fr(th, 3) + ', soit <b>' + fr(r * 100, 0) + ' %</b> de la valeur théorique');
    }
    return '<div class="grp-line">' + head + parts.join(' ; ') + '</div><div class="grp-line">Références : ' + pr.src + '. ' + pr.note + '</div>';
  }

  /* ---------------- coupe verticale (râteau de sondes) ------------ */
  let tool = 'probe', rake = null, rakeData = null, cdWakeS = null;
  // profil u/U et pression totale le long de la verticale x ; traînée par le bilan de quantité de mouvement du sillage
  function computeRake() {
    if (!rake || !Ph) { rakeData = null; return; }
    const x = clamp(rake.x, 1, NX - 2), i = x | 0, fx = x - i;
    const j0 = P.gnd ? Math.ceil(GY) + 1 : lbm.spongeWT, j1 = NY - 1 - lbm.spongeWT;
    const useMean = meanN > 0;
    const U = useMean ? uxm : lbm.ux, V = useMean ? uym : lbm.uy, Rr = useMean ? rhom : lbm.rho, sol = lbm.solid;
    const ys = [], us = [], cps = [], cp0s = [];
    let integ = 0, solidHit = false;
    const kq = 1 / (1.5 * ULAT * ULAT);
    for (let j = j0; j <= j1; j++) {
      const k = i + j * NX;
      if (sol[k] || sol[k + 1]) { solidHit = true; ys.push((j - PIVY0) / csz()); us.push(NaN); cps.push(NaN); cp0s.push(NaN); continue; }
      const u = U[k] * (1 - fx) + U[k + 1] * fx, v = V[k] * (1 - fx) + V[k + 1] * fx, r = Rr[k] * (1 - fx) + Rr[k + 1] * fx;
      const uu = u / ULAT, cp = (r - 1) * kq, cp0 = cp + (u * u + v * v) / (ULAT * ULAT);
      ys.push((j - PIVY0) / csz()); us.push(uu); cps.push(cp); cp0s.push(cp0);
      integ += -cp + 2 * uu * (1 - uu);        // D' = ∫ [(p∞ − p) + ρu(U − u)] dy, en coefficient
    }
    const cdw = solidHit ? NaN : integ / csz();
    cdWakeS = !isFinite(cdw) ? null : cdWakeS === null ? cdw : cdWakeS + (cdw - cdWakeS) * 0.08;
    rakeData = { x, ys, us, cps, cp0s, xc: (x - (PIVX - 0.25 * csz())) / csz(), mean: useMean, solidHit };
  }

  /* ---------------- centre de poussée ----------------------------- */
  function cpInfo() {
    if (!Ph || !lbm || lbm.steps < 200) return null;
    const pg = Ph.pgk, a = ((motionActive() ? mot.a : P.alpha) * Math.PI) / 180;
    const cl = clS * pg, cd = cdS, cm = cmS * pg, cn = cl * Math.cos(a) + cd * Math.sin(a);
    if (Math.abs(cn) < 0.05) return null;
    const x = 0.25 - cm / cn;
    if (!(x > -0.25 && x < 1.25)) return null;
    return { x, cl, cd };
  }

  /* ---------------- échelle de couleurs --------------------------- */
  const cbarCv = $('#cbarCv'), cbarCtx = cbarCv.getContext('2d');
  let cbarKey = '';
  function lutCss(lut, n) {
    const img = cbarCtx.createImageData(256, 1), d32 = new Uint32Array(img.data.buffer);
    for (let i = 0; i < 256; i++) d32[i] = lut[Math.round((i / 255) * (n - 1))];
    return img;
  }
  function updateCbar() {
    const el = $('#cbar');
    const show = P.cbar && P.field !== 'none' && Ph;
    el.hidden = !show;
    if (!show) return;
    const g = P.gain, U = P.U, c = P.c, mean = P.fmean ? ' moyenne' : '';
    let title, lo, mid, hi, lut = LUT_DIV;
    if (P.field === 'vort') {
      const w = (14 / g) * (U / c);
      title = 'Vorticité' + mean + ' (1/s)'; lo = '−' + big3(w); mid = '0'; hi = '+' + big3(w);
    } else if (P.field === 'press') {
      title = 'Coefficient de pression' + mean; lo = fr(-2.6 / g, 1); mid = '0'; hi = '+' + fr(1.2 / g, 1);
    } else if (P.field === 'speed') {
      lut = LUT_SPEED; title = 'Vitesse' + mean + ' (m/s)'; lo = '0'; mid = big3((1.7 * U) / g / 2); hi = big3((1.7 * U) / g);
    } else { lut = LUT_SCHL; title = 'Gradient de densité' + mean; lo = 'faible'; mid = ''; hi = 'fort'; }
    const key = [title, lo, hi, P.field].join('|');
    if (key === cbarKey) return;
    cbarKey = key;
    cbarCv.width = 256; cbarCv.height = 1;
    cbarCtx.putImageData(lutCss(lut, 512), 0, 0);
    $('#cbarTitle').textContent = title; $('#cbarLo').textContent = lo; $('#cbarMid').textContent = mid; $('#cbarHi').textContent = hi;
  }
  function big3(v) { return v >= 100 ? big(Math.round(v)) : fr(v, v >= 10 ? 0 : 1); }

  /* ---------------- références A/B -------------------------------- */
  let polRef = null, cpRef = null;
  function cfgLabel() {
    const prof = P.type === 'custom' ? P.customName : P.type === 'ellipse' ? (P.t >= 100 ? 'cylindre' : 'ellipse ' + fr(P.t, 0) + ' %') : profName();
    const bits = [prof];
    if (P.slat) bits.push('bec');
    if (P.flapAng) bits.push('volet ' + fr(P.flapAng, 0) + '°');
    if (P.gnd) bits.push('sol h/c ' + fr(P.gh, 2));
    if (P.w2on) bits.push('tandem');
    return bits.join(', ');
  }
  function profName() {
    if (P.type === 'naca5') {
      const L = Math.round(P.l5 / 0.15), Pd = Math.max(P.r5 ? 2 : 1, Math.round(P.p5 / 5)), t = String(Math.round(P.t)).padStart(2, '0');
      return 'NACA ' + L + Pd + (P.r5 ? 1 : 0) + t;
    }
    return 'NACA ' + (P.m < 0 ? '−' : '') + fr(Math.abs(P.m), 0) + fr(P.p / 10, 0) + String(Math.round(P.t)).padStart(2, '0');
  }
  function cpCurve(w) {
    const out = { up: [], lo: [] };
    for (let s = 0; s < stations.length; s++) {
      const st = stations[s];
      if (st.w !== w || st.xc < -0.02 || st.xc > 1.02) continue;
      (st.up ? out.up : out.lo).push([st.xc, cpS[s]]);
    }
    out.up.sort((a, b) => a[0] - b[0]); out.lo.sort((a, b) => a[0] - b[0]);
    return out;
  }
  function togglePolRef() {
    if (polRef) polRef = null;
    else if (polar.length) polRef = { mode: polarMode, pts: polar.map((p) => Object.assign({}, p)), label: cfgLabel() };
    else { showNotice('Lancez d\'abord un balayage : la polaire mesurée servira de référence.', 5000); return; }
    syncRefUI();
  }
  function toggleCpRef() {
    if (cpRef) cpRef = null;
    else cpRef = { c: cpCurve(0), label: cfgLabel() + ', ' + fr(motionActive() ? mot.a : P.alpha, 1) + '°' };
    syncRefUI();
  }
  function syncRefUI() {
    $('#polRef').textContent = polRef ? 'Retirer la référence' : 'Garder en référence';
    $('#polRef').setAttribute('aria-pressed', String(!!polRef));
    $('#polRefLine').hidden = !polRef; if (polRef) $('#polRefLab').textContent = 'Référence : ' + polRef.label;
    $('#cpRef').textContent = cpRef ? 'Retirer la référence' : 'Garder en référence';
    $('#cpRef').setAttribute('aria-pressed', String(!!cpRef));
    $('#cpRefLine').hidden = !cpRef; if (cpRef) $('#cpRefLab').textContent = 'Référence : ' + cpRef.label;
  }

  /* ---------------- export CSV, copie, enregistrement ------------- */
  // séparateur « ; » et virgule décimale : s'ouvre tel quel dans un tableur réglé en français
  const csvNum = (v, d) => (isFinite(v) ? v.toFixed(d).replace('.', ',') : '');
  function csvPolar() {
    if (oscOn() && lCount > 1) {
      const rows = ['incidence_deg;Cl;Cd'];
      for (let k = 0; k < lCount; k++) { const i = (lHead - lCount + k + LOOPN) % LOOPN; rows.push([csvNum(lA[i], 3), csvNum(lCl[i], 4), csvNum(lCd[i], 4)].join(';')); }
      return rows.join('\n');
    }
    if (!polar.length) return '';
    const h = polarMode === 'h';
    const rows = [(h ? 'garde_au_sol_h_c' : 'incidence_deg') + ';Cl;Cd;Cm_quart_de_corde;finesse;sens'];
    polar.forEach((p) => rows.push([isFinite(p.a) ? csvNum(p.a, h ? 3 : 1) : 'hors sol', csvNum(p.cl, 4), csvNum(p.cd, 4), csvNum(p.cm, 4), csvNum(Math.abs(p.cd) > 1e-6 ? p.cl / p.cd : NaN, 2), p.dir < 0 ? 'retour' : 'aller'].join(';')));
    return '# ' + cfgLabel() + ', Re ' + Math.round(Ph.ReSim) + '\n' + rows.join('\n');
  }
  function csvCp() {
    const rows = ['x_c;face;aile;Cp;vitesse_tangentielle_u_U'];
    for (let s = 0; s < stations.length; s++) {
      const st = stations[s];
      if (st.xc < -0.02 || st.xc > 1.02) continue;
      rows.push([csvNum(st.xc, 4), st.up ? 'extrados' : 'intrados', st.w ? 'arrière' : 'avant', csvNum(cpS[s], 4), csvNum(sepS[s], 4)].join(';'));
    }
    return rows.length > 1 ? '# ' + cfgLabel() + ', incidence ' + fr(motionActive() ? mot.a : P.alpha, 1) + '°\n' + rows.join('\n') : '';
  }
  function csvRake() {
    if (!rakeData) return '';
    const r = rakeData, rows = ['y_c;u_U;Cp;Cp_total'];
    for (let k = 0; k < r.ys.length; k++) rows.push([csvNum(r.ys[k], 4), csvNum(r.us[k], 4), csvNum(r.cps[k], 4), csvNum(r.cp0s[k], 4)].join(';'));
    return '# coupe à x/c = ' + csvNum(r.xc, 3) + (r.mean ? ' (écoulement moyen)' : '') + '\n' + rows.join('\n');
  }
  let DL = null;
  try { if (window.claude && typeof window.claude.use === 'function') window.claude.use('downloads').then((d) => { DL = d; }).catch(() => { }); } catch (e) { }
  async function saveFile(name, data) {
    if (DL) {
      try { await DL.save({ filename: name, data }); return; } catch (e) {
        if (e && e.code === 'declined') return;
        if (e && e.code === 'rate_limited') { showNotice('Un enregistrement est déjà en attente : réessayez dans un instant.', 4000); return; }
      }
    }
    if (window.claude && typeof window.claude.use === 'function' && !DL) { showNotice('Le téléchargement n\'est pas disponible ici : utilisez « Copier », puis collez dans un tableur.', 6000); return; }
    try {
      const blob = data instanceof Blob ? data : new Blob([data], { type: name.endsWith('.csv') ? 'text/csv' : 'application/octet-stream' });
      const a = document.createElement('a'); a.download = name; a.href = URL.createObjectURL(blob);
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    } catch (e) { showNotice('Enregistrement impossible ici : utilisez « Copier ».', 5000); }
  }
  function copyText(txt, btn) {
    if (!txt) { showNotice('Rien à copier pour l\'instant.', 3000); return; }
    const done = () => { const t = btn.textContent; btn.textContent = 'Copié'; setTimeout(() => { btn.textContent = t; }, 1400); };
    try {
      navigator.clipboard.writeText(txt).then(done, () => fallbackCopy(txt, done));
    } catch (e) { fallbackCopy(txt, done); }
  }
  function fallbackCopy(txt, done) {
    const ta = document.createElement('textarea'); ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch (e) { }
    ta.remove();
    if (ok) done(); else showNotice('La copie est bloquée ici : sélectionnez le texte dans Configurations.', 5000);
  }
  function fileStem() {
    return 'soufflerie-' + String(cfgLabel()).replace(/[^\w.-]+/g, '_').replace(/_+/g, '_').slice(0, 60) + '-' + fr(P.alpha, 0) + 'deg';
  }

  /* ---------------- configurations enregistrées ------------------- */
  const CFG_KEY = 'soufflerie2d.configs';
  const CFG_SKIP = { engine: 1, gk: 1, look: 1 };
  function cfgSnapshot() {
    const o = {};
    Object.keys(DEF).forEach((k) => { if (!CFG_SKIP[k]) o[k] = P[k]; });
    if (P.type === 'custom') { o.customPts = P.customPts; o.customT = P.customT; o.customName = P.customName; }
    return o;
  }
  function cfgLoadAll() { try { const a = JSON.parse(localStorage.getItem(CFG_KEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function cfgSaveAll(a) { try { localStorage.setItem(CFG_KEY, JSON.stringify(a)); return true; } catch (e) { return false; } }
  function cfgApply(o) {
    if (!o || typeof o !== 'object') return false;
    if (sweep.active) stopSweep(true);
    resetStability(); valCase = null;
    const oldRes = P.res;
    let n = 0;
    const own = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k);
    Object.keys(o).forEach((k) => {
      if (CFG_SKIP[k] || !own(DEF, k) || typeof o[k] !== typeof DEF[k]) return;
      let v = o[k];
      const sp = specByKey[k];
      if (typeof v === 'number') {
        if (!isFinite(v)) return;
        if (sp && sp.min !== undefined) v = clamp(v, sp.min, sp.max);
      } else if (typeof v === 'string') {
        if (k === 'res' && !own(RES, v)) return;
        if (sp && sp.opts && !sp.opts.some((op) => op[0] === v)) return;
        if (k === 'type' && v !== 'custom' && !SPEC.wing[0].opts.some((op) => op[0] === v)) return;
      }
      P[k] = v; n++;
    });
    if (o.type === 'custom' && Array.isArray(o.customPts) && o.customPts.length > 5) { P.customPts = o.customPts; P.customT = +o.customT || 10; P.customName = String(o.customName || 'profil importé').slice(0, 60); }
    else if (P.type === 'custom' && !P.customPts) P.type = 'naca';
    if (!n) return false;
    P.look = deriveLook();
    geomDirty = true; airDirty = true; lHead = 0; lCount = 0; polar = []; polarSig = '';
    if (P.res !== oldRes) setResolution(P.res, true);
    syncUI(); updateEmitters(); updateRefNote();
    document.querySelectorAll('.chips button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
    return true;
  }
  function cfgRender() {
    const list = cfgLoadAll(), ul = $('#cfgList');
    ul.textContent = '';
    $('#cfgEmpty').hidden = list.length > 0;
    list.forEach((c, i) => {
      const li = document.createElement('li');
      const sp = document.createElement('span'); sp.textContent = c.name;
      const sm2_ = document.createElement('small'); sm2_.textContent = c.date || '';
      const ld = document.createElement('button'); ld.type = 'button'; ld.className = 'btn small'; ld.textContent = 'Charger';
      ld.addEventListener('click', () => { cfgApply(c.p); showNotice('Configuration « ' + c.name + ' » chargée.', 3000); });
      const del = document.createElement('button'); del.type = 'button'; del.className = 'btn small quiet'; del.textContent = 'Supprimer';
      del.setAttribute('aria-label', 'Supprimer ' + c.name);
      del.addEventListener('click', () => { const a = cfgLoadAll(); a.splice(i, 1); cfgSaveAll(a); cfgRender(); });
      li.append(sp, sm2_, ld, del);
      ul.appendChild(li);
    });
  }
  function cfgOpen(open) {
    const pop = $('#cfgPop');
    pop.hidden = !open; $('#btnCfg').setAttribute('aria-expanded', String(open));
    if (open) { cfgRender(); $('#cfgName').value = cfgLabel() + ', ' + fr(P.alpha, 1) + '°'; $('#cfgName').focus(); $('#cfgPasteState').textContent = ''; $('#cfgCopyState').textContent = ''; }
  }

  /* ---------------- thème ----------------------------------------- */
  const THEMES = ['system', 'light', 'dark'], THEME_LAB = { system: 'système', light: 'clair', dark: 'sombre' };
  let theme = 'system';
  try { theme = localStorage.getItem('soufflerie2d.theme') || 'system'; } catch (e) { }
  function applyTheme() {
    if (theme === 'system') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', theme);
    const b = document.getElementById('btnTheme'); if (b) b.textContent = 'Thème : ' + THEME_LAB[theme];
    readTheme();
  }
  // couleurs des courbes tirées des jetons CSS du thème actif
  function readTheme() {
    const cs = getComputedStyle(document.documentElement), v = (n) => cs.getPropertyValue(n).trim();
    COL.text = v('--ink-3'); COL.ink = v('--ink-2'); COL.grid = v('--rule'); COL.axis = v('--rule-2');
    COL.lift = v('--lift'); COL.drag = v('--drag'); COL.ref = v('--ref'); COL.now = v('--ink-3'); COL.theory = v('--ink-3');
    COL.accent = v('--accent'); COL.danger = v('--danger'); COL.sheet = v('--sheet');
  }
  if (window.matchMedia) { const mq = window.matchMedia('(prefers-color-scheme: dark)'); if (mq.addEventListener) mq.addEventListener('change', readTheme); }

  /* ---------------- plein écran ----------------------------------- */
  function setPresent(on) {
    const app = $('#app');
    app.classList.toggle('present', on);
    $('#btnFull').setAttribute('aria-pressed', String(on));
    $('#btnFull').textContent = on ? 'Quitter le plein écran' : 'Plein écran';
    try {
      if (on && document.documentElement.requestFullscreen && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => { });
      if (!on && document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => { });
    } catch (e) { }
    setTimeout(() => { resizeView(); sizeCharts(); }, 60);
  }
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && $('#app').classList.contains('present')) setPresent(false); });

  /* ---------------- barre d'outils de la veine -------------------- */
  function syncQuick() {
    document.querySelectorAll('#qField button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === P.field)));
    const qm = $('#qMean'); if (qm) qm.setAttribute('aria-pressed', String(!!P.fmean));
    document.querySelectorAll('#qTool button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === tool)));
  }

  /* ================================================================
     Boucle principale
  ================================================================ */
  let lastT = performance.now(), fpsSteps = 0, roFrame = 0, macroFresh = true;
  function renderGL() { lbm.render({ mode: MODES[P.field] === undefined ? 0 : MODES[P.field], smoke: P.smoke, tag: P.sCol === 'tag', gain: P.gain, inv: csz() / ULAT, opa: P.sOpa * 1.5, mean: !!P.fmean }); }
  const PROF = { sim: 0, smoke: 0, part: 0, frames: 0, stations: 0, field: 0, blit: 0, over: 0, all: 0 };
  let simBudget = 9, simMs = 0, ivl = 22, prevNow = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    const tFrame = performance.now();
    simMs = 0;
    pollGPU();
    autoTuneStep();
    if (airDirty || !Ph) physics();
    if (!sweep.active && polar.length && polarSig && sigNow() !== polarSig) { polar = []; polarSig = ''; setSweepUI(); }
    if (refFree && !sweep.active && refFree.sig !== sigRef() && roFrame % 30 === 0) { updateRefNote(); }
    if (geomDirty) rebuildGeometry();
    let n = 0;
    if (running || stepOnce) {
      const cap = stepOnce ? 1 : sweep.active ? 60 : P.maxSteps;
      simMs = 0; const tA = performance.now();
      n = runSteps(cap, simBudget);
      stepOnce = false;
      const tB = performance.now();
      if (n > 0 && stabilityCheck()) n = 0;
      if (n > 0) {
        if (P.smoke) advectSmoke(n);
        const tC = performance.now();
        if (P.parts) stepParticles(n);
        updateMean(n);
        if (rake && roFrame % 3 === 0) computeRake();
        updateSweep();
        simMs = tB - tA; PROF.sim += tB - tA; PROF.smoke += tC - tB; PROF.part += performance.now() - tC; PROF.frames++;
      }
      fpsSteps += n;
    }
    const dt = now - lastT;
    if (dt > 400) { stepsPerSec = (fpsSteps / dt) * 1000; fpsSteps = 0; lastT = now; }
    const tD = performance.now();
    if (n > 0 && macroFresh) updateStations();
    const tE = performance.now();
    vctx.setTransform(1, 0, 0, 1, 0, 0);
    let tF;
    if (lbm.gpu) {
      renderGL();
      vctx.clearRect(0, 0, W, H);
      tF = performance.now();
    } else {
      renderField();
      tF = performance.now();
      vctx.imageSmoothingEnabled = true; vctx.imageSmoothingQuality = 'high';
      vctx.drawImage(fieldCv, 0, 0, W, H);
    }
    if (P.parts) drawParticles(n);
    const tG = performance.now();
    drawOverlays();
    // budget de calcul adaptatif : on vise ~45 images/s, le reste du temps va au solveur
    const gap = now - prevNow; prevNow = now;
    if (gap > 4 && gap < 120) { ivl += (gap - ivl) * 0.1; simBudget = clamp(simBudget + (22 - ivl) * 0.12, 3, 18); }
    PROF.stations += tE - tD; PROF.field += tF - tE; PROF.blit += tG - tF; PROF.over += performance.now() - tG; PROF.all++;
    if (++roFrame % 6 === 0) { updateReadouts(); updateCbar(); }
    if (roFrame % 3 === 0) { drawTimeChart(); drawPolarChart(); drawCpChart(); if (roFrame % 6 === 0) drawRakeChart(); }
  }

  /* ================================================================
     Construction de la page
  ================================================================ */
  function syncTransport() {
    const b = $('#btnPlay');
    b.setAttribute('aria-pressed', String(!running));
    b.querySelector('span').textContent = running ? 'Pause' : 'Lecture';
    b.querySelector('svg').innerHTML = running ? '<rect x="4" y="3" width="3.6" height="12" rx="1"/><rect x="10.4" y="3" width="3.6" height="12" rx="1"/>' : '<path d="M5 3.2v11.6L15 9z"/>';
  }

  function init() {
    if (!document.documentElement.lang) document.documentElement.lang = 'fr';
    readTheme(); applyTheme();
    buildGroup($('#tab-wing .ctls'), SPEC.wing);
    buildGroup($('#tab-air .ctls'), SPEC.air);
    buildGroup($('#tab-view .ctls'), SPEC.view);
    buildGroup($('#tab-setup .ctls'), SPEC.setup);
    buildGroup($('#tab-sim .ctls'), SPEC.sim);

    const addChips = (host, list) => list.forEach((pr) => {
      const b = document.createElement('button');
      b.type = 'button'; b.dataset.name = pr.name; b.setAttribute('aria-pressed', 'false');
      const t = document.createElement('b'); t.textContent = pr.name;
      const u = document.createElement('span'); u.textContent = pr.sub;
      b.append(t, u);
      b.addEventListener('click', () => applyPreset(pr));
      host.appendChild(b);
    });
    addChips($('#chipsEx'), PRESETS); addChips($('#chipsVal'), VALID);

    const tabs = [...document.querySelectorAll('.tabs button')];
    const selTab = (b) => {
      tabs.forEach((x) => { x.setAttribute('aria-selected', String(x === b)); x.tabIndex = x === b ? 0 : -1; });
      document.querySelectorAll('.tabpane').forEach((p) => (p.hidden = p.id !== 'tab-' + b.dataset.tab));
    };
    tabs.forEach((b, i) => {
      b.addEventListener('click', () => selTab(b));
      b.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        const nb = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]; selTab(nb); nb.focus(); e.preventDefault();
      });
    });
    selTab(tabs[0]);

    $('#btnPlay').addEventListener('click', () => { running = !running; syncTransport(); });
    $('#btnStep').addEventListener('click', () => { running = false; stepOnce = true; syncTransport(); });
    $('#btnReset').addEventListener('click', resetFlow);
    document.addEventListener('keydown', (e) => {
      const t = e.target && e.target.tagName;
      if (e.key === 'Escape' && !$('#cfgPop').hidden) { cfgOpen(false); $('#btnCfg').focus(); return; }
      if (t === 'INPUT' || t === 'SELECT' || t === 'TEXTAREA' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'Space' && t !== 'BUTTON') { e.preventDefault(); running = !running; syncTransport(); }
      else if (e.key === 's' || e.key === 'S') { running = false; stepOnce = true; syncTransport(); }
      else if (e.key === 'f' || e.key === 'F') setPresent(!$('#app').classList.contains('present'));
    });
    $('#btnDefaults').addEventListener('click', () => {
      if (sweep.active) stopSweep(false);
      const oldRes = NX, oldEng = lbm.gpu ? 'gpu' : 'cpu', oldK = lbm.gpu ? lbm.K : 0;
      Object.assign(P, DEF); pickEngine(false);
      refFree = null; valCase = null; resetStability(); geomDirty = airDirty = true; lHead = 0; lCount = 0;
      if (RES[P.res][0] !== oldRes || P.engine !== oldEng || (P.engine === 'gpu' && gpuK() !== oldK)) setResolution(P.res, true);
      syncUI(); updateEmitters(); polar = []; polarSig = ''; resetParticles(); updateRefNote();
      document.querySelectorAll('.chips button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
    });
    $('#btnImport').addEventListener('click', () => $('#datFile').click());
    $('#datFile').addEventListener('change', (e) => { const f = e.target.files && e.target.files[0]; if (f) loadAirfoilFile(f); e.target.value = ''; });
    $('#swGo').addEventListener('click', () => { sweep.active ? stopSweep(true) : startSweep($('#swVar').value); });
    $('#swClear').addEventListener('click', () => { polar = []; polarSig = ''; setSweepUI(); });
    $('#swVar').addEventListener('change', () => {
      const h = $('#swVar').value === 'h';
      $('#swAlphaBox').hidden = h; $('#swHBox').hidden = !h;
      if (h && !P.gnd) setParam('gnd', true);
    });
    $('#btnRefFree').addEventListener('click', () => { if (sweep.active) stopSweep(true); startSweep('h', true); updateRefNote(); });

    // barre d'outils de la veine
    document.querySelectorAll('#qField button').forEach((b) => b.addEventListener('click', () => setParam('field', b.dataset.v)));
    $('#qMean').addEventListener('click', () => setParam('fmean', !P.fmean));
    document.querySelectorAll('#qTool button').forEach((b) => b.addEventListener('click', () => {
      tool = b.dataset.v; syncQuick();
      showNotice(tool === 'rake' ? 'Coupe : cliquez dans la veine pour placer la verticale de mesure ; double clic pour l\'enlever.' : 'Sonde : cliquez dans la veine pour lire la vitesse et la pression en un point.', 4000);
    }));
    $('#btnShot').addEventListener('click', captureImage);

    // références, export
    $('#polRef').addEventListener('click', togglePolRef);
    $('#cpRef').addEventListener('click', toggleCpRef);
    $('#polCsv').addEventListener('click', () => { const t = csvPolar(); if (t) saveFile(fileStem() + (oscOn() ? '-boucle' : '-polaire') + '.csv', t); else showNotice('Aucune polaire mesurée pour l\'instant.', 3000); });
    $('#polCopy').addEventListener('click', (e) => copyText(csvPolar(), e.currentTarget));
    $('#cpCsv').addEventListener('click', () => { const t = csvCp(); if (t) saveFile(fileStem() + '-pression.csv', t); });
    $('#cpCopy').addEventListener('click', (e) => copyText(csvCp(), e.currentTarget));
    $('#rkCsv').addEventListener('click', () => { const t = csvRake(); if (t) saveFile(fileStem() + '-coupe.csv', t); else showNotice('Placez d\'abord une coupe avec l\'outil Coupe.', 3000); });
    $('#rkCopy').addEventListener('click', (e) => copyText(csvRake(), e.currentTarget));

    // configurations
    $('#btnCfg').addEventListener('click', () => cfgOpen($('#cfgPop').hidden));
    $('#cfgClose').addEventListener('click', () => { cfgOpen(false); $('#btnCfg').focus(); });
    $('#cfgSave').addEventListener('click', () => {
      const name = ($('#cfgName').value || '').trim() || cfgLabel();
      const a = cfgLoadAll().filter((c) => c.name !== name);
      a.unshift({ name, date: new Date().toLocaleDateString('fr-FR'), p: cfgSnapshot() });
      if (!cfgSaveAll(a.slice(0, 40))) { showNotice('Ce navigateur refuse l\'enregistrement local : utilisez « Copier les réglages ».', 6000); return; }
      cfgRender();
    });
    $('#cfgName').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#cfgSave').click(); });
    $('#cfgCopy').addEventListener('click', (e) => { const txt = JSON.stringify(cfgSnapshot()); $('#cfgPaste').value = txt; copyText(txt, e.currentTarget); });
    $('#cfgApply').addEventListener('click', () => {
      let o = null;
      try { o = JSON.parse($('#cfgPaste').value); } catch (e) { }
      const ok = cfgApply(o);
      $('#cfgPasteState').textContent = ok ? 'Réglages appliqués.' : 'Texte non reconnu : collez les réglages copiés depuis la soufflerie.';
    });

    // thème, plein écran
    $('#btnTheme').addEventListener('click', () => {
      theme = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length];
      try { localStorage.setItem('soufflerie2d.theme', theme); } catch (e) { }
      applyTheme();
    });
    $('#btnFull').addEventListener('click', () => setPresent(!$('#app').classList.contains('present')));

    syncUI(); syncTransport(); updateEmitters(); setSweepUI(); updateRefNote(); syncRefUI();
    resizeView(); sizeCharts();
    setResolution(P.res);
    requestAnimationFrame(frame);
  }
  function captureImage() {
    let src = view;
    if (lbm.gpu) {
      const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      renderGL();
      const c = cv.getContext('2d'); c.drawImage(glHost(), 0, 0); c.drawImage(view, 0, 0);
      src = cv;
    }
    try {
      src.toBlob((b) => { if (b) saveFile(fileStem() + '.png', b); }, 'image/png');
    } catch (e) { showNotice('Capture impossible ici : utilisez la capture d\'écran du navigateur.', 5000); }
  }

  async function loadWasm() {
    try {
      if (typeof WebAssembly !== 'object' || typeof WASM_B64 === 'undefined' || !WASM_B64) return null;
      if (typeof location !== 'undefined' && /[?&]js\b/.test(location.search || '')) return null;
      const bin = Uint8Array.from(atob(WASM_B64), (c) => c.charCodeAt(0));
      if (!WebAssembly.validate(bin)) return null;
      const { instance } = await WebAssembly.instantiate(bin, {});
      return instance.exports;
    } catch (e) { return null; }
  }
  function pickEngine(probe) {
    if (probe !== false) { try { gpuInfo = typeof gpuSupport === 'function' ? gpuSupport() : { ok: false }; } catch (e) { gpuInfo = { ok: false }; } }
    const q = (typeof location !== 'undefined' && location.search) || '';
    if (/[?&]cpu\b/.test(q)) P.engine = 'cpu';
    else if (/[?&]gpu\b/.test(q) && gpuInfo.ok) P.engine = 'gpu';
    else if (P.engine === 'auto') {
      // un essai précédent resté inachevé = la page a planté pendant la préparation de la carte graphique
      const mk = gpuMarkGet();
      if (probe !== false && mk.indexOf('essai') === 0) gpuMark('bloque');
      const blocked = /^(essai|bloque)/.test(mk);
      P.engine = gpuInfo.ok && !gpuInfo.soft && !blocked ? 'gpu' : 'cpu';
      if (blocked && gpuInfo.ok && probe !== false) gpuInfo.blockedMsg = true;
    }
    if (P.engine === 'gpu' && !gpuInfo.ok) P.engine = 'cpu';
  }
  window.__soufflerieReady = loadWasm().then((w) => {
    WA = w; pickEngine(); init();
    if (gpuInfo.blockedMsg) showNotice('Au dernier lancement, la carte graphique a bloqué la page : calcul sur le processeur. Pour réessayer : onglet Calcul, Moteur de calcul.', 12000);
  });

  // pour le débogage et les tests
  window.__soufflerie = { PROF, get stations() { return stations; }, sepS, cpS, get sepInfo() { return sepInfo; }, P, get lbm() { return lbm; }, setParam, applyPreset, getPolar: () => polar, sweep, get Ph() { return Ph; }, get gpuInfo() { return gpuInfo; }, get gpuNF() { return gpuNF; }, get gpuPend() { return gpuPend; },
    // tests : avance de n pas sans attendre l'affichage, et relevé de l'historique des efforts
    advance(n) { const wasRun = running; running = false; let k = 0; if (geomDirty) rebuildGeometry(); if (airDirty || !Ph) physics(); while (k < n) { const m = runSteps(Math.min(n - k, 40), 1e9); if (!(m > 0)) break; k += m; } running = wasRun; return k; },
    hist() { const o = []; for (let k = 0; k < hCount; k++) { const i = (hHead - hCount + k + HN) % HN; o.push([hStep[i], hCl[i], hCd[i]]); } return o; },
    resetFlow: () => resetFlow(), get mot() { return mot; }, get rakeData() { return rakeData; }, get cdWake() { return cdWakeS; }, get valCase() { return valCase; }, recircLength: () => recircLength(), get polar() { return polar; }, get gpuMs() { return gpuMs; } };
})();
