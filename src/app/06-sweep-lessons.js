  /* ---------------- balayage de polaire ---------------------------- */
  function wingSig() {
    return [P.type, P.m, P.p, P.t, P.le, P.sharp, P.flapLen, P.flapAng, P.size, P.res, P.reAuto ? 'a' : P.reMan, P.type === 'custom' ? P.customName : '', Ph ? Math.round(Ph.ReSim) : 0, P.cs2, P.pg, Ph ? Math.round(Ph.Ma * 40) : 0,
      P.w2on ? [P.w2x, P.w2y, P.w2a, P.w2s, P.w2same, P.w2m, P.w2p, P.w2t, P.w2f] : 0];
  }
  // signature d'une mesure : ce qui ne varie pas pendant le balayage
  function sigNow(mode) {
    mode = mode || polarMode;
    return JSON.stringify(mode === 'h' ? [wingSig(), P.alpha, P.gMove] : [wingSig(), P.gnd ? [P.gh, P.gMove] : 0]);
  }
  function sigRef() { return JSON.stringify([wingSig(), P.alpha]); }
  function sweepValue(v) {
    if (sweep.mode === 'alpha') setParam('alpha', v, true);
    else if (!isFinite(v)) setParam('gnd', false, true);
    else { setParam('gnd', true, true); setParam('gh', v, true); }
    syncUI();
  }
  function startSweep(mode, refOnly) {
    mode = mode || 'alpha';
    if (oscOn()) { showNotice("L'aile est en mouvement : choisissez « Fixe » dans Montage avant de lancer un balayage.", 6000); return; }
    if (conv.active) { showNotice('Une étude de convergence est en cours.', 4000); return; }
    const prec = $('#swPrec').value;
    const vals = [], dirs = [];
    if (refOnly) { vals.push(Infinity); dirs.push(1); }
    else if (mode === 'alpha') {
      const a0 = parseFloat($('#swA0').value), a1 = parseFloat($('#swA1').value), st = parseFloat($('#swSt').value);
      if (!(a1 > a0) || !(st > 0)) { showNotice("Le balayage demande une incidence de fin plus grande que celle de départ.", 5000); return; }
      for (let a = a0; a <= a1 + 1e-6; a += st) { vals.push(Math.round(a * 10) / 10); dirs.push(1); }
      // aller-retour : on redescend sans repartir de l'écoulement attaché, pour voir l'hystérésis du décrochage
      if ($('#swRet').checked) for (let k = vals.length - 2; k >= 0; k--) { vals.push(vals[k]); dirs.push(-1); }
    } else {
      const h0 = parseFloat($('#swH0').value), h1 = parseFloat($('#swH1').value), st = parseFloat($('#swHSt').value);
      if (!(h1 > h0) || !(st > 0)) return;
      vals.push(Infinity); dirs.push(1);
      for (let h = h1; h >= h0 - 1e-6; h -= st) { vals.push(Math.round(h * 100) / 100); dirs.push(1); }
    }
    sweep.vals = vals; sweep.dirs = dirs; sweep.mode = mode; sweep.refOnly = !!refOnly;
    sweep.settle = (prec === 'fast' ? 1500 : prec === 'fine' ? 4000 : 2500) * (mode === 'h' ? 1.4 : 1);
    sweep.measure = Math.round(sweep.settle / (mode === 'h' ? 1.4 : 1));
    sweep.orig = { alpha: P.alpha, gnd: P.gnd, gh: P.gh };
    sweep.i = 0; sweep.active = true; sweep.phase = 'settle';
    if (!refOnly) { polar = []; polarMode = mode; polarSig = sigNow(mode); }
    running = true; syncTransport();
    sweepValue(vals[0]);
    sweep.t0 = lbm.steps;
    setSweepUI();
  }
  function stopSweep(restore) {
    if (!sweep.active) return;
    sweep.active = false;
    if (restore) {
      if (sweep.mode === 'alpha') setParam('alpha', sweep.orig.alpha);
      else { setParam('gnd', sweep.orig.gnd, true); setParam('gh', sweep.orig.gh, true); syncUI(); }
    }
    setSweepUI(); updateRefNote();
  }
  function updateSweep() {
    if (!sweep.active) return;
    const d = lbm.steps - sweep.t0;
    if (sweep.phase === 'settle') {
      if (d >= sweep.settle) { sweep.phase = 'measure'; sweep.t0 = lbm.steps; sweep.sCl = 0; sweep.sCd = 0; sweep.sCm = 0; sweep.n = 0; }
    } else if (d >= sweep.measure && sweep.n > 5) {
      const v = sweep.vals[sweep.i], cl = sweep.sCl / sweep.n, cd = sweep.sCd / sweep.n, cm = sweep.sCm / sweep.n;
      if (sweep.mode === 'h' && !isFinite(v)) refFree = { cl, cd, sig: sigRef() };
      if (!sweep.refOnly) polar.push({ a: v, cl, cd, cm, dir: sweep.dirs[sweep.i] || 1 });
      sweep.i++;
      if (sweep.i >= sweep.vals.length) { stopSweep(true); return; }
      sweep.phase = 'settle';
      sweepValue(sweep.vals[sweep.i]);
      sweep.t0 = lbm.steps;
    }
    setSweepUI();
  }
  /* ---------------- leçons : principes du vol (programme du PPL) ---- */
  // Chaque leçon règle la soufflerie puis dit quoi regarder. Les réglages d'affichage sont choisis pour la leçon.
  const LESSONS = [
    {
      t: "D'où vient la portance", pr: { v: { alpha: 5 } }, view: { field: 'press', arrows: true, smoke: true, sMode: 'temps', forces: true },
      h: "<p>L'air qui contourne l'aile accélère sur l'extrados : sa pression baisse (zone bleue). Sous l'aile, il ralentit un peu et la pression monte. La <strong>portance</strong> est la somme de ces écarts de pression sur toute la surface.</p><ul><li>Les flèches sur le profil montrent l'aspiration de l'extrados : elle fait l'essentiel de la portance, surtout sur le premier tiers de la corde.</li><li>Dans le cadre « Pression sur le profil », la courbe de l'extrados est bien au-dessus de celle de l'intrados.</li><li>Les lignes de temps montrent que l'air de l'extrados arrive au bord de fuite <strong>avant</strong> celui de l'intrados : l'idée d'un « temps de parcours égal » est fausse.</li></ul>",
    },
    {
      t: 'Incidence et coefficient de portance', pr: { v: { alpha: 4 } }, view: { field: 'vort' },
      act: { label: 'Tracer la polaire de −4° à 14°', fn: () => { $('#swVar').value = 'alpha'; $('#swA0').value = -4; $('#swA1').value = 14; $('#swSt').value = '2'; $('#swRet').checked = false; startSweep('alpha'); } },
      h: "<p>Le coefficient de portance Cl dépend de l'<strong>incidence</strong>, l'angle entre la corde et le vent relatif. Tant que l'écoulement reste attaché, Cl augmente presque en ligne droite : environ 0,1 par degré.</p><ul><li>Lancez le balayage et regardez la polaire se tracer point par point.</li><li>La droite en pointillé fin est la théorie du profil mince (2π par radian). Au Reynolds simulé, la pente mesurée est un peu plus faible.</li><li>À Cl nul, l'incidence est négative : un profil cambré porte encore à 0°.</li></ul>",
    },
    {
      t: 'Le décrochage', pr: { v: { alpha: 17 } }, view: { field: 'vort', smoke: true, sMode: 'filets', sep: true },
      h: "<p>Au-delà d'une incidence critique, l'air ne suit plus l'extrados : il <strong>décolle</strong> et forme de grands tourbillons. La portance chute et la traînée explose : c'est le décrochage.</p><ul><li>Le décollement est marqué sur le profil ; la fumée part en tourbillons derrière l'aile.</li><li>Dans « Efforts en direct », Cl oscille fortement : l'aile vibre, c'est le buffeting ressenti avant le décrochage.</li><li>Le décrochage dépend de l'incidence, pas de la vitesse : on peut décrocher à n'importe quelle vitesse en tirant trop fort sur le manche.</li><li>Pour en sortir : réduire l'incidence, en rendant la main.</li></ul>",
    },
    {
      t: 'Les volets', pr: { v: { m: 2, alpha: 4, flapLen: 30, flapAng: 25 } }, view: { field: 'vort', forces: true },
      h: "<p>Braquer les volets augmente la courbure du profil : à la même incidence, la portance monte. On peut alors voler plus lentement, à l'approche et à l'atterrissage.</p><ul><li>Comparez Cl avec le volet rentré (onglet Profil, Braquage du volet à 0°).</li><li>La traînée augmente aussi : les volets sortis demandent plus de puissance et raidissent la pente de descente.</li><li>Avec les volets, le décrochage arrive à une incidence plus faible : l'assiette de décrochage est plus basse.</li></ul>",
    },
    {
      t: "Le bec de bord d'attaque", pr: { v: { m: 4, alpha: 14, flapLen: 30, flapAng: 25 }, ex: { slat: true } }, view: { field: 'speed', smoke: true },
      h: "<p>Le bec est une petite aile placée devant le bord d'attaque. La fente entre les deux souffle de l'air rapide sur l'extrados, qui reste attaché plus longtemps : le décrochage est <strong>retardé</strong>.</p><ul><li>Observez le jet d'air rapide qui sort de la fente.</li><li>Retirez le bec (onglet Montage) : à la même incidence, l'aile seule décroche.</li></ul>",
    },
    {
      t: "L'effet de sol", pr: { v: { m: 4, p: 40, t: 12, alpha: 4 }, ex: { gnd: true, gh: 0.3 } }, view: { field: 'press' },
      act: { label: 'Mesurer la référence hors sol', fn: () => startSweep('h', true) },
      h: "<p>Près du sol, l'air coincé sous l'aile forme un coussin de pression : la portance augmente et, sur un avion réel, la traînée induite diminue. C'est ce qui fait <strong>flotter</strong> l'avion pendant l'arrondi, surtout avec une aile basse.</p><ul><li>Mesurez la référence hors sol : l'écart de portance s'affiche ensuite sous les mesures.</li><li>Changez la garde au sol (onglet Montage) : l'effet devient sensible en dessous d'une demi-envergure sur un avion, ici d'environ une corde.</li></ul>",
    },
    {
      t: 'Traînée induite et allongement', pr: { v: { alpha: 6 }, air: { w3d: true, ar: 7, oe: 0.8 } }, view: { field: 'vort' },
      h: "<p>Une aile réelle a des extrémités : l'air passe de l'intrados vers l'extrados et forme les tourbillons marginaux. Ils inclinent le vent vers le bas et créent la <strong>traînée induite</strong>, d'autant plus forte que la portance est grande et l'aile courte.</p><ul><li>La simulation est en deux dimensions : la traînée induite est calculée par la théorie de la ligne portante de Prandtl, à partir du profil simulé.</li><li>Passez l'allongement de 7 (avion école) à 25 (planeur) dans l'onglet Air : la traînée induite fond et la finesse grimpe.</li><li>La traînée induite domine aux basses vitesses, quand il faut beaucoup de portance : en montée, en virage serré, à l'approche.</li></ul>",
    },
    {
      t: 'Vitesses caractéristiques', pr: { v: { alpha: 4 }, air: { w3d: true, ar: 7, oe: 0.8, mass: 750, c: 1.5, U: 45, alt: 0 } }, view: { field: 'vort' },
      act: { label: 'Tracer la polaire de −4° à 18°', fn: () => { $('#swVar').value = 'alpha'; $('#swA0').value = -4; $('#swA1').value = 18; $('#swSt').value = '2'; $('#swRet').checked = false; startSweep('alpha'); } },
      h: "<p>Avec la polaire complète, la soufflerie déduit pour un avion école (750 kg, aile de 15,75 m²) la <strong>vitesse de décrochage</strong> et la vitesse de <strong>finesse maximale</strong>, celle du meilleur plané en cas de panne moteur.</p><ul><li>Lancez le balayage, puis lisez la ligne « Vitesses » sous les mesures.</li><li>Augmentez la masse : toutes les vitesses montent, comme la racine carrée du poids.</li><li>Montez à 3 000 m (onglet Air) : la vitesse vraie de décrochage augmente, mais la vitesse indiquée ne change pas, car l'anémomètre mesure la pression dynamique.</li><li>Les valeurs sont calculées au Reynolds simulé, bien plus bas que celui d'un avion : elles sont pessimistes.</li></ul>",
    },
    {
      t: 'Centre de poussée et équilibre', pr: { v: { alpha: 2 } }, view: { field: 'press', cpRes: true, arrows: true },
      h: "<p>La résultante des pressions s'applique au <strong>centre de poussée</strong>. Sur un profil cambré, il avance quand l'incidence augmente : l'aile seule est instable en tangage. Le moment au quart de corde, lui, reste presque constant et piqueur.</p><ul><li>Faites varier l'incidence à la molette dans la veine : le centre de poussée se déplace le long de la corde.</li><li>C'est pour équilibrer ce moment que l'avion a un empennage horizontal, qui porte en général vers le bas.</li><li>Essayez l'exemple « Aile volante » : sa ligne moyenne relevée à l'arrière annule le moment, ce qui permet de voler sans empennage.</li></ul>",
    },
    {
      t: 'Rafales et turbulence', pr: { v: { alpha: 5 }, air: { gust: 0, gustAng: 6, gustPer: 4 } }, view: { field: 'vort' },
      h: "<p>Une rafale verticale change brusquement l'incidence, donc la portance : l'avion subit un <strong>facteur de charge</strong>. Plus la vitesse est grande, plus la variation de portance est forte.</p><ul><li>Dans « Efforts en direct », Cl oscille au rythme des rafales.</li><li>Une rafale montante peut faire dépasser l'incidence de décrochage : en air turbulent, on vole à une vitesse adaptée, ni trop lente (décrochage) ni trop rapide (efforts sur la structure).</li></ul>",
    },
  ];
  let lessonI = -1;
  function lessonOpen(open) {
    const el = $('#lesson');
    el.hidden = !open; $('#btnLesson').setAttribute('aria-expanded', String(open));
    if (open && lessonI < 0) lessonGo(0);
  }
  function lessonGo(i) {
    lessonI = clamp(i, 0, LESSONS.length - 1);
    const L = LESSONS[lessonI];
    if (sweep.active) stopSweep(false);
    if (conv.active) stopConv();
    const air0 = { w3d: false, gust: 0, gustAng: 0, tu: 0, U: DEF.U, c: DEF.c, alt: 0, dT: 0, mass: DEF.mass, ar: DEF.ar, oe: DEF.oe };
    applyPreset(Object.assign({ name: '' }, L.pr, { air: Object.assign(air0, L.pr.air || {}) }));
    const vw = Object.assign({ field: 'vort', fmean: false, arrows: true, forces: true, cpRes: true, sep: true, smoke: true, sMode: 'filets' }, L.view);
    Object.keys(vw).forEach((k) => { P[k] = vw[k]; });
    P.look = deriveLook(); slPaths = null;
    resetFlow(); resetParticles();
    syncUI(); updateEmitters();
    $('#lsTitle').textContent = (lessonI + 1) + '. ' + L.t;
    $('#lsBody').innerHTML = L.h;
    $('#lsPick').value = String(lessonI);
    $('#lsPrev').disabled = lessonI === 0; $('#lsNext').disabled = lessonI === LESSONS.length - 1;
    const a = $('#lsAct'); a.hidden = !L.act; if (L.act) a.textContent = L.act.label;
    running = true; syncTransport();
  }

