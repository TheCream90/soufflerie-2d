  /* ---------------- paramètres ------------------------------------ */
  const WING_DEF = { type: 'naca', m: 2, p: 40, t: 12, le: 1, sharp: true, alpha: 8, flapLen: 25, flapAng: 0, size: 60, l5: 0.3, p5: 15, r5: false };
  const SETUP_DEF = {
    gnd: false, gh: 0.5, gMove: true, w2on: false, w2x: 1.7, w2y: 0.12, w2a: 4, w2s: 1, w2same: true, w2m: 2, w2p: 40, w2t: 12, w2f: 0,
    slat: false, slatC: 18, slatAng: 26, slatGap: 2.5,
    osc: 'off', oscA: 8, oscH: 0.35, oscK: 0.15,
  };
  const DEF = Object.assign({}, WING_DEF, SETUP_DEF, {
    U: 15, c: 1, alt: 0, dT: 0, w3d: false, ar: 7.5, oe: 0.8, mass: 750, vcorr: true, pg: true, reAuto: true, reMan: 3000, tu: 0, gust: 0, gustAng: 0, gustPer: 6,
    field: 'vort', fmean: false, gain: 1, cbar: true, smoke: true, sMode: 'filets', tlPer: 0.5, emit: 26, span: 1.6, sOpa: 0.8, sCol: 'white',
    look: 'smoke', parts: false, pN: 2500, pTrail: 0.55, pSize: 1.3, pCol: 'speed',
    streams: false, slN: 28, slMode: 'inst', slCol: 'speed',
    arrows: true, forces: true, cpRes: true, marks: true, sep: true,
    maxSteps: 40, cs2: 0.02, res: 'std', engine: 'auto', gk: 'auto',
  });
  const P = Object.assign({}, DEF);

  const PRESETS = [
    { name: 'NACA 2412', sub: 'Cessna 152, emplanture', v: { alpha: 6 } },
    { name: 'NACA 0012', sub: 'symétrique', v: { m: 0, alpha: 6 } },
    { name: 'NACA 23012', sub: '5 chiffres, Bonanza (saumon)', v: { type: 'naca5', l5: 0.3, p5: 15, r5: false, t: 12, alpha: 6 } },
    { name: 'NACA 23013,5', sub: 'Robin DR 400/180 Régent', v: { type: 'naca5', l5: 0.3, p5: 15, r5: false, t: 13.5, alpha: 6 } },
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
      note: 'Écoulement stationnaire : deux tourbillons restent attachés derrière le cylindre. Les références valent pour un cylindre isolé ; la veine, haute de douze diamètres seulement, accélère l\'air autour du cylindre (confinement) : la traînée est aussi donnée corrigée par la méthode d\'Allen et Vincenti, et la recirculation mesurée est un peu plus courte.',
    },
    {
      name: 'Cylindre, Re 100', sub: 'allée de Kármán', v: { type: 'ellipse', t: 100, alpha: 0, size: 20 }, air: { reAuto: false, reMan: 100, tu: 0, gust: 0, gustAng: 0, cs2: 0 },
      ref: { cd: 1.34, st: 0.164 },
      src: 'Williamson (1996) pour St, Henderson (1995) pour Cd',
      note: 'Les tourbillons se détachent alternativement ; le nombre de Strouhal mesure leur fréquence. Les références valent pour un cylindre isolé : la veine, haute de douze diamètres, accélère l\'air (confinement), d\'où des valeurs corrigées par la méthode d\'Allen et Vincenti. La correction de St reste approximative.',
    },
    {
      name: 'Profil mince, 4°', sub: 'théorie de Glauert', v: { type: 'naca', m: 0, t: 6, alpha: 4, le: 1, flapAng: 0 }, air: { reAuto: true },
      ref: { cl: 'thin' },
      src: 'théorie du profil mince, Cl = 2π (α − α0)',
      note: 'La théorie néglige la viscosité. À ces Reynolds modérés, on attend en général entre 80 et 100 % de la valeur théorique.',
    },
  ].concat([[1000, 0.119, 0.119], [5000, 0.054, 0.052], [10000, 0.040, 0.037]].map(([re, xf, lb]) => ({
    name: 'NACA 0012, Re ' + big(re), sub: 'traînée à 0°', v: { type: 'naca', m: 0, t: 12, alpha: 0, le: 1, sharp: true, flapAng: 0, size: 60 },
    air: { reAuto: false, reMan: re, tu: 0, gust: 0, gustAng: 0, cs2: DEF.cs2 },
    ref: { cd: xf, cdAlt: lb },
    src: 'Di Ilio et al., arXiv:2006.10487, tableau 1 : XFOIL (Drela) ' + fr(xf, 3) + ', calcul de Boltzmann sur réseau très fin ' + fr(lb, 3),
    note: 'Traînée de frottement d\'un profil symétrique sans incidence, écoulement laminaire. La veine resserre un peu l\'écoulement : la traînée est aussi donnée corrigée du confinement. Avec 60 mailles par corde contre plusieurs centaines dans la référence, l\'étude de convergence (onglet Calcul) montre l\'erreur due au maillage.',
  })));

