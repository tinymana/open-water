// The long waves (12 m and up). Shared by the GPU ocean and the CPU so the boat floats on the
// same water you see. Shorter chop is added on the GPU by FFT and does not move the boat.
import { RAD, KN, clamp, lerp, wrap180, wrap360, origin, hash } from './geo.js';
const G = 9.81; export const NW = 16, NSWELL = 5;
export const waves = {
  c: Array.from({ length: NW }, (_, i) => ({ kx: 0, kz: 0, k: 0, w: 0, ph: hash(i + 3) * 6.28, a: 0, ta: 0, life: 0, dead: true, l: 1 })), hs: .3, swell: .5, wind: 5, windDir: 270, swellDir: 270, period: 10, shelter: 1, n: 0, maxA: 0,
  dataA: new Float32Array(NW * 4), dataB: new Float32Array(NW * 4),
  spawn(i) {
    const c = this.c[i], j = this.n++; let L, dir;
    if (i < NSWELL) { const T = clamp(this.period, 6, 16) * (1 + (i - 2) * .075 + (hash(j) - .5) * .04); L = G * T * T / 6.2832; dir = this.swellDir + (hash(j + 7) - .5) * 26; c.sw = 1; }
    else {
      const U = Math.max(3, this.wind), Lp = clamp(.52 * 2 * Math.PI * U * U / (G * .76), 15, 125), f = (i - NSWELL + .5 + (hash(j) - .5) * .7) / (NW - NSWELL); L = Math.max(11, Lp * Math.exp(lerp(.45, -1.75, f)));
      const r = hash(j + 13) * 2 - 1; dir = this.windDir + Math.sign(r) * Math.abs(r) ** 1.5 * lerp(38, 72, f); c.sw = 0; c.f = f;
    }
    const to = (dir + 180) * RAD; c.l = L; c.k = 2 * Math.PI / L; c.dir = dir; c.kx = Math.sin(to) * c.k; c.kz = -Math.cos(to) * c.k; c.w = Math.sqrt(G * c.k); c.a = 0; c.dead = false; c.wd = c.sw ? this.swellDir : this.windDir; c.ref = c.sw ? this.period : this.wind;
  },
  update(dt, params) {
    Object.assign(this, params); let m = 0;
    // energy split
    const wsum = []; let tot = 0; for (let i = NSWELL; i < NW; i++) { const f = this.c[i].f ?? .5, e = Math.exp(-(((f - .28) / .36) ** 2)); wsum[i] = e; tot += e * e; }
    for (let i = 0; i < NW; i++) {
      const c = this.c[i]; if (c.dead) this.spawn(i);
      const stale = c.sw ? Math.abs(wrap180(c.wd - this.swellDir)) > 22 || Math.abs(c.ref - this.period) > 2.5 : Math.abs(wrap180(c.wd - this.windDir)) > 20 || Math.abs(c.ref - this.wind) > Math.max(1.6, this.wind * .22);
      let ta = c.sw ? this.swell / 2 / 1.55 * [.55, .8, 1, .75, .5][i] * .62 * this.shelter : (this.hs / 4) * Math.SQRT2 * wsum[i] / Math.sqrt(tot);
      ta = Math.min(ta, .02 * c.l); if (stale) ta = 0; const k = 1 - Math.exp(-dt / (stale ? 2.2 : 3.5)); c.a += (ta - c.a) * k; if (stale && c.a < .004) c.dead = true;
      c.ph = (c.ph + c.w * dt) % (2 * Math.PI); m += c.a;
      const o = i * 4; this.dataA[o] = c.kx; this.dataA[o + 1] = c.kz; this.dataA[o + 2] = c.k; this.dataA[o + 3] = c.a; this.dataB[o] = c.ph; this.dataB[o + 1] = clamp(.8 / Math.max(.4, NW * c.k * c.a), 0, 1.0); this.dataB[o + 2] = c.l; this.dataB[o + 3] = 0;
    }
    this.maxA = m;
  },
  shift(dx, dz) { for (const c of this.c) c.ph = (c.ph - (c.kx * dx + c.kz * dz)) % (2 * Math.PI); },
  snap() { for (const c of this.c) { c.dead = true; } this.update(.001, {}); for (let i = 0; i < 8; i++) this.update(4, {}); },
  /** surface height and slope at local x,z (first-order; choppy offset corrected once) */
  sample(x, z, out = {}, att = 1) {
    let px = x, pz = z;
    for (let it = 0; it < 2; it++) { let dx = 0, dz = 0; for (const c of this.c) { const o = c.kx * px + c.kz * pz - c.ph, q = clamp(.8 / Math.max(.4, NW * c.k * c.a), 0, 1) * c.a * att, s = Math.sin(o); dx -= q * c.kx / c.k * s; dz -= q * c.kz / c.k * s; } px = x - dx; pz = z - dz; }
    let h = 0, sx = 0, sz = 0; for (const c of this.c) { const o = c.kx * px + c.kz * pz - c.ph, co = Math.cos(o), si = Math.sin(o); h += c.a * co; sx -= c.a * c.kx * si; sz -= c.a * c.kz * si; }
    out.h = h * att; out.sx = sx * att; out.sz = sz * att; return out;
  }
};
origin.listeners.push((dx, dz) => waves.shift(dx, dz));
