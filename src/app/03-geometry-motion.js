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
    const reCap = (RE_AUTO_CAP * NX * (lbm && lbm.gpu ? lbm.K : 1)) / 420;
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
  // avance le mouvement ; reconstruit la paroi dès qu'elle s'est déplacée d'un huitième de maille environ
  // (des sauts plus grands donnent des pics d'effort proportionnels au saut)
  function stepMotion(force) {
    if (!motionActive() || !poly) return;
    motionAt(lbm.steps);
    if (!oscOn() && mot.A <= 0.02 && mot.H <= 0.05) {
      // mouvement éteint : l'aile est revenue au repos, on repasse à la géométrie fixe
      mot.A = mot.H = 0; lbm.motion = null; geomDirty = true; return;
    }
    const reach = 0.85 * csz() * (1 + (P.slat ? 0.2 : 0));
    const moved = mot.la === null ? 1e9 : Math.abs(((mot.a - mot.la) * Math.PI) / 180) * reach + Math.abs(mot.h - mot.lh);
    if (force || moved > 0.12) buildMovingWing();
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

