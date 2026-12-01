  /* ---------------- étude de convergence en maillage ------------- */
  // Même réglage, même Reynolds, trois grilles ; extrapolation de Richardson et indice GCI (Celik et al., 2008)
  const conv = { active: false, levels: [], i: 0, phase: 'wait', t0: 0, sCl: 0, sCd: 0, n: 0, xs: [], ys: [], out: [], orig: null, sig: '', msg: '' };
  const CONV_SETTLE = 10, CONV_MEAS = 7, CONV_MAX = 30;   // en cordes parcourues par le vent
  // erreur type de la moyenne d'un signal corrélé (méthode des moyennes par lots)
  function batchSE(a) {
    const nb = 10, m = Math.floor(a.length / nb);
    if (m < 2) return Infinity;
    const bm = []; for (let b = 0; b < nb; b++) { let s = 0; for (let k = 0; k < m; k++) s += a[b * m + k]; bm.push(s / m); }
    const mu = bm.reduce((x, y) => x + y, 0) / nb;
    return Math.sqrt(bm.reduce((x, y) => x + (y - mu) * (y - mu), 0) / (nb * (nb - 1)));
  }
  function convSig() {
    const o = {}; Object.keys(P).forEach((k) => { if (!/^(res|reAuto|reMan|gk|engine|alpha0)$/.test(k) && !(specByKey[k] && SPEC.view.includes(specByKey[k]))) o[k] = P[k]; });
    return JSON.stringify(o);
  }
  function startConv() {
    if (conv.active) return;
    if (oscOn()) { showNotice("L'aile est en mouvement : choisissez « Fixe » dans Montage avant l'étude de convergence.", 6000); return; }
    if (sweep.active) { showNotice('Un balayage de polaire est en cours.', 4000); return; }
    if (!Ph || airDirty) physics();
    conv.orig = { res: P.res, reAuto: P.reAuto, reMan: P.reMan, gk: P.gk, polar: polar.slice(), polarSig, polarMode };
    const re = Ph.ReSim / reFac;
    conv.re = Ph.ReSim;
    if (lbm.gpu) P.gk = String(Math.max(1, Math.min(lbm.K, maxGpuK('fine'))));
    P.reAuto = false; P.reMan = re;
    conv.levels = ['fast', 'std', 'fine']; conv.i = 0; conv.out = []; conv.active = true; conv.msg = '';
    conv.sig = convSig();
    running = true; syncTransport();
    convLevel();
  }
  function convLevel() {
    setResolution(conv.levels[conv.i], false);
    conv.phase = 'wait'; conv.t0 = lbm.steps;
    setConvUI();
  }
  function stopConv(msg) {
    if (!conv.active) return;
    conv.active = false;
    const o = conv.orig;
    P.reAuto = o.reAuto; P.reMan = o.reMan; P.gk = o.gk;
    if (P.gk === 'auto') resetAutoTune();
    airDirty = true;
    setResolution(o.res, false);
    polar = o.polar; polarSig = o.polarSig; polarMode = o.polarMode;
    syncUI();
    conv.msg = msg || '';
    setConvUI();
  }
  function updateConv() {
    if (!conv.active) return;
    if (convSig() !== conv.sig) { stopConv("Étude interrompue : un réglage de l'aile ou de l'air a changé."); return; }
    const chord = csz() / ULAT;                   // pas de calcul pour une corde parcourue
    if (conv.phase === 'wait') {
      if (!gpuPend) { conv.phase = 'settle'; conv.t0 = lbm.steps; }
    } else if (conv.phase === 'settle') {
      if (lbm.steps - conv.t0 >= CONV_SETTLE * chord) { conv.phase = 'measure'; conv.t0 = lbm.steps; conv.sCl = conv.sCd = conv.n = 0; conv.xs = []; conv.ys = []; }
    } else if (lbm.steps - conv.t0 >= CONV_MEAS * chord && conv.n > 5) {
      // écoulement instationnaire : on prolonge la mesure jusqu'à ce que la moyenne soit assez précise
      const cl = conv.sCl / conv.n, cd = conv.sCd / conv.n, eL = batchSE(conv.xs), eD = batchSE(conv.ys);
      const ok = eL <= 0.004 + 0.01 * Math.abs(cl) && eD <= 0.0004 + 0.01 * Math.abs(cd);
      if (!ok && lbm.steps - conv.t0 < CONV_MAX * chord) { if (roFrame % 10 === 0) setConvUI(); return; }
      const K = lbm.gpu ? lbm.K : 1;
      conv.out.push({ res: P.res, nx: NX, ny: NY, K, n: NX * K, cpc: csz() * K, cl, cd, eL, eD, ch: (lbm.steps - conv.t0) / chord });
      conv.i++;
      if (conv.i >= conv.levels.length) { stopConv(); return; }
      convLevel(); return;
    }
    if (roFrame % 10 === 0) setConvUI();
  }
  // extrapolation de Richardson à rapport de raffinement variable (procédure de Celik et al., J. Fluids Eng. 2008)
  function richardson(f1, f2, f3, r21, r32) {
    const e21 = f2 - f1, e32 = f3 - f2;
    if (Math.abs(e21) < 1e-6 * Math.max(1e-3, Math.abs(f1))) return { ext: f1, p: NaN, gci: 0, kind: 'stable' };
    const s = Math.sign(e32 / e21) || 1;
    let p = 2;
    for (let it = 0; it < 60; it++) {
      const q = Math.log((Math.pow(r21, p) - s) / (Math.pow(r32, p) - s));
      const pn = Math.abs(Math.log(Math.abs(e32 / e21)) + q) / Math.log(r21);
      if (!isFinite(pn)) break;
      if (Math.abs(pn - p) < 1e-6) { p = pn; break; }
      p = pn;
    }
    const ok = s > 0 && p >= 0.5 && p <= 4;
    const kind = s < 0 ? 'oscillante' : ok ? 'monotone' : 'monotone, ordre atypique';
    const pu = ok ? p : 2;         // ordre théorique du schéma (parois de Bouzidi) si l'ordre observé n'est pas fiable
    const rp = Math.pow(r21, pu);
    return { ext: (rp * f1 - f2) / (rp - 1), p: ok ? p : NaN, gci: (1.25 * Math.abs((f1 - f2) / (Math.abs(f1) > 1e-4 ? f1 : 1e-4))) / (rp - 1), kind };
  }
  function setConvUI() {
    const go = document.getElementById('cvGo'), pr = document.getElementById('cvProg'), bar = document.getElementById('cvBar'), out = document.getElementById('cvOut');
    if (!go) return;
    go.textContent = conv.active ? "Arrêter l'étude" : "Lancer l'étude";
    pr.hidden = !conv.active;
    let html = '';
    if (conv.active) {
      const chord = csz() / ULAT, d = lbm.steps - conv.t0;
      const f = conv.phase === 'wait' ? 0 : conv.phase === 'settle' ? (0.6 * d) / (CONV_SETTLE * chord) : 0.6 + 0.4 * Math.min(1, d / (CONV_MEAS * chord));
      bar.style.width = clamp(((conv.i + clamp(f, 0, 1)) / conv.levels.length) * 100, 0, 100) + '%';
      html += '<p>Grille ' + (conv.i + 1) + ' sur ' + conv.levels.length + ' (' + NX + ' × ' + NY + (lbm.gpu && lbm.K > 1 ? ', ×' + lbm.K : '') + ') : ' + (conv.phase === 'wait' ? 'préparation' : conv.phase === 'settle' ? 'mise en régime' : 'mesure') + '…</p>';
    }
    if (conv.out.length) {
      html += '<table><thead><tr><th>Grille</th><th>Mailles par corde</th><th>Cl</th><th>Cd</th></tr></thead><tbody>';
      const pm = (v, e, d) => fr(v, d) + (isFinite(e) && e > 0.5 * Math.pow(10, -d) ? ' <small>± ' + fr(2 * e, d) + '</small>' : '');
      conv.out.forEach((r) => { html += '<tr><td>' + r.nx + ' × ' + r.ny + (r.K > 1 ? ' ×' + r.K : '') + '</td><td>' + fr(r.cpc, 0) + '</td><td>' + pm(r.cl, r.eL, 3) + '</td><td>' + pm(r.cd, r.eD, 4) + '</td></tr>'; });
      if (!conv.active && conv.out.length === 3) {
        const [c, m, f] = conv.out, r21 = f.n / m.n, r32 = m.n / c.n;
        const L = richardson(f.cl, m.cl, c.cl, r21, r32), D = richardson(f.cd, m.cd, c.cd, r21, r32);
        html += '<tr class="ext"><td>Extrapolé</td><td>∞</td><td>' + fr(L.ext, 3) + '</td><td>' + fr(D.ext, 4) + '</td></tr></tbody></table>';
        const desc = (R, nm) => nm + ' : convergence ' + R.kind + (isFinite(R.p) ? ', ordre observé ' + fr(R.p, 1) : '') + ', incertitude de maillage sur la grille fine ±' + fr(R.gci * 100, R.gci < 0.1 ? 1 : 0) + ' %';
        html += '<p>' + desc(L, 'Cl') + '. ' + desc(D, 'Cd') + '.</p>';
        if (L.kind === 'oscillante' || D.kind === 'oscillante') html += '<p>Une convergence oscillante signale en général un écoulement instationnaire ou décollé : la moyenne dépend alors aussi de la durée de mesure, et l\'extrapolation n\'est qu\'indicative.</p>';
        else if (!isFinite(L.p) || !isFinite(D.p)) html += '<p>Ordre atypique : trois grilles proches ne suffisent pas à le mesurer ; l\'extrapolation utilise l\'ordre théorique 2 du schéma.</p>';
        html += '<p>Reynolds simulé ' + big(Math.round(conv.re)) + ' sur les trois grilles.</p>';
      } else html += '</tbody></table>';
    }
    if (conv.msg) html += '<p>' + conv.msg + '</p>';
    if (out.innerHTML !== html) out.innerHTML = html;
  }
  function updateRefNote() {
    const el = document.getElementById('refNote');
    if (!el) return;
    if (sweep.active && sweep.refOnly) el.textContent = 'Mesure hors sol en cours…';
    else if (refFree && refFree.sig === sigRef()) el.textContent = 'Référence hors sol : Cl ' + fr(refFree.cl, 2) + ' · Cd ' + fr(refFree.cd, 3) + '. Le cadre de mesure affiche l\'écart quand le sol est en place.';
    else el.textContent = 'Aucune référence pour ce réglage. La mesure coupe le sol un instant, puis le remet.';
  }

