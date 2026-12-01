  /* ---------------- vidéo de la veine ----------------------------- */
  let rec = null;
  function recSupported() { return typeof MediaRecorder !== 'undefined' && typeof HTMLCanvasElement !== 'undefined' && !!HTMLCanvasElement.prototype.captureStream; }
  function startRec() {
    if (!recSupported()) { showNotice('Ce navigateur ne sait pas filmer une page : utilisez Capture, ou l\'enregistreur d\'écran du système.', 6000); return; }
    const sc = Math.min(1, 1280 / W), cv = document.createElement('canvas');
    cv.width = Math.max(2, Math.round((W * sc) / 2) * 2); cv.height = Math.max(2, Math.round((H * sc) / 2) * 2);
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, cv.width, cv.height);
    let stream, mr;
    const types = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    const type = types.find((t) => { try { return MediaRecorder.isTypeSupported(t); } catch (e) { return false; } }) || '';
    try { stream = cv.captureStream(30); mr = new MediaRecorder(stream, type ? { mimeType: type, videoBitsPerSecond: 6e6 } : undefined); }
    catch (e) { showNotice('Enregistrement vidéo impossible ici.', 5000); return; }
    const chunks = [];
    mr.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    mr.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      const t = mr.mimeType || type || 'video/webm';
      if (!chunks.length) { showNotice('Vidéo vide : laissez tourner le calcul pendant l\'enregistrement.', 5000); return; }
      saveFile(fileStem() + (t.indexOf('mp4') >= 0 ? '.mp4' : '.webm'), new Blob(chunks, { type: t.split(';')[0] }));
    };
    try { mr.start(1000); } catch (e) { showNotice('Enregistrement vidéo impossible ici.', 5000); return; }
    rec = { cv, ctx, mr, t0: performance.now(), lab: -1 };
    if (!running) { running = true; syncTransport(); }
    recButton();
  }
  function stopRec() {
    if (!rec) return;
    const r = rec; rec = null;
    try { r.mr.stop(); } catch (e) { }
    recButton();
  }
  function recFrame() {
    const r = rec, c = r.ctx, w = r.cv.width, h = r.cv.height;
    c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
    if (lbm.gpu && glHost()) c.drawImage(glHost(), 0, 0, w, h);
    c.drawImage(view, 0, 0, w, h);
    const s = Math.floor((performance.now() - r.t0) / 1000);
    if (s >= 60) { stopRec(); return; }
    if (s !== r.lab) { r.lab = s; recButton(); }
  }
  function recButton() {
    const b = document.getElementById('btnRec'); if (!b) return;
    b.setAttribute('aria-pressed', String(!!rec));
    b.textContent = rec ? 'Arrêter ' + Math.floor(rec.lab / 60) + ':' + String(Math.max(0, rec.lab) % 60).padStart(2, '0') : 'Vidéo';
  }

  /* ---------------- diagnostic du matériel ------------------------- */
  let hwBenchRes = null;
  function hwRows() {
    const g = gpuInfo || {}, nav = navigator || {};
    const rows = [
      ['Carte graphique', g.name || (g.ok ? 'nom masqué par le navigateur' : 'indisponible')],
      ['WebGL2 et calcul flottant', g.ok ? (g.soft ? 'oui, rendu logiciel (lent)' : 'oui') : 'non' + (g.why ? ' (' + g.why + ')' : '')],
      ['Taille de texture maximale', g.maxTex ? big(g.maxTex) + ' px' : '—'],
      ['WebAssembly SIMD', WA ? 'oui' : 'non, calcul en JavaScript'],
      ['Cœurs du processeur', nav.hardwareConcurrency ? String(nav.hardwareConcurrency) : '—'],
      ['Mémoire annoncée', nav.deviceMemory ? nav.deviceMemory + ' Go' : '—'],
      ['Moteur utilisé', lbm ? (lbm.gpu ? 'carte graphique, grille ×' + lbm.K : lbm.wasm ? 'processeur, WebAssembly SIMD' : 'processeur, JavaScript') : '—'],
      ['Grille de calcul', lbm ? big(NX * (lbm.gpu ? lbm.K : 1)) + ' × ' + big(NY * (lbm.gpu ? lbm.K : 1)) + ' mailles' : '—'],
      ['Vitesse actuelle', running && stepsPerSec > 0 ? fr(mlups(stepsPerSec), 1) + ' millions de mailles par seconde' : 'en pause'],
    ];
    if (hwBenchRes) rows.push(['Mesure', hwBenchRes]);
    return rows;
  }
  function mlups(sps) { const K = lbm && lbm.gpu ? lbm.K : 1; return (sps * N * K * K * K) / 1e6; }   // un pas grossier = K pas fins sur K² fois plus de mailles
  function renderHW() {
    const el = document.getElementById('hwInfo'); if (!el || el.closest('[hidden]')) return;
    el.replaceChildren(...hwRows().flatMap(([a, b]) => { const dt = document.createElement('dt'), dd = document.createElement('dd'); dt.textContent = a; dd.textContent = b; return [dt, dd]; }));
  }
  function hwBench() {
    const st = $('#hwState');
    if (sweep.active || conv.active) { st.textContent = 'Attendez la fin du balayage ou de l\'étude en cours.'; return; }
    st.textContent = 'Mesure en cours pendant cinq secondes…';
    const wasRun = running; running = true; syncTransport();
    const s0 = lbm.steps, t0 = performance.now();
    setTimeout(() => {
      const sps = ((lbm.steps - s0) / (performance.now() - t0)) * 1000;
      hwBenchRes = fr(mlups(sps), 1) + ' Mmailles/s, ' + big(Math.round(sps)) + ' pas/s, ' + fr(sps * (Ph ? Ph.dt : 0), 3) + ' × le temps réel';
      st.textContent = 'Mesure faite. « Copier le diagnostic » donne un texte à joindre à un message.';
      if (!wasRun) { running = false; syncTransport(); }
      renderHW();
    }, 5000);
  }
  function hwText() { return 'Soufflerie 2D, diagnostic\n' + hwRows().map(([a, b]) => a + ' : ' + b).join('\n') + '\nNavigateur : ' + (navigator.userAgent || '') + '\nÉcran : ' + screen.width + ' × ' + screen.height + ', densité ' + (window.devicePixelRatio || 1); }

  function captureImage() {
    let src = view;
    if (lbm.gpu) {
      const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      renderGL();
      const c = cv.getContext('2d'); c.drawImage(glHost(), 0, 0); c.drawImage(view, 0, 0);
      src = cv;
    }
    try {
      src.toBlob((b) => { if (b) saveFile(fileStem() + '.png', b); }, 'image/png');
    } catch (e) { showNotice('Capture impossible ici : utilisez la capture d\'écran du navigateur.', 5000); }
  }

  async function loadWasm() {
    try {
      if (typeof WebAssembly !== 'object' || typeof WASM_B64 === 'undefined' || !WASM_B64) return null;
      if (typeof location !== 'undefined' && /[?&]js\b/.test(location.search || '')) return null;
      const bin = Uint8Array.from(atob(WASM_B64), (c) => c.charCodeAt(0));
      if (!WebAssembly.validate(bin)) return null;
      const { instance } = await WebAssembly.instantiate(bin, {});
      return instance.exports;
    } catch (e) { return null; }
  }
  function pickEngine(probe) {
    if (probe !== false) { try { gpuInfo = typeof gpuSupport === 'function' ? gpuSupport() : { ok: false }; } catch (e) { gpuInfo = { ok: false }; } }
    const q = (typeof location !== 'undefined' && location.search) || '';
    if (/[?&]cpu\b/.test(q)) P.engine = 'cpu';
    else if (/[?&]gpu\b/.test(q) && gpuInfo.ok) P.engine = 'gpu';
    else if (P.engine === 'auto') {
      // un essai précédent resté inachevé = la page a planté pendant la préparation de la carte graphique
      const mk = gpuMarkGet();
      if (probe !== false && mk.indexOf('essai') === 0) gpuMark('bloque');
      const blocked = /^(essai|bloque)/.test(mk);
      P.engine = gpuInfo.ok && !gpuInfo.soft && !blocked ? 'gpu' : 'cpu';
      if (blocked && gpuInfo.ok && probe !== false) gpuInfo.blockedMsg = true;
    }
    if (P.engine === 'gpu' && !gpuInfo.ok) P.engine = 'cpu';
  }
  window.__soufflerieReady = loadWasm().then((w) => {
    WA = w; pickEngine(); init();
    applyShareHash();
    window.addEventListener('hashchange', applyShareHash);
    if (gpuInfo.blockedMsg) showNotice('Au dernier lancement, la carte graphique a bloqué la page : calcul sur le processeur. Pour réessayer : onglet Calcul, Moteur de calcul.', 12000);
  });

  // pour le débogage et les tests
  window.__soufflerie = { PROF, get stations() { return stations; }, sepS, cpS, get sepInfo() { return sepInfo; }, P, get lbm() { return lbm; }, setParam, applyPreset, getPolar: () => polar, sweep, get Ph() { return Ph; }, get gpuInfo() { return gpuInfo; }, get gpuNF() { return gpuNF; }, get gpuPend() { return gpuPend; },
    // tests : avance de n pas sans attendre l'affichage, et relevé de l'historique des efforts
    advance(n) { const wasRun = running; running = false; let k = 0; if (geomDirty) rebuildGeometry(); if (airDirty || !Ph) physics(); while (k < n) { const m = runSteps(Math.min(n - k, 40), 1e9); if (!(m > 0)) break; k += m; } running = wasRun; return k; },
    hist() { const o = []; for (let k = 0; k < hCount; k++) { const i = (hHead - hCount + k + HN) % HN; o.push([hStep[i], hCl[i], hCd[i]]); } return o; },
    resetFlow: () => resetFlow(), get mot() { return mot; }, get rakeData() { return rakeData; }, get cdWake() { return cdWakeS; }, get valCase() { return valCase; }, recircLength: () => recircLength(), get polar() { return polar; }, get gpuMs() { return gpuMs; } };
