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
  // Profil seul dans la veine : corrections classiques des souffleries 2D (Allen et Vincenti 1944 ; Barlow, Rae et Pope,
  // Low-Speed Wind Tunnel Testing, ch. 9). Les bords haut et bas imposent la vitesse du vent : on les traite comme des
  // parois (le cas du cylindre valide cette approche). σ : courbure des lignes de courant ; blocage solide par la méthode
  // des images (doublet d'un corps de section A, masse ajoutée ≈ épaisseur relative) ; blocage de sillage (c/h)·Cd/4.
  function areaOf(pl) { let a = 0; for (let k = 0, n = pl.length / 2, m = n - 1; k < n; m = k++) a += pl[2 * m] * pl[2 * k + 1] - pl[2 * k] * pl[2 * m + 1]; return Math.abs(a) / 2; }
  let areaCache = { pl: null, a: 0 };
  function airfoilBlockage(cd) {
    const c = csz(), h = NY;
    if (areaCache.pl !== poly) areaCache = { pl: poly, a: areaOf(poly) };
    const tr = clamp(tcellsOf(P, c) / c, 0.01, 0.5), es = (Math.PI * areaCache.a * (1 + tr)) / (6 * h * h), ew = ((c / h) * Math.max(cd, 0)) / 4;
    return { es, ew, e: es + ew, cd: cd * (1 - 3 * es - 2 * ew) };
  }
  function veinCorrOk() { return P.vcorr && !P.gnd && !P.w2on && !oscOn() && !valCase && P.type !== 'ellipse' && !!poly; }
  function veinCorr(cl, cd, cm) {
    if (!veinCorrOk()) return null;
    const c = csz(), h = NY;
    if (areaCache.pl !== poly) areaCache = { pl: poly, a: areaOf(poly) };
    const tr = clamp(tcellsOf(P, c) / c, 0.01, 0.5);
    const sig = ((Math.PI * Math.PI) / 48) * (c / h) * (c / h);
    const es = (Math.PI * areaCache.a * (1 + tr)) / (6 * h * h), ew = ((c / h) * Math.max(cd, 0)) / 4, e = es + ew;
    const clc = cl * (1 - sig - 2 * e);
    return {
      sig, es, ew, cl: clc, cd: cd * (1 - 3 * es - 2 * ew), cm: cm * (1 - 2 * e) + (sig * clc) / 4,
      da: ((sig / (2 * Math.PI)) * (cl + 4 * cm) * 180) / Math.PI,
    };
  }
  // Aile complète, droite et sans flèche : théorie de la ligne portante de Prandtl. Pente de portance par la formule
  // d'Helmbold, traînée induite Cdi = CL²/(π e A). Les coefficients du profil viennent de la simulation (Reynolds simulé).
  function slope2D() {
    // pente mesurée sur la partie linéaire de la polaire si elle existe, sinon théorie du profil mince
    const pts = polar.filter((p) => (p.dir || 1) === 1 && p.a >= -4 && p.a <= 7 && polarMode === 'alpha');
    if (pts.length >= 3) {
      let sx = 0, sy = 0, sxx = 0, sxy = 0; const n = pts.length;
      pts.forEach((p) => { const x = (p.a * Math.PI) / 180; sx += x; sy += p.cl; sxx += x * x; sxy += x * p.cl; });
      const a0 = (n * sxy - sx * sy) / (n * sxx - sx * sx);
      if (a0 > 2 && a0 < 8) return { a0, src: 'polaire' };
    }
    return { a0: 2 * Math.PI, src: 'théorie' };
  }
  function wing3D(cl, cd) {
    const A = P.ar, e = P.oe, a0 = slope2D().a0;
    const k = a0 / (Math.PI * A), a = a0 / (Math.sqrt(1 + k * k) + k);
    const CL = cl * (a / a0), CDi = (CL * CL) / (Math.PI * e * A), CD = cd + CDi;
    return { CL, CDi, CD, f: Math.abs(CD) > 1e-4 ? CL / CD : 0, ai: ((CL / (Math.PI * e * A)) * 180) / Math.PI, ratio: a / a0 };
  }
  // polaire de l'aile complète et vitesses utiles au pilote (masse, surface = A·c², air à l'altitude choisie)
  function plane3D() {
    if (!P.w3d || !Ph) return null;
    const S = P.ar * P.c * P.c, W = P.mass * 9.80665, rho = Ph.atm.rho;
    const up = polar.filter((p) => (p.dir || 1) === 1 && polarMode === 'alpha').sort((p, q) => p.a - q.a);
    const pts = up.map((p) => { const vc = veinCorr(p.cl, p.cd, p.cm || 0), cl = vc ? vc.cl : p.cl, cd = vc ? vc.cd : p.cd; return Object.assign({ a: p.a + (vc ? vc.da : 0) }, wing3D(cl, cd)); });
    const out = { S, W, rho, pts, ws: P.mass / S };
    if (pts.length >= 3) {
      let mx = pts[0], best = null;
      pts.forEach((p) => { if (p.CL > mx.CL) mx = p; if (p.CL > 0.05 && (!best || p.f > best.f)) best = p; });
      out.CLmax = 0.9 * Math.max(...up.map((p) => { const vc = veinCorr(p.cl, p.cd, p.cm || 0); return vc ? vc.cl : p.cl; }));   // aile droite : CLmax ≈ 0,9 Clmax du profil
      if (out.CLmax > 0.05) out.Vs = Math.sqrt((2 * W) / (rho * S * out.CLmax));
      if (best) { out.best = best; out.Vf = Math.sqrt((2 * W) / (rho * S * best.CL)); }
    }
    const CLreq = (2 * W) / (rho * P.U * P.U * S);
    out.CLreq = CLreq;
    // incidence de vol en palier à la vitesse du vent, par interpolation sur la polaire 3D (partie montante)
    for (let k = 1; k < pts.length; k++) {
      const p = pts[k - 1], q = pts[k];
      if (q.CL < p.CL) break;
      if (CLreq >= p.CL && CLreq <= q.CL) { const t = (CLreq - p.CL) / Math.max(1e-9, q.CL - p.CL); out.aLevel = p.a + t * (q.a - p.a); out.fLevel = p.f + t * (q.f - p.f); break; }
    }
    return out;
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
      const cyl = P.type === 'ellipse', b = cyl ? blockage(cdS) : airfoilBlockage(cdS), dg = cyl ? 2 : 3;
      parts.push('Cd mesuré <b>' + fr(cdS, dg) + '</b>, corrigé du confinement <b>' + fr(b.cd, dg) + '</b>, référence ' + fr(rf.cd, dg) + (rf.cdAlt ? ' (XFOIL)' : '') + ', ' + gap(b.cd, rf.cd));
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

