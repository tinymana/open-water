// World streaming: global sheet -> region sheets -> 0.25° fine tiles, sampled as one elevation function,
// then meshed as a geographic quadtree of chunks around the camera. Nothing beyond view is kept.
import * as THREE from 'three';
import { U, ATM } from './sky.js';
import { MLAT, RAD, clamp, lerp, smooth, noise2, origin, toX, toZ, toLat, toLon, wrapLon } from './geo.js';

export const world = {
  base: './world/', index: null, global: null, regions: [], fine: new Map(), ports: [], pois: [], pending: 0, version: 0,
  async load(onStep) {
    this.index = await (await fetch(this.base + 'index.json')).json(); onStep?.(.2);
    this.global = await this.sheet('global', 2881, 1441, 1); onStep?.(.6);
    for (const r of this.index.regions) { r.sheet = null; this.regions.push(r); r.ports.forEach(p => this.ports.push(p)); r.pois.forEach(p => { p.region = r.id; this.pois.push(p); }); }
  },
  async sheet(name, w, h, scale) {
    const img = await createImageBitmap(await (await fetch(this.base + name + '.png')).blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h * 2) : Object.assign(document.createElement('canvas'), { width: w, height: h * 2 }), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
    const px = g.getImageData(0, 0, w, h * 2).data, d = new Float32Array(w * h), o = w * h; let first = 0;
    for (let y = 0; y < h; y++) { let v = 0; for (let x = 0; x < w; x++) { const i = y * w + x, z = (px[i * 4] << 8) | px[(i + o) * 4], s = (z >>> 1) ^ -(z & 1); v = x === 0 ? (first += s) : v + s; d[i] = v * scale; } }
    const mw = Math.ceil(w / 16), mh = Math.ceil(h / 16), mx = new Float32Array(mw * mh).fill(-1e5); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const k = (y >> 4) * mw + (x >> 4), v = d[y * w + x]; if (v > mx[k]) mx[k] = v; }
    img.close?.(); return { d, w, h, mx, mw, mh };
  },
  regionAt(lat, lon, pad = 0) { for (const r of this.regions) { const b = r.box; if (lon >= b[0] - pad && lon <= b[2] + pad && lat >= b[1] - pad && lat <= b[3] + pad) return r; } return null; },
  /** ask for the detail needed around a point; resolves when it is in memory */
  async prime(lat, lon, rad = .2) {
    const jobs = []; const r = this.regionAt(lat, lon, 1);
    if (r && !r.sheet) { r.job = r.job || this.sheet('r_' + r.id, r.w, r.h, 1).then(s => { r.sheet = s; this.version++; }); jobs.push(r.job); }
    for (let y = Math.floor((lat - rad) * 4); y <= Math.floor((lat + rad) * 4); y++) for (let x = Math.floor((lon - rad * 1.2) * 4); x <= Math.floor((lon + rad * 1.2) * 4); x++) {
      const k = `f_${x}_${y}`; if (!this.index.tiles[k]) continue; let t = this.fine.get(k);
      if (!t) { t = { x, y, s: null, used: 0 }; t.job = this.sheet(k, 513, 513, .1).then(s => { t.s = s; this.version++; }); this.fine.set(k, t); } t.used = performance.now(); jobs.push(t.job);
    }
    if (this.fine.size > 40) { const old = [...this.fine.entries()].filter(e => e[1].s).sort((a, b) => a[1].used - b[1].used)[0]; if (old && performance.now() - old[1].used > 2e4) this.fine.delete(old[0]); }
    await Promise.all(jobs);
  },
  bil(s, fx, fy) { const x = clamp(fx, 0, s.w - 1.001), y = clamp(fy, 0, s.h - 1.001), i = x | 0, j = y | 0, u = x - i, v = y - j, o = j * s.w + i, d = s.d; return (d[o] * (1 - u) + d[o + 1] * u) * (1 - v) + (d[o + s.w] * (1 - u) + d[o + s.w + 1] * u) * v; },
  cub(s, fx, fy) { // quadratic B-spline: smooth slopes, no facets
    const x = clamp(fx, 1, s.w - 2.001), y = clamp(fy, 1, s.h - 2.001), i = Math.round(x), j = Math.round(y), u = x - i, v = y - j; const a = .5 * (.5 - u) ** 2, b = .75 - u * u, c = .5 * (.5 + u) ** 2, e = .5 * (.5 - v) ** 2, f = .75 - v * v, g = .5 * (.5 + v) ** 2, d = s.d, w = s.w; const o = j * w + i;
    return (d[o - w - 1] * a + d[o - w] * b + d[o - w + 1] * c) * e + (d[o - 1] * a + d[o] * b + d[o + 1] * c) * f + (d[o + w - 1] * a + d[o + w] * b + d[o + w + 1] * c) * g;
  },
  /** metres above sea level (negative is depth) from the best data in memory */
  raw(lat, lon, fineCubic) {
    const X = lon * 4, Y = lat * 4, kx = Math.floor(X), ky = Math.floor(Y), t = this.fine.get(`f_${kx}_${ky}`);
    if (t && t.s) return fineCubic ? this.cub(t.s, (X - kx) * 512, (1 - (Y - ky)) * 512) : this.bil(t.s, (X - kx) * 512, (1 - (Y - ky)) * 512);
    let v = null; for (const r of this.regions) if (r.sheet) { const b = r.box; if (lon >= b[0] && lon <= b[2] && lat >= b[1] && lat <= b[3]) { v = this.bil(r.sheet, (lon - b[0]) / (b[2] - b[0]) * (r.w - 1), (b[3] - lat) / (b[3] - b[1]) * (r.h - 1)); const e = Math.min(lon - b[0], b[2] - lon, lat - b[1], b[3] - lat); if (e < .12) { const g = this.glob(lat, lon); v = lerp(g, v, smooth(0, .12, e)); } return v; } }
    return this.glob(lat, lon);
  },
  glob(lat, lon) { return this.bil(this.global, (wrapLon(lon) + 180) * 8, (90 - lat) * 8); },
  elev(lat, lon, detail = 3) {
    let h = this.raw(lat, lon, detail > 1); if (h > 1.5 && detail) { const x = lon * MLAT * .84, y = lat * MLAT, k = Math.min(1, (h - 1.5) / 14); let a = Math.min(26, h * .16 + 1.5) * k; h += noise2(x / 310, y / 310, 21) * a; if (detail > 1) { h += (1 - Math.abs(noise2(x / 120, y / 120, 22)) * 2) * a * .42 + noise2(x / 47, y / 47, 23) * a * .2; if (detail > 2) h += noise2(x / 19, y / 19, 24) * a * .09; } if (h < 1) h = 1; }
    return h;
  },
  depth(lat, lon) { return -this.raw(lat, lon); },
  maxIn(w, s, e, n) { // conservative max height in a box, from the coarse pyramids
    let m = -1e5; const scan = (S, x0, y0, x1, y1) => { for (let j = clamp((y0 | 0) >> 4, 0, S.mh - 1); j <= clamp((y1 | 0) >> 4, 0, S.mh - 1); j++) for (let i = clamp((x0 | 0) >> 4, 0, S.mw - 1); i <= clamp((x1 | 0) >> 4, 0, S.mw - 1); i++) m = Math.max(m, S.mx[j * S.mw + i]); };
    for (const r of this.regions) if (r.sheet) { const b = r.box; if (e > b[0] && w < b[2] && n > b[1] && s < b[3]) { scan(r.sheet, (w - b[0]) * 256 - 1, (b[3] - n) * 256 - 1, (e - b[0]) * 256 + 1, (b[3] - s) * 256 + 1); if (w >= b[0] && e <= b[2] && s >= b[1] && n <= b[3]) { if (e - w < .3) for (let y = Math.floor(s * 4); y <= Math.floor(n * 4 - 1e-6); y++) for (let x = Math.floor(w * 4); x <= Math.floor(e * 4 - 1e-6); x++) { const t = this.fine.get(`f_${x}_${y}`); if (t && t.s) scan(t.s, (w * 4 - x) * 512 - 1, (1 - (n * 4 - y)) * 512 - 1, (e * 4 - x) * 512 + 1, (1 - (s * 4 - y)) * 512 + 1); } return m; } } }
    scan(this.global, (wrapLon(w) + 180) * 8 - 1, (90 - n) * 8 - 1, (wrapLon(w) + 180 + e - w) * 8 + 1, (90 - s) * 8 + 1); return m;
  },
  elevXZ(x, z, d) { return this.elev(toLat(z), toLon(x), d); },
  rawXZ(x, z) { return this.raw(toLat(z), toLon(x)); }
};

export const BIOME = {
  chaparral: { grass: '#94824f', shrub: '#4f5634', forest: '#3c4524', rock: '#84745f', dirt: '#93795a', sand: '#c6ae86', veg: .42, trop: .12, trees: [['shrub', .72], ['oak', .2], ['palm', .03]] },
  tropic: { grass: '#616c3d', shrub: '#40532f', forest: '#2f4223', rock: '#77716a', dirt: '#84684a', sand: '#e9dcc0', veg: .86, trop: 1, trees: [['broad', .62], ['palm', .2], ['shrub', .18]] },
  volcanic: { grass: '#6f7443', shrub: '#465531', forest: '#304325', rock: '#5a4a42', dirt: '#8a5638', sand: '#d9c7a2', veg: .66, trop: .8, trees: [['broad', .5], ['palm', .25], ['shrub', .25]] },
  riviera: { grass: '#7d7a50', shrub: '#4e5637', forest: '#394128', rock: '#9c958a', dirt: '#8f7a5d', sand: '#b9ab92', veg: .74, trop: .35, trees: [['broad', .38], ['pine', .26], ['cypress', .14], ['shrub', .22]] },
  temperate: { grass: '#6f7449', shrub: '#4b5a33', forest: '#34452a', rock: '#7d776e', dirt: '#7d6a50', sand: '#bfae8c', veg: .6, trop: .1, trees: [['broad', .6], ['shrub', .4]] }
};
export const biomeAt = (lat, lon) => { const r = world.regionAt(lat, lon, .5); return r ? r.biome : Math.abs(lat) < 23 ? 'tropic' : 'temperate'; };

const TV = ATM + /* glsl */`in vec2 aG;out vec3 vW;out vec3 vN;out vec2 vG;void main(){vec4 w=modelMatrix*vec4(position,1.);vW=w.xyz;vN=normal;vG=aG;vec2 c=w.xz-cameraPosition.xz;w.y-=dot(c,c)/12742000.;gl_Position=projectionMatrix*viewMatrix*w;}`;
const TF = ATM + /* glsl */`in vec3 vW;in vec3 vN;in vec2 vG;out vec4 o;uniform vec3 cGrass,cShrub,cForest,cRock,cDirt,cSand;uniform float uVeg,uMirror,uWet;
vec4 N4(vec2 p){return texture(uNoise,p);}
void main(){if(uMirror>.5&&vW.y<0.)discard;float d=distance(vW,cameraPosition);vec3 N=normalize(vN);float sl=1.-N.y;float h=vW.y;vec2 g=vG/8192.;
vec4 a=N4(g*3.),b=N4(g*13.),c=N4(g*61.),e=N4(g*311.),f=N4(g*1201.);float near=smoothstep(1400.,150.,d),nr2=smoothstep(260.,20.,d);
// vertical surfaces need their own projection
vec2 gy=vec2(dot(vW.xz,normalize(vec2(-N.z,N.x)+1e-5)),vW.y);vec4 r1=N4(gy*vec2(.0045,.013)),r2=N4(gy*vec2(.021,.052)),r3=N4(gy*.17);
float cover=a.r*.5+b.g*.3+c.r*.2;float veg=smoothstep(.62-uVeg*.42,.80-uVeg*.36,cover)*smoothstep(.62,.38,sl)*smoothstep(1.5,7.,h);
float rock=smoothstep(.30,.50,sl+(b.r-.5)*.24+(c.g-.5)*.16);
vec3 soil=mix(cDirt,cGrass,smoothstep(.36,.62,b.r*.5+c.r*.5));soil*=.78+.44*e.r;soil=mix(soil,soil*(.75+.5*f.r),near);
// canopy: rounded crowns with dark gaps
float cr=1.-e.b,cr2=1.-c.b;float crown=mix(smoothstep(.0,.9,cr2),smoothstep(.0,.95,cr),.5)*(.7+.6*f.a);vec3 can=mix(cForest,cShrub,smoothstep(.35,.7,b.g))*(.42+.9*crown)*(.8+.4*a.g);
float bush=smoothstep(.42,.60,e.r*.5+f.r*.32+e.a*.18+(c.r-.5)*.9+(uVeg-.45)*.45);vec3 col=mix(soil,mix(cShrub,cForest,c.g)*(.62+.5*e.a)*(.8+.4*f.g),bush*.82*smoothstep(2.,8.,h));col=mix(col,can,veg);
vec3 rk=cRock*(.48+.62*r1.r+.38*(r2.r-.5));float str=N4(vec2(vW.y*.031+r1.g*.25,.3)).a;rk*=.76+.46*str;rk*=mix(1.,.62+.72*r3.r,near);rk=mix(rk,rk*vec3(1.07,.98,.88),a.g);rk*=mix(1.,.55+.6*(1.-r2.b),.5);col=mix(col,rk,rock);
float beach=smoothstep(5.5,1.8,h+(b.r-.5)*4.)*smoothstep(.16,.05,sl)*smoothstep(.36,.56,texture(uNoise,g*2.).g+uMirror*0.+.08);col=mix(col,cSand*(.86+.24*e.r+.08*f.r),beach);
float lowrock=smoothstep(4.5,1.2,h)*(1.-beach);col=mix(col,cRock*(.42+.4*r2.r),lowrock*.75);float wet=smoothstep(1.6+(c.r-.5)*1.4,.3,h);col*=1.-.55*wet;col*=1.-uWet*.28;col=pow(col,vec3(1.));
// detail relief
vec2 t=vec2(1./512.,0);vec2 q2=g*311.,q3=g*61.;vec2 dn=vec2(N4(q3-t.xy).r-N4(q3+t.xy).r,N4(q3-t.yx).r-N4(q3+t.yx).r)*1.7+vec2(N4(q2-t.xy).r-N4(q2+t.xy).r,N4(q2-t.yx).r-N4(q2+t.yx).r)*2.3*near;dn+=veg*vec2(N4(q2-t.xy*2.).b-N4(q2+t.xy*2.).b,N4(q2-t.yx*2.).b-N4(q2+t.yx*2.).b)*-.9*near;
vec2 rn=vec2(N4(gy*vec2(.021,.052)-t.xy*2.).r-N4(gy*vec2(.021,.052)+t.xy*2.).r,N4(gy*.17-t.yx).r-N4(gy*.17+t.yx).r)*2.6;vec3 T=normalize(vec3(-N.z,0.,N.x)+1e-5);
vec3 Nn=normalize(N+vec3(dn.x,0.,dn.y)*(1.-rock*.6)*(1.-beach*.7)+(T*rn.x+vec3(0,1,0)*rn.y)*rock);
float nl=max(dot(Nn,uSun),0.)*smoothstep(-.06,.12,dot(N,uSun));float cs=cloudShadow(vW.xz);float ao=mix(1.,.55+.45*crown,veg)*(1.-.35*rock*(1.-r2.r));vec3 V=normalize(cameraPosition-vW);
float tr=veg*pow(max(dot(-V,uSun),0.),3.)*.25;vec3 amb=uAmb*(.38+.62*(Nn.y*.5+.5))*ao+uSunCol*max(uSun.y,0.)*.07*(1.-Nn.y*.5);
vec3 L=col*.3183*(uSunCol*cs*(nl+tr)+amb+uMoonCol*max(dot(Nn,uMoon),0.));
L=applyAir(L,vec3(vW.x,max(vW.y,0.),vW.z),cameraPosition);o=vec4(L,1.);}`;

const SEG = 48;
export class Terrain {
  constructor(q) {
    this.q = q; this.group = new THREE.Group(); this.chunks = new Map(); this.queue = []; this.vis = []; this.lastV = -1; this.frame = 0;
    this.u = { ...U, cGrass: { value: new THREE.Color() }, cShrub: { value: new THREE.Color() }, cForest: { value: new THREE.Color() }, cRock: { value: new THREE.Color() }, cDirt: { value: new THREE.Color() }, cSand: { value: new THREE.Color() }, uVeg: { value: .5 } };
    this.mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: this.u, vertexShader: TV, fragmentShader: TF }); this.setBiome('chaparral');
    const idx = [], W = SEG + 3; for (let j = 0; j < W - 1; j++) for (let i = 0; i < W - 1; i++) { const a = j * W + i, b = a + 1, c = a + W, d = c + 1; idx.push(a, c, b, b, c, d); } this.idx = new THREE.BufferAttribute(new Uint16Array(idx), 1);
    origin.listeners.push(() => { for (const c of this.chunks.values()) if (c.mesh) this.place(c); });
  }
  setBiome(b) { if (this.biome === b) return; this.biome = b; const p = BIOME[b]; for (const [k, v] of [['cGrass', p.grass], ['cShrub', p.shrub], ['cForest', p.forest], ['cRock', p.rock], ['cDirt', p.dirt], ['cSand', p.sand]]) this.u[k].value.set(v); this.u.uVeg.value = p.veg; }
  place(c) { c.mesh.position.set(toX(c.lon + c.size / 2), 0, toZ(c.lat + c.size / 2)); c.mesh.updateMatrixWorld(); }
  build(c) {
    const s = c.size / SEG, W = SEG + 3, la0 = c.lat + c.size / 2, cs = Math.cos(la0 * RAD), pos = new Float32Array(W * W * 3), nor = new Float32Array(W * W * 3), geo = new Float32Array(W * W * 2), H = new Float32Array((W + 2) * (W + 2));
    const det = c.size > .13 ? 0 : c.size > .05 ? 1 : c.size > .017 ? 2 : 3; let mx = -1e5; const m = s * MLAT;
    for (let j = -2; j < W; j++) for (let i = -2; i < W; i++) { const h = world.elev(c.lat + c.size - (j) * s, c.lon + (i) * s, det); H[(j + 2) * (W + 2) + i + 2] = h; if (h > mx) mx = h; }
    c.built = true; c.v = world.version; if (c.mesh) { this.group.remove(c.mesh); c.mesh.geometry.dispose(); c.mesh = null; } if (mx < .2) { c.empty = true; return; } c.empty = false;
    const gx = ((c.lon * MLAT * .84) % 8192 + 8192) % 8192, gy = ((-(c.lat + c.size) * MLAT) % 8192 + 8192) % 8192;
    for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) {
      const edge = i === 0 || j === 0 || i === W - 1 || j === W - 1, ii = clamp(i - 1, 0, SEG), jj = clamp(j - 1, 0, SEG), o = j * W + i, k = (jj + 2) * (W + 2) + ii + 2, h = H[k];
      pos[o * 3] = (ii * s - c.size / 2) * MLAT * cs; pos[o * 3 + 1] = h - (edge ? Math.max(6, m * .5) : 0); pos[o * 3 + 2] = (jj * s - c.size / 2) * MLAT;
      const nx = (H[k - 1] - H[k + 1]) / (2 * m * cs), nz = (H[k - W - 2] - H[k + W + 2]) / (2 * m), l = 1 / Math.hypot(nx, 1, nz); nor[o * 3] = nx * l; nor[o * 3 + 1] = l; nor[o * 3 + 2] = nz * l; geo[o * 2] = gx + ii * s * MLAT * .84; geo[o * 2 + 1] = gy + jj * s * MLAT;
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('aG', new THREE.BufferAttribute(geo, 2)); g.setIndex(this.idx); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, mx / 2, 0), Math.hypot(c.size * MLAT * .72, mx) + 60);
    c.mesh = new THREE.Mesh(g, this.mat); c.mesh.matrixAutoUpdate = false; c.mesh.matrixWorldAutoUpdate = false; c.mesh.visible = false; c.mesh.updateMatrixWorld = function () { this.updateMatrix(); this.matrixWorld.copy(this.matrix); }; this.place(c); this.group.add(c.mesh);
  }
  key(lv, x, y) { return lv + '_' + x + '_' + y; }
  get(lv, x, y) { const k = this.key(lv, x, y); let c = this.chunks.get(k); if (!c) { const size = 2 / (1 << lv); c = { lv, x, y, size, lat: y * size, lon: x * size, built: false, empty: false, mesh: null, v: -1 }; c.dry = world.maxIn(c.lon, c.lat, c.lon + size, c.lat + size) < .1; if (c.dry) { c.empty = true; c.built = true; c.v = world.version; } this.chunks.set(k, c); } c.used = this.frame; return c; }
  dist(c, lat, lon) { const dy = Math.max(c.lat - lat, lat - c.lat - c.size, 0) * MLAT, dx = Math.max(c.lon - lon, lon - c.lon - c.size, 0) * MLAT * origin.cos; return Math.hypot(dx, dy); }
  update(cam, budget) {
    this.frame++; const lat = toLat(cam.z), lon = toLon(cam.x), range = this.q.view, maxLv = this.q.maxLv; const vis = [], want = [];
    if (this.lastV !== world.version) { this.lastV = world.version; for (const c of this.chunks.values()) if (c.empty || c.size < .3) { c.stale = true; c.dry = world.maxIn(c.lon, c.lat, c.lon + c.size, c.lat + c.size) < .1; if (!c.dry && c.empty && c.v < world.version) { c.built = false; } } }
    const rec = c => {
      const d = this.dist(c, lat, lon); if (d > range || (c.dry)) return true;
      const split = c.lv < maxLv && d < c.size * MLAT * this.q.lod + (c.lv < 3 ? 2e4 : 0);
      if (split) { const kids = []; for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) kids.push(this.get(c.lv + 1, c.x * 2 + i, c.y * 2 + j)); let ready = true; for (const k of kids) if (!k.built) { ready = false; want.push([this.dist(k, lat, lon), k]); } if (ready || !c.built || c.empty) { for (const k of kids) rec(k); return true; } }
      if (!c.built) want.push([d, c]); else { if (c.stale && c.v !== world.version && c.size < .3) want.push([d + 5e3, c]); if (c.mesh) vis.push(c); } return true;
    };
    const R = Math.ceil(range / (2 * MLAT * origin.cos)) ; const cx = Math.floor(lon / 2), cy = Math.floor(lat / 2); for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - R; x <= cx + R; x++) rec(this.get(0, x, y));
    for (const c of this.vis) if (c.mesh) c.mesh.visible = false; for (const c of vis) c.mesh.visible = true; this.vis = vis;
    want.sort((a, b) => a[0] - b[0]); const t0 = performance.now(); let n = 0; for (const [, c] of want) { if (c.busy === this.frame) continue; c.busy = this.frame; this.build(c); n++; if (performance.now() - t0 > budget) break; } this.pending = want.length - n;
    if (this.frame % 240 === 0) for (const [k, c] of this.chunks) if (this.frame - c.used > 900) { if (c.mesh) { this.group.remove(c.mesh); c.mesh.geometry.dispose(); } this.chunks.delete(k); }
  }
}
