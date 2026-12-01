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

