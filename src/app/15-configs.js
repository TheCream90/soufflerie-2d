  /* ---------------- configurations enregistrées ------------------- */
  const CFG_KEY = 'soufflerie2d.configs';
  const CFG_SKIP = { engine: 1, gk: 1, look: 1 };
  function cfgSnapshot() {
    const o = {};
    Object.keys(DEF).forEach((k) => { if (!CFG_SKIP[k]) o[k] = P[k]; });
    if (P.type === 'custom') { o.customPts = P.customPts; o.customT = P.customT; o.customName = P.customName; if (P.customLib) o.customLib = P.customLib; }
    return o;
  }
  // lien de partage : les réglages qui diffèrent des valeurs par défaut, en JSON encodé base64url après #c=
  const SHARE_BASE = 'https://thecream90.github.io/soufflerie-2d/';
  function cfgDiff() {
    const s = cfgSnapshot(), o = {};
    Object.keys(s).forEach((k) => { if (!(k in DEF) || s[k] !== DEF[k]) o[k] = s[k]; });
    if (o.customPts) {
      if (P.customLib) delete o.customPts;
      else o.customPts = o.customPts.map((p) => [+p[0].toFixed(5), +p[1].toFixed(5)]);
    }
    return o;
  }
  function b64uEnc(str) { const b = new TextEncoder().encode(str); let s = ''; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function b64uDec(t) { t = t.replace(/-/g, '+').replace(/_/g, '/'); while (t.length % 4) t += '='; const s = atob(t), b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return new TextDecoder().decode(b); }
  function shareURL() {
    const own = /^https?:$/.test(location.protocol) && !/(claude|anthropic|claudeusercontent)\./.test(location.hostname);
    return (own ? location.origin + location.pathname : SHARE_BASE) + '#c=' + b64uEnc(JSON.stringify(cfgDiff()));
  }
  function applyShareHash() {
    const h = location.hash || '';
    if (h.indexOf('#c=') !== 0) return false;
    try { const o = JSON.parse(b64uDec(h.slice(3))); if (cfgApply(o)) { showNotice('Configuration du lien chargée.', 4000); return true; } } catch (e) { /* lien abîmé : on garde les réglages par défaut */ }
    showNotice('Lien de configuration illisible : réglages par défaut.', 6000);
    return false;
  }
  function cfgLoadAll() { try { const a = JSON.parse(localStorage.getItem(CFG_KEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function cfgSaveAll(a) { try { localStorage.setItem(CFG_KEY, JSON.stringify(a)); return true; } catch (e) { return false; } }
  function cfgApply(o) {
    if (!o || typeof o !== 'object') return false;
    if (sweep.active) stopSweep(true);
    resetStability(); valCase = null;
    const oldRes = P.res;
    let n = 0;
    const own = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k);
    Object.keys(o).forEach((k) => {
      if (CFG_SKIP[k] || !own(DEF, k) || typeof o[k] !== typeof DEF[k]) return;
      let v = o[k];
      const sp = specByKey[k];
      if (typeof v === 'number') {
        if (!isFinite(v)) return;
        if (sp && sp.min !== undefined) v = clamp(v, sp.min, sp.max);
      } else if (typeof v === 'string') {
        if (k === 'res' && !own(RES, v)) return;
        if (sp && sp.opts && !(k === 'type' && v === 'custom') && !sp.opts.some((op) => op[0] === v)) return;
        if (k === 'type' && v !== 'custom' && !SPEC.wing[0].opts.some((op) => op[0] === v)) return;
      }
      P[k] = v; n++;
    });
    const lib = o.type === 'custom' && typeof o.customLib === 'string' ? libProfile(o.customLib) : null;
    const okPts = (a) => Array.isArray(a) && a.length > 5 && a.length < 5000 && a.every((p) => Array.isArray(p) && p.length >= 2 && isFinite(p[0]) && isFinite(p[1]) && Math.abs(p[0]) < 10 && Math.abs(p[1]) < 10);
    if (lib) { P.customPts = lib.pts; P.customT = lib.t; P.customName = lib.name; P.customLib = lib.k; }
    else if (o.type === 'custom' && okPts(o.customPts)) { P.customPts = o.customPts.map((p) => [+p[0], +p[1]]); P.customT = clamp(+o.customT || 10, 0.5, 60); P.customName = String(o.customName || 'profil importé').slice(0, 60); P.customLib = ''; }
    else if (P.type === 'custom' && !P.customPts) P.type = 'naca';
    if (!n) return false;
    P.look = deriveLook();
    geomDirty = true; airDirty = true; lHead = 0; lCount = 0; polar = []; polarSig = '';
    if (P.res !== oldRes) setResolution(P.res, true);
    syncUI(); updateEmitters(); updateRefNote();
    document.querySelectorAll('.chips button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
    return true;
  }
  function cfgRender() {
    const list = cfgLoadAll(), ul = $('#cfgList');
    ul.textContent = '';
    $('#cfgEmpty').hidden = list.length > 0;
    list.forEach((c, i) => {
      const li = document.createElement('li');
      const sp = document.createElement('span'); sp.textContent = c.name;
      const sm2_ = document.createElement('small'); sm2_.textContent = c.date || '';
      const ld = document.createElement('button'); ld.type = 'button'; ld.className = 'btn small'; ld.textContent = 'Charger';
      ld.addEventListener('click', () => { cfgApply(c.p); showNotice('Configuration « ' + c.name + ' » chargée.', 3000); });
      const del = document.createElement('button'); del.type = 'button'; del.className = 'btn small quiet'; del.textContent = 'Supprimer';
      del.setAttribute('aria-label', 'Supprimer ' + c.name);
      del.addEventListener('click', () => { const a = cfgLoadAll(); a.splice(i, 1); cfgSaveAll(a); cfgRender(); });
      li.append(sp, sm2_, ld, del);
      ul.appendChild(li);
    });
  }
  function cfgOpen(open) {
    const pop = $('#cfgPop');
    pop.hidden = !open; $('#btnCfg').setAttribute('aria-expanded', String(open));
    if (open) { cfgRender(); $('#cfgName').value = cfgLabel() + ', ' + fr(P.alpha, 1) + '°'; $('#cfgName').focus(); $('#cfgPasteState').textContent = ''; $('#cfgCopyState').textContent = ''; }
  }

  /* ---------------- thème ----------------------------------------- */
  const THEMES = ['system', 'light', 'dark'], THEME_LAB = { system: 'système', light: 'clair', dark: 'sombre' };
  let theme = 'system';
  try { theme = localStorage.getItem('soufflerie2d.theme') || 'system'; } catch (e) { }
  function applyTheme() {
    if (theme === 'system') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', theme);
    const b = document.getElementById('btnTheme'); if (b) b.textContent = 'Thème : ' + THEME_LAB[theme];
    readTheme();
  }
  // couleurs des courbes tirées des jetons CSS du thème actif
  function readTheme() {
    const cs = getComputedStyle(document.documentElement), v = (n) => cs.getPropertyValue(n).trim();
    COL.text = v('--ink-3'); COL.ink = v('--ink-2'); COL.grid = v('--rule'); COL.axis = v('--rule-2');
    COL.lift = v('--lift'); COL.drag = v('--drag'); COL.ref = v('--ref'); COL.now = v('--ink-3'); COL.theory = v('--ink-3');
    COL.accent = v('--accent'); COL.danger = v('--danger'); COL.sheet = v('--sheet');
  }
  if (window.matchMedia) { const mq = window.matchMedia('(prefers-color-scheme: dark)'); if (mq.addEventListener) mq.addEventListener('change', readTheme); }

  /* ---------------- plein écran ----------------------------------- */
  function setPresent(on) {
    const app = $('#app');
    app.classList.toggle('present', on);
    $('#btnFull').setAttribute('aria-pressed', String(on));
    $('#btnFull').textContent = on ? 'Quitter le plein écran' : 'Plein écran';
    try {
      if (on && document.documentElement.requestFullscreen && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => { });
      if (!on && document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => { });
    } catch (e) { }
    setTimeout(() => { resizeView(); sizeCharts(); }, 60);
  }
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && $('#app').classList.contains('present')) setPresent(false); });

  /* ---------------- barre d'outils de la veine -------------------- */
  function syncQuick() {
    document.querySelectorAll('#qField button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === P.field)));
    const qm = $('#qMean'); if (qm) qm.setAttribute('aria-pressed', String(!!P.fmean));
    document.querySelectorAll('#qTool button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === tool)));
  }

