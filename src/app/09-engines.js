  /* ---------------- moteurs, résolution, transfert d'état ----------- */
  const glHost = () => $('#glv');
  function newGLCanvas() {
    const nu = document.createElement('canvas');
    nu.setAttribute('aria-hidden', 'true'); nu.className = 'glv';
    return nu;                                   // hors du document tant que le moteur n'a pas pris le relais
  }
  function mountGLCanvas(cv) {
    const old = glHost();
    if (old === cv) return;
    cv.id = 'glv';
    if (old) old.replaceWith(cv);
  }
  // finesse effective de la grille GPU : plafonnée à 1,7 M mailles fines ; « auto » choisit selon la vitesse mesurée
  function maxGpuK(key) { const r = RES[key || P.res] || RES.std; return Math.max(1, Math.min(4, Math.floor(Math.sqrt(1.7e6 / (r[0] * r[1]))))); }
  let autoK = 2;
  function gpuK() {
    const mk = maxGpuK();
    if (P.gk === 'auto') return clamp(autoK, 1, mk);
    return Math.max(1, Math.min(parseInt(P.gk, 10) || 2, mk));
  }
  /* Démarrage de la carte graphique sans bloquer la page :
     - le calcul démarre sur le processeur (ou continue sur la carte graphique actuelle) ;
     - le nouveau moteur GPU est créé à côté et ses shaders compilent en tâche de fond ;
     - quand il est prêt, il prend le relais en reprenant l'écoulement en cours (transfert d'état) ;
     - un témoin dans le stockage local repère un lancement qui a planté : la fois suivante, le mode
       automatique reste sur le processeur (on peut réessayer dans l'onglet Calcul). */
  const GPU_KEY = 'soufflerie2d.gpu';
  function gpuMark(v) { try { if (v) localStorage.setItem(GPU_KEY, v); else localStorage.removeItem(GPU_KEY); } catch (e) { } }
  function gpuMarkGet() { try { return localStorage.getItem(GPU_KEY) || ''; } catch (e) { return ''; } }
  let gpuPend = null, gpuPendT = 0, gpuTrialT = 0;
  window.addEventListener('pagehide', () => { if (gpuPend || gpuTrialT) gpuMark(''); });   // fermeture normale : pas un plantage
  function disposeGPU(g) { if (!g) return; g.disposed = true; try { g.dispose(); } catch (e) { } }
  function startGPU() {
    if (gpuPend) { disposeGPU(gpuPend); gpuPend = null; }
    try {
      const cv = newGLCanvas();
      cv.width = Math.max(2, W); cv.height = Math.max(2, H);
      const g = createGPULBM(NX, NY, gpuK(), cv);
      g.canvasEl = cv;
      g.setLuts(LUT_DIV, LUT_SPEED, LUT_SCHL);
      cv.addEventListener('webglcontextlost', (ev) => {
        ev.preventDefault();
        if (g.disposed) return;
        if (lbm === g) gpuLost(); else if (gpuPend === g) gpuFail('contexte graphique perdu pendant la préparation');
      });
      gpuPend = g; gpuPendT = performance.now();
      gpuMark('essai:' + Date.now());
    } catch (e) { gpuFail(e.message); }
    updateBadge(); updateSimNote();
  }
  function gpuFail(why) {
    console.warn('GPU indisponible : ' + why);
    const pendK = gpuPend ? gpuPend.K : 0;
    disposeGPU(gpuPend); gpuPend = null;
    if (lbm && lbm.gpu && !lbm.disposed) {
      // la carte graphique actuelle fonctionne : seule la nouvelle finesse est abandonnée
      if (P.gk === 'auto') { autoK = lbm.K; autoTune.done = true; } else P.gk = String(lbm.K);
      gpuMark('ok');
      showNotice('La finesse ×' + pendK + ' n\'a pas pu être préparée (' + why + ') : la grille reste à ×' + lbm.K + '.', 8000);
      updateBadge(); syncUI(); updateSimNote();
      return;
    }
    gpuTrialT = 0;
    gpuInfo = { ok: false, why }; P.engine = 'cpu';
    gpuMark('bloque');
    showNotice('La carte graphique n\'a pas pu être utilisée (' + why + ') : calcul sur le processeur.', 9000);
    updateBadge(); syncUI(); updateSimNote();
  }
  // appelé à chaque image : bascule sur la carte graphique dès que ses shaders sont prêts
  function pollGPU() {
    if (gpuTrialT && lbm.gpu && performance.now() - gpuTrialT > 4000) { gpuTrialT = 0; gpuMark('ok'); }
    if (!gpuPend || roFrame < 12) return;
    let ok = false;
    try { ok = gpuPend.poll(); } catch (e) { gpuFail(e.message); return; }
    if (ok) {
      gpuPend.ready = true;
      setResolution(P.res, true);
      syncUI(); gpuTrialT = performance.now();
      autoTune.t0 = performance.now(); autoTune.s0 = lbm.steps;
    } else if (performance.now() - gpuPendT > 30000) gpuFail('préparation des shaders trop longue');
  }
  function makeEngine() {
    const want = P.engine === 'gpu' && gpuInfo.ok, K = gpuK();
    if (gpuPend && (!want || gpuPend.NX !== NX || gpuPend.NY !== NY || gpuPend.K !== K)) { disposeGPU(gpuPend); gpuPend = null; }
    if (!want) { gpuTrialT = 0; if (gpuMarkGet().indexOf('essai') === 0) gpuMark(''); }
    if (want && gpuPend && gpuPend.ready) {
      if (lbm && lbm.gpu) disposeGPU(lbm);
      const g = gpuPend; gpuPend = null;
      mountGLCanvas(g.canvasEl);
      glHost().hidden = false;
      updateBadge();
      return g;
    }
    if (lbm && lbm.gpu) disposeGPU(lbm);
    if (want && !gpuPend) startGPU();
    if (glHost()) glHost().hidden = true;
    updateBadge();
    return createLBM(NX, NY, WA);
  }
  function gpuLost() {
    gpuInfo = { ok: false, why: 'contexte perdu' }; P.engine = 'cpu'; gpuTrialT = 0;
    gpuMark('bloque');
    showNotice('Le contexte graphique a été perdu : retour au calcul sur le processeur.', 8000);
    setResolution(P.res); syncUI();
  }
  // réglage automatique de la finesse GPU : la plus fine qui garde au moins ~400 pas par seconde
  const autoTune = { t0: 0, s0: 0, moves: 0, done: false };
  function autoTuneStep() {
    const now = performance.now();
    const gapped = now - (autoTune.last || now) > 250;
    autoTune.last = now;
    if (!(lbm.gpu && P.gk === 'auto' && !gpuPend && running && !sweep.active && !document.hidden) || autoTune.done) { autoTune.t0 = 0; return; }
    if (!autoTune.t0 || gapped) { autoTune.t0 = now; autoTune.s0 = lbm.steps; return; }
    if (now - autoTune.t0 < 3500) return;
    const sps = ((lbm.steps - autoTune.s0) / (now - autoTune.t0)) * 1000, K = lbm.K, mk = maxGpuK();
    autoTune.t0 = now; autoTune.s0 = lbm.steps;
    let nk = K;
    if (sps < 250 && K > 1) nk = K - 1;
    else if (sps > 1350 && K < mk && autoTune.moves === 0) nk = K + 1;
    if (nk === K || autoTune.moves >= 2) { autoTune.done = true; syncUI(); return; }
    autoTune.moves++; autoK = nk;
    startGPU();                                   // la grille actuelle continue jusqu'à ce que la nouvelle soit prête
  }
  function resetAutoTune() { autoTune.t0 = 0; autoTune.moves = 0; autoTune.done = false; }

  // état de l'écoulement, pour le reprendre sur un autre moteur ou une autre résolution
  function captureState() {
    if (!lbm) return null;
    try {
      if (lbm.gpu) {
        if (lbm.disposed || lbm.glContext.isContextLost()) return null;
        lbm.finishFrame(true);
        const s2 = lbm.readSmoke();
        return { NX, NY, rho: lbm.rho.slice(), ux: lbm.ux.slice(), uy: lbm.uy.slice(), sm: s2.sm, hu: s2.hu, steps: lbm.steps };
      }
      // étiquette de fumée tenue à jour seulement en mode « par hauteur » ; sinon, teinte neutre
      const h2 = hu && P.sCol === 'tag' ? hu.slice() : sm ? sm.map((v) => v * 0.5) : null;
      return { NX, NY, rho: lbm.rho.slice(), ux: lbm.ux.slice(), uy: lbm.uy.slice(), sm: sm ? sm.slice() : null, hu: h2, steps: lbm.steps };
    } catch (e) { return null; }
  }
  function stateOk(st) {
    if (!st) return false;
    let lo = 9, hi = -9;
    for (let k = 0; k < st.rho.length; k += 7) { const r = st.rho[k]; if (!(r === r)) return false; if (r < lo) lo = r; if (r > hi) hi = r; }
    return lo > 0.4 && hi < 2 && hi > 0.5;
  }
  // rééchantillonnage bilinéaire : la géométrie est proportionnelle à la grille, donc les coordonnées normalisées concordent
  function resample(a, nx0, ny0, nx1, ny1) {
    if (!a) return null;
    if (nx0 === nx1 && ny0 === ny1) return a;
    const out = new Float32Array(nx1 * ny1), fx = nx0 / nx1, fy = ny0 / ny1;
    for (let j = 0; j < ny1; j++) {
      const y = clamp((j + 0.5) * fy - 0.5, 0, ny0 - 1.001), j0 = y | 0, ty = y - j0;
      for (let i = 0; i < nx1; i++) {
        const x = clamp((i + 0.5) * fx - 0.5, 0, nx0 - 1.001), i0 = x | 0, tx = x - i0, k = i0 + j0 * nx0;
        out[i + j * nx1] = (a[k] * (1 - tx) + a[k + 1] * tx) * (1 - ty) + (a[k + nx0] * (1 - tx) + a[k + nx0 + 1] * tx) * ty;
      }
    }
    return out;
  }
  function applyState(st) {
    const R = (a) => resample(a, st.NX, st.NY, NX, NY);
    const s1 = { rho: R(st.rho), ux: R(st.ux), uy: R(st.uy), sm: R(st.sm), hu: R(st.hu), steps: st.steps };
    if (lbm.gpu) lbm.initFrom(s1);
    else {
      lbm.initFromMacro(s1.rho, s1.ux, s1.uy);
      lbm.steps = s1.steps;
      if (s1.sm) sm.set(s1.sm); else sm.fill(0);
      if (s1.hu) hu.set(s1.hu); else for (let k = 0; k < N; k++) hu[k] = sm[k] * 0.5;
    }
    uxm.set(s1.ux); uym.set(s1.uy); rhom.set(s1.rho); meanN = 1;
  }

  function setResolution(key, keep) {
    const r = RES[key] || RES.std;
    const st = keep ? captureState() : null;
    const nx0 = NX;
    P.res = RES[key] ? key : 'std';
    NX = r[0]; NY = r[1]; N = NX * NY;
    PIVX = Math.round(NX * 0.27); PIVY = NY / 2;
    lbm = makeEngine();
    allocBuffers(); allocRender();
    resizeView();
    geomDirty = true; airDirty = true; slPaths = null;
    gpuNF = 8;
    updateEmitters();
    physics();
    const okSt = stateOk(st);
    if (okSt) lbm.steps = st.steps;            // l'aile en mouvement est placée à la bonne phase
    rebuildGeometry();
    if (okSt) {
      applyState(st);
      accN = accFx = accFy = accMz = accFx2 = accFy2 = accMz2 = 0;
      if (NX !== nx0) resetParticles(); else noParticleTrail();
    } else {
      for (let k = 0; k < NST * 2; k++) { cpS[k] = 0; sepS[k] = 1; }
      resetFlow(); resetParticles();
      polar = []; polarSig = '';
      if (sweep.active) stopSweep(true);
    }
    if (NX !== nx0) resetAutoTune();
    updateSimNote(); updateBadge();
  }
  function updateBadge() {
    const b = document.getElementById('gpuBadge');
    if (!b) return;
    const show = !!gpuPend;
    b.hidden = !show;
    if (show) b.textContent = lbm && lbm.gpu ? 'Préparation de la grille ×' + gpuPend.K + '…' : 'Carte graphique en préparation, calcul sur le processeur en attendant';
  }
  function updateSimNote() {
    const el = document.getElementById('simNote');
    if (!el || !lbm) return;
    const grid = lbm.gpu ? 'Grille de calcul de ' + lbm.NXf + ' × ' + lbm.NYf + ' mailles (' + lbm.K + ' × la grille d\'affichage de ' + NX + ' × ' + NY + ')' : 'Grille de ' + NX + ' × ' + NY + ' mailles';
    const kern = lbm.gpu ? 'carte graphique (WebGL2, un seul passage par pas de temps' + (gpuInfo.soft ? ', rendu logiciel : lent' : '') + ')' : (lbm.wasm ? 'WebAssembly SIMD' : 'JavaScript') + (gpuPend ? ' en attendant la carte graphique, en préparation' : '');
    el.textContent = grid + ', schéma D2Q9 à deux temps de relaxation, parois courbes interpolées, efforts obtenus par échange de quantité de mouvement sur la paroi. Noyau de calcul : ' + kern + '. L\'écoulement est 2D : les forces sont données par mètre d\'envergure.';
  }


