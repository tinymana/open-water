import * as THREE from 'three';
import { mergeGeometries } from 'bgu';
import { RNG, clamp, lerp } from './geo.js';
const V = (x, y, z) => new THREE.Vector3(x, y, z);
export const v3 = V;
/** surface from fn(u,v)->[x,y,z], uv in 0..1 unless uvf given */
export function surf(nu, nv, fn, uvf, flip) {
  const p = [], uv = [], ix = []; for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const u = i / nu, v = j / nv, q = fn(u, v); p.push(q[0], q[1], q[2]); const t = uvf ? uvf(u, v, q) : [u, v]; uv.push(t[0], t[1]); }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1; flip ? ix.push(a, c, b, b, c, d) : ix.push(a, b, c, b, d, c); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(ix); g.computeVertexNormals(); return g;
}
export function tube(pts, r, rs = 6, closed = false, seg) { const P = pts.map(p => p.isVector3 ? p : V(...p)); const c = P.length === 2 ? new THREE.LineCurve3(P[0], P[1]) : new THREE.CatmullRomCurve3(P, closed, 'centripetal'); return new THREE.TubeGeometry(c, seg || (P.length === 2 ? 1 : P.length * 5), r, rs, closed); }
export function box(w, h, d, x = 0, y = 0, z = 0) { return new THREE.BoxGeometry(w, h, d).translate(x, y, z); }
/** rounded box */
export function rbox(w, h, d, r, x = 0, y = 0, z = 0, s = 3) {
  const g = new THREE.BoxGeometry(1, 1, 1, s * 2 + 1, s * 2 + 1, s * 2 + 1), p = g.attributes.position, n = g.attributes.normal, a = [w / 2 - r, h / 2 - r, d / 2 - r], v = V(), m = s * 2 + 1; r = Math.min(r, w / 2, h / 2, d / 2);
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const c = [0, 0, 0], q = [v.x, v.y, v.z], o = [0, 0, 0]; for (let k = 0; k < 3; k++) { const t = Math.round((q[k] + .5) * m); const sd = t <= s ? -1 : 1, e = t <= s ? (s - t) / s : (t - s - 1) / s; c[k] = sd * Math.max(0, a[k]); o[k] = sd * Math.tan(e * Math.PI / 4); } const l = Math.hypot(...o) || 1, L = Math.max(Math.abs(o[0]), Math.abs(o[1]), Math.abs(o[2])); const nn = [o[0] / l, o[1] / l, o[2] / l]; p.setXYZ(i, c[0] + nn[0] * r, c[1] + nn[1] * r, c[2] + nn[2] * r); n.setXYZ(i, ...nn); }
  g.translate(x, y, z); return g;
}
export function lathe(pts, seg = 20) { return new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(p[0], p[1])), seg); }
export function cyl(r0, r1, h, seg = 12, x = 0, y = 0, z = 0) { return new THREE.CylinderGeometry(r0, r1, h, seg).translate(x, y, z); }
export function tf(g, pos = [0, 0, 0], rot = [0, 0, 0], s = 1) { const m = new THREE.Matrix4().compose(V(...pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)), typeof s === 'number' ? V(s, s, s) : V(...s)); g.applyMatrix4(m); return g; }
/** planar uv in metres so wood and cloth keep their real scale */
export function uvPlanar(g, a = 'x', b = 'z', k = 1) { const p = g.attributes.position, uv = new Float32Array(p.count * 2), ax = { x: 0, y: 1, z: 2 }; for (let i = 0; i < p.count; i++) { uv[i * 2] = p.array[i * 3 + ax[a]] * k; uv[i * 2 + 1] = p.array[i * 3 + ax[b]] * k; } g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); return g; }
export class Kit { // collects geometry per material, then merges to a handful of draw calls
  constructor() { this.m = {}; }
  add(k, ...gs) { for (let g of gs) { if (g.index) g = g.toNonIndexed(); for (const n of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(n)) g.deleteAttribute(n); if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2)); (this.m[k] = this.m[k] || []).push(g); } return this; }
  build(mats, o = {}) { const G = new THREE.Group(); for (const k in this.m) { const g = mergeGeometries(this.m[k]); const me = new THREE.Mesh(g, mats[k] || mats.default); me.castShadow = o.cast !== false; me.receiveShadow = true; me.name = k; G.add(me); } return G; }
}
// ---------- painted textures ----------
export function canvasTex(w, h, draw, o = {}) { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (o.srgb !== false) t.colorSpace = THREE.SRGBColorSpace; t.canvas = c; return t; }
export function grain(g, w, h, n, r, a0, a1, light, stretch = 1) { for (let i = 0; i < n; i++) { const l = r.next() < light; g.fillStyle = `rgba(${l ? '255,240,215' : '30,18,8'},${r.range(a0, a1)})`; const len = r.range(8, 90) * stretch; g.fillRect(r.next() * w, r.next() * h, len, r.range(.5, 1.6)); } }
let teakC = {};
export function teak(col = '#a9794e') { // 1 m x 1 m, planks along x with black caulking
  if (teakC[col]) return teakC[col]; const N = 1024, P = 16;
  const draw = (g, bump) => { const r = new RNG(9), base = new THREE.Color(col); for (let i = 0; i < P; i++) { const y = i * N / P, off = r.next() * N; for (let k = 0; k < 2; k++) { const c = base.clone().multiplyScalar(r.range(.8, 1.14)); c.offsetHSL(r.range(-.012, .012), r.range(-.05, .05), 0); g.fillStyle = bump ? '#b8b8b8' : '#' + c.getHexString(); const x = (off + k * N / 2) % N; g.fillRect(x, y, N / 2, N / P); g.fillRect(x - N, y, N / 2, N / P); } } grain(g, N, N, 9000, r, .02, .1, .45, 2.2);
    for (let i = 0; i < P; i++) { g.fillStyle = bump ? '#303030' : '#17130f'; g.fillRect(0, i * N / P, N, 5.5); } };
  const map = canvasTex(N, N, g => draw(g, false)), bump = canvasTex(N, N, g => draw(g, true), { srgb: false }); return teakC[col] = { map, bump };
}
export function varnish(col = '#7a3d1a') { return canvasTex(512, 512, (g, w, h) => { const r = new RNG(4); g.fillStyle = col; g.fillRect(0, 0, w, h); grain(g, w, h, 6000, r, .03, .13, .4, 3); }); }
let clothT; export function cloth() { return clothT || (clothT = canvasTex(256, 256, (g, w, h) => { g.fillStyle = '#808080'; g.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 4) for (let x = 0; x < w; x += 4) { const o = ((x + y) / 4) % 2; g.fillStyle = o ? '#9a9a9a' : '#666'; g.fillRect(x, y, 3, 3); } }, { srgb: false })); }
let ropeT; export function rope() { return ropeT || (ropeT = canvasTex(64, 64, (g, w, h) => { g.fillStyle = '#e9e6dc'; g.fillRect(0, 0, w, h); g.strokeStyle = '#8f8b80'; g.lineWidth = 2; for (let i = -64; i < 128; i += 16) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 32, 64); g.stroke(); g.beginPath(); g.moveTo(i + 32, 0); g.lineTo(i, 64); g.stroke(); } g.fillStyle = '#23406b'; for (let i = 0; i < 64; i += 32) g.fillRect(i + 6, (i * 1.5) % 64, 9, 9); })); }
