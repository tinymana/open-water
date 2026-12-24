// Ties renderer, sky, sea, land and boat together. Knows nothing about charters or money.
import * as THREE from 'three';
import { Sky, U, rt } from './sky.js';
import { Ocean } from './ocean.js';
import { world, Terrain, BIOME, biomeAt } from './world.js';
import { waves } from './waves.js';
import { Post } from './gfx.js';
import { BoatModel } from './boatmodel.js';
import { RAD, KN, clamp, lerp, smooth, origin, toX, toZ, toLat, toLon, noise1 } from './geo.js';

export const QUALITY = {
  low: { noise3: 64, pano: 2048, cloudSteps: 48, tilesPerFrame: 1, segs: 256, rings: 0, msaa: 0, scale: .8, view: 9e4, lod: 1.25, maxLv: 8, shadow: 1024, refl: 0, trees: 700, pr: 1 },
  medium: { noise3: 96, pano: 2048, cloudSteps: 60, tilesPerFrame: 1, segs: 384, rings: 0, msaa: 2, scale: 1, view: 1.2e5, lod: 1.5, maxLv: 8, shadow: 2048, refl: .4, trees: 1500, pr: 1 },
  high: { noise3: 128, pano: 4096, cloudSteps: 84, tilesPerFrame: 1, segs: 512, rings: 0, msaa: 4, scale: 1, view: 1.4e5, lod: 1.8, maxLv: 8, shadow: 4096, refl: .5, trees: 2600, pr: 1.5 },
  ultra: { noise3: 128, pano: 8192, cloudSteps: 110, tilesPerFrame: 1, segs: 640, rings: 0, msaa: 4, scale: 1, view: 1.6e5, lod: 2.3, maxLv: 8, shadow: 4096, refl: .75, trees: 4200, pr: 2 },
  test: { noise3: 64, pano: 2048, cloudSteps: 60, tilesPerFrame: 0, segs: 320, rings: 0, msaa: 4, scale: 1, view: 1.0e5, lod: 1.6, maxLv: 8, shadow: 2048, refl: .5, trees: 1500, pr: 1 },
};
export class Engine {
  constructor(canvas, qn = 'high') {
    this.qn = qn; const q = this.q = QUALITY[qn]; this.canvas = canvas;
    const r = this.r = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', reversedDepthBuffer: true, alpha: false }); r.toneMapping = THREE.NoToneMapping; r.outputColorSpace = THREE.LinearSRGBColorSpace; r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.info.autoReset = false;
    if (!r.extensions.has('EXT_color_buffer_float')) throw new Error('This browser’s graphics support is missing floating-point textures, which the ocean needs.'); r.extensions.has('OES_texture_float_linear');
    this.scene = new THREE.Scene(); this.cam = new THREE.PerspectiveCamera(50, 1, .22, 2.6e5); this.rcam = new THREE.PerspectiveCamera(50, 1, .3, 1.2e5);
    this.sky = new Sky(r, q); this.scene.add(this.sky.dome); this.ocean = new Ocean(r, q); this.scene.add(this.ocean.mesh); this.terrain = new Terrain(q); this.scene.add(this.terrain.group);
    this.sun = new THREE.DirectionalLight(0xffffff, 1); this.sun.castShadow = true; this.sun.shadow.mapSize.set(q.shadow, q.shadow); this.sun.shadow.bias = -.0006; this.sun.shadow.normalBias = .018; this.sun.shadow.radius = 1.6; this.scene.add(this.sun, this.sun.target);
    this.sky.onEnv = t => { this.scene.environment = t; }; this.post = new Post(r, q); this.boatG = new THREE.Group(); this.scene.add(this.boatG); this.heave = 0; this.hv = 0; this.pitch = 0; this.pv = 0; this.offX = 0; this.offZ = 0; this.sec = 0; this.shake = 0; this.hidden = []; this.props = [];
    origin.listeners.push((dx, dz) => { this.offX += dx; this.offZ += dz; this.cam.position.x -= dx; this.cam.position.z -= dz; }); this.size();
  }
  size() { const w = Math.max(2, this.canvas.clientWidth || innerWidth), h = Math.max(2, this.canvas.clientHeight || innerHeight), p = Math.min(devicePixelRatio || 1, this.q.pr) * (this.dyn || 1) * this.q.scale; const W = Math.round(w * p), H = Math.round(h * p); if (this.W === W && this.H === H) return; this.W = W; this.H = H; this.r.setPixelRatio(1); this.r.setSize(W, H, false); this.cam.aspect = W / H; this.cam.updateProjectionMatrix(); this.post.size(W, H); if (this.q.refl) { this.refl?.dispose(); this.refl = rt(Math.round(W * this.q.refl), Math.round(H * this.q.refl), { depthBuffer: true, samples: 0 }); this.ocean.u.uRefl.value = this.refl.texture; } this.ocean.u.uRes.value.set(W, H); }
  setBoat(spec, look, o) { this.boat?.dispose(); this.boat = new BoatModel(spec, look, o); this.boatG.add(this.boat.group); this.ocean.u.uHullT.value = this.boat.footprint(); this.boat.group.rotation.order = 'YZX'; const s = this.sun.shadow.camera, R = Math.max(spec.loa * .78, spec.mast * .62) + 1; s.left = s.bottom = -R; s.right = s.top = R; s.near = 1; s.far = R * 4 + 40; s.updateProjectionMatrix(); this.shR = R; return this.boat; }
  /** fetch wind shelter: how open the water is upwind (0 calm lee .. 1 open sea) */
  shelterAt(lat, lon, dir) { let best = 0; for (const o of [-35, 0, 35]) { const a = (dir + o) * RAD, s = Math.sin(a), c = Math.cos(a), cl = Math.cos(lat * RAD); let f = 40000; for (let d = 200; d < 40000; d *= 1.35) { if (world.raw(lat + c * d / 111195, lon + s * d / 111195 / cl) > .5) { f = d; break; } } best += Math.pow(clamp(f / 34000), .42) * (o ? .28 : .44); } return clamp(best, .1, 1); }
  /** build land, harbor and trees around a point before showing it */
  async warm(S, onP) {
    const c = this.cam.position; if (Math.abs(toX(S.lon)) > 3000 || Math.abs(toZ(S.lat)) > 3000) origin.set(S.lat, S.lon); c.set(toX(S.lon), 6, toZ(S.lat)); this.terrain.setBiome(biomeAt(S.lat, S.lon)); let max = 1, t0 = performance.now(); this.jumped = true;
    for (let i = 0; i < 400; i++) { this.terrain.update(c, 45); const n = this.terrain.pending; max = Math.max(max, n); onP?.(1 - n / max); if (n === 0 && i > 3) break; if (performance.now() - t0 > 14000) break; await new Promise(r => setTimeout(r, 0)); }
    for (const p of this.props) { p.sync?.(S.lat, S.lon, true); if (p.veg) for (let i = 0; i < 12; i++) { p.veg.update(.1, S, this); await new Promise(r => setTimeout(r, 0)); } } this.jump();
  }
  jump() { this.sky.reset(); this.jumped = true; }
  /** S: {phys, lat, lon, t, w, shelter, warp} */
  frame(dt, S, camFn) {
    const r = this.r, b = S.phys, w = S.w; this.sec += dt; U.uTime.value = this.sec; r.info.reset(); this.size();
    if (Math.abs(toX(S.lon)) > 5000 || Math.abs(toZ(S.lat)) > 5000) origin.set(S.lat, S.lon);
    const bi = biomeAt(S.lat, S.lon); this.terrain.setBiome(bi); const x = toX(S.lon), z = toZ(S.lat), h = b.heading * RAD, fx = Math.sin(h), fz = -Math.cos(h), sx = Math.cos(h), sz = Math.sin(h);
    const wdt = dt * Math.min(S.warp || 1, 2.2); const hs = clamp(.0232 * (w.speed * KN) ** 2, .02, 9) * lerp(.10, 1, S.shelter);
    waves.update(wdt, { hs, swell: w.swell * lerp(.16, 1, S.swellShelter ?? S.shelter), wind: w.speed * KN * lerp(.5, 1, S.shelter), windDir: w.dir, swellDir: w.swellDir, period: w.period || 9 }); if (this.jumped) { waves.snap(); }
    const dep = Math.max(.5, -world.raw(S.lat, S.lon)), att = clamp(dep * .32 + .04); const L = b.spec.lwl * .36, B = b.spec.beam * .34, s = this._s || (this._s = [{}, {}, {}, {}, {}]);
    waves.sample(x + fx * L, z + fz * L, s[0], att); waves.sample(x - fx * L, z - fz * L, s[1], att); waves.sample(x + sx * B, z + sz * B, s[2], att); waves.sample(x - sx * B, z - sz * B, s[3], att); waves.sample(x, z, s[4], att);
    const th = (s[0].h + s[1].h + s[2].h + s[3].h) / 4, tp = Math.atan2(s[0].h - s[1].h, 2 * L); S.rollSlope = -(s[2].h - s[3].h) / (2 * B); S.waterH = s[4].h; // starboard high -> roll to port
    if (this.jumped) { this.heave = th; this.pitch = tp; this.hv = this.pv = 0; } { const n = Math.max(1, Math.ceil(wdt / .02)), k = wdt / n; for (let i = 0; i < n; i++) { this.hv += ((th - this.heave) * 30 - this.hv * 7.5) * k; this.heave += this.hv * k; this.pv += ((tp * .92 - this.pitch) * 16 - this.pv * 4.6) * k; this.pitch += this.pv * k; } }
    const g = this.boat.group; const trim = clamp(b.u / 6, 0, 1.6) * .012; g.position.set(x, this.heave - .02, z); g.rotation.set(b.heel, Math.PI / 2 - h, this.pitch + trim); g.updateMatrixWorld(true); this.boat.exp = this.sky.exposure; this.boat.pose(b, dt, w); this.boat.setLights(S.lights, b.anchored || b.docked, b.engine, U.uNight.value);
    S.comfortA = Math.abs(this.hv) * .8 + Math.abs(this.pv) * 2;
    this.sky.update(dt, S.t, S.lat, S.lon, w, { x: this.offX + this.sec * -Math.sin(w.dir * RAD) * w.speed * .9, y: this.offZ + this.sec * Math.cos(w.dir * RAD) * w.speed * .9 });
    if (w.storm > .45 && Math.random() < dt * .16 * w.storm) { U.uFlash.value = 1; this.onThunder?.(); } U.uFlash.value *= Math.exp(-dt * 7) * (Math.random() < .1 ? .6 : 1); U.uWet.value += ((w.rain > .05 ? 1 : 0) - U.uWet.value) * (1 - Math.exp(-dt / 9));
    camFn(this.cam, { x, z, fx, fz, sx, sz, y: this.heave, group: g }); const c = this.cam; const land = world.elevXZ(c.position.x, c.position.z, 2); waves.sample(c.position.x, c.position.z, s[4], att); const min = Math.max(land + 1.6, s[4].h + .45); if (c.position.y < min) c.position.y = min; c.updateMatrixWorld(true);
    if (this.jumped) this.ocean.fillDepth(c.position.x, c.position.z, (a, d) => world.rawXZ(a, d));
    this.ocean.update(dt, wdt, { wind: w.speed * KN, dir: w.dir, shelter: S.shelter, camX: c.position.x, camZ: c.position.z, elev: (a, d) => world.rawXZ(a, d), trop: BIOME[bi].trop, rain: w.rain, boat: { x, z, hx: fx, hz: fz, spec: b.spec, speed: Math.abs(b.u), turb: b.engine ? Math.abs(b.throttle) * .7 : 0, matInv: g.matrixWorld.clone().invert(), free: this.boat.freeb } });
    this.ocean.u.uCam.value.set(c.position.x, c.position.z); this.terrain.update(c.position, this.jumped ? 9e3 : S.warp > 8 ? 9 : 5);
    for (const p of this.props) p.update(dt, S, this);
    // light
    const su = U.uSun.value, day = su.y > -.012, d = day ? su : U.uMoon.value, col = day ? U.uSunCol.value : U.uMoonCol.value, m = Math.max(col.r, col.g, col.b, 1e-6); this.sun.color.setRGB(col.r / m, col.g / m, col.b / m); this.sun.intensity = m; const R = this.shR; this.sun.target.position.set(x, this.heave + b.spec.mast * .36, z); this.sun.position.copy(this.sun.target.position).addScaledVector(new THREE.Vector3(d.x, Math.max(d.y, .03), d.z).normalize(), R * 2 + 18); this.sun.target.updateMatrixWorld();
    this.scene.environmentIntensity = 1;
    if (S.noDraw) { this.jumped = false; return; }
    if (this.refl) this.mirror(S.waterH); else this.ocean.u.uReflOn.value = 0;
    r.setRenderTarget(this.post.main); r.setClearColor(0, 1); r.clear(); r.render(this.scene, c); this.post.pF.u.uRainL.value = S.camWet ? w.rain : 0; this.post.finish(this.sky.exposure * (S.expBias || 1), this.sec, null, this.sky.wb); this.jumped = false;
  }
  mirror(y0) {
    const r = this.r, c = this.cam, v = this.rcam, p = new THREE.Vector3().setFromMatrixPosition(c.matrixWorld), f = new THREE.Vector3(0, 0, -1).applyQuaternion(c.quaternion), up = new THREE.Vector3(0, 1, 0).applyQuaternion(c.quaternion); y0 = clamp(y0, -2, 2) * smooth(60, 10, p.y) || 0; if (p.y - y0 < .1) { this.ocean.u.uReflOn.value = 0; return; }
    v.position.set(p.x, 2 * y0 - p.y, p.z); v.up.set(up.x, -up.y, up.z); v.lookAt(p.x + f.x, 2 * y0 - (p.y + f.y), p.z + f.z); v.projectionMatrix.copy(c.projectionMatrix); v.projectionMatrixInverse.copy(c.projectionMatrixInverse); v.updateMatrixWorld(true);
    const vis = [this.ocean.mesh, this.sky.dome, ...this.hidden].filter(o => o.visible); vis.forEach(o => o.visible = false); const sa = r.shadowMap.autoUpdate; r.shadowMap.autoUpdate = false; U.uMirror.value = 1; r.setRenderTarget(this.refl); r.setClearColor(0, 0); r.clear(); const fc = this.boatG.visible; r.render(this.scene, v); U.uMirror.value = 0; r.shadowMap.autoUpdate = sa; vis.forEach(o => o.visible = true); this.ocean.u.uReflOn.value = 1;
  }
}
