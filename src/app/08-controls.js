  /* ================================================================
     Interface : construction des réglages
  ================================================================ */
  const ctl = {};  // k -> { row, input, out }
  function decimals(s) { return s.dec !== undefined ? s.dec : (s.step && s.step < 1 ? 1 : 0); }
  function fmtVal(s, v) {
    if (s.fmt) return s.fmt(v);
    return fr(v, decimals(s)) + (s.unit || '');
  }
  function toSlider(s, v) { return s.log ? Math.round((Math.log(v / s.min) / Math.log(s.max / s.min)) * 1000) : v; }
  function fromSlider(s, x) { return s.log ? s.min * Math.pow(s.max / s.min, x / 1000) : x; }

  function buildGroup(host, list) {
    list.forEach((s) => {
      if (s.t === 'sect') {
        const h = document.createElement('div'); h.className = 'ctl-sect'; h.textContent = s.label; host.appendChild(h); return;
      }
      const row = document.createElement('div');
      row.className = 'ctl ' + (s.t === 'toggle' ? 'ctl-toggle' : s.t === 'seg' ? 'ctl-seg' : 'ctl-range');
      const id = 'c_' + s.k;
      if (s.t === 'toggle') {
        row.innerHTML = '<label for="' + id + '">' + s.label + '</label><span class="sw"><input type="checkbox" id="' + id + '"><i></i></span>';
        const inp = row.querySelector('input');
        inp.addEventListener('change', () => setParam(s.k, inp.checked));
        ctl[s.k] = { row, input: inp, spec: s };
      } else if (s.t === 'seg') {
        row.innerHTML = '<div class="lab">' + s.label + '</div><div class="seg" role="group" aria-label="' + s.label + '">' +
          s.opts.map((o) => '<button type="button" data-v="' + o[0] + '">' + o[1] + '</button>').join('') + '</div>';
        row.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => setParam(s.k, b.dataset.v)));
        ctl[s.k] = { row, spec: s };
      } else {
        const lo = s.log ? 0 : s.min, hi = s.log ? 1000 : s.max, st = s.log ? 1 : s.step;
        row.innerHTML = '<label for="' + id + '"><span>' + s.label + '</span><output id="o_' + s.k + '"></output></label>' +
          '<input type="range" id="' + id + '" min="' + lo + '" max="' + hi + '" step="' + st + '">';
        const inp = row.querySelector('input'), out = row.querySelector('output');
        inp.addEventListener('input', () => {
          let v = fromSlider(s, parseFloat(inp.value));
          if (!s.log) v = parseFloat(v);
          setParam(s.k, v);
        });
        ctl[s.k] = { row, input: inp, out, spec: s };
      }
      host.appendChild(row);
    });
  }

  function paintSlider(c) {
    const s = c.spec;
    const v = P[s.k];
    const lo = s.log ? 0 : s.min, hi = s.log ? 1000 : s.max;
    c.input.value = toSlider(s, v);
    const pct = ((toSlider(s, v) - lo) / (hi - lo)) * 100;
    c.input.style.setProperty('--p', clamp(pct, 0, 100) + '%');
    c.out.textContent = fmtVal(s, v);
  }

  function syncUI() {
    for (const k in ctl) {
      const c = ctl[k], s = c.spec;
      if (s.t === 'toggle') c.input.checked = !!P[k];
      else if (s.t === 'seg') c.row.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === P[k])));
      else paintSlider(c);
      let vis = true;
      if (s.show) vis = Array.isArray(s.show) ? s.show.includes(P.type) : P.type === s.show;
      if (s.show2) vis = vis && s.show2();
      c.row.hidden = !vis;
      if (s.enabled) { c.row.classList.toggle('off', !s.enabled()); c.input.disabled = !s.enabled(); }
    }
    // l'épaisseur maximale dépend de la famille de profil
    const tc = ctl.t;
    const tmax = P.type === 'ellipse' ? 100 : 40;
    if (tc.spec.max !== tmax) { tc.spec.max = tmax; tc.input.max = tmax; }
    if (P.t > tmax) P.t = tmax;
    paintSlider(tc);
    // finesse GPU : les valeurs au-delà du plafond de mailles sont grisées, le bouton actif montre la finesse effective
    if (ctl.gk) {
      const mk = maxGpuK(), kEff = String(gpuK());
      ctl.gk.row.querySelectorAll('button').forEach((b) => {
        const off = +b.dataset.v > mk;
        b.disabled = off; b.title = off ? 'Indisponible à cette résolution : plafond de 1,7 million de mailles fines' : '';
        b.setAttribute('aria-pressed', String(P.gk === 'auto' ? b.dataset.v === 'auto' : b.dataset.v === kEff));
      });
      // note visible : finesse demandée plafonnée, ou finesse retenue par le mode automatique
      let nt = ctl.gk.note;
      if (!nt) { nt = ctl.gk.note = document.createElement('p'); nt.className = 'note'; ctl.gk.row.appendChild(nt); }
      const asked = parseInt(P.gk, 10), cur = lbm && lbm.gpu ? lbm.K : kEff;
      if (P.gk === 'auto') nt.textContent = 'Retenue : ×' + cur + (gpuPend ? ', ×' + gpuPend.K + ' en préparation' : autoTune.done ? '' : ', mesure de la vitesse en cours') + '.';
      else if (asked > mk) nt.textContent = '×' + asked + ' demandé, limité à ×' + mk + ' à cette résolution (1,7 million de mailles fines au plus). Il reviendra à une résolution plus faible.';
      else nt.textContent = '';
      nt.hidden = !nt.textContent;
    }
    syncQuick();
    const lockA = sweep.active && sweep.mode === 'alpha', lockH = sweep.active && sweep.mode === 'h';
    ctl.alpha.input.disabled = lockA; ctl.alpha.row.classList.toggle('off', lockA);
    ['gnd', 'gh'].forEach((k) => { ctl[k].input.disabled = lockH; ctl[k].row.classList.toggle('off', lockH); });
  }

  function setParam(k, v, quiet) {
    const s = specByKey[k];
    if (s && s.step && !s.log) v = Math.round(v / s.step) * s.step;
    if (P[k] === v && !quiet) { /* rien */ }
    P[k] = v;
    if (s && (s.geom || s.motion)) geomDirty = true;
    if (k === 'osc') { lHead = 0; lCount = 0; if (v !== 'off' && sweep.active) stopSweep(true); setTimeout(setSweepUI, 0); }
    if (k === 'sCol' && v === 'tag' && hu && sm && !lbm.gpu) for (let i = 0; i < N; i++) hu[i] = sm[i] * 0.5;
    if (k === 'fmean') { meanN = 0; if (lbm.gpu) lbm.resetMean(); }
    if (s && s.air) airDirty = true;
    if (k === 'size') airDirty = true;
    if ((s && (s.geom || s.air)) || k === 'size' || k === 'cs2') { if (boost || reFac < 1) { resetStability(); airDirty = true; } }
    if (k === 'res') { setResolution(v, true); syncUI(); return; }
    if (k === 'engine' || k === 'gk') {
      if (k === 'engine' && v === 'gpu' && !gpuInfo.ok) { P.engine = 'cpu'; syncUI(); return; }
      if (k === 'gk') { resetAutoTune(); if (v === 'auto') autoK = lbm && lbm.gpu ? lbm.K : 2; }
      // même grille, autre finesse : la carte graphique actuelle continue jusqu'à ce que la nouvelle soit prête
      if (k === 'gk' && lbm.gpu && P.engine === 'gpu') { if (gpuK() !== lbm.K) startGPU(); else if (gpuPend) { disposeGPU(gpuPend); gpuPend = null; gpuMark('ok'); updateBadge(); } syncUI(); updateSimNote(); return; }
      setResolution(P.res, true); syncUI(); return;
    }
    if (k === 'look') {
      const was = P.parts;
      P.smoke = v === 'smoke' || v === 'all'; P.parts = v === 'parts' || v === 'all'; P.streams = v === 'lines' || v === 'all';
      P.look = v; if (P.parts && !was) resetParticles();
      slPaths = null; syncUI(); return;
    }
    if (k === 'smoke' || k === 'parts' || k === 'streams') { if (k === 'parts' && v) resetParticles(); slPaths = null; P.look = deriveLook(); syncUI(); return; }
    if (k === 'slN' || k === 'slMode') slPaths = null;
    if (s && (s.t === 'toggle' || s.t === 'seg')) { syncUI(); if (k === 'type' || k === 'gnd' || k === 'w2on' || k === 'w2same') updateRefNote(); }
    else if (k === 'reAuto') { syncUI(); updateRefNote(); }
    else if (ctl[k]) {
      const c = ctl[k];
      if (s.t === 'toggle') c.input.checked = !!v;
      else if (s.t === 'seg') c.row.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === v)));
      else paintSlider(c);
    }
    if (k === 'emit' || k === 'span' || k === 'size') updateEmitters();
  }

  function applyPreset(pr) {
    if (sweep.active) stopSweep(true);
    resetStability();
    valCase = null;
    const w = Object.assign({}, WING_DEF, pr.v);
    Object.keys(w).forEach((k) => (P[k] = w[k]));
    const a = Object.assign({ reAuto: true, cs2: DEF.cs2 }, pr.air || {});
    Object.keys(a).forEach((k) => (P[k] = a[k]));
    Object.assign(P, SETUP_DEF, pr.ex || {});
    geomDirty = true; airDirty = true;
    lHead = 0; lCount = 0;
    syncUI(); updateEmitters(); updateRefNote();
    polar = []; polarSig = ''; setSweepUI();
    if (pr.ref) { physics(); rebuildGeometry(); resetFlow(); valCase = { pr, sig: valSig() }; }
    document.querySelectorAll('.chips button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.name === pr.name)));
  }

  function resetFlow() {
    // aile en mouvement : on la remet d'abord à sa position de départ, puis l'écoulement repart de l'équilibre
    if (oscOn() && poly) { lbm.steps = 0; motionReset(); stepMotion(true); }
    else if (!oscOn()) { mot.A = mot.H = 0; if (lbm.motion) { lbm.motion = null; geomDirty = true; } }
    lbm.initFlow(ULAT, 0);
    clearSmoke(); resetHistory(); noParticleTrail();
    uxm.fill(ULAT); uym.fill(0); rhom.fill(1); meanN = 0;
    if (lbm.gpu) lbm.resetMean();
    if (sweep.active) { sweep.phase = 'settle'; sweep.t0 = 0; }
  }
  function deriveLook() {
    const a = P.smoke, b = P.parts, c = P.streams;
    if (a && !b && !c) return 'smoke';
    if (!a && b && !c) return 'parts';
    if (!a && !b && c) return 'lines';
    if (a && b && c) return 'all';
    if (!a && !b && !c) return 'none';
    return '';
  }

