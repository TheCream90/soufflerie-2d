// Noyau WebAssembly : le binaire intégré à la page doit donner les mêmes résultats que celui
// recompilé depuis kernel/lbm_kernel.c, et rester proche du solveur JavaScript (référence lisible).
// Usage : node --test tests/kernel.test.mjs   (variable KERNEL=chemin/vers/lbm_kernel.wasm pour comparer un binaire recompilé)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const G = {};
new Function('G', fs.readFileSync(path.join(ROOT, 'src/lbm.js'), 'utf8') + ';G.createLBM=createLBM;G.buildAirfoil=buildAirfoil;')(G);

async function embedded() {
  const html = fs.readFileSync(path.join(ROOT, 'src/wasm-kernel.html'), 'utf8');
  const b64 = /WASM_B64 = "([^"]+)"/.exec(html)[1];
  const { instance } = await WebAssembly.instantiate(Buffer.from(b64, 'base64'), {});
  return instance.exports;
}
async function fromFile(f) { const { instance } = await WebAssembly.instantiate(fs.readFileSync(f), {}); return instance.exports; }

function setup(WA, NX, NY, ground) {
  const L = G.createLBM(NX, NY, WA);
  L.tau0 = 0.52; L.cs2 = 0.02; L.Ux = 0.12; L.Uy = 0; L.turb = 0; L.wallU = ground ? 0.12 : 0;
  const pv = [NX * 0.27, NY / 2];
  const poly = G.buildAirfoil({ type: 'naca', m: 4, p: 40, t: 12, le: 1, sharp: true, flapLen: 20, flapAng: 10, size: 40, alpha: 8 }, NX, NY, pv[0], pv[1]);
  const poly2 = G.buildAirfoil({ type: 'naca', m: 2, p: 40, t: 10, le: 1, sharp: true, flapLen: 0, flapAng: 0, size: 30, alpha: 4 }, NX, NY, pv[0] + 70, pv[1] + 6);
  const bodies = [{ poly, inflate: 0.2, owner: 0 }, { poly: poly2, inflate: 0.2, owner: 1 }];
  if (ground) bodies.push({ plane: 14.5, owner: 2 });
  L.pivots[0] = pv; L.pivots[1] = [pv[0] + 70, pv[1] + 6];
  L.groundOn = ground; L.setSponge(!ground);
  L.setBodies(bodies); L.initFlow(0.12, 0);
  return L;
}
function run(L, n) { for (let s = 0; s < n; s++) L.step(); return [L.Fx, L.Fy, L.MZ, L.F2x, L.F2y]; }
const rel = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i]) / Math.max(1e-3, Math.abs(b[i]))));

for (const ground of [false, true]) {
  test('noyau intégré et solveur JavaScript concordent' + (ground ? ' (sol mobile)' : ''), async () => {
    const W = await embedded();
    const a = run(setup(W, 256, 144, ground), 400), j = run(setup(null, 256, 144, ground), 400);
    a.forEach((v) => assert.ok(Number.isFinite(v)));
    assert.ok(rel(a, j) < 0.03, 'écart WebAssembly / JavaScript ' + rel(a, j));
  });
  if (process.env.KERNEL) {
    test('noyau recompilé identique au noyau intégré' + (ground ? ' (sol mobile)' : ''), async () => {
      const A = await embedded(), B = await fromFile(process.env.KERNEL);
      const a = run(setup(A, 256, 144, ground), 400), b = run(setup(B, 256, 144, ground), 400);
      assert.ok(rel(a, b) < 1e-3, 'écart entre binaires ' + rel(a, b));
    });
  }
}
