/* ------------------------------------------------------------------
   Solveur Lattice Boltzmann D2Q9 (BGK + Smagorinsky) et géométrie d'aile
   Aucune dépendance au DOM : le même code tourne sous Node pour les tests.
   Repère : x vers la droite, y vers le HAUT (j croissant = vers le haut).
------------------------------------------------------------------ */

const D2Q9 = {
  cx: [0, 1, 0, -1, 0, 1, -1, -1, 1],
  cy: [0, 0, 1, 0, -1, 1, 1, -1, -1],
  w: [4 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 36, 1 / 36, 1 / 36, 1 / 36],
  opp: [0, 3, 4, 1, 2, 7, 8, 5, 6],
};

function createLBM(NX, NY, WA, opts) {
  opts = opts || {};
  const geomOnly = !!opts.geomOnly;          // géométrie seule (le calcul est fait ailleurs : carte graphique)
  const N = NX * NY;
  if (geomOnly) WA = null;
  if (WA && (NX % 4 || N > 800 * 400 || NY > 512)) WA = null;
  let F_, G_, rho, ux, uy, solid, sponge, nU, nV, dmp, wtau;
  if (WA) {
    WA.init(NX, NY);
    const buf = WA.memory.buffer;
    F_ = new Float32Array(buf, WA.p_f0(), 9 * N); G_ = new Float32Array(buf, WA.p_g0(), 9 * N);
    rho = new Float32Array(buf, WA.p_rho(), N); ux = new Float32Array(buf, WA.p_ux(), N); uy = new Float32Array(buf, WA.p_uy(), N);
    solid = new Uint8Array(buf, WA.p_solid(), N); sponge = new Float32Array(buf, WA.p_sponge(), N);
    nU = new Float32Array(buf, WA.p_nU(), NY); nV = new Float32Array(buf, WA.p_nV(), NY);
    dmp = new Float32Array(buf, WA.p_dmp(), N); wtau = new Float32Array(buf, WA.p_wtau(), N);
    rho.fill(1);
  } else {
    F_ = new Float32Array(geomOnly ? 9 : 9 * N); G_ = new Float32Array(geomOnly ? 9 : 9 * N);
    rho = new Float32Array(N).fill(1); ux = new Float32Array(N); uy = new Float32Array(N);
    solid = new Uint8Array(N); sponge = new Float32Array(N);
    nU = new Float32Array(NY); nV = new Float32Array(NY);
    dmp = new Float32Array(N); wtau = new Float32Array(N);
  }
  dmp.fill(1); wtau.fill(0);
  const N_ = N, NX_ = NX, NY_ = NY, rho_ = rho, ux_ = ux, uy_ = uy, solid_ = solid, sponge_ = sponge;
  const sdf = new Float32Array(N).fill(1e3);
  const owner = new Uint8Array(N);           // 0 : fluide ou aile avant, 1 : aile arrière, 2 : sol (pour les cellules solides)

  const S = {
    NX, NY, N, rho, ux, uy, solid, sdf, owner, sponge, dmp, wasm: !!WA, geomOnly, wallU: 0, groundOn: false, groundTau: 0.55, groundLw: 2.6, wtau,
    pivots: [[0, 0], [0, 0]], F2x: 0, F2y: 0, M2z: 0,
    tau0: 0.51, cs2: 0.02, omOdd: 1.7, uMax: 0.3, nClamp: 0,
    Ux: 0.12, Uy: 0, turb: 0,
    Fx: 0, Fy: 0, MZ: 0,
    steps: 0,
  };

  // ---- éponge (zone d'absorption) : droite, haut, bas -------------
  const WR = Math.round(NX * 0.14), WT = Math.round(NY * 0.12);
  S.setSponge = function (bottom) {
    for (let j = 0; j < NY; j++) {
      for (let i = 0; i < NX; i++) {
        let s = 0;
        if (i > NX - WR) { const a = (i - (NX - WR)) / WR; s = Math.max(s, 0.16 * a * a); }
        if (bottom && j < WT) { const a = (WT - j) / WT; s = Math.max(s, 0.12 * a * a); }
        if (j > NY - 1 - WT) { const a = (j - (NY - 1 - WT)) / WT; s = Math.max(s, 0.12 * a * a); }
        sponge[i + j * NX] = s;
      }
    }
  };
  S.setSponge(true);
  S.spongeWR = WR; S.spongeWT = WT;

  // ---- bruit d'entrée (turbulence amont) --------------------------
  const nTmp = new Float32Array(NY);
  function randn() { let a = 0; for (let k = 0; k < 4; k++) a += Math.random(); return (a - 2) * 1.732; }
  function updateNoise() {
    const k = 0.985, b = Math.sqrt(1 - k * k);
    for (let j = 0; j < NY; j++) {
      nU[j] = k * nU[j] + b * randn();
      nV[j] = k * nV[j] + b * randn();
    }
    for (let pass = 0; pass < 2; pass++) {
      for (const arr of [nU, nV]) {
        nTmp[0] = arr[0]; nTmp[NY - 1] = arr[NY - 1];
        for (let j = 1; j < NY - 1; j++) nTmp[j] = 0.25 * arr[j - 1] + 0.5 * arr[j] + 0.25 * arr[j + 1];
        arr.set(nTmp);
      }
    }
  }

  // ---- liens de paroi (Bouzidi) -----------------------------------
  let linkX = new Int32Array(0), linkB = new Int32Array(0);
  let linkD = new Uint8Array(0), linkQ = new Float32Array(0), linkO = new Uint8Array(0);
  let nLinks = 0;
  S.links = () => ({ x: linkX, b: linkB, d: linkD, q: linkQ, o: linkO, n: nLinks });

  function feqInto(arr, idx, r, u, v) {
    const usq = 1.5 * (u * u + v * v);
    const w = D2Q9.w, cx = D2Q9.cx, cy = D2Q9.cy;
    for (let i = 0; i < 9; i++) {
      const cu = 3 * (cx[i] * u + cy[i] * v);
      arr[i * N + idx] = w[i] * r * (1 + cu + 0.5 * cu * cu - usq);
    }
  }

  S.initFlow = function (U, V) {
    S.steps = 0;
    if (geomOnly) return;
    for (let idx = 0; idx < N; idx++) {
      feqInto(F_, idx, 1, solid[idx] ? 0 : U, solid[idx] ? 0 : V);
      feqInto(G_, idx, 1, solid[idx] ? 0 : U, solid[idx] ? 0 : V);
      rho[idx] = 1; ux[idx] = solid[idx] ? 0 : U; uy[idx] = solid[idx] ? 0 : V;
    }
    S.steps = 0;
  };

  // reprend un écoulement existant (autre moteur, autre résolution) : équilibre local à rho, u, v
  S.initFromMacro = function (r, u, v) {
    if (geomOnly) return;
    for (let idx = 0; idx < N; idx++) {
      const sol = solid[idx], rr = sol ? 1 : r[idx], uu = sol ? 0 : u[idx], vv = sol ? 0 : v[idx];
      feqInto(F_, idx, rr, uu, vv); feqInto(G_, idx, rr, uu, vv);
      rho[idx] = rr; ux[idx] = uu; uy[idx] = vv;
    }
  };

  // amortissement de la viscosité de sous-maille près de la paroi (type Van Driest) : d = distance en mailles
  S.dampLen = 5;
  S.boxes = [];
  S.applyDamp = function (L) {
    S.dampLen = L;
    dmp.fill(1);
    if (!S.boxes.length || !(L > 0)) return;
    const iL2 = 1 / (L * L);
    for (const [ia, ib, ja, jb] of S.boxes) {
      for (let j = ja; j <= jb; j++) for (let i = ia; i <= ib; i++) {
        const idx = i + j * NX, d = sdf[idx];
        if (d < 60) { const q = d > 0 ? d : 0; dmp[idx] = 1 - Math.exp(-q * q * iL2); }
      }
    }
  };

  // ---- géométrie : liste de corps ------------------------------------
  //  { poly: [x0,y0,x1,y1,...], inflate, owner }  polygone en coordonnées de grille
  //  { plane: ySurface, owner }                    sol : cellules dont le centre est sous ySurface
  // comble les fuites diagonales (deux cellules solides qui ne se touchent que par un coin)
  function fillDiag(ia, ib, ja, jb) {
    for (let pass = 0; pass < 2; pass++) {
      for (let j = ja; j < jb; j++) {
        for (let i = ia; i < ib; i++) {
          const a = i + j * NX, b = a + 1, c = a + NX, d = c + 1;
          if (solid[a] && solid[d] && !solid[b] && !solid[c]) { const t = sdf[b] < sdf[c] ? b : c; solid[t] = 1; owner[t] = owner[a]; }
          else if (solid[b] && solid[c] && !solid[a] && !solid[d]) { const t = sdf[a] < sdf[d] ? a : d; solid[t] = 1; owner[t] = owner[b]; }
        }
      }
    }
  }
  // vitesse d'une paroi de l'aile avant en mouvement (rotation autour du pivot + translation verticale), en mailles par pas
  S.motion = null;           // { om : dα/dt (rad/pas, positif = cabrer), px, py, vy }
  function wallVel(x, y) {
    const m = S.motion;
    if (!m) return [0, 0];
    return [m.om * (y - m.py), -m.om * (x - m.px) + m.vy];
  }
  S.wallVel = wallVel;
  let prevBoxes = [], stampGen = 0;
  const stamp = geomOnly ? null : new Int32Array(N);
  const bodyCache = new Map();      // corps fixes (aile arrière) : distance signée déjà calculée, réutilisée
  S.setBodies = function (bodies) {
    const prev = geomOnly ? null : solid.slice();
    solid.fill(0); owner.fill(0);
    sdf.fill(1e3);
    S.boxes = [];
    wtau.fill(0);
    const pad = 22;                      // marge : sdf sert aussi à amortir la viscosité de sous-maille près de la paroi
    for (const B of bodies) {
      if (B.plane !== undefined) {
        const jb = Math.min(NY - 1, Math.ceil(B.plane) + pad);
        for (let j = 0; j <= jb; j++) {
          const d = j - B.plane;
          for (let i = 0; i < NX; i++) {
            const idx = i + j * NX;
            if (d < sdf[idx]) { sdf[idx] = d; if (d < 0) { solid[idx] = 1; owner[idx] = B.owner; } }
            if (d < S.groundLw) wtau[idx] = S.groundTau;   // le sol plat exige un temps de relaxation plancher (stabilité aux grands Reynolds de maille)
          }
        }
        S.boxes.push([0, NX - 1, 0, jb]);
        continue;
      }
      if (B.sdfFn) {
        // corps décrit par sa distance signée (cache d'un corps rigide qui se déplace)
        const bx = B.box, inflate = B.inflate || 0;
        const ia = Math.max(2, Math.floor(bx[0]) - pad), ib = Math.min(NX - 3, Math.ceil(bx[1]) + pad);
        const ja = Math.max(2, Math.floor(bx[2]) - pad), jb = Math.min(NY - 3, Math.ceil(bx[3]) + pad);
        S.boxes.push([ia, ib, ja, jb]);
        for (let j = ja; j <= jb; j++) for (let i = ia; i <= ib; i++) {
          const sd = B.sdfFn(i, j) - inflate, idx = i + j * NX;
          if (sd < sdf[idx]) { sdf[idx] = sd; if (sd < 0) { solid[idx] = 1; owner[idx] = B.owner; } }
        }
        fillDiag(ia, ib, ja, jb);
        continue;
      }
      const poly = B.poly, np = poly.length / 2, inflate = B.inflate || 0;
      if (np < 3) continue;
      if (B.key && bodyCache.has(B.key)) {
        const c = bodyCache.get(B.key);
        S.boxes.push(c.box.slice());
        const [ia, ib, ja, jb] = c.box, w = ib - ia + 1;
        for (let j = ja; j <= jb; j++) for (let i = ia; i <= ib; i++) {
          const idx = i + j * NX, sd = c.sd[(i - ia) + (j - ja) * w];
          if (sd < sdf[idx]) { sdf[idx] = sd; if (sd < 0) { solid[idx] = 1; owner[idx] = B.owner; } }
        }
        fillDiag(ia, ib, ja, jb);
        continue;
      }
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (let k = 0; k < np; k++) {
        x0 = Math.min(x0, poly[2 * k]); x1 = Math.max(x1, poly[2 * k]);
        y0 = Math.min(y0, poly[2 * k + 1]); y1 = Math.max(y1, poly[2 * k + 1]);
      }
      const ia = Math.max(2, Math.floor(x0) - pad), ib = Math.min(NX - 3, Math.ceil(x1) + pad);
      const ja = Math.max(2, Math.floor(y0) - pad), jb = Math.min(NY - 3, Math.ceil(y1) + pad);
      S.boxes.push([ia, ib, ja, jb]);
      let cacheSd = null;
      if (B.key) {
        cacheSd = new Float32Array((ib - ia + 1) * (jb - ja + 1));
        if (bodyCache.size > 6) bodyCache.clear();
        bodyCache.set(B.key, { box: [ia, ib, ja, jb], sd: cacheSd });
      }
      for (let j = ja; j <= jb; j++) {
        for (let i = ia; i <= ib; i++) {
          let d2 = 1e18, inside = false;
          for (let k = 0, m = np - 1; k < np; m = k++) {
            const ax = poly[2 * m], ay = poly[2 * m + 1], bx = poly[2 * k], by = poly[2 * k + 1];
            const ex = bx - ax, ey = by - ay;
            const wx = i - ax, wy = j - ay;
            const l2 = ex * ex + ey * ey;
            let t = l2 > 0 ? (wx * ex + wy * ey) / l2 : 0;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            const dx = wx - t * ex, dy = wy - t * ey;
            const dd = dx * dx + dy * dy;
            if (dd < d2) d2 = dd;
            if ((ay > j) !== (by > j) && i < ax + ((j - ay) / (by - ay)) * ex) inside = !inside;
          }
          const d = Math.sqrt(d2);
          const sd = (inside ? -d : d) - inflate;      // distance signée à la paroi gonflée
          const idx = i + j * NX;
          if (cacheSd) cacheSd[(i - ia) + (j - ja) * (ib - ia + 1)] = sd;
          if (sd < sdf[idx]) {
            sdf[idx] = sd;
            if (sd < 0) { solid[idx] = 1; owner[idx] = B.owner; }
          }
        }
      }
      fillDiag(ia, ib, ja, jb);
    }
    if (!geomOnly) S.applyDamp(S.dampLen);
    if (geomOnly) return;
    // Seules les cellules des boîtes englobantes (anciennes et nouvelles) peuvent changer d'état ou porter
    // un lien de paroi : on ne parcourt qu'elles (indispensable pour une aile qui bouge à chaque instant).
    const region = [];
    const addBox = (b) => region.push([Math.max(1, b[0] - 1), Math.min(NX - 2, b[1] + 1), Math.max(1, b[2] - 1), Math.min(NY - 2, b[3] + 1)]);
    S.boxes.forEach(addBox); prevBoxes.forEach(addBox);
    prevBoxes = S.boxes.map((b) => b.slice());
    stampGen++;
    const cells = [];
    for (const [ia, ib, ja, jb] of region) for (let j = ja; j <= jb; j++) for (let i = ia; i <= ib; i++) {
      const idx = i + j * NX;
      if (stamp[idx] === stampGen) continue;
      stamp[idx] = stampGen; cells.push(idx);
    }
    // cellules qui changent d'état
    const mv = !!S.motion;
    for (let c = 0; c < cells.length; c++) {
      const idx = cells[c];
      if (solid[idx] && !prev[idx]) { ux[idx] = 0; uy[idx] = 0; rho[idx] = 1; } else if (!solid[idx] && prev[idx]) {
        // cellule libérée : à la vitesse de la paroi qui vient de la quitter (corps en mouvement), sinon au vent
        let u = S.Ux, v = S.Uy;
        const xi = idx % NX, yj = (idx / NX) | 0;
        if (mv) { const w = wallVel(xi, yj); u = w[0]; v = w[1]; }
        // densité reprise de l'air voisin : une maille remise à la densité du vent libre crée une onde de
        // pression parasite, visible en pics sur les efforts à chaque maille franchie par une paroi mobile
        let r0 = 1, sr = 0, nr = 0;
        for (let d = 1; d < 9; d++) { const nb = idx + D2Q9.cx[d] + D2Q9.cy[d] * NX; if (!solid[nb] && !prev[nb] && rho[nb] > 0.3) { sr += rho[nb]; nr++; } }
        if (nr) r0 = sr / nr;
        feqInto(F_, idx, r0, u, v); feqInto(G_, idx, r0, u, v);
        rho[idx] = r0; ux[idx] = u; uy[idx] = v;
      }
    }
    // liste des liens fluide -> paroi
    let cnt = 0;
    for (let c = 0; c < cells.length; c++) {
      const idx = cells[c]; if (solid[idx]) continue;
      for (let d = 1; d < 9; d++) if (solid[idx + D2Q9.cx[d] + D2Q9.cy[d] * NX]) cnt++;
    }
    linkX = new Int32Array(cnt); linkB = new Int32Array(cnt);
    linkD = new Uint8Array(cnt); linkQ = new Float32Array(cnt); linkO = new Uint8Array(cnt);
    let n = 0;
    for (let c = 0; c < cells.length; c++) {
      const idx = cells[c]; if (solid[idx]) continue;
      const i = idx % NX, j = (idx / NX) | 0;
      for (let d = 1; d < 9; d++) {
        const cxd = D2Q9.cx[d], cyd = D2Q9.cy[d];
        const is = idx + cxd + cyd * NX;
        if (!solid[is]) continue;
        const df = sdf[idx], ds = sdf[is];
        let q = 0.5;
        if (df > 0 && ds <= 0) q = df / (df - ds);
        q = Math.min(1, Math.max(0.06, q));
        const ib2 = i - cxd, jb2 = j - cyd;
        let xb = -1;
        if (ib2 > 0 && ib2 < NX - 1 && jb2 > 0 && jb2 < NY - 1 && !solid[ib2 + jb2 * NX]) xb = ib2 + jb2 * NX;
        linkX[n] = idx; linkD[n] = d; linkQ[n] = q; linkB[n] = xb; linkO[n] = owner[is]; n++;
      }
    }
    nLinks = n;
    S.nLinks = n;
    if (WA) {
      const buf = WA.memory.buffer;
      const cap = 65536; if (n > cap) throw new Error('trop de liens de paroi');
      new Int32Array(buf, WA.p_linkX(), n).set(linkX); new Int32Array(buf, WA.p_linkB(), n).set(linkB);
      new Uint8Array(buf, WA.p_linkD(), n).set(linkD); new Float32Array(buf, WA.p_linkQ(), n).set(linkQ);
      new Uint8Array(buf, WA.p_linkO(), n).set(linkO);
      WA.set_links(n);
    }
  };
  // ancien appel : une seule aile
  S.setPolygon = function (poly, inflate) { S.setBodies([{ poly, inflate, owner: 0 }]); };

  // ---- un pas de temps ---------------------------------------------
  const feqInf = new Float64Array(9);
  function stepJS() {
    const f = F_, g = G_, solid = solid_, sponge = sponge_, rho = rho_, ux = ux_, uy = uy_, N = N_, NX = NX_, NY = NY_;
    const tau0 = S.tau0, csT = 18 * Math.SQRT2 * S.cs2;
    // vitesse d'entrée instantanée (avec turbulence)
    if (S.turb > 0) updateNoise();
    const U0 = S.Ux, V0 = S.Uy;
    const w = D2Q9.w, cx = D2Q9.cx, cy = D2Q9.cy;
    {
      const usq = 1.5 * (U0 * U0 + V0 * V0);
      for (let i = 0; i < 9; i++) {
        const cu = 3 * (cx[i] * U0 + cy[i] * V0);
        feqInf[i] = w[i] * (1 + cu + 0.5 * cu * cu - usq);
      }
    }
    const fInf0 = feqInf[0], fInf1 = feqInf[1], fInf2 = feqInf[2], fInf3 = feqInf[3], fInf4 = feqInf[4],
      fInf5 = feqInf[5], fInf6 = feqInf[6], fInf7 = feqInf[7], fInf8 = feqInf[8];

    // 1) collision TRT (deux temps de relaxation) + Smagorinsky, sur place
    //    pair (symétrique) : viscosité ; impair : relaxé à min(1/tau, omOdd) (modes fantômes amortis)
    //    identique à BGK tant que tau est grand
    const OMO = S.omOdd, UM = S.uMax, UM2 = UM * UM;
    let nClamp = 0;
    for (let idx = 0; idx < N; idx++) {
      if (solid[idx]) continue;
      let f0 = f[idx], f1 = f[N + idx], f2 = f[2 * N + idx], f3 = f[3 * N + idx], f4 = f[4 * N + idx],
        f5 = f[5 * N + idx], f6 = f[6 * N + idx], f7 = f[7 * N + idx], f8 = f[8 * N + idx];
      let r = f0 + f1 + f2 + f3 + f4 + f5 + f6 + f7 + f8;
      if (r < 0.3) r = 0.3;
      const ir = 1 / r;
      let u = (f1 - f3 + f5 - f6 - f7 + f8) * ir;
      let v = (f2 - f4 + f5 + f6 - f7 - f8) * ir;
      let uu = u * u, vv = v * v;
      // moments d'ordre 2 hors équilibre (exacts pour D2Q9)
      const pxx = f1 + f3 + f5 + f6 + f7 + f8 - r * (0.3333333333333333 + uu);
      const pyy = f2 + f4 + f5 + f6 + f7 + f8 - r * (0.3333333333333333 + vv);
      const pxy = f5 - f6 + f7 - f8 - r * u * v;
      // garde-fou : au-delà de ~0,7·uMax le schéma perd sa précision -> viscosité locale croissante,
      // et la vitesse est plafonnée à uMax
      let extra = 0;
      const sq = uu + vv;
      if (sq > UM2 * 0.49) {
        const rr = Math.sqrt(sq) / UM;
        if (rr > 1) { const k = 1 / rr; u *= k; v *= k; uu = u * u; vv = v * v; nClamp++; extra = 0.12; }
        else { const z = (rr - 0.7) / 0.3; extra = 0.12 * z * z; }
      }
      rho[idx] = r; ux[idx] = u; uy[idx] = v;
      // viscosité de sous-maille (Smagorinsky)
      const Q = Math.sqrt(pxx * pxx + pyy * pyy + 2 * pxy * pxy);
      let tau = 0.5 * (tau0 + Math.sqrt(tau0 * tau0 + csT * dmp[idx] * Q * ir)) + extra;
      if (tau < wtau[idx]) tau = wtau[idx];
      const op = 1 / tau, om = op < OMO ? op : OMO;
      const usq = 1.5 * (uu + vv);
      const ra = r * 0.1111111111111111, rb = r * 0.027777777777777776;
      // repos
      f0 -= op * (f0 - r * 0.4444444444444444 * (1 - usq));
      // paires (1,3) (2,4) (5,7) (6,8)
      let cu, e, o, fp, fm, ep, em;
      cu = 3 * u; e = ra * (1 + 0.5 * cu * cu - usq); o = ra * cu;
      fp = 0.5 * (f1 + f3) - e; fm = 0.5 * (f1 - f3) - o;
      f1 -= op * fp + om * fm; f3 -= op * fp - om * fm;
      cu = 3 * v; e = ra * (1 + 0.5 * cu * cu - usq); o = ra * cu;
      fp = 0.5 * (f2 + f4) - e; fm = 0.5 * (f2 - f4) - o;
      f2 -= op * fp + om * fm; f4 -= op * fp - om * fm;
      cu = 3 * (u + v); e = rb * (1 + 0.5 * cu * cu - usq); o = rb * cu;
      fp = 0.5 * (f5 + f7) - e; fm = 0.5 * (f5 - f7) - o;
      f5 -= op * fp + om * fm; f7 -= op * fp - om * fm;
      cu = 3 * (v - u); e = rb * (1 + 0.5 * cu * cu - usq); o = rb * cu;
      fp = 0.5 * (f6 + f8) - e; fm = 0.5 * (f6 - f8) - o;
      f6 -= op * fp + om * fm; f8 -= op * fp - om * fm;
      const sp = sponge[idx];
      if (sp > 0) {
        f0 += sp * (fInf0 - f0); f1 += sp * (fInf1 - f1); f2 += sp * (fInf2 - f2);
        f3 += sp * (fInf3 - f3); f4 += sp * (fInf4 - f4); f5 += sp * (fInf5 - f5);
        f6 += sp * (fInf6 - f6); f7 += sp * (fInf7 - f7); f8 += sp * (fInf8 - f8);
      }
      f[idx] = f0; f[N + idx] = f1; f[2 * N + idx] = f2; f[3 * N + idx] = f3; f[4 * N + idx] = f4;
      f[5 * N + idx] = f5; f[6 * N + idx] = f6; f[7 * N + idx] = f7; f[8 * N + idx] = f8;
    }
    S.nClamp = nClamp;

    // 2) propagation (pull) — intérieur du domaine
    const N2 = 2 * N, N3 = 3 * N, N4 = 4 * N, N5 = 5 * N, N6 = 6 * N, N7 = 7 * N, N8 = 8 * N;
    for (let j = 1; j < NY - 1; j++) {
      let idx = j * NX + 1;
      for (let i = 1; i < NX - 1; i++, idx++) {
        if (solid[idx]) continue;
        g[idx] = f[idx];
        let s = idx - 1; if (!solid[s]) g[N + idx] = f[N + s];
        s = idx - NX; if (!solid[s]) g[N2 + idx] = f[N2 + s];
        s = idx + 1; if (!solid[s]) g[N3 + idx] = f[N3 + s];
        s = idx + NX; if (!solid[s]) g[N4 + idx] = f[N4 + s];
        s = idx - NX - 1; if (!solid[s]) g[N5 + idx] = f[N5 + s];
        s = idx - NX + 1; if (!solid[s]) g[N6 + idx] = f[N6 + s];
        s = idx + NX + 1; if (!solid[s]) g[N7 + idx] = f[N7 + s];
        s = idx + NX - 1; if (!solid[s]) g[N8 + idx] = f[N8 + s];
      }
    }

    // 3) parois courbes (Bouzidi) + efforts (échange de quantité de mouvement) par corps
    let F0x = 0, F0y = 0, M0z = 0, F1x = 0, F1y = 0, M1z = 0;
    const p0x = S.pivots[0][0], p0y = S.pivots[0][1], p1x = S.pivots[1][0], p1y = S.pivots[1][1];
    const uw = S.wallU, wgt = D2Q9.w;
    for (let k = 0; k < nLinks; k++) {
      const x = linkX[k], d = linkD[k], q = linkQ[k], ow = linkO[k];
      const od = D2Q9.opp[d];
      const fi = f[d * N + x];
      let val;
      if (q < 0.5) {
        const xb = linkB[k];
        const fb = xb >= 0 ? f[d * N + xb] : fi;
        val = 2 * q * fi + (1 - 2 * q) * fb;
      } else {
        val = fi / (2 * q) + ((2 * q - 1) / (2 * q)) * f[od * N + x];
      }
      if (ow === 2) val -= 6 * wgt[d] * cx[d] * uw;      // sol mobile (tapis roulant)
      g[od * N + x] = val;
      if (ow > 1) continue;
      const m = fi + val;
      const xi = x % NX, yj = (x / NX) | 0;
      const rx = xi + 0.5 * q * cx[d] - (ow ? p1x : p0x), ry = yj + 0.5 * q * cy[d] - (ow ? p1y : p0y);
      const mz = rx * cy[d] * m - ry * cx[d] * m;
      if (ow) { F1x += cx[d] * m; F1y += cy[d] * m; M1z += mz; } else { F0x += cx[d] * m; F0y += cy[d] * m; M0z += mz; }
    }
    S.Fx = F0x; S.Fy = F0y; S.MZ = M0z; S.F2x = F1x; S.F2y = F1y; S.M2z = M1z;

    // 4) conditions aux limites : entrée (équilibre), sortie (gradient nul), haut/bas (champ lointain)
    const tu = S.turb;
    for (let j = 0; j < NY; j++) {
      const idx = j * NX;
      const u = U0 * (1 + tu * nU[j]), v = V0 + U0 * tu * nV[j];
      const usq = 1.5 * (u * u + v * v);
      for (let i = 0; i < 9; i++) {
        const cu = 3 * (cx[i] * u + cy[i] * v);
        g[i * N + idx] = w[i] * (1 + cu + 0.5 * cu * cu - usq);
      }
      const o = idx + NX - 1;
      for (let i = 0; i < 9; i++) g[i * N + o] = g[i * N + o - 1];
    }
    for (let i = 0; i < NX; i++) {
      const a = i, b = i + (NY - 1) * NX;
      for (let d = 0; d < 9; d++) { g[d * N + a] = feqInf[d]; g[d * N + b] = feqInf[d]; }
    }

    const t = F_; F_ = G_; G_ = t;
    S.steps++;
  }

  // ---- variante WebAssembly SIMD -----------------------------------
  function stepWasm() {
    if (S.turb > 0) updateNoise();
    const par = parW, U0 = S.Ux, V0 = S.Uy;
    par[0] = S.tau0; par[1] = 18 * Math.SQRT2 * S.cs2; par[2] = S.omOdd; par[3] = S.uMax;
    par[4] = U0; par[5] = V0; par[6] = S.turb;
    par[7] = S.pivots[0][0]; par[8] = S.pivots[0][1]; par[9] = S.wallU; par[10] = S.pivots[1][0]; par[11] = S.pivots[1][1];
    const usq = 1.5 * (U0 * U0 + V0 * V0), w = D2Q9.w, cx = D2Q9.cx, cy = D2Q9.cy;
    for (let i = 0; i < 9; i++) { const cu = 3 * (cx[i] * U0 + cy[i] * V0); par[16 + i] = w[i] * (1 + cu + 0.5 * cu * cu - usq); }
    WA.step();
    S.Fx = resW[0]; S.Fy = resW[1]; S.MZ = resW[2]; S.nClamp = resW[3]; S.F2x = resW[4]; S.F2y = resW[5]; S.M2z = resW[6];
    S.steps++;
  }
  let parW = null, resW = null;
  if (WA) { parW = new Float32Array(WA.memory.buffer, WA.p_par(), 32); resW = new Float64Array(WA.memory.buffer, WA.p_res(), 16); }
  // Paroi mobile : le noyau traite l'aile comme immobile ; on ajoute ensuite le terme de Bouzidi
  // -6 w_d (c_d . u_paroi) sur chaque lien de l'aile avant, et sa contribution aux efforts.
  let curView = null, curPtr = -1;
  function curF() {
    if (!WA) return F_;
    const p = WA.p_cur();
    if (p !== curPtr || !curView || curView.buffer !== WA.memory.buffer) { curView = new Float32Array(WA.memory.buffer, p, 9 * N); curPtr = p; }
    return curView;
  }
  function motionCorrect() {
    const m = S.motion; if (!m) return;
    const f = curF(), cx = D2Q9.cx, cy = D2Q9.cy, wg = D2Q9.w, op = D2Q9.opp;
    const p0x = S.pivots[0][0], p0y = S.pivots[0][1];
    let dFx = 0, dFy = 0, dM = 0;
    for (let k = 0; k < nLinks; k++) {
      if (linkO[k] !== 0) continue;
      const x = linkX[k], d = linkD[k], q = linkQ[k];
      const xi = x % NX, yj = (x / NX) | 0;
      const wx = xi + q * cx[d], wy = yj + q * cy[d];
      const uwx = m.om * (wy - m.py), uwy = -m.om * (wx - m.px) + m.vy;
      // terme de Bouzidi pour une paroi mobile : -6 w (c.u) si q < 1/2, divisé par 2q au-delà (Lallemand et Luo, 2003)
      const dv = (-6 * wg[d] * (cx[d] * uwx + cy[d] * uwy)) * (q < 0.5 ? 1 : 1 / (2 * q));
      f[op[d] * N + x] += dv;
      dFx += cx[d] * dv; dFy += cy[d] * dv;
      const rx = xi + 0.5 * q * cx[d] - p0x, ry = yj + 0.5 * q * cy[d] - p0y;
      dM += rx * cy[d] * dv - ry * cx[d] * dv;
    }
    S.Fx += dFx; S.Fy += dFy; S.MZ += dM;
  }
  const baseStep = WA ? stepWasm : stepJS;
  S.step = function () { baseStep(); if (S.motion) motionCorrect(); };

  // détection de divergence (NaN, densité aberrante)
  S.check = function () {
    if (WA) return WA.check() !== 0;
    let lo = 1e9, hi = -1e9;
    for (let k = 0; k < N; k++) {
      if (solid[k]) continue;
      const r = rho[k];
      if (!(r === r) || r > 1e6 || r < -1e6) return true;
      if (r < lo) lo = r; if (r > hi) hi = r;
    }
    return lo < 0.35 || hi > 2.2;
  };

  // accès aux distributions (tests / sondes)
  S.getF = () => (WA ? new Float32Array(WA.memory.buffer, WA.p_cur(), 9 * N) : F_);
  return S;
}

/* ------------------------------------------------------------------
   Profil : NACA 4 chiffres généralisé (ou ellipse), volet, rotation.
   Renvoie un polygone en coordonnées de grille.
------------------------------------------------------------------ */
function buildAirfoil(P, NX, NY, pivotX, pivotY) {
  const Lc = P.size;
  const n = 140;
  const m = P.m / 100, p = Math.max(0.05, P.p / 100), t = P.t / 100;
  const le = P.le;
  const blunt = P.sharp ? (P.teMin === undefined ? 1.4 : P.teMin) / Lc : 0.02;

  const cm = camberLine(P), camber = cm.yc, dcamber = cm.dyc;
  const shape = (x) => 0.2969 * (le * Math.sqrt(x) - (le - 1) * x) - 0.1260 * x - 0.3516 * x * x + 0.2843 * x * x * x - 0.1036 * x * x * x * x;
  let smax = 1e-9;
  for (let k = 1; k < 400; k++) smax = Math.max(smax, shape(k / 400));
  const thick = (x) => {
    if (P.type === 'ellipse') return t * Math.sqrt(Math.max(0, x * (1 - x)));
    return 0.5 * t * shape(x) / smax + 0.5 * blunt * x * x * x * x;
  };

  const xh = 1 - P.flapLen / 100;
  const dfl = -P.flapAng * Math.PI / 180;
  const wsm = Math.min(0.08, 1 - xh);
  const ss = (a) => (a <= 0 ? 0 : a >= 1 ? 1 : a * a * (3 - 2 * a));
  const hy = camber(xh);
  const deflect = (x, y) => {
    if (P.flapAng === 0 || P.flapLen <= 0 || x <= xh) return [x, y];
    const ph = dfl * ss((x - xh) / Math.max(wsm, 1e-6));
    const c = Math.cos(ph), s = Math.sin(ph);
    const dx = x - xh, dy = y - hy;
    return [xh + c * dx - s * dy, hy + s * dx + c * dy];
  };

  let pts;
  if (P.type === 'custom' && P.customPts && P.customPts.length > 5) {
    pts = P.customPts;
  } else {
    const up = [], lo = [];
    for (let k = 0; k <= n; k++) {
      const x = 0.5 * (1 - Math.cos((Math.PI * k) / n));
      const yc = camber(x), th = Math.atan(dcamber(x)), yt = thick(x);
      const s = Math.sin(th), c = Math.cos(th);
      up.push(deflect(x - yt * s, yc + yt * c));
      lo.push(deflect(x + yt * s, yc - yt * c));
    }
    pts = up.concat(lo.slice(0, n).reverse().slice(0, n - 1));
  }
  const a = (P.alpha * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
  const out = new Float64Array(pts.length * 2);
  for (let k = 0; k < pts.length; k++) {
    const xc = (pts[k][0] - 0.25) * Lc, yc = pts[k][1] * Lc;
    out[2 * k] = pivotX + xc * ca + yc * sa;
    out[2 * k + 1] = pivotY - xc * sa + yc * ca;
  }
  return out;
}

/* Ligne moyenne : NACA 4 chiffres (m, p) ou 5 chiffres (Cl de conception, position, réflexe) */
const NACA5 = {
  std: { m: [0.0580, 0.1260, 0.2025, 0.2900, 0.3910], k1: [361.4, 51.64, 15.957, 6.643, 3.230] },
  refl: { m: [0, 0.1300, 0.2170, 0.3180, 0.4410], k1: [0, 51.990, 15.793, 6.520, 3.191], k21: [0, 0.000764, 0.00677, 0.0303, 0.1355] },
};
function camberLine(P) {
  const zero = { yc: () => 0, dyc: () => 0 };
  if (P.type === 'ellipse') return zero;
  if (P.type === 'naca5') {
    const refl = !!P.r5;
    const ip = Math.max(refl ? 1 : 0, Math.min(4, Math.round((P.p5 || 15) / 5) - 1));
    const sc = (P.l5 === undefined ? 0.3 : P.l5) / 0.3, sg = P.l5neg ? -1 : 1;
    if (!(sc > 0)) return zero;
    if (!refl) {
      const m = NACA5.std.m[ip], k1 = NACA5.std.k1[ip] * sc * sg;
      return {
        yc: (x) => (x < m ? (k1 / 6) * (x * x * x - 3 * m * x * x + m * m * (3 - m) * x) : ((k1 * m * m * m) / 6) * (1 - x)),
        dyc: (x) => (x < m ? (k1 / 6) * (3 * x * x - 6 * m * x + m * m * (3 - m)) : -(k1 * m * m * m) / 6),
      };
    }
    const m = NACA5.refl.m[ip], k1 = NACA5.refl.k1[ip] * sc * sg, r = NACA5.refl.k21[ip], om3 = Math.pow(1 - m, 3), m3 = m * m * m;
    return {
      yc: (x) => (x < m ? (k1 / 6) * (Math.pow(x - m, 3) - r * om3 * x - m3 * x + m3) : (k1 / 6) * (r * Math.pow(x - m, 3) - r * om3 * x - m3 * x + m3)),
      dyc: (x) => (x < m ? (k1 / 6) * (3 * (x - m) * (x - m) - r * om3 - m3) : (k1 / 6) * (3 * r * (x - m) * (x - m) - r * om3 - m3)),
    };
  }
  const m = P.m / 100, p = Math.max(0.05, P.p / 100);
  if (m === 0) return zero;
  return {
    yc: (x) => (x < p ? (m / (p * p)) * (2 * p * x - x * x) : (m / ((1 - p) * (1 - p))) * ((1 - 2 * p) + 2 * p * x - x * x)),
    dyc: (x) => (x < p ? ((2 * m) / (p * p)) * (p - x) : ((2 * m) / ((1 - p) * (1 - p))) * (p - x)),
  };
}

/* Angle de portance nulle (théorie du profil mince), pour la courbe de référence */
function alphaL0(P) {
  if (P.type === 'ellipse' || P.type === 'custom') return 0;
  const dyc = camberLine(P).dyc;
  let s = 0; const K = 400;
  for (let k = 0; k < K; k++) {
    const th = (Math.PI * (k + 0.5)) / K;
    const x = 0.5 * (1 - Math.cos(th));
    s += dyc(x) * (Math.cos(th) - 1);
  }
  return -(1 / Math.PI) * s * (Math.PI / K);
}

/* Atmosphère standard (ISA) + écart de température */
function atmosphere(h, dT) {
  const g0 = 9.80665, R = 287.053;
  let T, p;
  if (h <= 11000) { T = 288.15 - 0.0065 * h; p = 101325 * Math.pow(T / 288.15, g0 / (0.0065 * R)); }
  else {
    const T11 = 216.65, p11 = 101325 * Math.pow(T11 / 288.15, g0 / (0.0065 * R));
    T = T11; p = p11 * Math.exp((-g0 * (h - 11000)) / (R * T11));
  }
  T += dT;
  const rho = p / (R * T);
  const mu = (1.458e-6 * Math.pow(T, 1.5)) / (T + 110.4);
  const a = Math.sqrt(1.4 * R * T);
  return { T, p, rho, mu, a };
}


