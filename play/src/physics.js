// Sailing dynamics: 4 degrees of freedom (surge, sway, yaw, roll) from real forces, in SI units.
import { RAD, DEG, KN, clamp, lerp, wrap180, wrap360 } from './geo.js';
const RA = 1.225, RW = 1025, G = 9.81;
const tab = (t, x) => { if (x <= t[0][0]) return t[0][1]; for (let i = 1; i < t.length; i++) if (x <= t[i][0]) return lerp(t[i - 1][1], t[i][1], (x - t[i - 1][0]) / (t[i][0] - t[i - 1][0])); return t[t.length - 1][1]; };
const CL_M = [[0, 0], [4, .18], [8, .62], [13, 1.12], [18, 1.42], [24, 1.5], [32, 1.32], [45, 1.02], [60, .7], [75, .38], [90, .05], [180, 0]];
const CD_M = [[0, .05], [8, .05], [14, .075], [20, .13], [26, .24], [35, .48], [50, .85], [70, 1.2], [90, 1.32], [180, 1.3]];
const RESID = [[0, 0], [.15, .0002], [.22, .0009], [.28, .0026], [.33, .0056], [.38, .0125], [.42, .026], [.46, .042], [.5, .056], [.6, .075], [.8, .09], [1.2, .12]];
export const REEF = [1, .74, .52, .33];

export class SailBoat {
  constructor(spec) {
    this.spec = spec; this.u = 0; this.v = 0; this.r = 0; this.heel = 0; this.p = 0; this.heading = 200;
    this.rudder = 0; this.helm = 0; this.mainSheet = 30; this.jibSheet = 30; this.boom = 20; this.jibA = 15; this.side = 1;
    this.mainUp = 0; this.jibOut = 0; this.mainSet = 0; this.jibSet = 0; this.reef = 0; this.engine = false; this.throttle = 0;
    this.anchored = false; this.docked = false; this.aground = 0; this.sog = 0; this.cog = 0; this.stw = 0; this.condition = 1; this.power = 1; this.reefTime = 9;
    this.awa = 0; this.aws = 0; this.twa = 0; this.tws = 0; this.twd = 0; this.luffM = 0; this.luffJ = 0; this.events = []; this.fuelUse = 0; this.leeway = 0;
    this.moveN = 0; this.moveE = 0; this.auto = { trim: true, reef: true };
  }
  get speedKn() { return Math.hypot(this.u, this.v) / KN; }
  /** wind: {speed m/s, dir deg FROM}, cur: {n,e m/s}, sea: {hs, slope} */
  step(dt, wind, cur, sea) {
    const S = this.spec, h = this.heading * RAD, ch = Math.cos(h), sh = Math.sin(h);
    // sail set/furl animation
    const rate = dt / this.reefTime; const tgtM = this.mainSet ? REEF[this.reef] : 0;
    this.mainUp += clamp(tgtM - this.mainUp, -rate * 1.4, rate); this.jibOut += clamp(this.jibSet - this.jibOut, -rate * 1.8, rate * 1.4);
    // helm: steering rate limit
    this.rudder += clamp(this.helm * 35 - this.rudder, -55 * dt, 55 * dt);
    // wind vectors (velocity of air), world n/e
    const wd = wind.dir * RAD, wn = -Math.cos(wd) * wind.speed, we = -Math.sin(wd) * wind.speed;
    // boat over ground = through water + current
    const vn = this.u * ch - this.v * sh + cur.n, ve = this.u * sh + this.v * ch + cur.e;
    const an = wn - vn, ae = we - ve; // apparent wind over ground frame
    const ax = an * ch + ae * sh, ay = -an * sh + ae * ch; // body axes: x fwd, y starboard
    const cphi = Math.cos(this.heel);
    const ayH = ay * cphi, Va = Math.hypot(ax, ayH); this.aws = Math.hypot(ax, ay);
    const beta = Math.atan2(-ayH, -ax) * DEG; this.awa = Math.atan2(-ay, -ax) * DEG; // + = from starboard
    this.tws = wind.speed; this.twd = wind.dir; this.twa = wrap180(wind.dir - this.heading);
    const ab = Math.abs(beta);
    // which side the boom is on, with hysteresis when running dead downwind
    const want = beta >= 0 ? 1 : -1;
    if (want !== this.side && (ab < 150 || ab < 172)) {
      const jibe = ab > 90; if (jibe && this.mainUp > .1 && this.aws > 7.5 && Math.abs(this.boom) > 42 ) this.events.push({ type: 'jibe', force: clamp((this.aws - 6) / 10) });
      this.side = want; this.events.push({ type: jibe ? 'gybed' : 'tacked' });
    }
    if (this.auto.trim) this.autoTrim(dt, ab); if (this.auto.reef) this.autoReef();
    const dm = Math.min(this.mainSheet, Math.max(ab, 0)), dj = Math.min(this.jibSheet + 6, Math.max(ab, 0));
    const sw = clamp(this.aws * 9, 14, 170) * dt;
    this.boom += clamp(this.side * dm - this.boom, -sw, sw); this.jibA += clamp(this.side * dj - this.jibA, -sw * 1.4, sw * 1.4);
    const q = .5 * RA * Va * Va, sg = this.side, cb = Math.cos(beta * RAD), sb = Math.sin(beta * RAD);
    const area = this.power * (.72 + .28 * this.condition);
    let Fx = 0, Fy = 0, Nz = 0, K = 0;
    const sail = (A, ang, xce, hce, blanket, camber) => {
      if (A < .2) return 0;
      const a = clamp(ab - Math.abs(ang) * (Math.sign(ang || sg) === Math.sign(beta || 1) ? 1 : -1), 0, 180);
      const cl = tab(CL_M, a) * camber, cd = tab(CD_M, a) + .075 * cl * cl;
      const f = q * A * area * blanket, s = Math.sign(beta || 1);
      const L = cl * f, D = cd * f;
      const x = L * Math.abs(sb) - D * cb, y = -s * L * cb - D * sb;
      Fx += x; Fy += y * cphi; Nz += y * xce - x * (hce * Math.sin(this.heel)) ; K += y * hce; // heel>0 = starboard down
      return a;
    };
    const LW = S.lwl, hs = S.mast;
    const am = sail(S.main * this.mainUp, this.boom, -.075 * LW, hs * (.24 + .2 * Math.sqrt(clamp(this.mainUp))), 1, 1);
    const aj = sail(S.jib * this.jibOut, this.jibA, .2 * LW, hs * .38, ab > 135 ? lerp(1, .35, clamp((ab - 135) / 35)) : 1, 1.05);
    this.luffM = this.mainUp > .05 ? clamp(1 - am / 9) : 0; this.luffJ = this.jibOut > .05 ? clamp(1 - aj / 9) : 0; this.alphaM = am; this.alphaJ = aj;
    // windage
    const wa = .5 * RA * Va * Va * (S.beam * hs * .045 + S.loa * .35); Fx -= wa * cb; Fy -= wa * sb * .8; K -= wa * sb * 2.2;
    // hull
    const u = this.u, v = this.v, U = Math.hypot(u, v) + 1e-4, vol = S.disp / RW, wet = 2.65 * Math.sqrt(vol * LW) * (S.kind === 'cat' ? 1.35 : 1);
    const Fn = Math.abs(u) / Math.sqrt(G * LW), heelK = 1 + (this.heel * DEG / 28) ** 2 * .28, foul = 1 + (1 - this.condition) * .35;
    const light = S.kind === 'cat' ? .3 : S.kind === 'race' ? .55 : 1, sp = S.speed || 1;
    let R = .5 * RW * .0042 * wet * u * u * foul + S.disp * G * tab(RESID, Fn / sp) * light * heelK;
    const headSea = clamp(Math.cos((this.twa) * RAD)); R += S.disp * G * .0016 * (sea.hs || 0) ** 1.5 * headSea * clamp(Math.abs(u) / 2) * (8 / LW);
    Fx -= Math.sign(u) * R;
    // keel: lift from leeway, induced drag, crossflow
    const Ak = S.draft * LW * .19 * (S.kind === 'cat' ? 1.5 : 1) + S.draft * .55, lam = Math.atan2(v, Math.abs(u) + .15), ql = .5 * RW * U * U;
    let clk = clamp(4.1 * lam, -.95, .95); const YK = -ql * Ak * clk * Math.cos(this.heel) - .5 * RW * S.draft * LW * .55 * v * Math.abs(v);
    const Xi = -ql * Ak * (.008 + clk * clk / (Math.PI * 2.3)) * Math.sign(u); this.leeway = lam * DEG;
    Fx += Xi; const clr = -.02 * LW; let N = Nz + YK * clr; const Yk = YK;
    // rudder with inflow angle and stall, plus prop wash
    const thrustMax = S.hp * 746 * .5 / (LW * .42 + 1.6), th = this.engine ? this.throttle : 0; const T = th * thrustMax * (th < 0 ? .55 : 1) * clamp(1 - (u * Math.sign(th || 1)) / (1.42 * Math.sqrt(LW) * 1.15), .0, 1.2);
    this.fuelUse = this.engine ? (.09 + Math.abs(th) ** 2.2 * S.hp * .21) / 3600 : 0; // litres per second
    const xr = -.46 * LW, Ar = LW * S.draft * .034 + .06, wash = th > 0 ? T / (RW * Ar * 2.2) : 0;
    const ur = u >= 0 ? Math.sqrt(u * u + wash) : u, ar = this.rudder * RAD * Math.sign(ur || 1) + Math.atan2(v + this.r * xr, Math.abs(ur) + .1);
    const ad = ar * DEG, clr2 = Math.abs(ad) < 20 ? 3.4 * ar : Math.sign(ar) * (Math.abs(ad) < 40 ? lerp(1.18, .75, (Math.abs(ad) - 20) / 20) : .75);
    const qr = .5 * RW * (ur * ur + (v + this.r * xr) ** 2), Yr = -qr * Ar * clr2 * Math.cos(this.heel);
    Fx -= qr * Ar * (.01 + .16 * clr2 * clr2) * Math.sign(u); N += Yr * xr; Fx += T;
    const mx = S.disp * 1.08, my = S.disp * 1.75, Iz = S.disp * (LW * .27) ** 2 * 1.6, Ix = S.disp * (S.beam * .42) ** 2 * 1.35;
    N -= RW * S.draft * LW ** 4 * .0055 * this.r * Math.abs(this.r) + this.r * RW * S.draft * LW ** 3 * .012 * (U + .35);
    // roll
    const deg = Math.abs(this.heel * DEG), gz = S.kind === 'cat' ? S.gm * Math.sin(Math.min(deg, 12) * RAD) * 1 : S.gm * Math.sin(this.heel < 0 ? -this.heel : this.heel) * (deg > 55 ? lerp(1, .2, clamp((deg - 55) / 60)) : 1);
    let Kt = K * Math.cos(this.heel) - (Yk + Yr) * S.draft * .42 - Math.sign(this.heel) * S.disp * G * gz;
    Kt += S.disp * G * S.gm * .55 * (sea.slope || 0); Kt -= this.p * S.disp * S.gm * 3.1 * (S.kind === 'cat' ? .5 : 1);
    // integrate
    const du = (Fx) / mx + v * this.r * .9, dv = (Fy + Yk + Yr) / my - u * this.r * mx / my;
    if (this.docked) { this.u = this.v = this.r = 0; }
    else {
      this.u += du * dt; this.v += clamp(dv * dt, -.6, .6); this.r += N / Iz * dt; this.r = clamp(this.r, -.9, .9);
      if (this.anchored) { // lies head to wind on the rode
        const k = Math.exp(-dt * .5); this.u *= k; this.v *= k; const e = wrap180((wind.speed > 1 ? wind.dir : this.heading) - this.heading) * RAD; this.r += (e * .02 - this.r * .3) * dt;
      }
      if (this.aground > 0) { const k = Math.exp(-dt * 4); this.u *= k; this.v *= k; this.r *= k; }
    }
    this.p += Kt / Ix * dt; this.heel = clamp(this.heel + this.p * dt, -1.25, 1.25);
    if (!isFinite(this.u + this.v + this.r + this.heel)) { this.u = this.v = this.r = this.p = this.heel = 0; }
    this.heading = wrap360(this.heading + this.r * DEG * dt);
    const h2 = this.heading * RAD, c2 = Math.cos(h2), s2 = Math.sin(h2), k = (this.docked || this.anchored) ? 0 : 1;
    this.vn = this.u * c2 - this.v * s2 + cur.n * k; this.ve = this.u * s2 + this.v * c2 + cur.e * k;
    this.moveN = this.vn * dt; this.moveE = this.ve * dt; this.sog = Math.hypot(this.vn, this.ve); if (this.sog > .1) this.cog = wrap360(Math.atan2(this.ve, this.vn) * DEG); this.stw = this.u;
  }
  bestTrim(ab) { const a = lerp(16, 21, clamp((ab - 25) / 60)), over = clamp((Math.abs(this.heel) * DEG - (this.spec.kind === 'cat' ? 7 : 24)) / 12); return clamp(ab - a + over * 13, 4, 84); }
  autoTrim(dt, ab) { const t = this.bestTrim(ab), k = 1 - Math.exp(-dt * 1.4); this.mainSheet += (t - this.mainSheet) * k; this.jibSheet += (clamp(t - 2, 6, 78) - this.jibSheet) * k; }
  autoReef() { const w = this.aws / KN, lim = this.spec.kind === 'cat' ? 1 : this.spec.gm / 1.1; const cur = this.reef, up = [19, 25, 32].map(x => x * Math.sqrt(lim)); let r = w > up[2] ? 3 : w > up[1] ? 2 : w > up[0] ? 1 : 0; if (r < cur && w > up[r] - 3) r = cur; this.reef = r; if (this.jibSet > 0) this.jibSet = [1, .8, .5, .25][r]; }
}
/** steady-state speed (kn) for planning, found by running the real model */
const cache = new Map();
export function polar(spec, tws, twa) {
  const t = Math.round(clamp(tws, 0, 40) / 2) * 2, a = Math.round(clamp(Math.abs(twa), 0, 180) / 10) * 10, key = spec.id + t + '_' + a; if (cache.has(key)) return cache.get(key);
  const b = new SailBoat(spec); b.mainSet = 1; b.jibSet = 1; b.mainUp = 1; b.jibOut = 1; b.reefTime = 1; b.heading = 0; b.u = 1.5; let s = 0;
  for (let i = 0; i < 900; i++) { b.helm = clamp(-wrap180(b.heading) * .05 - b.r * 2.2, -1, 1); b.step(.1, { speed: t * KN, dir: a }, { n: 0, e: 0 }, { hs: 0 }); if (i > 800) s += Math.max(0, b.u * Math.cos(b.leeway * RAD)) / 99; }
  const r = s / KN; cache.set(key, r); return r;
}
/** best made-good speed toward a target at true-wind angle twa, tacking or gybing if that is faster */
export function routeSpeed(spec, tws, twa) {
  const a = Math.abs(twa); let best = polar(spec, tws, a) ; if (a < 45) best = polar(spec, tws, 50) * Math.cos(50 * RAD) / Math.max(.72, Math.cos(a * RAD)) * 1.05; 
  return Math.max(best, .3);
}
