  /* ---------------- import d'un profil (.dat) ---------------------- */
  const NUM_RE = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;
  function parseAirfoil(text) {
    const nums = [];
    text.split(/\r?\n/).forEach((l) => {
      const m = l.trim().replace(/[,;]/g, ' ').split(/\s+/);
      if (m.length >= 2 && NUM_RE.test(m[0]) && NUM_RE.test(m[1])) {
        const x = parseFloat(m[0]), y = parseFloat(m[1]);
        if (isFinite(x) && isFinite(y)) nums.push([x, y]);
      }
    });
    if (nums.length < 12) return null;
    let pts;
    if (nums[0][0] > 1.5 && nums[0][1] > 1.5) {          // format Lednicer : extrados puis intrados, du bord d'attaque au bord de fuite
      const nu = Math.round(nums[0][0]), nl = Math.round(nums[0][1]), body = nums.slice(1);
      if (body.length < nu + nl) return null;
      pts = body.slice(0, nu).concat(body.slice(nu, nu + nl).reverse());
    } else pts = nums;                                     // format Selig : bord de fuite, extrados, bord d'attaque, intrados
    let x0 = 1e9, x1 = -1e9;
    pts.forEach((p) => { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); });
    const c = x1 - x0;
    if (!(c > 0)) return null;
    pts = pts.map((p) => [(p[0] - x0) / c, p[1] / c]);
    const out = [pts[0]];
    for (let k = 1; k < pts.length; k++) { const q = out[out.length - 1]; if (Math.hypot(pts[k][0] - q[0], pts[k][1] - q[1]) > 1e-5) out.push(pts[k]); }
    let A = 0;
    for (let k = 0; k < out.length; k++) { const p = out[k], q = out[(k + 1) % out.length]; A += p[0] * q[1] - q[0] * p[1]; }
    if (A > 0) out.reverse();                              // sens horaire, y vers le haut
    const B = 40, lo = new Array(B).fill(1e9), hi = new Array(B).fill(-1e9);
    out.forEach((p) => { const b = Math.min(B - 1, Math.max(0, (p[0] * B) | 0)); lo[b] = Math.min(lo[b], p[1]); hi[b] = Math.max(hi[b], p[1]); });
    let tmax = 0;
    for (let b = 0; b < B; b++) if (hi[b] > lo[b]) tmax = Math.max(tmax, hi[b] - lo[b]);
    return { pts: out, t: tmax * 100 };
  }
  // profil de la bibliothèque (coordonnées UIUC intégrées à la page)
  function libProfile(k) {
    const a = (typeof AIRFOIL_LIB !== 'undefined' ? AIRFOIL_LIB : []).find((x) => x.k === k);
    if (!a) return null;
    const r = parseAirfoil(a.dat);
    return r ? Object.assign(r, { name: a.name, k }) : null;
  }
  function applyLib(k) {
    const r = libProfile(k);
    if (!r) return;
    if (sweep.active) stopSweep(true);
    resetStability(); valCase = null;
    P.customPts = r.pts; P.customT = r.t; P.customName = r.name; P.customLib = k;
    P.type = 'custom'; P.flapAng = 0;
    geomDirty = true; syncUI();
    polar = []; polarSig = '';
    document.querySelectorAll('.chips button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
    $('#importState').textContent = 'Profil ' + r.name + ', épaisseur ' + fr(r.t, 1) + ' %, ' + r.pts.length + ' points.';
  }
  function loadAirfoilFile(file) {
    const st = $('#importState');
    const rd = new FileReader();
    rd.onload = () => {
      const r = parseAirfoil(String(rd.result));
      if (!r) { st.textContent = 'Fichier illisible : deux colonnes x y attendues (formats Selig ou Lednicer).'; return; }
      if (sweep.active) stopSweep(true);
      P.customPts = r.pts; P.customT = r.t; P.customName = file.name.replace(/\.[^.]+$/, ''); P.customLib = '';
      P.type = 'custom'; P.flapAng = 0;
      geomDirty = true; syncUI();
      polar = []; polarSig = '';
      document.querySelectorAll('.chips button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
      st.textContent = 'Profil importé : ' + P.customName + ', épaisseur ' + fr(r.t, 1) + ' %, ' + r.pts.length + ' points.';
    };
    rd.onerror = () => { st.textContent = 'Lecture du fichier impossible.'; };
    rd.readAsText(file);
  }

  /* ---------------- panneau d'informations ------------------------- */
  function updateAirInfo() {
    if (!Ph) return;
    const a = Ph.atm;
    $('#airInfo').innerHTML =
      '<dt>Densité</dt><dd>' + fr(a.rho, 3) + ' kg/m³</dd>' +
      '<dt>Viscosité</dt><dd>' + fr(a.mu * 1e5, 3) + ' ×10⁻⁵ Pa·s</dd>' +
      '<dt>Température</dt><dd>' + fr(a.T - 273.15, 1) + ' °C</dd>' +
      '<dt>Pression</dt><dd>' + fr(a.p / 100, 0) + ' hPa</dd>' +
      '<dt>Son</dt><dd>' + fr(a.a, 0) + ' m/s</dd>' +
      '<dt>Pression dynamique</dt><dd>' + fr(Ph.q, 0) + ' Pa</dd>';
    const cap = $('#reNote');
    if (P.reAuto && Ph.capped)
      cap.textContent = 'Le Reynolds réel (' + big(Ph.ReReal) + ') dépasse ce que la grille peut résoudre. Le calcul est plafonné à ' + big(Ph.ReSim) + '. Les efforts en newtons utilisent quand même la vraie densité, la vraie vitesse et la vraie corde.';
    else if (P.reAuto) cap.textContent = 'Reynolds réel simulé sans approximation.';
    else cap.textContent = 'Reynolds imposé à ' + big(Ph.ReSim) + ' (réel : ' + big(Ph.ReReal) + '). Les efforts en newtons restent calculés avec les vraies grandeurs.';
  }

