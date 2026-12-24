// Weather as a pure function of (time, place): the forecast and the real thing come from the same
// field, so planning works. Optional live feed (Open-Meteo) and manual overrides sit on top.
import { RAD, DEG, KN, clamp, lerp, smooth, noise1, noise2, wrap180, wrap360 } from './geo.js';
const DAY = 86400e3;
export const weather = {
  seed: 7, regions: [], mode: 'sim', manual: { wind: 12, dir: 270, cloud: .3, rain: 0, fog: 0, swell: 1 }, live: null, liveErr: '',
  climate(lat, lon, month) {
    // zonal climatology for the open ocean
    const a = Math.abs(lat), s = lat >= 0 ? 1 : -1; let c;
    const trade = { dir: s > 0 ? 62 : 118, wind: 15, seabreeze: 0, var: 3, storm: .05, swell: 1.7, swellDir: s > 0 ? 40 : 150, temp: 26, fog: 0, cloud: .36, rain: .08 };
    const dold = { dir: 90, wind: 5, seabreeze: 0, var: 4, storm: .16, swell: 1.2, swellDir: 90, temp: 28, fog: 0, cloud: .55, rain: .3 };
    const horse = { dir: 330, wind: 9, seabreeze: 0, var: 4, storm: .06, swell: 1.6, swellDir: 310, temp: 21, fog: .04, cloud: .35, rain: .06 };
    const west = { dir: s > 0 ? 255 : 285, wind: 20, seabreeze: 0, var: 8, storm: .22, swell: 2.8, swellDir: 285, temp: 11, fog: .08, cloud: .6, rain: .22 };
    const mix = (A, B, t) => { const o = {}; for (const k in A) o[k] = lerp(A[k], B[k], t); return o; };
    c = a < 6 ? dold : a < 12 ? mix(dold, trade, (a - 6) / 6) : a < 25 ? trade : a < 34 ? mix(trade, horse, (a - 25) / 9) : a < 46 ? mix(horse, west, (a - 34) / 12) : west;
    for (const r of this.regions) { const [w, so, e, n] = r.box, d = Math.max(w - lon, lon - e, so - lat, lat - n, 0), k = 1 - clamp(d / 3); if (k > 0) { const dir = c.dir + wrap180(r.climate.dir - c.dir) * k, sd = c.swellDir + wrap180(r.climate.swellDir - c.swellDir) * k; c = mix(c, r.climate, k); c.dir = dir; c.swellDir = sd; } }
    const winter = (s > 0 ? Math.cos((month - .5) / 12 * 2 * Math.PI) : -Math.cos((month - .5) / 12 * 2 * Math.PI));
    return { ...c, winter, temp: c.temp - winter * clamp(a / 40) * 7, storm: c.storm * (1 + winter * .7), swell: c.swell * (1 + winter * .3), fog: c.fog * (1 - winter * .6), wind: c.wind * (1 + winter * .08) };
  },
  /** true conditions. t = ms UTC */
  at(t, lat, lon) {
    const month = new Date(t).getUTCMonth() + .5, c = this.climate(lat, lon, month), h = (((t / 3600e3 + lon / 15) % 24) + 24) % 24;
    const d = t / DAY, sx = lat * .35, sy = lon * .28, sd = this.seed;
    const n = (f, k) => noise1(d * f + sx * 1.7 + sy, sd + k), m = (f, k) => noise1(d * f + sx + sy * .8, sd + k);
    let speed = c.wind * (.78 + .34 * n(.42, 1) + .16 * n(1.7, 2)), breeze = Math.exp(-(((h - 15.2) / 3.6) ** 2)) - .55 * Math.exp(-(((h - 6) / 3.4) ** 2));
    speed += c.seabreeze * breeze; let dir = c.dir + m(.31, 3) * c.var * 5.5 + n(1.3, 4) * 14 - (1 - Math.exp(-(((h - 14) / 6) ** 2))) * c.seabreeze * 3;
    const sraw = (n(.23, 5) + n(.6, 6) * .5) / 1.5, th = .62 - c.storm * 1.9; const storm = smooth(th, th + .32, sraw);
    speed += storm * (15 + 8 * (n(3, 7) + 1)); dir += storm * 55 * n(.8, 8);
    let cloud = clamp(c.cloud + .42 * m(.5, 9) + .2 * n(2.1, 10) + storm * .75), rain = clamp(storm * 1.25 - .35 + .4 * n(5, 11) * storm) + (cloud > .72 ? clamp((n(6, 12) - .35) * c.rain * 4) : 0);
    const fog = clamp(c.fog * 3.2 * smooth(.15, .75, m(.7, 13)) * (.35 + .65 * Math.exp(-(((h - 7) / 4) ** 2)))) * (1 - storm) * (speed < 16 ? 1 : .2);
    const swell = Math.max(.12, c.swell * (.85 + .55 * n(.2, 14)) + storm * 1.6);
    let o = { speed: Math.max(1.2, speed), dir: wrap360(dir), gust: 1.18 + .22 * storm + .06 * n(4, 15), cloud, rain: clamp(rain), fog, storm, swell, swellDir: wrap360(c.swellDir + 18 * n(.25, 16)), period: 9 + 4 * n(.3, 17) + swell * .8, temp: c.temp + 3.2 * Math.cos((h - 14.5) / 24 * 2 * Math.PI) + 2 * n(.4, 18) - storm * 4 };
    if (this.mode === 'live' && this.live) o = { ...o, ...this.live };
    if (this.mode === 'manual') { const M = this.manual; o = { ...o, speed: M.wind, dir: M.dir, cloud: M.cloud, rain: M.rain, fog: M.fog, storm: M.rain > .5 ? M.rain : 0, swell: M.swell, swellDir: M.dir + 15, gust: 1.15 + (M.wind > 22 ? .15 : 0) }; }
    return o;
  },
  /** what the forecaster says: same field, with error that grows with lead time */
  forecast(t, lat, lon, now) {
    const lead = Math.max(0, (t - now) / DAY), w = this.at(t, lat, lon), k = clamp(lead / 5) * .5; if (this.mode !== 'sim' || k < .02) return { ...w, conf: 1 };
    const e = (q, f) => noise1(t / DAY * f + 91, this.seed + q + Math.floor(now / DAY) * 3);
    return { ...w, speed: Math.max(2, w.speed * (1 + e(31, .7) * k * .8)), dir: wrap360(w.dir + e(32, .7) * k * 60), rain: clamp(w.rain + e(33, 1) * k * .4), swell: Math.max(.1, w.swell * (1 + e(34, .5) * k * .5)), conf: 1 - k };
  },
  /** short gusts and shifts felt on the water */
  gusts(w, sec, x, z) {
    const g = w.gust - 1, a = noise2(sec / 11 + x / 260, z / 260, 5) * .65 + noise2(sec / 3.7 + x / 90, z / 90, 6) * .35;
    return { speed: w.speed * KN * (1 + g * a * 1.1), dir: w.dir + noise2(sec / 23 + x / 400, z / 400, 7) * 7 * (g * 4) };
  },
  /** combined sea height estimate, metres */
  sea(w, fetch = 1) { const U = w.speed * KN; return Math.min(9, .0232 * U * U) * lerp(.12, 1, fetch); },
  current(t, lat, lon) { // tidal ellipse plus a gentle drift, m/s
    const p = t / (12.42 * 3600e3) * 2 * Math.PI + lon * RAD * 2, a = .13 + .1 * (noise2(lat * 6, lon * 6, 3) + 1), b = (noise2(lat * 2, lon * 2, 4)) * 180;
    const al = Math.cos(p) * a, dr = .06 * noise2(lat * .7, lon * .7, 8); return { n: Math.cos(b * RAD) * al + dr, e: Math.sin(b * RAD) * al - dr * .6 };
  },
  async fetchLive(lat, lon) {
    this.liveErr = '';
    try {
      const u = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&current=temperature_2m,rain,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m,visibility&wind_speed_unit=kn`;
      const m = `https://marine-api.open-meteo.com/v1/marine?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&current=swell_wave_height,swell_wave_direction,swell_wave_period`;
      const [a, b] = await Promise.all([fetch(u).then(r => r.json()), fetch(m).then(r => r.json()).catch(() => ({}))]); const c = a.current, s = b.current || {}; if (!c) throw 0;
      this.live = { speed: Math.max(1, c.wind_speed_10m), dir: c.wind_direction_10m, gust: clamp(c.wind_gusts_10m / Math.max(3, c.wind_speed_10m), 1.05, 1.7), cloud: c.cloud_cover / 100, rain: clamp(c.rain / 4), fog: c.visibility < 4000 ? 1 - c.visibility / 4000 : 0, temp: c.temperature_2m, storm: c.wind_gusts_10m > 34 ? .7 : 0 };
      if (s.swell_wave_height != null) Object.assign(this.live, { swell: Math.max(.1, s.swell_wave_height), swellDir: s.swell_wave_direction ?? 270, period: s.swell_wave_period ?? 10 });
      return true;
    } catch (e) { this.live = null; this.liveErr = 'Live weather isn’t reachable here, so the simulated forecast is in use.'; return false; }
  }
};
const DIRS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export const compass = d => DIRS[Math.round(wrap360(d) / 22.5) % 16];
export function describe(w) { return w.storm > .5 ? 'Storm' : w.rain > .35 ? 'Rain' : w.fog > .4 ? 'Fog' : w.rain > .08 ? 'Showers' : w.cloud > .75 ? 'Overcast' : w.cloud > .45 ? 'Partly cloudy' : w.cloud > .2 ? 'Fair' : 'Clear'; }
