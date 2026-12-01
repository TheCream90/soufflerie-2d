  /* ================================================================
     Boucle principale
  ================================================================ */
  let lastT = performance.now(), fpsSteps = 0, roFrame = 0, macroFresh = true;
  function renderGL() { lbm.render({ mode: MODES[P.field] === undefined ? 0 : MODES[P.field], smoke: P.smoke, tag: P.sCol === 'tag', gain: P.gain, inv: csz() / ULAT, opa: P.sOpa * 1.5, mean: !!P.fmean }); }
  const PROF = { sim: 0, smoke: 0, part: 0, frames: 0, stations: 0, field: 0, blit: 0, over: 0, all: 0 };
  let simBudget = 9, simMs = 0, ivl = 22, prevNow = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    const tFrame = performance.now();
    simMs = 0;
    pollGPU();
    autoTuneStep();
    if (airDirty || !Ph) physics();
    if (!sweep.active && polar.length && polarSig && sigNow() !== polarSig) { polar = []; polarSig = ''; setSweepUI(); }
    if (refFree && !sweep.active && refFree.sig !== sigRef() && roFrame % 30 === 0) { updateRefNote(); }
    if (geomDirty) rebuildGeometry();
    let n = 0;
    if (running || stepOnce) {
      const cap = stepOnce ? 1 : sweep.active ? 60 : P.maxSteps;
      simMs = 0; const tA = performance.now();
      n = runSteps(cap, simBudget);
      stepOnce = false;
      const tB = performance.now();
      if (n > 0 && stabilityCheck()) n = 0;
      if (n > 0) {
        if (P.smoke) advectSmoke(n);
        const tC = performance.now();
        if (P.parts) stepParticles(n);
        updateMean(n);
        if (rake && roFrame % 3 === 0) computeRake();
        updateSweep(); updateConv();
        simMs = tB - tA; PROF.sim += tB - tA; PROF.smoke += tC - tB; PROF.part += performance.now() - tC; PROF.frames++;
      }
      fpsSteps += n;
    }
    const dt = now - lastT;
    if (dt > 400) { stepsPerSec = (fpsSteps / dt) * 1000; fpsSteps = 0; lastT = now; }
    const tD = performance.now();
    if (n > 0 && macroFresh) updateStations();
    const tE = performance.now();
    vctx.setTransform(1, 0, 0, 1, 0, 0);
    let tF;
    if (lbm.gpu) {
      renderGL();
      vctx.clearRect(0, 0, W, H);
      tF = performance.now();
    } else {
      renderField();
      tF = performance.now();
      vctx.imageSmoothingEnabled = true; vctx.imageSmoothingQuality = 'high';
      vctx.drawImage(fieldCv, 0, 0, W, H);
    }
    if (P.parts) drawParticles(n);
    const tG = performance.now();
    drawOverlays();
    if (rec) recFrame();
    // budget de calcul adaptatif : on vise ~45 images/s, le reste du temps va au solveur
    const gap = now - prevNow; prevNow = now;
    if (gap > 4 && gap < 120) { ivl += (gap - ivl) * 0.1; simBudget = clamp(simBudget + (22 - ivl) * 0.12, 3, 18); }
    PROF.stations += tE - tD; PROF.field += tF - tE; PROF.blit += tG - tF; PROF.over += performance.now() - tG; PROF.all++;
    if (++roFrame % 6 === 0) { updateReadouts(); updateCbar(); }
    if (roFrame % 60 === 0) renderHW();
    if (roFrame % 3 === 0) { drawTimeChart(); drawPolarChart(); drawCpChart(); if (roFrame % 6 === 0) drawRakeChart(); }
  }

