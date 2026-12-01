  /* ================================================================
     Construction de la page
  ================================================================ */
  function syncTransport() {
    const b = $('#btnPlay');
    b.setAttribute('aria-pressed', String(!running));
    b.querySelector('span').textContent = running ? 'Pause' : 'Lecture';
    b.querySelector('svg').innerHTML = running ? '<rect x="4" y="3" width="3.6" height="12" rx="1"/><rect x="10.4" y="3" width="3.6" height="12" rx="1"/>' : '<path d="M5 3.2v11.6L15 9z"/>';
  }

  function init() {
    if (!document.documentElement.lang) document.documentElement.lang = 'fr';
    readTheme(); applyTheme();
    buildGroup($('#tab-wing .ctls'), SPEC.wing);
    buildGroup($('#tab-air .ctls'), SPEC.air);
    buildGroup($('#tab-view .ctls'), SPEC.view);
    buildGroup($('#tab-setup .ctls'), SPEC.setup);
    buildGroup($('#tab-sim .ctls'), SPEC.sim);

    const addChips = (host, list) => list.forEach((pr) => {
      const b = document.createElement('button');
      b.type = 'button'; b.dataset.name = pr.name; b.setAttribute('aria-pressed', 'false');
      const t = document.createElement('b'); t.textContent = pr.name;
      const u = document.createElement('span'); u.textContent = pr.sub;
      b.append(t, u);
      b.addEventListener('click', () => applyPreset(pr));
      host.appendChild(b);
    });
    addChips($('#chipsEx'), PRESETS); addChips($('#chipsVal'), VALID);
    (typeof AIRFOIL_LIB !== 'undefined' ? AIRFOIL_LIB : []).forEach((a) => {
      const b = document.createElement('button');
      b.type = 'button'; b.dataset.name = a.name; b.setAttribute('aria-pressed', 'false');
      const t = document.createElement('b'); t.textContent = a.name;
      const u = document.createElement('span'); u.textContent = a.sub;
      b.append(t, u);
      b.addEventListener('click', () => { applyLib(a.k); b.setAttribute('aria-pressed', 'true'); });
      $('#chipsLib').appendChild(b);
    });

    const tabs = [...document.querySelectorAll('.tabs button')];
    const selTab = (b) => {
      tabs.forEach((x) => { x.setAttribute('aria-selected', String(x === b)); x.tabIndex = x === b ? 0 : -1; });
      document.querySelectorAll('.tabpane').forEach((p) => (p.hidden = p.id !== 'tab-' + b.dataset.tab));
      if (b.dataset.tab === 'sim') { renderHW(); setConvUI(); }
    };
    tabs.forEach((b, i) => {
      b.addEventListener('click', () => selTab(b));
      b.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        const nb = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]; selTab(nb); nb.focus(); e.preventDefault();
      });
    });
    selTab(tabs[0]);

    $('#btnPlay').addEventListener('click', () => { running = !running; syncTransport(); });
    $('#btnStep').addEventListener('click', () => { running = false; stepOnce = true; syncTransport(); });
    $('#btnReset').addEventListener('click', resetFlow);
    document.addEventListener('keydown', (e) => {
      const t = e.target && e.target.tagName;
      if (e.key === 'Escape' && !$('#cfgPop').hidden) { cfgOpen(false); $('#btnCfg').focus(); return; }
      if (t === 'INPUT' || t === 'SELECT' || t === 'TEXTAREA' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'Space' && t !== 'BUTTON') { e.preventDefault(); running = !running; syncTransport(); }
      else if (e.key === 's' || e.key === 'S') { running = false; stepOnce = true; syncTransport(); }
      else if (e.key === 'f' || e.key === 'F') setPresent(!$('#app').classList.contains('present'));
    });
    $('#btnDefaults').addEventListener('click', () => {
      if (sweep.active) stopSweep(false);
      const oldRes = NX, oldEng = lbm.gpu ? 'gpu' : 'cpu', oldK = lbm.gpu ? lbm.K : 0;
      Object.assign(P, DEF); pickEngine(false);
      refFree = null; valCase = null; resetStability(); geomDirty = airDirty = true; lHead = 0; lCount = 0;
      if (RES[P.res][0] !== oldRes || P.engine !== oldEng || (P.engine === 'gpu' && gpuK() !== oldK)) setResolution(P.res, true);
      syncUI(); updateEmitters(); polar = []; polarSig = ''; resetParticles(); updateRefNote();
      document.querySelectorAll('.chips button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
    });
    $('#btnImport').addEventListener('click', () => $('#datFile').click());
    $('#datFile').addEventListener('change', (e) => { const f = e.target.files && e.target.files[0]; if (f) loadAirfoilFile(f); e.target.value = ''; });
    $('#swGo').addEventListener('click', () => { sweep.active ? stopSweep(true) : startSweep($('#swVar').value); });
    $('#cvGo').addEventListener('click', () => { conv.active ? stopConv('Étude arrêtée.') : startConv(); });
    $('#swClear').addEventListener('click', () => { polar = []; polarSig = ''; setSweepUI(); });
    $('#swVar').addEventListener('change', () => {
      const h = $('#swVar').value === 'h';
      $('#swAlphaBox').hidden = h; $('#swHBox').hidden = !h;
      if (h && !P.gnd) setParam('gnd', true);
    });
    $('#btnRefFree').addEventListener('click', () => { if (sweep.active) stopSweep(true); startSweep('h', true); updateRefNote(); });

    // barre d'outils de la veine
    document.querySelectorAll('#qField button').forEach((b) => b.addEventListener('click', () => setParam('field', b.dataset.v)));
    $('#qMean').addEventListener('click', () => setParam('fmean', !P.fmean));
    document.querySelectorAll('#qTool button').forEach((b) => b.addEventListener('click', () => {
      tool = b.dataset.v; syncQuick();
      showNotice(tool === 'rake' ? 'Coupe : cliquez dans la veine pour placer la verticale de mesure ; double clic pour l\'enlever.' : 'Sonde : cliquez dans la veine pour lire la vitesse et la pression en un point.', 4000);
    }));
    $('#btnShot').addEventListener('click', captureImage);
    $('#btnRec').addEventListener('click', () => (rec ? stopRec() : startRec()));
    $('#hwBench').addEventListener('click', hwBench);
    $('#hwCopy').addEventListener('click', (e) => copyText(hwText(), e.currentTarget));
    const lp = $('#lsPick');
    LESSONS.forEach((L, i) => { const o = document.createElement('option'); o.value = String(i); o.textContent = (i + 1) + '. ' + L.t; lp.appendChild(o); });
    lp.addEventListener('change', () => lessonGo(+lp.value));
    $('#btnLesson').addEventListener('click', () => lessonOpen($('#lesson').hidden));
    $('#lsClose').addEventListener('click', () => { lessonOpen(false); $('#btnLesson').focus(); });
    $('#lsPrev').addEventListener('click', () => lessonGo(lessonI - 1));
    $('#lsNext').addEventListener('click', () => lessonGo(lessonI + 1));
    $('#lsAct').addEventListener('click', () => { const L = LESSONS[lessonI]; if (L && L.act) L.act.fn(); });

    // références, export
    $('#polRef').addEventListener('click', togglePolRef);
    $('#cpRef').addEventListener('click', toggleCpRef);
    $('#polCsv').addEventListener('click', () => { const t = csvPolar(); if (t) saveFile(fileStem() + (oscOn() ? '-boucle' : '-polaire') + '.csv', t); else showNotice('Aucune polaire mesurée pour l\'instant.', 3000); });
    $('#polCopy').addEventListener('click', (e) => copyText(csvPolar(), e.currentTarget));
    $('#cpCsv').addEventListener('click', () => { const t = csvCp(); if (t) saveFile(fileStem() + '-pression.csv', t); });
    $('#cpCopy').addEventListener('click', (e) => copyText(csvCp(), e.currentTarget));
    $('#rkCsv').addEventListener('click', () => { const t = csvRake(); if (t) saveFile(fileStem() + '-coupe.csv', t); else showNotice('Placez d\'abord une coupe avec l\'outil Coupe.', 3000); });
    $('#rkCopy').addEventListener('click', (e) => copyText(csvRake(), e.currentTarget));

    // configurations
    $('#btnCfg').addEventListener('click', () => cfgOpen($('#cfgPop').hidden));
    $('#cfgClose').addEventListener('click', () => { cfgOpen(false); $('#btnCfg').focus(); });
    $('#cfgSave').addEventListener('click', () => {
      const name = ($('#cfgName').value || '').trim() || cfgLabel();
      const a = cfgLoadAll().filter((c) => c.name !== name);
      a.unshift({ name, date: new Date().toLocaleDateString('fr-FR'), p: cfgSnapshot() });
      if (!cfgSaveAll(a.slice(0, 40))) { showNotice('Ce navigateur refuse l\'enregistrement local : utilisez « Copier les réglages ».', 6000); return; }
      cfgRender();
    });
    $('#cfgName').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#cfgSave').click(); });
    $('#cfgShare').addEventListener('click', (e) => {
      const url = shareURL(), inp = $('#cfgShareUrl');
      inp.value = url; inp.hidden = false;
      copyText(url, e.currentTarget);
      $('#cfgShareState').textContent = url.indexOf(SHARE_BASE) === 0 && !/github\.io$/.test(location.hostname) ? 'Le lien ouvre la version publiée sur GitHub Pages.' : '';
    });
    $('#cfgShareUrl').addEventListener('focus', (e) => e.target.select());
    // lien vers l'autre langue : la configuration en cours suit le lien
    const ll = document.getElementById('langLink');
    if (ll) {
      const rel = ll.dataset.langHref || 'en/', toEn = rel === 'en/';
      ll.lang = toEn ? 'en' : 'fr'; ll.hreflang = ll.lang;
      const target = () => {
        if (location.protocol === 'file:') return toEn ? 'en/index.html' : '../index.html';
        const own = /^https?:$/.test(location.protocol) && !/(claude|anthropic|claudeusercontent)\./.test(location.hostname);
        return own ? rel : SHARE_BASE + (toEn ? 'en/' : '');
      };
      const upd = () => { ll.href = target() + '#c=' + b64uEnc(JSON.stringify(cfgDiff())); };
      ll.addEventListener('pointerdown', upd); ll.addEventListener('focus', upd); ll.addEventListener('click', upd);
      ll.href = target();
      if (!/^https?:$/.test(location.protocol) || /(claude|anthropic|claudeusercontent)\./.test(location.hostname)) ll.target = '_blank';
    }
    $('#cfgCopy').addEventListener('click', (e) => { const txt = JSON.stringify(cfgSnapshot()); $('#cfgPaste').value = txt; copyText(txt, e.currentTarget); });
    $('#cfgApply').addEventListener('click', () => {
      let o = null;
      try { o = JSON.parse($('#cfgPaste').value); } catch (e) { }
      const ok = cfgApply(o);
      $('#cfgPasteState').textContent = ok ? 'Réglages appliqués.' : 'Texte non reconnu : collez les réglages copiés depuis la soufflerie.';
    });

    // thème, plein écran
    $('#btnTheme').addEventListener('click', () => {
      theme = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length];
      try { localStorage.setItem('soufflerie2d.theme', theme); } catch (e) { }
      applyTheme();
    });
    $('#btnFull').addEventListener('click', () => setPresent(!$('#app').classList.contains('present')));

    syncUI(); syncTransport(); updateEmitters(); setSweepUI(); updateRefNote(); syncRefUI();
    resizeView(); sizeCharts();
    setResolution(P.res);
    requestAnimationFrame(frame);
  }
