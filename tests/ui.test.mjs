// Tests de la page dans Chromium sans tête (Playwright) : chargement, solveur, validation, liens de partage, version anglaise.
// Usage : python3 build.py && node --test tests/ui.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const FR = pathToFileURL(path.join(ROOT, 'index.html')).href;
const EN = pathToFileURL(path.join(ROOT, 'en', 'index.html')).href;

let browser;
before(async () => { browser = await chromium.launch({ args: ['--disable-gpu'] }); });
after(async () => { await browser.close(); });

async function open(url) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.(googleapis|gstatic)|ERR_|net::/.test(m.text())) errors.push(m.text()); });
  await page.goto(url);
  await page.waitForFunction(() => window.__soufflerie && window.__soufflerie.lbm, null, { timeout: 30000 });
  return { page, errors };
}
const S = (page, fn, arg) => page.evaluate(fn, arg);

test('la page française se charge sans erreur, noyau WebAssembly actif', async () => {
  const { page, errors } = await open(FR);
  const st = await S(page, () => { const s = window.__soufflerie; s.advance(1500); return { wasm: s.lbm.wasm, steps: s.lbm.steps, lang: document.documentElement.lang }; });
  assert.equal(st.lang, 'fr');
  assert.ok(st.wasm, 'noyau WebAssembly');
  assert.ok(st.steps >= 1500);
  assert.deepEqual(errors, []);
  await page.close();
});

test('NACA 2412 à 8° : efforts finis et plausibles', async () => {
  const { page } = await open(FR);
  const r = await S(page, () => {
    const s = window.__soufflerie; s.setParam('alpha', 8); s.advance(6000);
    const h = s.hist().slice(-60); const cl = h.reduce((a, x) => a + x[1], 0) / h.length, cd = h.reduce((a, x) => a + x[2], 0) / h.length;
    return { cl, cd, bad: s.lbm.check() };
  });
  assert.ok(!r.bad, 'champ sans valeur non finie');
  assert.ok(r.cl > 0.4 && r.cl < 1.6, 'Cl ' + r.cl);
  assert.ok(r.cd > 0.01 && r.cd < 0.4, 'Cd ' + r.cd);
  await page.close();
});

test('validation : NACA 0012 à Re 5 000, traînée à ±15 % de XFOIL', async () => {
  const { page } = await open(FR);
  const txt = await S(page, () => {
    const b = [...document.querySelectorAll('#chipsVal button')].find((x) => /0012/.test(x.dataset.name) && /5\D?000/.test(x.dataset.name));
    b.click(); window.__soufflerie.advance(17000);
    return new Promise((r) => setTimeout(() => r(document.getElementById('oExtra').innerText), 500));
  });
  const m = /corrigé du confinement ([\d,]+)/.exec(txt);
  assert.ok(m, txt);
  const cd = parseFloat(m[1].replace(',', '.'));
  assert.ok(Math.abs(cd / 0.054 - 1) < 0.15, 'Cd ' + cd);
  await page.close();
});

test('aile oscillante : pas de pics d\'effort excessifs', async () => {
  const { page } = await open(FR);
  const r = await S(page, () => {
    const s = window.__soufflerie;
    s.setParam('osc', 'plunge'); s.setParam('oscH', 0.4); s.setParam('oscK', 0.3); s.setParam('alpha', 4);
    s.advance(3000);
    const L = s.lbm, rec = [], st = L.step; L.step = function () { st.call(L); rec.push(L.Fy); };
    s.advance(3000); L.step = st;
    let mx = 0; for (let i = 10; i < rec.length - 10; i++) { let m = 0; for (let k = -10; k <= 10; k++) m += rec[i + k]; mx = Math.max(mx, Math.abs(rec[i] - m / 21)); }
    return mx;
  });
  assert.ok(r < 0.2, 'écart maximal au lissage ' + r);
  await page.close();
});

test('lien de partage : la configuration revient à l\'identique, profil réel compris', async () => {
  const { page } = await open(FR);
  const url = await S(page, () => {
    const s = window.__soufflerie;
    [...document.querySelectorAll('#chipsLib button')].find((b) => b.dataset.name === 'Clark Y').click();
    s.setParam('alpha', 6.5); s.setParam('w3d', true); s.setParam('mass', 900);
    document.getElementById('btnCfg').click(); document.getElementById('cfgShare').click();
    return document.getElementById('cfgShareUrl').value;
  });
  assert.match(url, /#c=[\w-]+$/);
  const { page: p2, errors } = await open(FR + url.slice(url.indexOf('#')));
  const P = await S(p2, () => { const P = window.__soufflerie.P; return { type: P.type, name: P.customName, alpha: P.alpha, w3d: P.w3d, mass: P.mass }; });
  assert.deepEqual(P, { type: 'custom', name: 'Clark Y', alpha: 6.5, w3d: true, mass: 900 });
  assert.deepEqual(errors, []);
  await page.close(); await p2.close();
});

test('version anglaise : interface traduite', async () => {
  const { page, errors } = await open(EN);
  const t = await S(page, () => ({ lang: document.documentElement.lang, h1: document.querySelector('h1').textContent, tab: document.getElementById('t-wing').textContent, link: document.getElementById('langLink').textContent }));
  assert.deepEqual(t, { lang: 'en', h1: 'Wind Tunnel 2D', tab: 'Airfoil', link: 'Français' });
  assert.deepEqual(errors, []);
  await page.close();
});

test('leçons : chaque leçon s\'applique sans erreur', async () => {
  const { page, errors } = await open(FR);
  const n = await S(page, () => {
    document.getElementById('btnLesson').click();
    const sel = document.getElementById('lsPick'); let k = 0;
    for (let i = 0; i < sel.options.length; i++) { sel.value = String(i); sel.dispatchEvent(new Event('change')); window.__soufflerie.advance(200); k++; }
    return k;
  });
  assert.ok(n >= 8);
  assert.deepEqual(errors, []);
  await page.close();
});
