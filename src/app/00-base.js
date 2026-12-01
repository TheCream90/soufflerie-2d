  // Modules de l'interface : concaténés dans l'ordre du nom par build.py, dans une seule fonction (portée commune).
  // Dépendances globales : createLBM, buildAirfoil, alphaL0, atmosphere (lbm.js), createGPULBM, gpuSupport (gpu.js), AIRFOIL_LIB.

  const RES = { fast: [336, 192], std: [420, 240], fine: [560, 320], ultra: [700, 400] };   // veine au format 7:4
  let NX = 420, NY = 240, N = NX * NY;
  const ULAT = 0.12;
  let PIVX = Math.round(NX * 0.27), PIVY = NY / 2;
  let PIV2X = 0, PIV2Y = 0;          // pivot (quart de corde) de l'aile arrière
  const GY = 8.5;                    // surface du sol, en coordonnées de grille
  const RE_AUTO_CAP = 12000;         // à la résolution standard ; proportionnel à la finesse de la grille
  let WA = null;                     // exports WebAssembly (null : solveur JavaScript)
  const csz = () => (P.size * NX) / 420;          // corde en mailles (taille relative à la largeur de la veine)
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

