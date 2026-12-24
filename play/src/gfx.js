// Shared material patching so every built-in material obeys our atmosphere, plus HDR post-processing.
import * as THREE from 'three';
import { U, ATM, Pass, rt } from './sky.js';
const VDROP = `#include <project_vertex>
 vec4 owW=vec4(transformed,1.);
 #ifdef USE_INSTANCING
 owW=instanceMatrix*owW;
 #endif
 owW=modelMatrix*owW;vOW=owW.xyz;{vec2 c_=owW.xz-cameraPosition.xz;float dr_=dot(c_,c_)/12742000.;mvPosition.xyz+=(viewMatrix*vec4(0.,-dr_,0.,0.)).xyz;gl_Position=projectionMatrix*mvPosition;}`;
/** add aerial perspective, planet curvature and (optional) light passing through thin cloth */
export function patch(m, o = {}) {
  m.fog = false; const prev = m.onBeforeCompile; m.onBeforeCompile = (s, r) => {
    prev && prev.call(m, s, r); Object.assign(s.uniforms, U); if (o.uniforms) Object.assign(s.uniforms, o.uniforms);
    s.vertexShader = 'varying vec3 vOW;\n' + (o.vpars || '') + '\n' + s.vertexShader.replace('#include <project_vertex>', VDROP); if (o.vert) s.vertexShader = s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + o.vert);
    let f = s.fragmentShader; f = f.replace('#include <common>', '#include <common>\nvarying vec3 vOW;uniform float uMirror,uWet;' + ATM + (o.fpars || ''));
    if (o.color) f = f.replace('#include <color_fragment>', '#include <color_fragment>\n' + o.color); if (o.rough) f = f.replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + o.rough); if (o.normal) f = f.replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + o.normal);
    f = f.replace('#include <opaque_fragment>', `${o.thin ? `{vec3 sv=normalize((viewMatrix*vec4(uSun,0.)).xyz);float bk=max(dot(-normalize(vNormal)*(gl_FrontFacing?1.:-1.),sv),0.);outgoingLight+=diffuseColor.rgb*uSunCol*bk*${o.thin.toFixed(2)}*(.45+.55*owShadow());}` : ''}${o.end || ''}\n#include <opaque_fragment>`);
    f = f.replace('#include <fog_fragment>', 'if(uMirror>.5&&vOW.y<-.02)discard;gl_FragColor.rgb=applyAir(gl_FragColor.rgb,vOW,cameraPosition);');
    if (o.thin) f = f.replace('void main() {', `float owShadow(){return 1.;}\nvoid main() {`);
    s.fragmentShader = f;
  }; m.customProgramCacheKey = () => 'ow' + (o.key || JSON.stringify([o.color, o.rough, o.normal, o.thin, o.vert, o.end])); return m;
}
const mk = (C, p, o) => patch(new C(p), o);
export const std = (p, o) => mk(THREE.MeshStandardMaterial, p, o);
export const phys = (p, o) => mk(THREE.MeshPhysicalMaterial, p, o);

export class Post {
  constructor(r, q) {
    this.r = r; this.q = q; this.levels = []; this.pD = new Pass(`uniform sampler2D uX;uniform vec2 uT;uniform float uF;void main(){vec3 s=vec3(0);float w=0.;for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++){vec3 c=texture(uX,vUv+vec2(i,j)*uT*1.).rgb;c=max(c,0.);if(!(c.x<1e6&&c.y<1e6&&c.z<1e6))c=vec3(0);float k=(2.-abs(float(i)))*(2.-abs(float(j)));if(uF>.5)k/=1.+max(c.r,max(c.g,c.b))*.06;s+=c*k;w+=k;}o=vec4(s/w,1);}`, { uX: { value: null }, uT: { value: new THREE.Vector2() }, uF: { value: 0 } });
    this.pU = new Pass(`uniform sampler2D uX,uY;uniform vec2 uT;void main(){vec3 s=vec3(0);for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++){s+=texture(uY,vUv+vec2(i,j)*uT).rgb*(2.-abs(float(i)))*(2.-abs(float(j)));}o=vec4(mix(texture(uX,vUv).rgb,s/16.,.62),1);}`, { uX: { value: null }, uY: { value: null }, uT: { value: new THREE.Vector2() } });
    this.pF = new Pass(`uniform sampler2D uX,uB;uniform float uE,uT,uRainL,uNight,uVig,uBl;uniform vec2 uR;uniform vec3 uWB;
vec3 agx(vec3 v){const mat3 M=mat3(.842479062253094,.0423282422610123,.0423756549057051,.0784335999999992,.878468636469772,.0784336,.0792237451477643,.0791661274605434,.879142973793104);v=M*v;v=clamp(log2(max(v,1e-10)),-12.47393,4.026069);v=(v+12.47393)/16.5;vec3 x2=v*v,x4=x2*x2;v=15.5*x4*x2-40.14*x4*v+31.96*x4-6.868*x2*v+.4298*x2+.1191*v-.00232;return v;}
vec3 agxE(vec3 v){const mat3 I=mat3(1.19687900512017,-.0528968517574562,-.0529716355144438,-.0980208811401368,1.15190312990417,-.0980434501171241,-.0990297440797205,-.0989611768448433,1.15107367264116);v=I*v;return pow(max(v,0.),vec3(2.2));}
float hs(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}
void main(){vec2 uv=vUv;
if(uRainL>.03){vec2 g=vec2(uR.x/uR.y,1.)*9.;for(int k=0;k<2;k++){vec2 q=uv*g*(1.+float(k)*.9);vec2 i=floor(q);float h=fract(sin(dot(i,vec2(12.9,78.2)))*43758.5);float t=fract(uT*.12+h);vec2 c=vec2(.3+.4*fract(h*31.),.3+.4*fract(h*77.));vec2 d=fract(q)-c;d.y*=.8;float r=length(d),s=.05+.09*fract(h*9.);float m=smoothstep(s,s*.4,r)*step(1.-uRainL*.5,fract(h*53.))*(1.-t);uv+=d*m*.35;}}
vec3 c=texture(uX,uv).rgb;c=max(c,0.);if(!(c.x<1e7))c=vec3(0);vec3 b=texture(uB,uv).rgb;c=mix(c,b,uBl);c*=uE*uWB;float l=dot(c,vec3(.2126,.7152,.0722));c=mix(c,vec3(l)*vec3(.62,.82,1.25),uNight*.55*smoothstep(.35,.0,l));
c=agx(c);{vec3 p=pow(c,vec3(1.36));float L=dot(p,vec3(.2126,.7152,.0722));c=mix(vec3(L),p*vec3(1.012,1.0,.99),1.22);}c=agxE(c);
vec2 v=vUv-.5;c*=1.-uVig*dot(v,v)*.62;c=pow(clamp(c,0.,1.),vec3(1./2.2));c+=(hs(gl_FragCoord.xy)-.5)/255.;o=vec4(c,1.);}`, { uX: { value: null }, uB: { value: null }, uE: { value: 1 }, uWB: { value: new THREE.Vector3(1, 1, 1) }, uT: { value: 0 }, uRainL: { value: 0 }, uNight: { value: 0 }, uVig: { value: 1 }, uBl: { value: .045 }, uR: { value: new THREE.Vector2() } });
  }
  size(w, h) {
    this.main?.dispose(); this.main?.depthTexture?.dispose(); this.levels.forEach(l => l.forEach(t => t.dispose())); this.levels = [];
    const d = new THREE.DepthTexture(w, h, THREE.FloatType); this.main = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: this.q.msaa, depthTexture: d, stencilBuffer: false });
    let a = w, b = h; for (let i = 0; i < 6; i++) { a = Math.max(2, a >> 1); b = Math.max(2, b >> 1); this.levels.push([rt(a, b), rt(a, b)]); } this.pF.u.uR.value.set(w, h);
  }
  finish(e, t, out = null, wb) { if (wb) this.pF.u.uWB.value.fromArray(wb);
    let src = this.main.texture, w = this.main.width, h = this.main.height; this.levels.forEach((l, i) => { this.pD.u.uX.value = src; this.pD.u.uT.value.set(1 / w, 1 / h); this.pD.u.uF.value = i === 0 ? 1 : 0; this.pD.render(this.r, l[0]); src = l[0].texture; w = l[0].width; h = l[0].height; });
    let up = this.levels[5][0]; for (let i = 4; i >= 0; i--) { this.pU.u.uX.value = this.levels[i][0].texture; this.pU.u.uY.value = up.texture; this.pU.u.uT.value.set(1 / up.width, 1 / up.height); this.pU.render(this.r, this.levels[i][1]); up = this.levels[i][1]; }
    const u = this.pF.u; u.uX.value = this.main.texture; u.uB.value = up.texture; u.uE.value = e; u.uT.value = t; u.uNight.value = U.uNight.value; this.pF.render(this.r, out);
  }
}
