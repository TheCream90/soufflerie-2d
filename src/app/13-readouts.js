  /* ================================================================
     Affichage des mesures
  ================================================================ */
  const O = {};
  ['oA', 'oXcp', 'oCl', 'oCd', 'oCm', 'oLD', 'oL', 'oD', 'oReR', 'oReS', 'oMa', 'oT', 'oSt', 'oSep', 'oSps', 'warn', 'oExtra'].forEach((id) => (O[id] = document.getElementById(id)));
  let exCache = '';
  function updateReadouts() {
    if (!Ph) return;
    const pg = Ph.pgk;
    O.oCl.textContent = fr(clS * pg, 2);
    O.oCd.textContent = fr(cdS, 3);
    O.oCm.textContent = fr(cmS * pg, 3);
    O.oLD.textContent = Math.abs(cdS) > 0.004 ? fr((clS * pg) / cdS, 1) : '—';
    O.oL.textContent = fr(clS * pg * Ph.q * P.c, Math.abs(clS * pg * Ph.q * P.c) < 100 ? 1 : 0);
    O.oD.textContent = fr(cdS * Ph.q * P.c, Math.abs(cdS * Ph.q * P.c) < 100 ? 1 : 0);
    O.oReR.textContent = big(Ph.ReReal);
    O.oReS.textContent = big(Ph.ReSim);
    O.oMa.textContent = fr(Ph.Ma, 3);
    const t = lbm.steps * Ph.dt;
    O.oT.textContent = t < 1 ? fr(t * 1000, 0) + ' ms' : fr(t, 2) + ' s';
    O.oSt.textContent = stVal ? fr(stVal, 2) + (fHz ? ', ' + fr(fHz, fHz < 10 ? 1 : 0) + ' Hz' : '') : 'stable';
    O.oSep.textContent = sepInfo.frac > 0.05 ? fr(sepInfo.frac * 100, 0) + ' % (' + sepInfo.side + ')' : 'attaché';
    O.oA.innerHTML = fr(motionActive() ? mot.a : P.alpha, 1) + '<small>°</small>';
    const cpi = cpInfo();
    O.oXcp.textContent = cpi ? fr(cpi.x, 2) + ' c' : '—';
    // lignes supplémentaires : seconde aile, effet de sol, mouvement, validation, référence de comparaison
    let ex = '';
    const N_ = (v) => (Math.abs(v) < 100 ? fr(v, 1) : fr(v, 0));
    const line = (t, body) => '<div class="grp-line"><strong>' + t + '</strong>' + body + '</div>';
    if (P.w2on && poly2) {
      const L1 = clS * pg * Ph.q * P.c, D1 = cdS * Ph.q * P.c, c2 = P.c * P.w2s, L2 = clS2 * pg * Ph.q * c2, D2 = cdS2 * Ph.q * c2;
      ex += line('Aile arrière', 'Cl <b>' + fr(clS2 * pg, 2) + '</b>, Cd <b>' + fr(cdS2, 3) + '</b>, ' + (sepInfo2.frac > 0.05 ? 'décollée sur ' + fr(sepInfo2.frac * 100, 0) + ' %' : 'écoulement attaché'));
      ex += line('Les deux ailes', 'portance <b>' + N_(L1 + L2) + '</b> N/m, traînée <b>' + N_(D1 + D2) + '</b> N/m, dont <b>' + fr(Math.abs(L1 + L2) > 1e-9 ? (L2 / (L1 + L2)) * 100 : 0, 0) + ' %</b> de la portance sur l\'aile arrière');
    }
    if (P.gnd) {
      if (refFree && refFree.sig === sigRef()) {
        const dl = refFree.cl !== 0 ? ((clS * pg - refFree.cl) / Math.abs(refFree.cl)) * 100 : 0, dd = refFree.cd !== 0 ? ((cdS - refFree.cd) / refFree.cd) * 100 : 0;
        const sg = (v) => (v >= 0 ? '+' : '−') + fr(Math.abs(v), 0) + ' %';
        ex += line('Effet de sol', 'Cl <b>' + sg(dl) + '</b>, Cd <b>' + sg(dd) + '</b> par rapport à l\'aile hors sol');
      } else ex += line('Effet de sol', 'h/c <b>' + fr(P.gh, 2) + '</b>, référence hors sol à mesurer dans l\'onglet Montage');
    }
    if (oscOn()) {
      const per = (Math.PI * csz()) / (P.oscK * ULAT), perS = per * Ph.dt;
      const kind = P.osc === 'pitch' ? 'tangage de ±' + fr(P.oscA, 1) + '° autour de ' + fr(P.alpha, 1) + '°' : P.osc === 'plunge' ? 'pilonnement de ±' + fr(P.oscH * hScale, 2) + ' corde' : 'battement : pilonnement ±' + fr(P.oscH * hScale, 2) + ' corde et tangage ±' + fr(P.oscA, 1) + '°';
      let cyc = '';
      const nCyc = Math.round(per / SAMPLE);
      if (lCount > nCyc && nCyc > 4) {
        let sl = 0, sd = 0; for (let k = 0; k < nCyc; k++) { const i = (lHead - 1 - k + LOOPN) % LOOPN; sl += lCl[i]; sd += lCd[i]; }
        sl /= nCyc; sd /= nCyc;
        cyc = ' ; sur un cycle : Cl moyen <b>' + fr(sl, 2) + '</b>, Cd moyen <b>' + fr(sd, 3) + '</b>' + (sd < 0 ? ', c\'est une poussée' : '');
      }
      ex += line('Mouvement', kind + ', k = <b>' + fr(P.oscK, 2) + '</b>, période <b>' + (perS < 1 ? fr(perS * 1000, 0) + ' ms' : fr(perS, 2) + ' s') + '</b>' + cyc);
    }
    if (valCase) ex += valReport();
    const vc = veinCorr(clS * pg, cdS, cmS * pg);
    if (vc) ex += line('Corrigé de la veine', 'Cl <b>' + fr(vc.cl, 2) + '</b>, Cd <b>' + fr(vc.cd, 3) + '</b>, Cm <b>' + fr(vc.cm, 3) + '</b>, incidence équivalente <b>' + fr((motionActive() ? mot.a : P.alpha) + vc.da, 1) + '°</b> (parois de la veine : ' + fr((vc.sig + 2 * (vc.es + vc.ew)) * 100, 1) + ' % sur Cl)');
    if (P.w3d) {
      const cl2 = vc ? vc.cl : clS * pg, cd2 = vc ? vc.cd : cdS, w = wing3D(cl2, cd2), pl = plane3D();
      const q = Ph.q, L = w.CL * q * pl.S, D = w.CD * q * pl.S;
      const kN = (v) => (Math.abs(v) >= 1000 ? fr(v / 1000, Math.abs(v) >= 1e4 ? 1 : 2) + ' kN' : N_(v) + ' N');
      ex += line('Aile complète', 'allongement ' + fr(P.ar, 1) + ', surface ' + fr(pl.S, pl.S < 10 ? 1 : 0) + ' m² : CL <b>' + fr(w.CL, 2) + '</b>, CD <b>' + fr(w.CD, 3) + '</b> dont induite <b>' + fr(w.CDi, 3) + '</b>, finesse <b>' + fr(w.f, 1) + '</b>, incidence induite ' + fr(w.ai, 1) + '° ; portance ' + kN(L) + ' pour un poids de ' + kN(pl.W) + (L > 0 ? ' (' + fr((L / pl.W) * 100, 0) + ' %)' : ''));
      let sp;
      if (pl.Vs) {
        const kt = (v) => fr(v * 3.6, 0) + ' km/h (' + fr(v * 1.94384, 0) + ' kt)';
        sp = 'décrochage <b>' + kt(pl.Vs) + '</b>, finesse max <b>' + fr(pl.best.f, 1) + '</b> à <b>' + kt(pl.Vf) + '</b>, soit ' + fr(pl.best.f, 0) + ' km de plané pour 1 000 m de hauteur';
        sp += P.U < pl.Vs ? ' ; au vent choisi, l\'avion ne tient pas en palier' : pl.aLevel !== undefined ? ' ; en palier au vent choisi : incidence ' + fr(pl.aLevel, 1) + '°, finesse ' + fr(pl.fLevel, 1) : '';
        sp += '. Estimations au Reynolds simulé (' + big(Ph.ReSim) + ') : traînée trop forte et CL max trop bas devant le vol réel';
      } else sp = 'charge alaire ' + fr(pl.ws, 0) + ' kg/m², CL nécessaire en palier ' + fr(pl.CLreq, 2) + ' ; lancez un balayage de polaire pour obtenir la vitesse de décrochage et la finesse maximale';
      ex += line('Vitesses', sp);
    }
    if (ex !== exCache) { O.oExtra.innerHTML = ex; O.oExtra.hidden = !ex; exCache = ex; }
    O.oSps.textContent = running ? Math.round(stepsPerSec) + ' pas/s, ' + fr((stepsPerSec * Ph.dt), (stepsPerSec * Ph.dt) < 0.1 ? 3 : 2) + ' × le temps réel' : 'en pause';
    let w = '';
    if (Ph.Ma > 1) w = 'Supersonique : ondes de choc non modélisées';
    else if (Ph.Ma > 0.85) w = 'Transsonique : ondes de choc non modélisées, résultats non fiables';
    else if (Ph.Ma > 0.3) w = P.pg ? 'Mach > 0,3 : portance et moment corrigés par Prandtl–Glauert (×' + fr(Ph.pgk, 2) + '), sans ondes de choc' : 'Mach > 0,3 : compressibilité non modélisée';
    else if (sepInfo.frac > 0.45 && lbm.steps > 4500) w = 'Décrochage : l\'écoulement est décollé sur ' + fr(sepInfo.frac * 100, 0) + ' % de la corde';
    else if (boost > 0 || reFac < 1) w = 'Calcul stabilisé automatiquement (réglage extrême)';
    O.warn.textContent = w; O.warn.hidden = !w;
  }

