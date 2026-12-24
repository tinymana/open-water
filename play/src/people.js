// Passengers and crew: sculpted meshes on a small rig, dressed by palette, animated by blended poses.
import * as THREE from 'three';
import { std } from './gfx.js';
import { RNG, clamp, lerp } from './geo.js';
const lib = {}; let meta = null;
export async function loadPeople(base = './people/') {
  meta = await (await fetch(base + 'people.json')).json(); const buf = await (await fetch(base + 'people.bin')).arrayBuffer();
  for (const c of meta.chars) {
    const g = new THREE.BufferGeometry(), n = c.nv, o = c.off, p = new Int16Array(buf, o.p, n * 3), P = new Float32Array(n * 3); for (let i = 0; i < p.length; i++) P[i] = p[i] / 16000;
    g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(buf, o.n, n * 3), 3, true)); g.setAttribute('aM', new THREE.BufferAttribute(new Uint8Array(buf, o.m, n * 2), 2)); g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint8Array(buf, o.b, n * 4), 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(new Uint8Array(buf, o.w, n * 4), 4, true)); g.setIndex(new THREE.BufferAttribute(new Uint16Array(buf, o.i, c.nt * 3), 1)); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, .9, 0), 1.4); lib[c.id] = { g, c };
  }
}
const SKIN = ['#e9b996', '#dca57e', '#c68a63', '#a66d49', '#7c4c31', '#5a3524', '#f0c8a8'], HAIR = ['#2a1a10', '#4a2f1b', '#7a5230', '#b98d55', '#15100d', '#8f8a84', '#6b2f1a'], TOP = ['#f2efe6', '#dfe7ec', '#26405f', '#b9473a', '#e3c98d', '#7fa3a0', '#e9b8a5', '#3f5a48', '#f6f6f4', '#c9d6df'], LOW = ['#c9b58f', '#26364b', '#5b6b78', '#e6dfd0', '#3a3f45', '#8a7a5e', '#9fb3c2'], SHOE = ['#e8e4da', '#5a4030', '#22262b', '#c9a071'], HAT = ['#d9c7a0', '#f0ebe0', '#23344c', '#b7a17a'];
const E = (x = 0, y = 0, z = 0) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, 'YXZ'));
const D = { aL: [0, 0, .32], aR: [0, 0, -.32], fL: [-.18, 0, 0], fR: [-.18, 0, 0] }, S = Math.sin;
// pose: joint -> euler, plus root height
const POSES = {
  stand: (t, k) => ({ y: 0, spine: [.02 + S(t * 1.6 + k) * .012, S(t * .3 + k) * .06, 0], chest: [S(t * 1.6 + k) * .015, 0, 0], head: [.04 + S(t * .37 + k * 2) * .05, S(t * .23 + k) * .5, 0], armL: [-.06, 0, .33], armR: [-.06, 0, -.33], foreL: [-.25, 0, 0], foreR: [-.25, 0, 0], legL: [0, 0, -.02], legR: [0, 0, .02] }),
  hands: (t, k) => ({ ...POSES.stand(t, k), armL: [.08, .2, .10], armR: [.08, -.2, -.10], foreL: [-1.15, 0, -.7], foreR: [-1.15, 0, .7] }),
  sit: (t, k) => ({ y: -.84, hips: [-.10, 0, 0], spine: [.10 + S(t * 1.4 + k) * .012, S(t * .21 + k) * .08, 0], head: [.02 + S(t * .3 + k) * .05, S(t * .19 + k * 1.7) * .7, 0], legL: [-1.42, .06, -.06], legR: [-1.42, -.06, .06], shinL: [1.36 + S(k) * .15, 0, 0], shinR: [1.36 - S(k) * .15, 0, 0], armL: [-.50, 0, .30], armR: [-.50, 0, -.30], foreL: [-.62, 0, -.18], foreR: [-.62, 0, .18] }),
  lounge: (t, k) => ({ y: -.84, hips: [-.34, 0, 0], spine: [-.02 + S(t * 1.2 + k) * .012, 0, 0], head: [.24, S(t * .17 + k) * .55, 0], legL: [-1.05, .1, -.05], legR: [-1.25, -.12, .10], shinL: [.72, 0, 0], shinR: [1.05, 0, 0], armL: [.25, .1, -.55], armR: [-.45, 0, -.25], foreL: [-.35, 0, -.4], foreR: [-.85, 0, .4] }),
  helm: (t, k, o) => ({ y: 0, spine: [.06, S(t * .2) * .05, 0], head: [.03, S(t * .16) * .35 + (o.turn || 0) * .3, 0], armL: [-.92 + (o.turn || 0) * .25, .1, .10], armR: [-.92 - (o.turn || 0) * .25, -.1, -.10], foreL: [-.52, 0, -.05], foreR: [-.52, 0, .05], legL: [-.08, .15, -.07], legR: [.05, -.15, .07], shinL: [.10, 0, 0] }),
  tiller: (t, k, o) => ({ ...POSES.sit(t, k), armR: [-.55, -.5, -.1], foreR: [-.55, 0, .1], head: [.02, .35 + S(t * .2) * .3, 0] }),
  wave: (t, k) => ({ ...POSES.stand(t, k), armR: [.0, 0, 2.25 + S(t * 6) * .10], foreR: [0, 0, .35 + S(t * 6 + .6) * .38], head: [0, 0, .04] }),
  photo: (t, k) => ({ ...POSES.stand(t, k), spine: [-.04, S(t * .25 + k) * .35, 0], head: [.05, 0, 0], armL: [-1.32, .2, .12], armR: [-1.32, -.2, -.12], foreL: [-1.05, 0, -.42], foreR: [-1.05, 0, .42] }),
  sick: (t, k) => ({ y: -.80, hips: [.12, 0, 0], spine: [.62 + S(t * .9 + k) * .05, 0, 0], chest: [.25, 0, 0], head: [.48 + S(t * .7) * .06, 0, S(t * .5) * .08], legL: [-1.40, .15, -.1], legR: [-1.40, -.15, .1], shinL: [1.35, 0, 0], shinR: [1.35, 0, 0], armL: [-.72, .2, .1], armR: [-.72, -.2, -.1], foreL: [-1.4, 0, -.3], foreR: [-1.4, 0, .3] }),
  point: (t, k) => ({ ...POSES.stand(t, k), armR: [-1.35, -.25, -.05], foreR: [-.08, 0, 0], head: [0, -.2, 0], spine: [0, -.12, 0] }),
  walk: (t, k) => { const a = t * 6.4, s = S(a), c = Math.cos(a); return { y: -.018 + Math.abs(c) * .03, spine: [.05, s * .07, 0], head: [.02, -s * .05, 0], legL: [-.10 - s * .46, 0, 0], legR: [-.10 + s * .46, 0, 0], shinL: [.14 + Math.max(0, c) * .75, 0, 0], shinR: [.14 + Math.max(0, -c) * .75, 0, 0], armL: [s * .42, 0, .32], armR: [-s * .42, 0, -.32], foreL: [-.35, 0, 0], foreR: [-.35, 0, 0] }; },
  float: (t, k) => ({ y: 0, hips: [-1.35, 0, 0], head: [-.1, S(t * .3) * .4, 0], armL: [0, 0, -.9 + S(t * 1.8) * .15], armR: [0, 0, .9 - S(t * 1.8) * .15], legL: [S(t * 3) * .14, 0, -.08], legR: [-S(t * 3) * .14, 0, .08] }),
};
export class Person {
  constructor(seed = 1, id = null, o = {}) {
    const r = new RNG(seed * 7919 + 11), ids = ['man', 'man2', 'woman', 'woman2', 'woman3']; this.id = id || r.pick(ids); const L = lib[this.id], c = L.c; this.k = r.range(0, 6.28); this.seed = seed;
    const hair = o.old ? '#b5b1aa' : r.pick(HAIR), cols = [o.skin || r.pick(SKIN), o.top || r.pick(TOP), o.low || r.pick(LOW), r.pick(SHOE), hair, o.hat || r.pick(HAT), '#0c0f12', o.gear || '#16202c', '#b56a5c']; const pal = cols.map(x => new THREE.Color(x)); pal[8] = pal[0].clone().multiply(new THREE.Color(.92, .62, .60)); const stripe = r.chance(.3) ? 1 : 0;
    this.mat = std({ roughness: .8 }, { key: 'person', uniforms: { uPal: { value: pal }, uStripe: { value: stripe } }, vpars: 'attribute vec2 aM;varying vec2 vM;flat varying float vMi;varying vec3 vBP;', vert: 'vM=aM;vMi=aM.x;vBP=position;', fpars: 'varying vec2 vM;flat varying float vMi;varying vec3 vBP;uniform vec3 uPal[9];uniform float uStripe;float owR=.8;', color: `{int m=int(vMi+.5);vec3 c=uPal[clamp(m,0,8)];float ao=vM.y/255.;if(m==1){c*=mix(1.,.55+.45*step(.0,sin(vBP.y*150.)),uStripe*.55);c*=.92+.16*texture(uNoise,vBP.xy*3.+vBP.z).r;}else if(m==0){c*=.93+.14*texture(uNoise,vBP.xy*2.3+vBP.z*1.7).r;c=mix(c,c*vec3(1.08,.86,.82),smoothstep(1.60,1.62,vBP.y)*smoothstep(1.645,1.625,vBP.y)*.5);owR=.55;}else if(m==4){c*=.75+.5*texture(uNoise,vec2(atan(vBP.x,vBP.z)*2.,vBP.y*.6)).a;owR=.5;}else if(m==6)owR=.12;else if(m==2)c*=.88+.22*texture(uNoise,vBP.xy*5.).a;diffuseColor.rgb=c*mix(.42,1.,ao);}`, rough: 'roughnessFactor=owR;' });
    const bones = meta.bones.map(() => new THREE.Bone()); c.joints.forEach((j, i) => { const p = meta.parent[i]; bones[i].position.set(...(p < 0 ? j : j.map((v, k) => v - c.joints[p][k]))); if (p >= 0) bones[p].add(bones[i]); }); this.b = {}; meta.bones.forEach((n, i) => this.b[n] = bones[i]); this.hipY = c.joints[0][1];
    this.mesh = new THREE.SkinnedMesh(L.g, this.mat); this.mesh.add(bones[0]); this.mesh.updateMatrixWorld(true); this.mesh.bind(new THREE.Skeleton(bones)); this.mesh.castShadow = this.mesh.receiveShadow = true; this.mesh.frustumCulled = false; this.g = new THREE.Group(); this.g.add(this.mesh); this.scale = (o.child ? .70 : 1) * (this.id.startsWith('w') ? .955 : 1.0) * r.range(.97, 1.04); this.g.scale.setScalar(this.scale); this.pose = 'stand'; this.t = r.range(0, 50); this.y = 0; this.blend = 0; this.o = {};
  }
  set(p) { if (p !== this.pose) { this.pose = p; this.blend = 0; } }
  update(dt) { this.t += dt; this.blend = Math.min(1, this.blend + dt * 1.6); const P = POSES[this.pose](this.t, this.k, this.o), k = this.blend < 1 ? 1 - Math.exp(-dt * 5) : 1 - Math.exp(-dt * 16), q = this._q || (this._q = new THREE.Quaternion()), e = this._e || (this._e = new THREE.Euler(0, 0, 0, 'YXZ')); for (const n in this.b) { const a = P[n]; e.set(a ? a[0] : 0, a ? a[1] : 0, a ? a[2] : 0, 'YXZ'); q.setFromEuler(e); this.b[n].quaternion.slerp(q, k); } this.y += ((P.y || 0) - this.y) * k; this.b.hips.position.y = this.hipY + this.y; }
  dispose() { this.g.removeFromParent(); this.mat.dispose(); this.mesh.skeleton.dispose(); }
}
