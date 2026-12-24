// Geographic math and the floating origin. Positions are kept as lat/lon doubles; the renderer
// works in local metres (x east, y up, z south) around an origin that follows the boat.
export const RAD = Math.PI / 180, DEG = 180 / Math.PI, NM = 1852, KN = 0.514444, MLAT = 111194.9;
export const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v;
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
export const wrap180 = a => ((a + 180) % 360 + 360) % 360 - 180;
export const wrap360 = a => (a % 360 + 360) % 360;
export const wrapLon = l => l > 180 ? l - 360 : l < -180 ? l + 360 : l;

export const origin = {
  lat: 33.6, lon: -117.9, cos: Math.cos(33.6 * RAD), listeners: [],
  set(lat, lon) {
    const dx = wrapLon(lon - this.lon) * MLAT * this.cos, dz = -(lat - this.lat) * MLAT;
    this.lat = lat; this.lon = lon; this.cos = Math.cos(lat * RAD);
    for (const f of this.listeners) f(dx, dz);
  }
};
export const toX = lon => wrapLon(lon - origin.lon) * MLAT * origin.cos;
export const toZ = lat => -(lat - origin.lat) * MLAT;
export const toLon = x => wrapLon(origin.lon + x / (MLAT * origin.cos));
export const toLat = z => origin.lat - z / MLAT;

export function distance(a, b) { // great circle, metres
  const p1 = a.lat * RAD, p2 = b.lat * RAD, dp = p2 - p1, dl = (b.lon - a.lon) * RAD;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * MLAT * DEG * Math.asin(Math.min(1, Math.sqrt(h)));
}
export function bearing(a, b) { // initial great-circle bearing, degrees true
  const p1 = a.lat * RAD, p2 = b.lat * RAD, dl = (b.lon - a.lon) * RAD;
  return wrap360(Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)) * DEG);
}
export function offset(p, brg, m) {
  const c = Math.cos(p.lat * RAD);
  return { lat: p.lat + Math.cos(brg * RAD) * m / MLAT, lon: wrapLon(p.lon + Math.sin(brg * RAD) * m / (MLAT * c)) };
}
export const fmtLat = v => fmtC(Math.abs(v), v >= 0 ? 'N' : 'S'), fmtLon = v => fmtC(Math.abs(v), v >= 0 ? 'E' : 'W');
function fmtC(v, h) { const d = Math.floor(v), m = (v - d) * 60; return `${d}°${m.toFixed(2).padStart(5, '0')}′${h}`; }

// deterministic noise helpers
export function hash(n) { let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b); x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); x ^= x >>> 16; return (x >>> 0) / 4294967296; }
export function noise1(t, seed = 0) { const i = Math.floor(t), f = t - i, u = f * f * (3 - 2 * f); return lerp(hash(i * 7919 + seed * 104729), hash((i + 1) * 7919 + seed * 104729), u) * 2 - 1; }
export function noise2(x, y, seed = 0) {
  const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const h = (a, b) => hash(Math.imul(a, 374761393) + Math.imul(b, 668265263) + seed * 1274126177 | 0);
  return lerp(lerp(h(i, j), h(i + 1, j), u), lerp(h(i, j + 1), h(i + 1, j + 1), u), v) * 2 - 1;
}
export class RNG { constructor(s) { this.s = s >>> 0; } next() { this.s = (this.s + 0x6D2B79F5) >>> 0; let t = this.s; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; }
  range(a, b) { return a + (b - a) * this.next(); } int(a, b) { return Math.floor(this.range(a, b + 1)); } pick(a) { return a[Math.floor(this.next() * a.length)]; } chance(p) { return this.next() < p; } }
