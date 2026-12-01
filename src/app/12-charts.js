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
    const p3 = P.w3d && polar.length > 1 ? plane3D() : null;
    if (p3) p3.pts.forEach((p) => { clLo = Math.min(clLo, p.CL); cdHi = Math.max(cdHi, p.CD); });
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
    if (p3 && p3.pts.length > 1) {
      // aile complète : traits mixtes, sans marqueurs
      [['CD', Ycd, COL.drag], ['CL', Ycl, COL.lift]].forEach(([key, Y, col]) => {
        cP.save(); cP.strokeStyle = col; cP.globalAlpha = 0.85; cP.lineWidth = 1.6 * dpr; cP.setLineDash([10 * dpr, 3 * dpr, 2 * dpr, 3 * dpr]);
        cP.beginPath(); p3.pts.forEach((p, k) => (k ? cP.lineTo(X(p.a), Y(p[key])) : cP.moveTo(X(p.a), Y(p[key])))); cP.stroke(); cP.restore();
      });
    }
    const pts = up.concat(down);
    if (pts.length > 2) {
      let best = pts[0]; pts.forEach((p) => { if (p.cl > best.cl) best = p; });
      cP.fillStyle = COL.lift; cP.textAlign = 'center'; cP.textBaseline = 'bottom'; cP.font = '400 ' + 11 * dpr + 'px B612, sans-serif';
      cP.fillText('Cl max ' + fr(best.cl, 2) + ' atteint à ' + fr(best.a, 0) + '°', clamp(X(best.a), mL + 60 * dpr, mL + pw - 60 * dpr), Ycl(best.cl) - 8 * dpr);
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
    if (p3 && p3.pts.length > 1) notes.push('trait mixte : aile complète');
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

