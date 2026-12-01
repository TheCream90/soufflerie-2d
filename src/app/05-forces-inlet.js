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
    if (conv.active && conv.phase === 'measure') { conv.sCl += cl * pg * reps; conv.sCd += cd * reps; conv.n += reps; for (let r = 0; r < reps; r++) { conv.xs.push(cl * pg); conv.ys.push(cd); } }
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

