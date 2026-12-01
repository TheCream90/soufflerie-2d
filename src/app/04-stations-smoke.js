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

