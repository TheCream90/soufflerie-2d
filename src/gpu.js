/* ------------------------------------------------------------------
   Soufflerie 2D : moteur de calcul sur carte graphique (WebGL2).
   Même schéma que lbm.js (D2Q9, deux temps de relaxation, Smagorinsky amorti à la paroi,
   parois courbes de Bouzidi, sol mobile, éponge), exécuté en un seul passage par pas de temps :
   propagation (pull) + parois + conditions aux limites + collision.
   La grille de calcul est K fois plus fine que la grille d'affichage (NX x NY) ; les champs
   relus par le processeur (particules, lignes de courant, sonde) sont ramenés à la grille d'affichage.
   Unités : le temps est compté en « pas de la grille d'affichage » (K pas fins), les efforts
   sont ramenés à cette grille, de sorte que l'interface ne voit aucune différence avec le moteur CPU.
------------------------------------------------------------------ */

function gpuSupport() {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    if (!gl) return { ok: false, why: 'WebGL2 absent' };
    if (!gl.getExtension('EXT_color_buffer_float')) return { ok: false, why: 'rendu flottant absent' };
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const name = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
    const soft = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
    const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const lose = gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext();
    return { ok: true, soft, name, maxTex };
  } catch (e) { return { ok: false, why: String(e) }; }
}

function createGPULBM(NXc, NYc, K, canvas, opts) {
  opts = opts || {};
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
  if (!gl) throw new Error('WebGL2 indisponible');
  if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('rendu flottant indisponible');
  const linF = !!gl.getExtension('OES_texture_float_linear');
  const NX = NXc * K, NY = NYc * K, N = NX * NY;             // grille fine
  const Nc = NXc * NYc;
  if (NX > gl.getParameter(gl.MAX_TEXTURE_SIZE) || NY > gl.getParameter(gl.MAX_TEXTURE_SIZE)) throw new Error('grille trop grande pour la carte graphique');

  /* ---------------- outils WebGL ---------------- */
  const HDR = '#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\n';
  const VS = HDR + 'void main(){ vec2 p = vec2((gl_VertexID & 1) << 2, (gl_VertexID & 2) << 1); gl_Position = vec4(p - 1.0, 0.0, 1.0); }\n';
  // Compilation sans attente : avec KHR_parallel_shader_compile, le pilote compile en tâche de fond
  // et la page reste fluide ; les programmes ne sont vérifiés qu'une fois prêts (S.poll).
  const PAR = gl.getExtension('KHR_parallel_shader_compile');
  const OWN = { tex: [], fb: [], prog: [], sh: [] };            // tout ce qui est créé, pour le libérer explicitement
  function sh(type, src) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); OWN.sh.push(s); return s; }
  function prog(fs) {
    const p = gl.createProgram(), v = sh(gl.VERTEX_SHADER, VS), f = sh(gl.FRAGMENT_SHADER, HDR + fs);
    OWN.prog.push(p);
    gl.attachShader(p, v); gl.attachShader(p, f);
    gl.linkProgram(p);
    return { p, v, f, U: {} };
  }
  function finalize(P) {
    if (!gl.getProgramParameter(P.p, gl.LINK_STATUS)) {
      const log = gl.getShaderInfoLog(P.f) || gl.getShaderInfoLog(P.v) || gl.getProgramInfoLog(P.p);
      throw new Error('shader : ' + log);
    }
    const n = gl.getProgramParameter(P.p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(P.p, i); const nm = a.name.replace(/\[0\]$/, ''); P.U[nm] = gl.getUniformLocation(P.p, a.name); }
  }
  function tex(w, h, ifmt, fmt, type, filter, data) {
    const t = gl.createTexture(); OWN.tex.push(t);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, ifmt, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (data) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, fmt, type, data);
    return t;
  }
  const NEAR = gl.NEAREST, LIN = gl.LINEAR, FLIN = linF ? gl.LINEAR : gl.NEAREST;
  function fbo(texs) {
    const f = gl.createFramebuffer(); OWN.fb.push(f);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    const bufs = [];
    texs.forEach((t, i) => { gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0); bufs.push(gl.COLOR_ATTACHMENT0 + i); });
    gl.drawBuffers(bufs);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('framebuffer incomplet');
    return f;
  }
  let curUnit = 0;
  function use(P) { gl.useProgram(P.p); curUnit = 0; }
  function bindT(P, name, t) {
    gl.activeTexture(gl.TEXTURE0 + curUnit); gl.bindTexture(gl.TEXTURE_2D, t);
    if (P.U[name] !== undefined && P.U[name] !== null) gl.uniform1i(P.U[name], curUnit);
    curUnit++;
  }
  const u1 = (P, n, v) => { if (P.U[n]) gl.uniform1f(P.U[n], v); };
  const u1i = (P, n, v) => { if (P.U[n]) gl.uniform1i(P.U[n], v); };
  const u2 = (P, n, a, b) => { if (P.U[n]) gl.uniform2f(P.U[n], a, b); };
  const u2i = (P, n, a, b) => { if (P.U[n]) gl.uniform2i(P.U[n], a, b); };
  const draw = (f, w, h) => { gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.viewport(0, 0, w, h); gl.drawArrays(gl.TRIANGLES, 0, 3); };

  /* ---------------- code GLSL commun ---------------- */
  const COMMON = `
const ivec2 C[9] = ivec2[9](ivec2(0,0), ivec2(1,0), ivec2(0,1), ivec2(-1,0), ivec2(0,-1), ivec2(1,1), ivec2(-1,1), ivec2(-1,-1), ivec2(1,-1));
const int OPP[9] = int[9](0,3,4,1,2,7,8,5,6);
const float W[9] = float[9](0.4444444444, 0.1111111111, 0.1111111111, 0.1111111111, 0.1111111111, 0.0277777778, 0.0277777778, 0.0277777778, 0.0277777778);
uniform sampler2D uT0, uT1, uT2, uG;
uniform ivec2 uSize;
uniform float uWallU;
uniform int uMot;          // aile avant en mouvement
uniform float uOm, uVy;    // vitesse de rotation (rad par pas fin, positif = cabrer), translation verticale
uniform vec2 uPv;          // pivot (grille fine)
vec2 wallVel(vec2 x){ return vec2(uOm * (x.y - uPv.y), -uOm * (x.x - uPv.x) + uVy); }
float fAt(ivec2 p, int d){
  if (d < 4) return texelFetch(uT0, p, 0)[d];
  if (d < 8) return texelFetch(uT1, p, 0)[d - 4];
  return texelFetch(uT2, p, 0).x;
}
float feq(int i, float r, float u, float v){
  float cu = 3.0 * (float(C[i].x) * u + float(C[i].y) * v);
  return W[i] * r * (1.0 + cu + 0.5 * cu * cu - 1.5 * (u * u + v * v));
}
// valeur renvoyée par la paroi sur la liaison p -> p + C[dd] (Bouzidi + sol mobile). g* : (sdf, propriétaire, solide, tau plancher)
float linkVal(ivec2 p, int dd, vec4 gp, vec4 gs, out float q, out float fi){
  fi = fAt(p, dd);
  float df = gp.x, ds = gs.x;
  q = 0.5;
  if (df > 0.0 && ds <= 0.0) q = df / (df - ds);
  q = clamp(q, 0.06, 1.0);
  float val;
  if (q < 0.5) {
    ivec2 xb = p - C[dd];
    float fb = fi;
    if (xb.x > 0 && xb.x < uSize.x - 1 && xb.y > 0 && xb.y < uSize.y - 1 && texelFetch(uG, xb, 0).z < 0.5) fb = fAt(xb, dd);
    val = 2.0 * q * fi + (1.0 - 2.0 * q) * fb;
  } else {
    val = fi / (2.0 * q) + ((2.0 * q - 1.0) / (2.0 * q)) * fAt(p, OPP[dd]);
  }
  if (gs.y > 1.5) val -= 6.0 * W[dd] * float(C[dd].x) * uWallU;
  else if (uMot > 0 && gs.y < 0.5) val -= 6.0 * W[dd] * dot(vec2(C[dd]), wallVel(vec2(p) + q * vec2(C[dd]))) * (q < 0.5 ? 1.0 : 0.5 / q);
  return val;
}
`;

  /* ---------------- pas de temps : propagation + parois + CL + collision ---------------- */
  const FS_STEP = COMMON + `
uniform float uTau0, uCsT, uOmO, uUM, uTurb, uInvL2, uDampOn;
uniform vec2 uU;
uniform int uWR, uWT, uSpB;
uniform sampler2D uNoise;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
layout(location = 2) out vec4 o2;

void gather(ivec2 p, out float f[9]){
  vec4 gp = texelFetch(uG, p, 0);
  for (int d = 0; d < 9; d++) {
    ivec2 xs = p - C[d];
    vec4 gs = texelFetch(uG, xs, 0);
    if (gs.z < 0.5) f[d] = fAt(xs, d);
    else { float q, fi; f[d] = linkVal(p, OPP[d], gp, gs, q, fi); }
  }
}
void pr(inout float A, inout float B, float cu, float R, float op, float om, float usq){
  float e = R * (1.0 + 0.5 * cu * cu - usq);
  float o = R * cu;
  float fp = 0.5 * (A + B) - e;
  float fm = 0.5 * (A - B) - o;
  float a = op * fp, b = om * fm;
  A -= a + b; B -= a - b;
}
void collide(inout float f[9], ivec2 p, vec4 g){
  float r = 0.0;
  for (int i = 0; i < 9; i++) r += f[i];
  r = max(r, 0.3);
  float ir = 1.0 / r;
  float u = (f[1] - f[3] + f[5] - f[6] - f[7] + f[8]) * ir;
  float v = (f[2] - f[4] + f[5] + f[6] - f[7] - f[8]) * ir;
  float uu = u * u, vv = v * v;
  float pxx = f[1] + f[3] + f[5] + f[6] + f[7] + f[8] - r * (0.3333333333 + uu);
  float pyy = f[2] + f[4] + f[5] + f[6] + f[7] + f[8] - r * (0.3333333333 + vv);
  float pxy = f[5] - f[6] + f[7] - f[8] - r * u * v;
  float extra = 0.0, sq = uu + vv;
  if (sq > uUM * uUM * 0.49) {
    float rr = sqrt(sq) / uUM;
    if (rr > 1.0) { float k = 1.0 / rr; u *= k; v *= k; uu = u * u; vv = v * v; extra = 0.12; }
    else { float z = (rr - 0.7) / 0.3; extra = 0.12 * z * z; }
  }
  float Q = sqrt(pxx * pxx + pyy * pyy + 2.0 * pxy * pxy);
  float d = max(g.x, 0.0);
  float dm = (uDampOn > 0.5 && g.x < 60.0) ? 1.0 - exp(-d * d * uInvL2) : 1.0;
  float tau = 0.5 * (uTau0 + sqrt(uTau0 * uTau0 + uCsT * dm * Q * ir)) + extra;
  tau = max(tau, g.w);
  float op = 1.0 / tau, om = min(op, uOmO);
  float usq = 1.5 * (uu + vv);
  float ra = r * 0.1111111111, rb = r * 0.0277777778;
  f[0] -= op * (f[0] - r * 0.4444444444 * (1.0 - usq));
  pr(f[1], f[3], 3.0 * u, ra, op, om, usq);
  pr(f[2], f[4], 3.0 * v, ra, op, om, usq);
  pr(f[5], f[7], 3.0 * (u + v), rb, op, om, usq);
  pr(f[6], f[8], 3.0 * (v - u), rb, op, om, usq);
  float sp = 0.0;
  if (p.x > uSize.x - uWR) { float a = float(p.x - (uSize.x - uWR)) / float(uWR); sp = max(sp, 0.16 * a * a); }
  if (uSpB > 0 && p.y < uWT) { float a = float(uWT - p.y) / float(uWT); sp = max(sp, 0.12 * a * a); }
  if (p.y > uSize.y - 1 - uWT) { float a = float(p.y - (uSize.y - 1 - uWT)) / float(uWT); sp = max(sp, 0.12 * a * a); }
  if (sp > 0.0) for (int i = 0; i < 9; i++) f[i] += sp * (feq(i, 1.0, uU.x, uU.y) - f[i]);
}
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 g = texelFetch(uG, p, 0);
  float f[9];
  if (g.z > 0.5 || p.y == 0 || p.y == uSize.y - 1) {
    // cellule solide : équilibre au vent, ou à la vitesse de la paroi si l'aile bouge (cellule prête à être libérée)
    bool mov = g.z > 0.5 && uMot > 0 && g.y < 0.5;
    vec2 us = mov ? wallVel(vec2(p)) : uU;
    // aile en mouvement : densité reprise de l'air voisin, pour qu'une cellule libérée ne crée pas d'onde de pression
    float r0 = 1.0;
    if (mov) {
      float sr = 0.0, nr = 0.0;
      for (int d = 1; d < 9; d++) {
        ivec2 q = p + C[d];
        if (texelFetch(uG, q, 0).z < 0.5) {
          vec4 a0 = texelFetch(uT0, q, 0), a1 = texelFetch(uT1, q, 0);
          sr += a0.x + a0.y + a0.z + a0.w + a1.x + a1.y + a1.z + a1.w + texelFetch(uT2, q, 0).x; nr += 1.0;
        }
      }
      if (nr > 0.0) r0 = clamp(sr / nr, 0.3, 2.0);
    }
    for (int i = 0; i < 9; i++) f[i] = feq(i, r0, us.x, us.y);
    if (g.z > 0.5) { o0 = vec4(f[0], f[1], f[2], f[3]); o1 = vec4(f[4], f[5], f[6], f[7]); o2 = vec4(f[8], 0.0, 0.0, 0.0); return; }
  } else if (p.x == 0) {
    vec2 nz = uTurb > 0.0 ? texelFetch(uNoise, ivec2(p.y, 0), 0).xy : vec2(0.0);
    float u = uU.x * (1.0 + uTurb * nz.x), v = uU.y + uU.x * uTurb * nz.y;
    for (int i = 0; i < 9; i++) f[i] = feq(i, 1.0, u, v);
  } else if (p.x == uSize.x - 1) {
    ivec2 q = p - ivec2(1, 0);
    if (texelFetch(uG, q, 0).z > 0.5) { for (int i = 0; i < 9; i++) f[i] = feq(i, 1.0, uU.x, uU.y); }
    else gather(q, f);
  } else gather(p, f);
  collide(f, p, g);
  o0 = vec4(f[0], f[1], f[2], f[3]); o1 = vec4(f[4], f[5], f[6], f[7]); o2 = vec4(f[8], 0.0, 0.0, 0.0);
}
`;

  /* ---------------- initialisation à l'équilibre ---------------- */
  const FS_INIT = COMMON + `
uniform vec2 uU;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
layout(location = 2) out vec4 o2;
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy);
  float s = texelFetch(uG, p, 0).z > 0.5 ? 0.0 : 1.0;
  float f[9];
  for (int i = 0; i < 9; i++) f[i] = feq(i, 1.0, uU.x * s, uU.y * s);
  o0 = vec4(f[0], f[1], f[2], f[3]); o1 = vec4(f[4], f[5], f[6], f[7]); o2 = vec4(f[8], 0.0, 0.0, 0.0);
}
`;

  /* ---------------- efforts : échange de quantité de mouvement, sommé par blocs de 8 x 8 ---------------- */
  const FS_FORCE = COMMON + `
uniform vec2 uP0, uP1;
uniform int uBlk;
layout(location = 0) out vec4 F0;
layout(location = 1) out vec4 F1;
void main(){
  ivec2 o = ivec2(gl_FragCoord.xy) * 8;
  vec3 a0 = vec3(0.0), a1 = vec3(0.0);
  for (int y = 0; y < uBlk; y++) for (int x = 0; x < uBlk; x++) {
    ivec2 p = o + ivec2(x, y);
    if (p.x < 1 || p.y < 1 || p.x > uSize.x - 2 || p.y > uSize.y - 2) continue;
    vec4 gp = texelFetch(uG, p, 0);
    if (gp.z > 0.5) continue;
    for (int d = 1; d < 9; d++) {
      vec4 gs = texelFetch(uG, p + C[d], 0);
      if (gs.z < 0.5 || gs.y > 1.5) continue;
      float q, fi;
      float val = linkVal(p, d, gp, gs, q, fi);
      float m = fi + val;
      bool two = gs.y > 0.5;
      vec2 piv = two ? uP1 : uP0;
      float cx = float(C[d].x), cy = float(C[d].y);
      float rx = float(p.x) + 0.5 * q * cx - piv.x, ry = float(p.y) + 0.5 * q * cy - piv.y;
      vec3 c = vec3(cx * m, cy * m, rx * cy * m - ry * cx * m);
      if (two) a1 += c; else a0 += c;
    }
  }
  F0 = vec4(a0, 0.0); F1 = vec4(a1, 0.0);
}
`;
  const FS_REDUCE = `
uniform sampler2D uA, uB;
uniform ivec2 uIn;
uniform int uBlk;
layout(location = 0) out vec4 R0;
layout(location = 1) out vec4 R1;
void main(){
  ivec2 o = ivec2(gl_FragCoord.xy) * 8;
  vec4 s0 = vec4(0.0), s1 = vec4(0.0);
  for (int y = 0; y < uBlk; y++) for (int x = 0; x < uBlk; x++) {
    ivec2 q = o + ivec2(x, y);
    if (q.x < uIn.x && q.y < uIn.y) { s0 += texelFetch(uA, q, 0); s1 += texelFetch(uB, q, 0); }
  }
  R0 = s0; R1 = s1;
}
`;

  // moyenne temporelle glissante des champs (grille fine)
  const FS_MEAN = `
uniform sampler2D uA, uB;
uniform float uAl;
out vec4 o;
void main(){ ivec2 p = ivec2(gl_FragCoord.xy); o = mix(texelFetch(uA, p, 0), texelFetch(uB, p, 0), uAl); }
`;
  // reprise d'un écoulement : champ grossier (rho, u, v) interpolé sur la grille fine, puis équilibre local
  const FS_INITM = COMMON + `
uniform sampler2D uC;
uniform int uK;
uniform ivec2 uCs;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
layout(location = 2) out vec4 o2;
vec4 bil(sampler2D t, vec2 x, ivec2 n){
  x = clamp(x, vec2(0.0), vec2(n) - 1.001);
  ivec2 i = ivec2(floor(x)); vec2 f = x - vec2(i);
  return mix(mix(texelFetch(t, i, 0), texelFetch(t, i + ivec2(1, 0), 0), f.x), mix(texelFetch(t, i + ivec2(0, 1), 0), texelFetch(t, i + ivec2(1, 1), 0), f.x), f.y);
}
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 c = bil(uC, (vec2(p) + 0.5) / float(uK) - 0.5, uCs);
  bool sol = texelFetch(uG, p, 0).z > 0.5;
  float r = sol ? 1.0 : clamp(c.x, 0.5, 1.5), u = sol ? 0.0 : c.y, v = sol ? 0.0 : c.z;
  float f[9];
  for (int i = 0; i < 9; i++) f[i] = feq(i, r, u, v);
  o0 = vec4(f[0], f[1], f[2], f[3]); o1 = vec4(f[4], f[5], f[6], f[7]); o2 = vec4(f[8], 0.0, 0.0, 0.0);
}
`;
  const FS_SMINIT = `
uniform sampler2D uC;
uniform int uK;
uniform ivec2 uCs;
out vec4 o;
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec2 x = clamp((vec2(p) + 0.5) / float(uK) - 0.5, vec2(0.0), vec2(uCs) - 1.001);
  ivec2 i = ivec2(floor(x)); vec2 f = x - vec2(i);
  vec4 a = mix(mix(texelFetch(uC, i, 0), texelFetch(uC, i + ivec2(1, 0), 0), f.x), mix(texelFetch(uC, i + ivec2(0, 1), 0), texelFetch(uC, i + ivec2(1, 1), 0), f.x), f.y);
  o = vec4(a.x, a.y, 0.0, 0.0);
}
`;

  // accumulateur 1 x 1 : somme des efforts échantillonnés pendant l'image
  const FS_ACC = `
uniform sampler2D uA, uB, uL0, uL1;
layout(location = 0) out vec4 R0;
layout(location = 1) out vec4 R1;
void main(){
  R0 = texelFetch(uA, ivec2(0), 0) + texelFetch(uL0, ivec2(0), 0);
  R1 = texelFetch(uB, ivec2(0), 0) + texelFetch(uL1, ivec2(0), 0);
}
`;

  /* ---------------- champs macroscopiques ---------------- */
  const FS_MACRO = COMMON + `
out vec4 o;
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy);
  if (texelFetch(uG, p, 0).z > 0.5) { o = vec4(1.0, 0.0, 0.0, 1.0); return; }
  vec4 a = texelFetch(uT0, p, 0), b = texelFetch(uT1, p, 0);
  float f8 = texelFetch(uT2, p, 0).x;
  float r = a.x + a.y + a.z + a.w + b.x + b.y + b.z + b.w + f8;
  float ir = 1.0 / max(r, 0.3);
  float u = (a.y - a.w + b.y - b.z - b.w + f8) * ir;   // f1 - f3 + f5 - f6 - f7 + f8
  float v = (a.z - b.x + b.y + b.z - b.w - f8) * ir;               // f2 - f4 + f5 + f6 - f7 - f8
  o = vec4(r, u, v, 0.0);
}
`;
  const FS_DOWN = `
uniform sampler2D uM;
uniform int uK;
out vec4 o;
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy) * uK;
  vec3 acc = vec3(0.0); float w = 0.0;
  for (int y = 0; y < uK; y++) for (int x = 0; x < uK; x++) {
    vec4 m = texelFetch(uM, p + ivec2(x, y), 0);
    float wt = 1.0 - m.w;
    acc += wt * m.xyz; w += wt;
  }
  o = w > 0.0 ? vec4(acc / w, w / float(uK * uK)) : vec4(1.0, 0.0, 0.0, 0.0);
}
`;

  /* ---------------- fumée (scalaire passif, BFECC) ---------------- */
  const FS_SM_INJ = `
uniform sampler2D uSrc;
uniform int uK, uNEm, uTL;
uniform vec2 uEm[80];
uniform vec2 uTLy;         // lignes de temps : étendue verticale (grille d'affichage)
out vec4 o;
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 s = texelFetch(uSrc, p, 0);
  if (uTL > 0 && p.x >= 1 && p.x <= 3 * uK) {
    float yc = (float(p.y) + 0.5) / float(uK) - 0.5;
    if (yc >= uTLy.x && yc <= uTLy.y) { float t = (yc - uTLy.x) / max(uTLy.y - uTLy.x, 1.0); s = vec4(1.0, t, 0.0, 0.0); }
  }
  if (p.x >= 1 && p.x <= 3 * uK) {
    for (int k = 0; k < uNEm; k++) {
      int j0 = int(uEm[k].x) * uK;
      if (p.y >= j0 && p.y < j0 + uK) s = vec4(1.0, uEm[k].y, 0.0, 0.0);
      else if (p.y == j0 - 1 || p.y == j0 + uK) { float m = max(s.x, 0.35); s = vec4(m, m * uEm[k].y, 0.0, 0.0); }
    }
  }
  o = s;
}
`;
  const FS_SM_ADV = `
uniform sampler2D uSrc, uLim, uM, uG;
uniform float uDt;
uniform int uUseLim, uFinal;
uniform ivec2 uSize;
out vec4 o;
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec2 u = texelFetch(uM, p, 0).yz;
  vec2 x = vec2(p) - uDt * u;
  x = clamp(x, vec2(0.0), vec2(uSize) - 1.001);
  ivec2 i0 = ivec2(floor(x));
  vec2 f = x - vec2(i0);
  vec4 a = texelFetch(uSrc, i0, 0), b = texelFetch(uSrc, i0 + ivec2(1, 0), 0), c = texelFetch(uSrc, i0 + ivec2(0, 1), 0), d = texelFetch(uSrc, i0 + ivec2(1, 1), 0);
  vec4 r = mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  if (uUseLim > 0) {
    vec4 la = texelFetch(uLim, i0, 0), lb = texelFetch(uLim, i0 + ivec2(1, 0), 0), lc = texelFetch(uLim, i0 + ivec2(0, 1), 0), ld = texelFetch(uLim, i0 + ivec2(1, 1), 0);
    r = clamp(r, min(min(la, lb), min(lc, ld)), max(max(la, lb), max(lc, ld)));
  }
  if (uFinal > 0) {
    r.xy *= 0.9995;
    if (texelFetch(uG, p, 0).z > 0.5 || r.x < 0.002) r.xy = vec2(0.0);
  }
  o = r;
}
`;
  const FS_SM_COMB = `
uniform sampler2D uA, uB;
out vec4 o;
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 s = texelFetch(uA, p, 0), b = texelFetch(uB, p, 0);
  o = s + 0.5 * (s - b);
}
`;

  /* ---------------- affichage ---------------- */
  const FS_RENDER = `
uniform sampler2D uM, uSm, uG, uLutD, uLutS, uLutH;
uniform vec2 uRes;
uniform int uMode, uSmoke, uTag, uK;
uniform float uGain, uInv, uOpa, uCpK;
uniform ivec2 uSize;
out vec4 o;
vec3 lut(sampler2D t, float v){ return texture(t, vec2((clamp(v, 0.0, 1.0) * 511.0 + 0.5) / 512.0, 0.5)).rgb; }
vec3 tagc(float h){
  vec3 A = vec3(96.0, 206.0, 255.0), B = vec3(240.0, 246.0, 255.0), Cc = vec3(255.0, 176.0, 88.0);
  h = clamp(h, 0.0, 1.0);
  return (h < 0.5 ? mix(A, B, h * 2.0) : mix(B, Cc, (h - 0.5) * 2.0)) / 255.0;
}
void main(){
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 px = 1.0 / vec2(uSize);
  vec3 col;
  float sol = texture(uG, uv).z;
  if (sol > 0.5) col = vec3(3.0, 5.0, 8.0) / 255.0;
  else {
    if (uMode == 4) col = vec3(8.0, 12.0, 19.0) / 255.0;
    else if (uMode == 0) {
      float uyp = texture(uM, uv + vec2(px.x, 0.0)).z, uym = texture(uM, uv - vec2(px.x, 0.0)).z;
      float uxp = texture(uM, uv + vec2(0.0, px.y)).y, uxm = texture(uM, uv - vec2(0.0, px.y)).y;
      float w = (uyp - uym - (uxp - uxm)) * 0.5 * (uInv * uGain / 14.0);
      float a = (abs(w) - 0.03) * 1.0309;
      float val = a <= 0.0 ? 0.0 : pow(min(a, 1.0), 0.72) * sign(w);
      col = lut(uLutD, val * 0.5 + 0.5);
    } else if (uMode == 1) {
      float cp = (texture(uM, uv).x - 1.0) * uCpK * uGain;
      float x = cp >= 0.0 ? cp / 1.2 : cp / 2.6;
      col = lut(uLutD, clamp(x, -1.0, 1.0) * 0.5 + 0.5);
    } else if (uMode == 2) {
      vec2 u = texture(uM, uv).yz;
      col = lut(uLutS, length(u) * uGain / (0.12 * 1.7));
    } else {
      float r1 = texture(uM, uv + vec2(px.x, 0.0)).x, r2 = texture(uM, uv + vec2(2.0 * px.x, 0.0)).x;
      float l1 = texture(uM, uv - vec2(px.x, 0.0)).x, l2 = texture(uM, uv - vec2(2.0 * px.x, 0.0)).x;
      float t1 = texture(uM, uv + vec2(0.0, px.y)).x, t2 = texture(uM, uv + vec2(0.0, 2.0 * px.y)).x;
      float b1 = texture(uM, uv - vec2(0.0, px.y)).x, b2 = texture(uM, uv - vec2(0.0, 2.0 * px.y)).x;
      float gx = (r2 + r1 - l1 - l2) * (1.0 / 6.0) * float(uK), gy = (t2 + t1 - b1 - b2) * (1.0 / 6.0) * float(uK);
      float val = 0.5 + clamp((gx + 0.5 * gy) * 300.0 * uGain, -0.5, 0.5);
      col = lut(uLutH, val);
    }
    if (uSmoke > 0) {
      vec4 s = texture(uSm, uv);
      if (s.x > 0.01) {
        float a = min(1.0, s.x * uOpa);
        vec3 t = uTag > 0 ? tagc(s.y / max(s.x, 1e-4)) : vec3(236.0, 244.0, 255.0) / 255.0;   // étiquette prémultipliée par la densité
        col = mix(col, t, a);
      }
    }
  }
  o = vec4(col, 1.0);
}
`;

  /* ---------------- programmes ---------------- */
  const PG = {
    step: prog(FS_STEP), init: prog(FS_INIT), force: prog(FS_FORCE), reduce: prog(FS_REDUCE), acc: prog(FS_ACC), mean: prog(FS_MEAN), initm: prog(FS_INITM), sminit: prog(FS_SMINIT), macro: prog(FS_MACRO), down: prog(FS_DOWN),
    smInj: prog(FS_SM_INJ), smAdv: prog(FS_SM_ADV), smComb: prog(FS_SM_COMB), render: prog(FS_RENDER),
  };

  /* ---------------- textures ---------------- */
  const RGBA32F = gl.RGBA32F, R32F = gl.R32F, RGBA16F = gl.RGBA16F;
  const st = [0, 1].map(() => [tex(NX, NY, RGBA32F, gl.RGBA, gl.FLOAT, NEAR), tex(NX, NY, RGBA32F, gl.RGBA, gl.FLOAT, NEAR), tex(NX, NY, R32F, gl.RED, gl.FLOAT, NEAR)]);
  const stF = st.map((t) => fbo(t));
  let cur = 0;                                       // jeu contenant l'état courant
  const texG = tex(NX, NY, RGBA32F, gl.RGBA, gl.FLOAT, FLIN);
  const texM = tex(NX, NY, RGBA32F, gl.RGBA, gl.FLOAT, FLIN), fbM = fbo([texM]);
  const texC = tex(NXc, NYc, RGBA32F, gl.RGBA, gl.FLOAT, NEAR), fbC = fbo([texC]);
  const texNoise = tex(NY, 1, gl.RG32F, gl.RG, gl.FLOAT, NEAR);
  const smT = [0, 1, 2].map(() => tex(NX, NY, RGBA16F, gl.RGBA, gl.HALF_FLOAT, LIN)), smF = smT.map((t) => fbo([t]));
  let smCur = 0;
  // chaîne de réduction des efforts
  const lv = [];
  {
    let w = Math.ceil(NX / 8), h = Math.ceil(NY / 8);
    for (;;) {
      const a = tex(w, h, RGBA32F, gl.RGBA, gl.FLOAT, NEAR), b = tex(w, h, RGBA32F, gl.RGBA, gl.FLOAT, NEAR);
      lv.push({ w, h, a, b, f: fbo([a, b]) });
      if (w === 1 && h === 1) break;
      w = Math.ceil(w / 8); h = Math.ceil(h / 8);
    }
  }
  const meanT = [0, 1].map(() => tex(NX, NY, RGBA32F, gl.RGBA, gl.FLOAT, FLIN)), meanF = meanT.map((t) => fbo([t]));
  let meanCur = 0, meanFresh = false;
  const texCin = tex(NXc, NYc, RGBA32F, gl.RGBA, gl.FLOAT, NEAR);
  const accT = [0, 1].map(() => { const a = tex(1, 1, RGBA32F, gl.RGBA, gl.FLOAT, NEAR), b = tex(1, 1, RGBA32F, gl.RGBA, gl.FLOAT, NEAR); return { a, b, f: fbo([a, b]) }; });
  let accCur = 0, nSamp = 0;
  function clearAcc() {
    for (const A of accT) { gl.bindFramebuffer(gl.FRAMEBUFFER, A.f); gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]); gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 0]); }
    accCur = 0; nSamp = 0;
  }
  function lutTex(u32) {
    const t = tex(512, 1, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, LIN, new Uint8Array(u32.buffer, u32.byteOffset, u32.byteLength));
    return t;
  }
  let lutD = null, lutS = null, lutH = null;

  /* ---------------- géométrie ---------------- */
  const geomC = createLBM(NXc, NYc, null, { geomOnly: true });
  const geomF = createLBM(NX, NY, null, { geomOnly: true });
  let gUploaded = false, gBoxes = [];
  function uploadGeometry(region) {
    const sd = geomF.sdf, ow = geomF.owner, so = geomF.solid, wt = geomF.wtau;
    const nb = geomF.boxes;
    let x0 = 0, x1 = NX - 1, y0 = 0, y1 = NY - 1;
    if (gUploaded) {
      x0 = 1e9; x1 = -1; y0 = 1e9; y1 = -1;
      for (const b of region || gBoxes.concat(nb)) { x0 = Math.min(x0, b[0]); x1 = Math.max(x1, b[1]); y0 = Math.min(y0, b[2]); y1 = Math.max(y1, b[3]); }
      x0 = Math.max(0, x0 - 1); y0 = Math.max(0, y0 - 1); x1 = Math.min(NX - 1, x1 + 1); y1 = Math.min(NY - 1, y1 + 1);
    }
    gBoxes = nb.map((b) => b.slice());
    if (x1 < x0 || y1 < y0) return;
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    const buf = new Float32Array(w * h * 4);
    let o = 0;
    for (let j = y0; j <= y1; j++) {
      let k = j * NX + x0;
      for (let i = 0; i < w; i++, k++) { buf[o++] = sd[k]; buf[o++] = ow[k]; buf[o++] = so[k]; buf[o++] = wt[k]; }
    }
    gl.bindTexture(gl.TEXTURE_2D, texG);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, x0, y0, w, h, gl.RGBA, gl.FLOAT, buf);
    gUploaded = true;
  }
  // texture géométrique initiale : fluide partout
  {
    const buf = new Float32Array(N * 4);
    for (let k = 0; k < N; k++) buf[4 * k] = 1000;
    gl.bindTexture(gl.TEXTURE_2D, texG);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, NX, NY, gl.RGBA, gl.FLOAT, buf);
  }

  /* ---------------- objet exposé (même interface que createLBM) ---------------- */
  const progs = Object.values(PG);
  let ready = false;
  const rho = new Float32Array(Nc).fill(1), ux = new Float32Array(Nc), uy = new Float32Array(Nc);
  const WRc = Math.round(NXc * 0.14), WTc = Math.round(NYc * 0.12);
  const WRf = Math.round(NX * 0.14), WTf = Math.round(NY * 0.12);
  const S = {
    gpu: true, wasm: false, K, NX: NXc, NY: NYc, N: Nc, NXf: NX, NYf: NY, linearFloat: linF,
    rho, ux, uy, solid: geomC.solid, sdf: geomC.sdf, owner: geomC.owner,
    tau0: 0.51, cs2: 0.02, omOdd: 1.7, uMax: 0.3, Ux: 0.12, Uy: 0, turb: 0, wallU: 0, groundOn: false,
    meanOn: false, meanAlpha: 0.02, pivots: [[0, 0], [0, 0]], Fx: 0, Fy: 0, MZ: 0, F2x: 0, F2y: 0, M2z: 0,
    steps: 0, nClamp: 0, dampLen: 5, spongeWR: WRc, spongeWT: WTc, boxes: [], lastMs: 0,
  };
  let spBottom = 1, dampOn = 1, dampLf = 5 * K;
  S.setSponge = (b) => { spBottom = b ? 1 : 0; };
  S.applyDamp = (L) => { S.dampLen = L; dampOn = L > 0 ? 1 : 0; dampLf = Math.max(L, 1e-3) * K; };
  const sc = (x) => (x + 0.5) * K - 0.5;
  S.setBodies = function (bodies) {
    const cb = [], fb = [];
    for (const B of bodies) {
      if (B.plane !== undefined) { cb.push({ plane: B.plane, owner: B.owner }); fb.push({ plane: sc(B.plane), owner: B.owner }); continue; }
      const inflF = B.tcells !== undefined ? Math.min(0.8, Math.max(0, (1.6 - B.tcells * K) / 2)) : (B.inflate || 0) * K;
      if (B.sdfFn) {
        const fn = B.sdfFn, ik = 1 / K;
        cb.push({ sdfFn: fn, box: B.box, inflate: B.inflate, owner: B.owner });
        fb.push({ sdfFn: (i, j) => K * fn((i + 0.5) * ik - 0.5, (j + 0.5) * ik - 0.5), box: B.box.map(sc), inflate: inflF, owner: B.owner });
        continue;
      }
      const np = B.poly.length / 2, pf = new Float64Array(B.poly.length);
      for (let k = 0; k < B.poly.length; k++) pf[k] = sc(B.poly[k]);
      cb.push({ poly: B.poly, inflate: B.inflate, owner: B.owner, key: B.key ? B.key + 'c' : undefined });
      fb.push({ poly: pf, inflate: inflF, owner: B.owner, key: B.key ? B.key + 'f' : undefined });
    }
    geomC.setBodies(cb);
    geomF.setBodies(fb);
    S.boxes = geomC.boxes;
    // seule l'aile en mouvement a changé : on ne renvoie à la carte graphique que sa région (ancienne et nouvelle)
    const stat = bodies.map((B) => (B.sdfFn ? '' : B.plane !== undefined ? 'p' + B.plane : B.key || '?')).join('|');
    const movB = [];
    bodies.forEach((B, i) => { if (B.sdfFn && geomF.boxes[i]) movB.push(geomF.boxes[i]); });
    const partial = movB.length > 0 && stat === lastStat && stat.indexOf('?') < 0 && lastMov.length > 0;
    uploadGeometry(partial ? lastMov.concat(movB) : null);
    lastStat = stat; lastMov = movB.map((b) => b.slice());
  };
  let lastStat = '', lastMov = [];

  S.initFlow = function (U, V) {
    S.steps = 0;
    gl.disable(gl.BLEND);
    use(PG.init);
    bindT(PG.init, 'uG', texG);
    u2i(PG.init, 'uSize', NX, NY); u2(PG.init, 'uU', U, V);
    for (let s = 0; s < 2; s++) draw(stF[s], NX, NY);
    cur = 0;
    rho.fill(1); ux.fill(U); uy.fill(V);
    for (let k = 0; k < Nc; k++) if (S.solid[k]) { ux[k] = 0; uy[k] = 0; }
    S.clearSmoke(); clearAcc();
    S.Fx = S.Fy = S.MZ = S.F2x = S.F2y = S.M2z = 0;
  };

  // bruit d'entrée : même processus que le moteur CPU (AR(1) lissé), une valeur par ligne
  const nU = new Float32Array(NY), nV = new Float32Array(NY), nTmp = new Float32Array(NY), nBuf = new Float32Array(NY * 2);
  function randn() { let a = 0; for (let k = 0; k < 4; k++) a += Math.random(); return (a - 2) * 1.732; }
  function updateNoise() {
    const k = 0.985, b = Math.sqrt(1 - k * k);
    for (let j = 0; j < NY; j++) { nU[j] = k * nU[j] + b * randn(); nV[j] = k * nV[j] + b * randn(); }
    for (let pass = 0; pass < 2; pass++) {
      for (const arr of [nU, nV]) {
        nTmp[0] = arr[0]; nTmp[NY - 1] = arr[NY - 1];
        for (let j = 1; j < NY - 1; j++) nTmp[j] = 0.25 * arr[j - 1] + 0.5 * arr[j] + 0.25 * arr[j + 1];
        arr.set(nTmp);
      }
    }
    for (let j = 0; j < NY; j++) { nBuf[2 * j] = nU[j]; nBuf[2 * j + 1] = nV[j]; }
    gl.bindTexture(gl.TEXTURE_2D, texNoise);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, NY, 1, gl.RG, gl.FLOAT, nBuf);
  }

  // aile avant en mouvement : S.motion = { om (rad par pas grossier), px, py, vy } en grille d'affichage
  S.motion = null;
  function setMot(P) {
    const m = S.motion;
    u1i(P, 'uMot', m ? 1 : 0);
    if (m) { u1(P, 'uOm', m.om / K); u1(P, 'uVy', m.vy); u2(P, 'uPv', sc(m.px), sc(m.py)); }
  }
  // un pas de temps fin (n'attend pas le résultat)
  S.stepOnce = function () {
    if (S.turb > 0) updateNoise();
    const P = PG.step;
    use(P);
    const s = cur, d = 1 - cur;
    bindT(P, 'uT0', st[s][0]); bindT(P, 'uT1', st[s][1]); bindT(P, 'uT2', st[s][2]); bindT(P, 'uG', texG); bindT(P, 'uNoise', texNoise);
    u2i(P, 'uSize', NX, NY);
    u1(P, 'uTau0', 0.5 + (S.tau0 - 0.5) * K);
    u1(P, 'uCsT', 18 * Math.SQRT2 * S.cs2);
    u1(P, 'uOmO', S.omOdd); u1(P, 'uUM', S.uMax); u1(P, 'uTurb', S.turb); u1(P, 'uWallU', S.wallU);
    u1(P, 'uInvL2', 1 / (dampLf * dampLf)); u1(P, 'uDampOn', dampOn);
    u2(P, 'uU', S.Ux, S.Uy);
    u1i(P, 'uWR', WRf); u1i(P, 'uWT', WTf); u1i(P, 'uSpB', spBottom);
    setMot(P);
    draw(stF[d], NX, NY);
    cur = d;
    S.steps += 1 / K;
  };

  // fin d'image : efforts, champs macroscopiques, relecture (bloquante)
  const fBuf = new Float32Array(4), cBuf = new Float32Array(Nc * 4);
  // échantillon des efforts sur l'état courant, ajouté à l'accumulateur (aucune relecture)
  S.sampleForces = function () {
    const s = cur;
    let P = PG.force;
    use(P);
    bindT(P, 'uT0', st[s][0]); bindT(P, 'uT1', st[s][1]); bindT(P, 'uT2', st[s][2]); bindT(P, 'uG', texG);
    u2i(P, 'uSize', NX, NY); u1(P, 'uWallU', S.wallU);
    u2(P, 'uP0', sc(S.pivots[0][0]), sc(S.pivots[0][1])); u2(P, 'uP1', sc(S.pivots[1][0]), sc(S.pivots[1][1])); u1i(P, 'uBlk', 8);
    setMot(P);
    draw(lv[0].f, lv[0].w, lv[0].h);
    P = PG.reduce;
    use(P);
    for (let l = 1; l < lv.length; l++) {
      curUnit = 0;
      bindT(P, 'uA', lv[l - 1].a); bindT(P, 'uB', lv[l - 1].b);
      u2i(P, 'uIn', lv[l - 1].w, lv[l - 1].h); u1i(P, 'uBlk', 8);
      draw(lv[l].f, lv[l].w, lv[l].h);
    }
    const last = lv[lv.length - 1], A = accT[accCur], B = accT[1 - accCur];
    P = PG.acc; use(P);
    bindT(P, 'uA', A.a); bindT(P, 'uB', A.b); bindT(P, 'uL0', last.a); bindT(P, 'uL1', last.b);
    draw(B.f, 1, 1);
    accCur = 1 - accCur; nSamp++;
  };

  // fin d'image : efforts moyens, champs macroscopiques ; la relecture des champs (bloquante) seulement si need
  S.finishFrame = function (need) {
    if (need === undefined) need = true;
    const t0 = performance.now();
    const s = cur;
    if (!nSamp) S.sampleForces();
    // champs macroscopiques sur la grille fine (affichage et fumée)
    let P = PG.macro;
    use(P);
    bindT(P, 'uT0', st[s][0]); bindT(P, 'uT1', st[s][1]); bindT(P, 'uT2', st[s][2]); bindT(P, 'uG', texG);
    u2i(P, 'uSize', NX, NY);
    draw(fbM, NX, NY);
    // moyenne temporelle glissante (si l'affichage la demande)
    if (S.meanOn) {
      P = PG.mean; use(P);
      bindT(P, 'uA', meanT[meanCur]); bindT(P, 'uB', texM); u1(P, 'uAl', meanFresh ? S.meanAlpha : 1);
      draw(meanF[1 - meanCur], NX, NY);
      meanCur = 1 - meanCur; meanFresh = true;
    } else meanFresh = false;
    // efforts moyens de l'image (relecture 1 x 1)
    const A = accT[accCur], ns = nSamp;
    gl.bindFramebuffer(gl.FRAMEBUFFER, A.f);
    gl.readBuffer(gl.COLOR_ATTACHMENT0); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, fBuf);
    S.Fx = fBuf[0] / (K * ns); S.Fy = fBuf[1] / (K * ns); S.MZ = fBuf[2] / (K * K * ns);
    gl.readBuffer(gl.COLOR_ATTACHMENT1); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, fBuf);
    S.F2x = fBuf[0] / (K * ns); S.F2y = fBuf[1] / (K * ns); S.M2z = fBuf[2] / (K * K * ns);
    clearAcc();
    if (need) {
      P = PG.down;
      use(P);
      bindT(P, 'uM', texM); u1i(P, 'uK', K);
      draw(fbC, NXc, NYc);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbC);
      gl.readBuffer(gl.COLOR_ATTACHMENT0);
      gl.readPixels(0, 0, NXc, NYc, gl.RGBA, gl.FLOAT, cBuf);
      for (let k = 0, o = 0; k < Nc; k++, o += 4) { rho[k] = cBuf[o]; ux[k] = cBuf[o + 1]; uy[k] = cBuf[o + 2]; }
    }
    S.lastMs = performance.now() - t0;
    return S.lastMs;
  };

  S.resetMean = function () { meanFresh = false; };

  // reprise d'un écoulement venu d'un autre moteur ou d'une autre résolution (grille d'affichage NXc x NYc)
  //   st = { rho, ux, uy, sm, hu, steps }   (hu : étiquette de fumée prémultipliée par la densité)
  S.initFrom = function (stt) {
    const buf = new Float32Array(Nc * 4);
    for (let k = 0; k < Nc; k++) { buf[4 * k] = stt.rho[k]; buf[4 * k + 1] = stt.ux[k]; buf[4 * k + 2] = stt.uy[k]; }
    gl.bindTexture(gl.TEXTURE_2D, texCin);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, NXc, NYc, gl.RGBA, gl.FLOAT, buf);
    let P = PG.initm; use(P);
    bindT(P, 'uC', texCin); bindT(P, 'uG', texG);
    u1i(P, 'uK', K); u2i(P, 'uCs', NXc, NYc); u2i(P, 'uSize', NX, NY);
    for (let s = 0; s < 2; s++) draw(stF[s], NX, NY);
    cur = 0;
    rho.set(stt.rho); ux.set(stt.ux); uy.set(stt.uy);
    S.clearSmoke();
    if (stt.sm) {
      for (let k = 0; k < Nc; k++) { buf[4 * k] = stt.sm[k]; buf[4 * k + 1] = stt.hu ? stt.hu[k] : stt.sm[k] * 0.5; buf[4 * k + 2] = 0; buf[4 * k + 3] = 0; }
      gl.bindTexture(gl.TEXTURE_2D, texCin);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, NXc, NYc, gl.RGBA, gl.FLOAT, buf);
      P = PG.sminit; use(P);
      bindT(P, 'uC', texCin); u1i(P, 'uK', K); u2i(P, 'uCs', NXc, NYc);
      draw(smF[smCur], NX, NY);
    }
    clearAcc(); meanFresh = false;
    S.steps = stt.steps || 0;
    S.Fx = S.Fy = S.MZ = S.F2x = S.F2y = S.M2z = 0;
  };
  // fumée ramenée à la grille d'affichage (densité, étiquette prémultipliée)
  S.readSmoke = function () {
    const b = new Float32Array(N * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, smF[smCur]); gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.readPixels(0, 0, NX, NY, gl.RGBA, gl.FLOAT, b);
    const sm = new Float32Array(Nc), hu = new Float32Array(Nc), w = 1 / (K * K);
    for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
      const c = ((i / K) | 0) + ((j / K) | 0) * NXc, o = 4 * (i + j * NX);
      sm[c] += b[o] * w; hu[c] += b[o + 1] * w;
    }
    return { sm, hu };
  };

  S.check = function () {
    let lo = 1e9, hi = -1e9;
    for (let k = 0; k < Nc; k++) {
      if (S.solid[k]) continue;
      const r = rho[k];
      if (!(r === r) || r > 1e6 || r < -1e6) return true;
      if (r < lo) lo = r; if (r > hi) hi = r;
    }
    return lo < 0.35 || hi > 2.2;
  };

  /* ---------------- fumée ---------------- */
  const emArr = new Float32Array(160);
  S.clearSmoke = function () {
    for (let i = 0; i < 3; i++) { gl.bindFramebuffer(gl.FRAMEBUFFER, smF[i]); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
  };
  // rows : [{ j, tag }] en lignes de la grille d'affichage ; nFine : nombre de pas fins écoulés
  // tl (lignes de temps) : { y0, y1, per, width, tEnd } en grille d'affichage et en pas grossiers
  S.smokeStep = function (nFine, rows, tl) {
    const m = Math.min(nFine, 160 * K), sub = Math.max(1, Math.ceil(m / 12)), dt = m / sub;   // la fumée suit tous les pas calculés dans l'image
    const ne = Math.min(80, rows.length);
    for (let k = 0; k < ne; k++) { emArr[2 * k] = rows[k].j; emArr[2 * k + 1] = rows[k].tag; }
    for (let s = 0; s < sub; s++) {
      const S0 = smCur, A = (smCur + 1) % 3, B = (smCur + 2) % 3;
      // injection : S0 -> A
      let P = PG.smInj; use(P);
      bindT(P, 'uSrc', smT[S0]); u1i(P, 'uK', K); u1i(P, 'uNEm', ne);
      let on = 0;
      if (tl) { const t = tl.tEnd - (m - (s + 1) * dt) / K; on = ((t % tl.per) + tl.per) % tl.per < tl.width ? 1 : 0; }
      u1i(P, 'uTL', on); if (tl) u2(P, 'uTLy', tl.y0, tl.y1);
      if (P.U.uEm) gl.uniform2fv(P.U.uEm, emArr);
      draw(smF[A], NX, NY);
      // BFECC : A -> B (aller), B -> S0 (retour), A + 0.5 (A - S0) -> B, avance avec limiteur -> S0
      P = PG.smAdv; use(P);
      const adv = (src, dst, dtv, lim, fin) => {
        curUnit = 0;
        bindT(P, 'uSrc', src); bindT(P, 'uLim', lim || src); bindT(P, 'uM', texM); bindT(P, 'uG', texG);
        u2i(P, 'uSize', NX, NY); u1(P, 'uDt', dtv); u1i(P, 'uUseLim', lim ? 1 : 0); u1i(P, 'uFinal', fin ? 1 : 0);
        draw(dst, NX, NY);
      };
      adv(smT[A], smF[B], dt, null, false);          // B = adv(A, +dt)
      adv(smT[B], smF[S0], -dt, null, false);        // S0 = adv(B, -dt)
      P = PG.smComb; use(P);
      bindT(P, 'uA', smT[A]); bindT(P, 'uB', smT[S0]);
      draw(smF[B], NX, NY);                          // B = A + 0.5 (A - S0)
      P = PG.smAdv; use(P);
      adv(smT[B], smF[S0], dt, smT[A], true);        // S0 = adv(B, +dt) borné par A, puis amortissement
      smCur = S0;
    }
  };

  /* ---------------- affichage dans le canevas WebGL ---------------- */
  S.setLuts = function (d, s, h) { lutD = lutD || lutTex(d); lutS = lutS || lutTex(s); lutH = lutH || lutTex(h); };
  S.render = function (o) {
    const P = PG.render;
    use(P);
    bindT(P, 'uM', o.mean && meanFresh ? meanT[meanCur] : texM); bindT(P, 'uSm', smT[smCur]); bindT(P, 'uG', texG); bindT(P, 'uLutD', lutD); bindT(P, 'uLutS', lutS); bindT(P, 'uLutH', lutH);
    u2(P, 'uRes', canvas.width, canvas.height); u2i(P, 'uSize', NX, NY);
    u1i(P, 'uMode', o.mode); u1i(P, 'uSmoke', o.smoke ? 1 : 0); u1i(P, 'uTag', o.tag ? 1 : 0); u1i(P, 'uK', K);
    u1(P, 'uGain', o.gain); u1(P, 'uInv', o.inv * K); u1(P, 'uOpa', o.opa); u1(P, 'uCpK', 1 / (1.5 * 0.12 * 0.12));
    draw(null, canvas.width, canvas.height);
  };

  // pour les tests : état des distributions sur la grille fine
  S.readMacroFine = function () {
    const buf = new Float32Array(N * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbM); gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.readPixels(0, 0, NX, NY, gl.RGBA, gl.FLOAT, buf);
    return buf;
  };
  S.dispose = function () {
    try {
      if (!gl.isContextLost()) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindTexture(gl.TEXTURE_2D, null); gl.useProgram(null);
        OWN.fb.forEach((x) => gl.deleteFramebuffer(x)); OWN.tex.forEach((x) => gl.deleteTexture(x));
        OWN.prog.forEach((x) => gl.deleteProgram(x)); OWN.sh.forEach((x) => gl.deleteShader(x));
      }
    } catch (e) { }
    OWN.fb.length = OWN.tex.length = OWN.prog.length = OWN.sh.length = 0;
    const lose = gl.getExtension('WEBGL_lose_context');
    try { if (lose) lose.loseContext(); } catch (e) { }
    canvas.width = canvas.height = 1;
  };
  // true quand tous les programmes sont compilés et vérifiés ; ne bloque pas tant que le pilote travaille
  S.poll = function () {
    if (ready) return true;
    if (gl.isContextLost()) throw new Error('contexte graphique perdu');
    if (PAR && !progs.every((P) => gl.getProgramParameter(P.p, PAR.COMPLETION_STATUS_KHR))) return false;
    progs.forEach(finalize);
    ready = true;
    return true;
  };
  S.parallel = !!PAR;
  S.glContext = gl;
  return S;
}
