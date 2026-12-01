/* Noyau Lattice Boltzmann D2Q9 de la Soufflerie 2D, en WebAssembly SIMD.

   Collision TRT (deux temps de relaxation) + viscosité de sous-maille de Smagorinsky amortie près des
   parois, éponges absorbantes, propagation, parois courbes de Bouzidi (avec sol mobile et efforts par
   aile), conditions aux limites ; advection de la fumée (BFECC bornée).
   Même calcul que stepJS() dans lbm.js : la page bascule sur JavaScript si WebAssembly manque.

   Compilation (voir build_kernel.sh) :
     clang --target=wasm32 -O3 -msimd128 -nostdlib -fno-builtin -Wl,--no-entry -Wl,--export-dynamic \
           -Wl,--initial-memory=52428800 -o lbm_kernel.wasm lbm_kernel.c
   Tous les tableaux sont statiques ; JavaScript en crée des vues à partir des pointeurs exportés. */
#include <wasm_simd128.h>

#define MAXN (800 * 400)
#define MAXNY 512
#define MAXL 65536

typedef v128_t V;

static float F0[9 * MAXN] __attribute__((aligned(16)));
static float G0[9 * MAXN] __attribute__((aligned(16)));
static float rho[MAXN] __attribute__((aligned(16)));
static float ux[MAXN] __attribute__((aligned(16)));
static float uy[MAXN] __attribute__((aligned(16)));
static float sponge[MAXN] __attribute__((aligned(16)));
static float dmp[MAXN] __attribute__((aligned(16)));    /* amortissement de Smagorinsky près des parois (0..1) */
static float wtau[MAXN] __attribute__((aligned(16)));   /* temps de relaxation plancher (sol plat) */
static unsigned char solid[MAXN] __attribute__((aligned(16)));
static int linkX[MAXL], linkB[MAXL];
static unsigned char linkD[MAXL], linkO[MAXL];          /* direction, propriétaire : 0 aile avant, 1 aile arrière, 2 sol */
static float linkQ[MAXL];
static float nU[MAXNY], nV[MAXNY];                      /* bruit de turbulence à l'entrée, par ligne */
/* paramètres : 0 tau0, 1 csT, 2 omOdd, 3 uMax, 4 U0, 5 V0, 6 turb, 7-8 pivot aile avant, 9 vitesse du sol,
   10-11 pivot aile arrière, 16..24 équilibre du vent feqInf[9] */
static float par[32];
/* résultats : 0-2 Fx, Fy, Mz aile avant ; 3 nombre de blocs écrêtés ; 4-6 Fx, Fy, Mz aile arrière */
static double res[16];
static float *f = F0, *g = G0;
static int NX, NY, N, nLinks;

/* fumée : densité sm, étiquette hu, tampons d'advection et lignes concernées */
static float sm[MAXN] __attribute__((aligned(16)));
static float hu[MAXN] __attribute__((aligned(16)));
static float smA[MAXN] __attribute__((aligned(16)));
static float smB[MAXN] __attribute__((aligned(16)));
static float sm2[MAXN] __attribute__((aligned(16)));
static float hu2[MAXN] __attribute__((aligned(16)));
static unsigned char rowAny[MAXNY], row4[MAXNY], row8[MAXNY], row12[MAXNY];

#define EXP __attribute__((visibility("default")))

/* sans bibliothèque standard : l'éditeur de liens peut appeler ces deux fonctions */
void *memset(void *d, int c, unsigned long n) { unsigned char *p = d; while (n--) *p++ = (unsigned char)c; return d; }
void *memcpy(void *d, const void *s, unsigned long n) { unsigned char *p = d; const unsigned char *q = s; while (n--) *p++ = *q++; return d; }

EXP void init(int nx, int ny) { NX = nx; NY = ny; N = nx * ny; f = F0; g = G0; }
EXP float *p_f0(void) { return F0; }
EXP float *p_g0(void) { return G0; }
EXP float *p_cur(void) { return f; }
EXP float *p_rho(void) { return rho; }
EXP float *p_ux(void) { return ux; }
EXP float *p_uy(void) { return uy; }
EXP float *p_sponge(void) { return sponge; }
EXP float *p_dmp(void) { return dmp; }
EXP float *p_wtau(void) { return wtau; }
EXP unsigned char *p_solid(void) { return solid; }
EXP int *p_linkX(void) { return linkX; }
EXP int *p_linkB(void) { return linkB; }
EXP unsigned char *p_linkD(void) { return linkD; }
EXP float *p_linkQ(void) { return linkQ; }
EXP unsigned char *p_linkO(void) { return linkO; }
EXP float *p_nU(void) { return nU; }
EXP float *p_nV(void) { return nV; }
EXP float *p_par(void) { return par; }
EXP double *p_res(void) { return res; }
EXP void set_links(int n) { nLinks = n; }
EXP void swap_bufs(void) { float *t = f; f = g; g = t; }
EXP float *p_sm(void) { return sm; }
EXP float *p_hu(void) { return hu; }

static const int CX[9] = {0, 1, 0, -1, 0, 1, -1, -1, 1};
static const int CY[9] = {0, 0, 1, 0, -1, 1, 1, -1, -1};
static const int OPP[9] = {0, 3, 4, 1, 2, 7, 8, 5, 6};
static const float W[9] = {4.0f / 9, 1.0f / 9, 1.0f / 9, 1.0f / 9, 1.0f / 9, 1.0f / 36, 1.0f / 36, 1.0f / 36, 1.0f / 36};

/* renvoie 1 si une densité n'est pas finie ou sort de [0,35 ; 2,2] (divergence) */
EXP int check(void) {
  float lo = 1e9f, hi = -1e9f;
  int bad = 0;
  for (int k = 0; k < N; k++) {
    if (solid[k]) continue;
    float r = rho[k];
    if (!(r == r) || r > 1e6f || r < -1e6f) { bad = 1; break; }
    if (r < lo) lo = r;
    if (r > hi) hi = r;
  }
  if (lo < 0.35f || hi > 2.2f) bad = 1;
  return bad;
}

/* ------------------------------------------------------------------ fumée */

/* advection semi-lagrangienne bilinéaire de src vers out, sur les lignes marquées ;
   lim (facultatif) borne le résultat aux quatre valeurs voisines de lim (BFECC sans oscillation) */
static void advect(float *out, const float *src, float dt, const float *lim, const unsigned char *rows) {
  const int nx = NX, ny = NY;
  const float xmax = (float)nx - 1.001f, ymax = (float)ny - 1.001f;
  for (int j = 0; j < ny; j++) {
    if (!rows[j]) continue;
    for (int i = 0; i < nx; i++) {
      const int k = i + j * nx;
      float x = (float)i - dt * ux[k], y = (float)j - dt * uy[k];
      x = x < 0.0f ? 0.0f : (x > xmax ? xmax : x);
      y = y < 0.0f ? 0.0f : (y > ymax ? ymax : y);
      const int i0 = (int)x, j0 = (int)y;
      const float tx = x - (float)i0, ty = y - (float)j0;
      const int a = i0 + j0 * nx, b = a + 1, c = a + nx, d = c + 1;
      float v = (src[a] * (1.0f - tx) + src[b] * tx) * (1.0f - ty) + (src[c] * (1.0f - tx) + src[d] * tx) * ty;
      if (lim) {
        float lo = lim[a], hi = lim[a];
        if (lim[b] < lo) lo = lim[b]; if (lim[b] > hi) hi = lim[b];
        if (lim[c] < lo) lo = lim[c]; if (lim[c] > hi) hi = lim[c];
        if (lim[d] < lo) lo = lim[d]; if (lim[d] > hi) hi = lim[d];
        v = v < lo ? lo : (v > hi ? hi : v);
      }
      out[k] = v;
    }
  }
}
static void dilate(unsigned char *dst, int r) {
  for (int j = 0; j < NY; j++) {
    int a = j - r < 0 ? 0 : j - r, b = j + r > NY - 1 ? NY - 1 : j + r, any = 0;
    for (int k = a; k <= b && !any; k++) any = rowAny[k];
    dst[j] = (unsigned char)any;
  }
}
/* un pas de fumée : BFECC bornée sur la densité ; l'étiquette (si tagged) suit en simple semi-lagrangien.
   Seules les lignes proches de la fumée sont traitées. */
EXP void smoke_step(float dt, int tagged) {
  const int nx = NX, ny = NY;
  for (int j = 0; j < ny; j++) {
    int any = 0;
    const float *s = sm + j * nx;
    for (int i = 0; i < nx; i++) if (s[i] > 0.0f) { any = 1; break; }
    rowAny[j] = (unsigned char)any;
  }
  dilate(row4, 4); dilate(row8, 8); dilate(row12, 12);
  advect(smA, sm, dt, 0, row12);
  advect(smB, smA, -dt, 0, row8);
  for (int j = 0; j < ny; j++) {
    if (!row8[j]) continue;
    for (int i = 0; i < nx; i++) { const int k = i + j * nx; smB[k] = sm[k] + 0.5f * (sm[k] - smB[k]); }
  }
  advect(sm2, smB, dt, sm, row4);
  if (tagged) advect(hu2, hu, dt, 0, row4);
  for (int j = 0; j < ny; j++) {
    if (!row4[j]) continue;
    if (tagged) for (int i = 0; i < nx; i++) hu[i + j * nx] = hu2[i + j * nx];
    for (int i = 0; i < nx; i++) {
      const int k = i + j * nx;
      const float v = sm2[k] * 0.9995f;
      sm[k] = (solid[k] || v < 0.002f) ? 0.0f : v;
    }
  }
}

/* ------------------------------------------------------------------ un pas de temps */

EXP void step(void) {
  const int nx = NX, ny = NY, n = N;
  float *restrict fp = f, *restrict gp = g;
  const float tau0 = par[0], csT = par[1], OMO = par[2], UM = par[3];
  const float U0 = par[4], V0 = par[5], turb = par[6];
  const float px0 = par[7], py0 = par[8], wallU = par[9], px1 = par[10], py1 = par[11];
  const V vTau0 = wasm_f32x4_splat(tau0), vTau02 = wasm_f32x4_splat(tau0 * tau0), vCsT = wasm_f32x4_splat(csT);
  const V vOMO = wasm_f32x4_splat(OMO), vIUM = wasm_f32x4_splat(1.0f / UM);
  const V vOne = wasm_f32x4_splat(1.0f), vHalf = wasm_f32x4_splat(0.5f), vZero = wasm_f32x4_splat(0.0f);
  const V vThird = wasm_f32x4_splat(1.0f / 3.0f), vRmin = wasm_f32x4_splat(0.3f);
  const V vC07 = wasm_f32x4_splat(0.7f), vE12 = wasm_f32x4_splat(0.12f), vI03 = wasm_f32x4_splat(1.0f / 0.3f);
  const V vThree = wasm_f32x4_splat(3.0f), vOnep5 = wasm_f32x4_splat(1.5f), vTwo = wasm_f32x4_splat(2.0f);
  const V vR0 = wasm_f32x4_splat(4.0f / 9.0f), vR1 = wasm_f32x4_splat(1.0f / 9.0f), vR2 = wasm_f32x4_splat(1.0f / 36.0f);
  const V fi0 = wasm_f32x4_splat(par[16]), fi1 = wasm_f32x4_splat(par[17]), fi2 = wasm_f32x4_splat(par[18]),
          fi3 = wasm_f32x4_splat(par[19]), fi4 = wasm_f32x4_splat(par[20]), fi5 = wasm_f32x4_splat(par[21]),
          fi6 = wasm_f32x4_splat(par[22]), fi7 = wasm_f32x4_splat(par[23]), fi8 = wasm_f32x4_splat(par[24]);
  double nClamp = 0;

  /* 1) collision (sur place), quatre cellules à la fois */
  for (int idx = 0; idx < n; idx += 4) {
    const unsigned int sw = *(const unsigned int *)(solid + idx);
    if (sw == 0x01010101u) {  /* quatre cellules solides : rien à faire */
      wasm_v128_store(rho + idx, vOne); wasm_v128_store(ux + idx, vZero); wasm_v128_store(uy + idx, vZero);
      continue;
    }
    V f0 = wasm_v128_load(fp + idx), f1 = wasm_v128_load(fp + n + idx), f2 = wasm_v128_load(fp + 2 * n + idx),
      f3 = wasm_v128_load(fp + 3 * n + idx), f4 = wasm_v128_load(fp + 4 * n + idx), f5 = wasm_v128_load(fp + 5 * n + idx),
      f6 = wasm_v128_load(fp + 6 * n + idx), f7 = wasm_v128_load(fp + 7 * n + idx), f8 = wasm_v128_load(fp + 8 * n + idx);
    const V o0 = f0, o1 = f1, o2 = f2, o3 = f3, o4 = f4, o5 = f5, o6 = f6, o7 = f7, o8 = f8;
    V msk = vZero;
    if (sw) {
      const V s8 = wasm_v128_load32_zero(solid + idx);
      msk = wasm_i32x4_ne(wasm_u32x4_extend_low_u16x8(wasm_u16x8_extend_low_u8x16(s8)), wasm_i32x4_splat(0));
    }
    V r = wasm_f32x4_add(wasm_f32x4_add(wasm_f32x4_add(f0, f1), wasm_f32x4_add(f2, f3)),
                         wasm_f32x4_add(wasm_f32x4_add(f4, f5), wasm_f32x4_add(wasm_f32x4_add(f6, f7), f8)));
    r = wasm_f32x4_pmax(vRmin, r);
    const V ir = wasm_f32x4_div(vOne, r);
    V u = wasm_f32x4_mul(wasm_f32x4_add(wasm_f32x4_sub(wasm_f32x4_sub(wasm_f32x4_add(wasm_f32x4_sub(f1, f3), f5), f6), f7), f8), ir);
    V v = wasm_f32x4_mul(wasm_f32x4_sub(wasm_f32x4_sub(wasm_f32x4_add(wasm_f32x4_add(wasm_f32x4_sub(f2, f4), f5), f6), f7), f8), ir);
    V uu = wasm_f32x4_mul(u, u), vv = wasm_f32x4_mul(v, v);
    /* moments d'ordre 2 hors équilibre */
    const V s58 = wasm_f32x4_add(wasm_f32x4_add(f5, f6), wasm_f32x4_add(f7, f8));
    const V pxx = wasm_f32x4_sub(wasm_f32x4_add(wasm_f32x4_add(f1, f3), s58), wasm_f32x4_mul(r, wasm_f32x4_add(vThird, uu)));
    const V pyy = wasm_f32x4_sub(wasm_f32x4_add(wasm_f32x4_add(f2, f4), s58), wasm_f32x4_mul(r, wasm_f32x4_add(vThird, vv)));
    const V pxy = wasm_f32x4_sub(wasm_f32x4_add(wasm_f32x4_sub(f5, f6), wasm_f32x4_sub(f7, f8)), wasm_f32x4_mul(r, wasm_f32x4_mul(u, v)));
    /* garde-fou : viscosité locale croissante au-delà de 0,7 uMax, vitesse plafonnée à uMax */
    const V rr = wasm_f32x4_mul(wasm_f32x4_sqrt(wasm_f32x4_add(uu, vv)), vIUM);
    const V zc = wasm_f32x4_pmin(vOne, wasm_f32x4_pmax(vZero, wasm_f32x4_mul(wasm_f32x4_sub(rr, vC07), vI03)));
    const V extra = wasm_f32x4_mul(vE12, wasm_f32x4_mul(zc, zc));
    if (wasm_v128_any_true(wasm_f32x4_gt(rr, vOne))) {
      const V kk = wasm_f32x4_div(vOne, wasm_f32x4_pmax(rr, vOne));
      u = wasm_f32x4_mul(u, kk); v = wasm_f32x4_mul(v, kk);
      uu = wasm_f32x4_mul(u, u); vv = wasm_f32x4_mul(v, v);
      nClamp += 1.0;
    }
    /* viscosité de sous-maille (Smagorinsky), amortie près des parois, plancher de stabilité */
    const V Q = wasm_f32x4_sqrt(wasm_f32x4_add(wasm_f32x4_add(wasm_f32x4_mul(pxx, pxx), wasm_f32x4_mul(pyy, pyy)),
                                               wasm_f32x4_mul(vTwo, wasm_f32x4_mul(pxy, pxy))));
    const V dm = wasm_v128_load(dmp + idx);
    V tau = wasm_f32x4_add(wasm_f32x4_mul(vHalf, wasm_f32x4_add(vTau0, wasm_f32x4_sqrt(wasm_f32x4_add(vTau02,
              wasm_f32x4_mul(wasm_f32x4_mul(vCsT, dm), wasm_f32x4_mul(Q, ir)))))), extra);
    tau = wasm_f32x4_pmax(tau, wasm_v128_load(wtau + idx));
    const V op = wasm_f32x4_div(vOne, tau);
    const V om = wasm_f32x4_pmin(op, vOMO);
    const V usq = wasm_f32x4_mul(vOnep5, wasm_f32x4_add(uu, vv));
    const V ra = wasm_f32x4_mul(r, vR1), rb = wasm_f32x4_mul(r, vR2);
    /* repos */
    f0 = wasm_f32x4_sub(f0, wasm_f32x4_mul(op, wasm_f32x4_sub(f0, wasm_f32x4_mul(wasm_f32x4_mul(r, vR0), wasm_f32x4_sub(vOne, usq)))));
    /* paires opposées : partie paire relaxée par op (viscosité), impaire par om */
#define PAIR(A, B, CU, RR)                                                                                  \
  {                                                                                                          \
    const V cu = (CU);                                                                                       \
    const V e = wasm_f32x4_mul(RR, wasm_f32x4_sub(wasm_f32x4_add(vOne, wasm_f32x4_mul(vHalf, wasm_f32x4_mul(cu, cu))), usq)); \
    const V o = wasm_f32x4_mul(RR, cu);                                                                      \
    const V fp_ = wasm_f32x4_sub(wasm_f32x4_mul(vHalf, wasm_f32x4_add(A, B)), e);                            \
    const V fm_ = wasm_f32x4_sub(wasm_f32x4_mul(vHalf, wasm_f32x4_sub(A, B)), o);                            \
    const V a_ = wasm_f32x4_mul(op, fp_), b_ = wasm_f32x4_mul(om, fm_);                                      \
    A = wasm_f32x4_sub(A, wasm_f32x4_add(a_, b_));                                                           \
    B = wasm_f32x4_sub(B, wasm_f32x4_sub(a_, b_));                                                           \
  }
    PAIR(f1, f3, wasm_f32x4_mul(vThree, u), ra)
    PAIR(f2, f4, wasm_f32x4_mul(vThree, v), ra)
    PAIR(f5, f7, wasm_f32x4_mul(vThree, wasm_f32x4_add(u, v)), rb)
    PAIR(f6, f8, wasm_f32x4_mul(vThree, wasm_f32x4_sub(v, u)), rb)
#undef PAIR
    /* éponge : rappel vers l'équilibre du vent */
    const V sp = wasm_v128_load(sponge + idx);
    f0 = wasm_f32x4_add(f0, wasm_f32x4_mul(sp, wasm_f32x4_sub(fi0, f0)));
    f1 = wasm_f32x4_add(f1, wasm_f32x4_mul(sp, wasm_f32x4_sub(fi1, f1)));
    f2 = wasm_f32x4_add(f2, wasm_f32x4_mul(sp, wasm_f32x4_sub(fi2, f2)));
    f3 = wasm_f32x4_add(f3, wasm_f32x4_mul(sp, wasm_f32x4_sub(fi3, f3)));
    f4 = wasm_f32x4_add(f4, wasm_f32x4_mul(sp, wasm_f32x4_sub(fi4, f4)));
    f5 = wasm_f32x4_add(f5, wasm_f32x4_mul(sp, wasm_f32x4_sub(fi5, f5)));
    f6 = wasm_f32x4_add(f6, wasm_f32x4_mul(sp, wasm_f32x4_sub(fi6, f6)));
    f7 = wasm_f32x4_add(f7, wasm_f32x4_mul(sp, wasm_f32x4_sub(fi7, f7)));
    f8 = wasm_f32x4_add(f8, wasm_f32x4_mul(sp, wasm_f32x4_sub(fi8, f8)));
    if (sw) {  /* les cellules solides gardent leurs valeurs */
      f0 = wasm_v128_bitselect(o0, f0, msk); f1 = wasm_v128_bitselect(o1, f1, msk); f2 = wasm_v128_bitselect(o2, f2, msk);
      f3 = wasm_v128_bitselect(o3, f3, msk); f4 = wasm_v128_bitselect(o4, f4, msk); f5 = wasm_v128_bitselect(o5, f5, msk);
      f6 = wasm_v128_bitselect(o6, f6, msk); f7 = wasm_v128_bitselect(o7, f7, msk); f8 = wasm_v128_bitselect(o8, f8, msk);
      r = wasm_v128_bitselect(vOne, r, msk); u = wasm_v128_bitselect(vZero, u, msk); v = wasm_v128_bitselect(vZero, v, msk);
    }
    wasm_v128_store(rho + idx, r); wasm_v128_store(ux + idx, u); wasm_v128_store(uy + idx, v);
    wasm_v128_store(fp + idx, f0); wasm_v128_store(fp + n + idx, f1); wasm_v128_store(fp + 2 * n + idx, f2);
    wasm_v128_store(fp + 3 * n + idx, f3); wasm_v128_store(fp + 4 * n + idx, f4); wasm_v128_store(fp + 5 * n + idx, f5);
    wasm_v128_store(fp + 6 * n + idx, f6); wasm_v128_store(fp + 7 * n + idx, f7); wasm_v128_store(fp + 8 * n + idx, f8);
  }

  /* 2) propagation (tirée), lignes 1..ny-2 entières ; les bords sont réécrits par les conditions aux limites */
  for (int d = 0; d < 9; d++) {
    const int off = CX[d] + CY[d] * nx;
    const float *restrict src = fp + d * n - off;
    float *restrict dst = gp + d * n;
    for (int idx = nx; idx < n - nx; idx += 4) wasm_v128_store(dst + idx, wasm_v128_load(src + idx));
  }

  /* 3) parois courbes (Bouzidi) ; efforts par échange de quantité de mouvement, par aile ; sol mobile */
  double Fx0 = 0, Fy0 = 0, M0 = 0, Fx1 = 0, Fy1 = 0, M1 = 0;
  for (int k = 0; k < nLinks; k++) {
    const int x = linkX[k], d = linkD[k], ow = linkO[k];
    const float q = linkQ[k];
    const int od = OPP[d];
    const float fi = fp[d * n + x];
    float val;
    if (q < 0.5f) {
      const int xb = linkB[k];
      const float fb = xb >= 0 ? fp[d * n + xb] : fi;
      val = 2.0f * q * fi + (1.0f - 2.0f * q) * fb;
    } else {
      val = fi / (2.0f * q) + ((2.0f * q - 1.0f) / (2.0f * q)) * fp[od * n + x];
    }
    if (ow == 2) {  /* sol : paroi mobile à la vitesse wallU, pas d'effort mesuré */
      gp[od * n + x] = val - 6.0f * W[d] * (float)CX[d] * wallU;
      continue;
    }
    gp[od * n + x] = val;
    if (ow > 1) continue;
    const float m = fi + val;
    const int yj = x / nx, xi = x - yj * nx;
    const float px = ow ? px1 : px0, py = ow ? py1 : py0;
    const float rx = (float)xi + 0.5f * q * (float)CX[d] - px, ry = (float)yj + 0.5f * q * (float)CY[d] - py;
    const double mz = (double)(rx * (float)CY[d] * m - (float)CX[d] * m * ry);
    if (ow) { Fx1 += (double)(m * (float)CX[d]); Fy1 += (double)(m * (float)CY[d]); M1 += mz; }
    else { Fx0 += (double)(m * (float)CX[d]); Fy0 += (double)(m * (float)CY[d]); M0 += mz; }
  }
  res[0] = Fx0; res[1] = Fy0; res[2] = M0; res[3] = nClamp; res[4] = Fx1; res[5] = Fy1; res[6] = M1;

  /* 4) conditions aux limites : entrée à vitesse imposée (avec turbulence), sortie par recopie,
        haut et bas à l'équilibre du vent */
  for (int j = 0; j < ny; j++) {
    const int idx = j * nx;
    const float uin = U0 * (1.0f + turb * nU[j]), vin = V0 + U0 * turb * nV[j];
    const float usq = 1.5f * (uin * uin + vin * vin);
    for (int i = 0; i < 9; i++) {
      const float cu = 3.0f * ((float)CX[i] * uin + (float)CY[i] * vin);
      gp[i * n + idx] = W[i] * (1.0f + cu + 0.5f * cu * cu - usq);
    }
    const int o = idx + nx - 1;
    for (int i = 0; i < 9; i++) gp[i * n + o] = gp[i * n + o - 1];
  }
  for (int i = 0; i < nx; i++) {
    const int a = i, b = i + (ny - 1) * nx;
    for (int d = 0; d < 9; d++) { gp[d * n + a] = par[16 + d]; gp[d * n + b] = par[16 + d]; }
  }
  f = gp; g = fp;
}
