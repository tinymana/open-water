// The sea. Long waves are explicit (shared with physics); chop comes from two GPU FFT cascades.
// Shading: rough-surface Fresnel, Cox-Munk sun glitter, volume scattering, shallow-water optics,
// whitecaps from surface folding, a simulated wake, and planar reflections of the boat and shore.
import * as THREE from 'three';
import { U, ATM, Pass, rt } from './sky.js';
import { waves, NW } from './waves.js';
import { RAD, KN, clamp, lerp, wrap180, RNG, toLat, toLon, origin } from './geo.js';
const N = 256, G = 9.81;
const CASC = [{ L: 137, lo: 2.7, hi: 15 }, { L: 19.7, lo: .12, hi: 2.7 }];

const TIME_F = /* glsl */`uniform sampler2D uA,uB;uniform float uMix,uL,uT;layout(location=0) out vec4 o0;layout(location=1) out vec4 o1;
void main(){ivec2 p=ivec2(gl_FragCoord.xy);vec2 n=vec2(p);n-=step(128.,n)*256.;vec2 k=n*6.2831853/uL;float kl=length(k);vec4 h=mix(texelFetch(uA,p,0),texelFetch(uB,p,0),uMix);float w=sqrt(9.81*kl*(1.+kl*kl*7.4e-5));float a=w*uT,c=cos(a),s=sin(a);
vec2 H=vec2(h.x*c-h.y*s,h.x*s+h.y*c)+vec2(h.z*c+h.w*s,-h.z*s+h.w*c);if(kl<1e-4){o0=vec4(0);o1=vec4(0);return;}vec2 u=k/kl;
// D = -i k/|k| h ; slope = i k h ; d(Dx)/dx = k.x*u.x*h
vec2 iH=vec2(-H.y,H.x);vec2 Dx=-iH*u.x,Dz=-iH*u.y,Sx=iH*k.x,Sz=iH*k.y,Jx=H*k.x*u.x,Jz=H*k.y*u.y;
o0=vec4(Dx+vec2(-Dz.y,Dz.x),H);o1=vec4(Sx+vec2(-Sz.y,Sz.x),Jx+vec2(-Jz.y,Jz.x));}`;
const FFT_F = /* glsl */`uniform sampler2D uA,uB;uniform float uS;uniform bool uH;layout(location=0) out vec4 o0;layout(location=1) out vec4 o1;
vec4 cm(vec2 t,vec4 b){return vec4(t.x*b.x-t.y*b.y,t.x*b.y+t.y*b.x,t.x*b.z-t.y*b.w,t.x*b.w+t.y*b.z);}
void main(){ivec2 p=ivec2(gl_FragCoord.xy);float i=float(uH?p.x:p.y);float e=floor(i/uS)*(uS*.5)+mod(i,uS*.5);ivec2 a=uH?ivec2(int(e),p.y):ivec2(p.x,int(e)),b=a+(uH?ivec2(128,0):ivec2(0,128));float g=6.2831853*(i/uS);vec2 t=vec2(cos(g),sin(g));
o0=texelFetch(uA,a,0)+cm(t,texelFetch(uA,b,0));o1=texelFetch(uB,a,0)+cm(t,texelFetch(uB,b,0));}`;
const FOAM_F = /* glsl */`uniform sampler2D uP,uJ;uniform float uDt,uBias,uGain;void main(){vec2 j=texture(uJ,vUv).zw;float J=(1.-1.15*j.x)*(1.-1.15*j.y);float f=clamp((uBias-J)*uGain,0.,1.);float p=texture(uP,vUv).r;float q=.25*(texture(uP,vUv+vec2(.004,0)).r+texture(uP,vUv-vec2(.004,0)).r+texture(uP,vUv+vec2(0,.004)).r+texture(uP,vUv-vec2(0,.004)).r);p=mix(p,q,min(.5,uDt*1.6))*exp(-uDt*.42);o=vec4(max(p,f),0,0,1);}`;
// local wave equation for bow wave, wake and ripples. rgba = height, velocity, foam, spare
const WAKE_F = /* glsl */`uniform sampler2D uP;uniform vec2 uShift;uniform vec4 uBoat,uBoat2,uDim;uniform float uDt,uC,uSpd,uSize,uTurb,uCat,uIdle;
float seg(vec2 p,vec2 a,vec2 b,out float t){vec2 d=b-a;t=clamp(dot(p-a,d)/max(dot(d,d),1e-5),0.,1.);return length(p-a-d*t);}
void main(){vec2 uv=vUv+uShift;vec2 e=vec2(1./512.,0);vec4 c=texture(uP,uv);if(any(lessThan(uv,vec2(.002)))||any(greaterThan(uv,vec2(.998))))c=vec4(0);float dx=uSize/512.;
float l=texture(uP,uv-e.xy).r+texture(uP,uv+e.xy).r+texture(uP,uv-e.yx).r+texture(uP,uv+e.yx).r-4.*c.r;c.g+=uC*uC/(dx*dx)*l*uDt;c.g*=exp(-uDt*.32);c.r+=c.g*uDt;c.r*=exp(-uDt*.18);
vec4 nb=.25*(texture(uP,uv-e.xy*1.6)+texture(uP,uv+e.xy*1.6)+texture(uP,uv-e.yx*1.6)+texture(uP,uv+e.yx*1.6));c.b=mix(c.b,nb.b,min(.6,uDt*1.4))*exp(-uDt*.115);c.a=mix(c.a,nb.a,min(.6,uDt*.8))*exp(-uDt*.045);
vec2 w=(vUv-.5)*uSize;vec2 f=uBoat.zw,s=vec2(-f.y,f.x);vec2 r=w-uBoat.xy;float x=dot(r,f)/uDim.x,y=dot(r,s);// boat space: x -.5 stern .. .5 bow
for(int k=0;k<2;k++){float yy=uCat>.5?(k==0?y-uDim.z:y+uDim.z):y;if(uCat<.5&&k==1)break;float hb=uDim.y*(x>-.1?sqrt(max(0.,1.-pow((x+.1)/.6,2.))):mix(.78,1.,(x+.5)/.4));if(abs(x)<.5){float in_=smoothstep(hb,hb-.35,abs(yy));float sp=uSpd;
c.r=mix(c.r,mix(-.05,.17,smoothstep(.12,.46,x))*sp*sp*.055*(1.-.0),in_*min(1.,uDt*9.));float ed=smoothstep(.55,.0,abs(abs(yy)-hb-.12));float bow=smoothstep(.18,.44,x)*smoothstep(.52,.47,x);float n=texture(uP,vUv*7.).g*0.;c.b=max(c.b,ed*bow*clamp(sp*sp*.055-.05,0.,1.));c.b=max(c.b,ed*(1.-bow)*clamp(sp*.11-.08,0.,.55));}}
// stern: turbulent trail laid along the path since last frame
float t;float d;if(uCat>.5){vec2 q=s*uDim.z;d=min(seg(w,uBoat2.xy+q,uBoat2.zw+q,t),seg(w,uBoat2.xy-q,uBoat2.zw-q,t));}else d=seg(w,uBoat2.xy,uBoat2.zw,t);float tr=smoothstep(uDim.y*.95,uDim.y*.2,d)*(.55+.45*smoothstep(-.7,-.5,-abs(t-.5)));c.b=max(c.b,tr*clamp(uSpd*.23-.12+uTurb*.8,0.,1.));c.a=max(c.a,tr*clamp(uSpd*.25+uTurb,0.,1.));
o=clamp(c,vec4(-1.5,-6.,0.,0.),vec4(1.5,6.,1.,1.));}`;

const WAVE_GLSL = /* glsl */`uniform vec4 uWA[${NW}],uWB[${NW}];uniform float uAtt;`;
const VERT = ATM + WAVE_GLSL + /* glsl */`
uniform sampler2D uD0,uDepA,uDepB;uniform vec4 uDepAR,uDepBR;uniform vec2 uCam;uniform float uL0,uSeg,uChop0;
out vec3 vW;out vec2 vS;out float vFold,vH,vDist,vDepth,vL0;
float depthAt(vec2 p){vec2 a=(p-uDepAR.xy)/uDepAR.z,b=(p-uDepBR.xy)/uDepBR.z;float d=60.;if(all(greaterThan(b,vec2(.002)))&&all(lessThan(b,vec2(.998))))d=textureLod(uDepB,b,0.).r;if(all(greaterThan(a,vec2(.004)))&&all(lessThan(a,vec2(.996)))){vec2 e=min(a,1.-a);d=mix(d,textureLod(uDepA,a,0.).r,smoothstep(.0,.06,min(e.x,e.y)));}return d;}
void main(){vec2 p=position.xz+uCam;float r=length(position.xz);float sp=r*uSeg+.04;float dep=depthAt(p);float sh=clamp(dep*.32+.04,0.,1.);vec3 D=vec3(0);vec2 S=vec2(0);float J=1.;
for(int i=0;i<${NW};i++){vec4 A=uWA[i],B=uWB[i];float f=1.-smoothstep(.16,.42,sp/B.z);if(f<=0.)continue;float o=dot(A.xy,p)-B.x,c=cos(o),s=sin(o);float a=A.w*f*mix(1.,sh,clamp(B.z/60.,.35,1.));D.y+=a*c;vec2 q=B.y*a*A.xy/A.z;D.xz-=q*s;S-=a*A.xy*s;J-=B.y*a*A.z*c;}
float k0=1.-smoothstep(.5,3.2,sp);if(k0>0.){vec4 d=textureLod(uD0,p/uL0,clamp(log2(sp/.53),0.,6.));D+=vec3(d.x*uChop0,d.z,d.y*uChop0)*k0*mix(.25,1.,sh);}
vec3 w=vec3(p.x,0,p.y)+D;vW=w;vS=S;vFold=J;vH=D.y;vDist=r;vDepth=dep;vL0=k0;vec2 c2=w.xz-uCam;w.y-=dot(c2,c2)/12742000.;gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}`;
const FRAG = ATM + /* glsl */`
in vec3 vW;in vec2 vS;in float vFold,vH,vDist,vDepth,vL0;out vec4 o;
uniform sampler2D uS0,uS1,uF0,uWake,uRefl,uDepA,uDepB;uniform vec4 uDepAR,uDepBR,uWakeR,uHull,uHullD;uniform vec2 uRes,uCam,uWd;uniform sampler2D uHullT;uniform float uL0,uL1,uMss,uWind,uReflOn,uTrop,uRain,uWaveH,uFoamAmt,uHullY,uChop0;uniform mat4 uHullI;
float n2(vec2 p){return texture(uNoise,p).r;}
float dmap(vec2 p){vec2 a=(p-uDepAR.xy)/uDepAR.z,b=(p-uDepBR.xy)/uDepBR.z;float d=60.;if(all(greaterThan(b,vec2(.002)))&&all(lessThan(b,vec2(.998))))d=texture(uDepB,b).r;if(all(greaterThan(a,vec2(.004)))&&all(lessThan(a,vec2(.996)))){vec2 e=min(a,1.-a);d=mix(d,texture(uDepA,a).r,smoothstep(.0,.06,min(e.x,e.y)));}return d;}
void main(){vec3 cp=cameraPosition;vec3 V=cp-vW;float dist=length(V);V/=dist;vec2 p=vW.xz;
// open the water inside the hull so nothing floods the cockpit
{vec3 h=(uHullI*vec4(vW,1.)).xyz;float x=h.x/uHullD.x+.5;float yy=(h.y+.9)/2.6;if(x>0.&&x<1.&&yy>0.&&yy<1.){float hb=texture(uHullT,vec2(x,yy)).r-.045;float y=uHullD.z>.1?abs(abs(h.z)-uHullD.z):abs(h.z);if(y<hb)discard;}}
float dep=dmap(p);float sh=clamp(dep*.32+.12,0.,1.);
vec4 a0=texture(uS0,p/uL0),a1=texture(uS1,p/uL1);mat2 R=mat2(.829,.559,-.559,.829);vec4 a2=texture(uS1,R*p/(uL1*.31));vec4 b0=texture(uS0,R*p/(uL0*2.7)+.31);
float far=smoothstep(150.,900.,dist);vec2 s=vS+a0.xy*mix(1.,.62,far)*mix(.3,1.,sh)+a1.xy*mix(.4,1.,sh)+transpose(R)*a2.xy*.8*smoothstep(60.,6.,dist)+transpose(R)*b0.xy*.62*far*mix(.3,1.,sh);
// calmer and rougher lanes, as gusts darken the water
float lane=texture(uNoise,p*.00041+uTime*.0009).r*.65+texture(uNoise,p*.0017-uTime*.002).g*.35;float gust=smoothstep(.3,.72,lane);s*=mix(.62,1.18,gust);
// wake
vec4 wk=vec4(0);{vec2 q=(p-uWakeR.xy)/uWakeR.z;if(all(greaterThan(q,vec2(.01)))&&all(lessThan(q,vec2(.99)))){vec2 e=min(q,1.-q);float f=smoothstep(0.,.08,min(e.x,e.y));wk=texture(uWake,q)*f;float t=1./512.;float dx=uWakeR.z*t*2.;vec2 g=vec2(texture(uWake,q+vec2(t,0)).r-texture(uWake,q-vec2(t,0)).r,texture(uWake,q+vec2(0,t)).r-texture(uWake,q-vec2(0,t)).r)/dx;s=s*(1.-.45*clamp(wk.a,0.,1.))+g*f*1.25;}}
if(uRain>.02){vec2 q=p*3.2;for(int k=0;k<2;k++){vec2 i=floor(q),f=fract(q)-.5;float h=fract(sin(dot(i,vec2(127.1,311.7)))*43758.5);float t=fract(uTime*1.7+h);vec2 c=(vec2(fract(h*17.),fract(h*91.))-.5)*.5;float r=length(f-c);s+=normalize(f-c+1e-4)*sin((r-t*.5)*55.)*exp(-abs(r-t*.5)*26.)*(1.-t)*uRain*.5*smoothstep(40.,5.,dist);q=q*1.7+3.3;}}
// wave faces tilted away at grazing angles are hidden behind nearer ones, so lean slopes toward the visible set
vec2 vh=normalize(V.xz+1e-5);float sv=dot(s,vh);float gz=1.-smoothstep(.02,.42,V.y);s-=vh*sv*(sv>0.?gz*.78:gz*.25);
vec3 N=normalize(vec3(-s.x,1.,-s.y));{float nv=dot(N,V);float lim=.10;if(nv<lim)N=normalize(N+V*(lim*exp((nv-lim)/lim)-nv));}
float grz=max(V.y,.02);float px=dist*.0011/grz;float lost=1.-exp(-px*px*.55-px*.22);float sig=mix(uMss*.085+.0007,uMss*mix(.7,1.25,gust),clamp(lost,0.,1.));float sg=sqrt(sig);
vec3 Ns=normalize(vec3(-s.x*.72,1.,-s.y*.72));{float nv=dot(Ns,V);if(nv<.10)Ns=normalize(Ns+V*(.10*exp((nv-.10)/.10)-nv));}float cv=max(dot(N,V)*.4+dot(Ns,V)*.6,.012);float sF=sqrt(uMss*mix(.38,1.,clamp(lost,0.,1.)));float F=.02+.98*pow(1.-cv,5.*exp(-2.69*sF))/(1.+22.7*pow(sF,1.5));F=clamp(F,0.,1.);
vec3 Rf=reflect(-V,normalize(N*.35+Ns*.65));Rf.y=abs(Rf.y)+sg*.42*(1.-abs(Rf.y));Rf=normalize(Rf);vec3 refl=skyRefl(Rf,clamp(log2(5.+sg*56.),0.,5.));
if(uReflOn>.5){vec2 uv=gl_FragCoord.xy/uRes;uv.x=1.-uv.x;vec2 off=vec2(dot(s,normalize(vec2(V.z,-V.x))),-length(s)*.55)*vec2(.13,.16)*mix(1.,.45,far);vec4 pr=vec4(0);pr+=texture(uRefl,uv+off);pr+=texture(uRefl,uv+off*1.6+vec2(0,-.012*sg*10.));pr+=texture(uRefl,uv+off*.5+vec2(0,.004));pr/=3.;float k=smoothstep(1.4,.25,uWaveH*.45)*.95+.05;refl=mix(refl,pr.rgb/max(pr.a,.001),pr.a*k);}
float cs=cloudShadow(p);vec3 sun=uSunCol*cs;
// sun and moon glitter
vec3 spec=vec3(0);{vec3 H=normalize(V+uSun);float ch=max(dot(N,H),.001),c2=ch*ch;float t2=(1.-c2)/c2;float D=exp(-t2/sig)/(PI_*sig*c2*c2);float Fh=.02+.98*pow(1.-max(dot(H,V),0.),5.);spec+=sun*min(Fh*D/(4.*max(cv,.06)),130.)*smoothstep(-.01,.03,uSun.y);H=normalize(V+uMoon);ch=max(dot(N,H),.001);c2=ch*ch;t2=(1.-c2)/c2;D=exp(-t2/sig)/(PI_*sig*c2*c2);spec+=uMoonCol*min(D*.02/(4.*max(cv,.06)),90.)*smoothstep(-.01,.05,uMoon.y);}
// water body
vec3 Ed=sun*max(uSun.y,0.)*.95+uAmb*.92+uMoonCol*max(uMoon.y,0.);vec3 Kd=mix(vec3(.50,.150,.150),vec3(.36,.052,.030),uTrop);vec3 deep=mix(vec3(.0030,.0125,.0205),vec3(.0022,.0155,.0330),uTrop);
float wh=vH;float thin=clamp(wh*.55/(uWaveH*.5+.35)+.35,0.,1.);vec3 Ls=normalize(vec3(uSun.x,uSun.y*.5,uSun.z));float back=pow(max(dot(-V,normalize(Ls+N*.35)),0.),4.);vec3 sss=mix(vec3(.010,.085,.070),vec3(.006,.095,.105),uTrop)*(sun*back*thin*(.35+1.2*length(s))*1.5+uAmb*.05*thin*thin);
vec3 body=deep*Ed+sss;
if(dep<34.){vec3 T=refract(-V,N,.75);float d=max(dep+wh*.6,.0);float path=d*(1./max(uSun.y,.35)*.75+1./max(-T.y,.45));vec2 bp=p+T.xz/max(-T.y,.45)*d;float sand=n2(bp*.013)*.6+n2(bp*.061+.4)*.4;float reef=smoothstep(.52,.60,n2(bp*.0067+.17)*.65+n2(bp*.041)*.35)*smoothstep(1.2,3.5,d);float rk=smoothstep(.45,.6,n2(bp*.22));
vec3 bA=mix(vec3(.34,.31,.23),vec3(.66,.62,.50),uTrop)*(.75+.5*sand);bA*=1.-.18*smoothstep(.45,.55,texture(uNoise,vec2(bp.x*.55+bp.y*.2,bp.y*.09)).a);bA=mix(bA,mix(vec3(.10,.105,.07),vec3(.17,.14,.09),rk),reef*.88);
float ca=0.;if(d<9.){vec2 q=bp*.21;float t=uTime*.035;float c1=texture(uNoise,q+t).b,c3=texture(uNoise,q*1.31-t*1.2+.5).b;ca=pow(min(c1,c3),3.)*2.6*exp(-d*.22)*cs*smoothstep(.1,.4,uSun.y);}
vec3 tr=exp(-Kd*path);vec3 bot=bA*.3183*(Ed+uSunCol*ca*max(uSun.y,0.)*1.4);body=bot*tr+body*(1.-tr*.92);}
// foam
float fo=0.;vec2 pw=vec2(dot(p,uWd),dot(p,vec2(-uWd.y,uWd.x)));vec2 ps=pw*vec2(.62,1.25);float fn=texture(uNoise,ps*.23+vec2(uTime*.004,0)).a*.40+texture(uNoise,ps*.61+.2).a*.30+texture(uNoise,p*1.31).b*.18+texture(uNoise,p*.47).b*.12;float fbig=texture(uNoise,p*.0137).r;
float f0=texture(uF0,p/uL0).r*mix(1.,.0,smoothstep(500.,1500.,dist));float crest=smoothstep(.62,.18,vFold)*vL0;float cap=f0*smoothstep(.38,.70,fbig+vH*.22/(uWaveH*.3+.3))+crest*.5;cap*=uFoamAmt;
float farcap=smoothstep(500.,1300.,dist)*uFoamAmt*smoothstep(.735-.05*uFoamAmt,.80,texture(uNoise,p*.0062*vec2(1.,1.)+uTime*.003).g*.5+texture(uNoise,p*.021-uTime*.004).r*.5)*.5;
fo=smoothstep(1.02-clamp(cap,0.,1.)*.95,1.5-clamp(cap,0.,1.)*.85,fn+.38)*clamp(cap*1.8,0.,1.)*(.6+.5*texture(uNoise,p*2.1).a)+farcap;
float wf=clamp(wk.b,0.,1.);float wfn=texture(uNoise,p*.41+vec2(0,uTime*.006)).b*.22+texture(uNoise,p*1.27).b*.24+texture(uNoise,p*.53+vec2(uTime*.01,.3)).a*.34+texture(uNoise,p*.17+.7).a*.22;float wf2=wf*wf*.62+wf*.42;float wd=texture(uNoise,p*2.3).a*.5+texture(uNoise,p*3.9).b*.5;fo=max(fo,smoothstep(.98-wf2,1.5-wf2*.9,wfn+.42)*clamp(wf*2.6,0.,1.)*(.55+.6*wd));body+=vec3(.012,.05,.052)*Ed*clamp(wk.a*.5+wf*.9,0.,1.)*.75;
if(dep<3.2){float t=uTime*.32;float ph=dep*2.1+t+n2(p*.012)*5.;float sw=pow(.5+.5*sin(ph*2.),5.)*smoothstep(3.,.9,dep);float edge=smoothstep(.75+.35*sin(t*2.+n2(p*.008)*9.),.05,dep-vH*.35);float sf=clamp(edge*.95+sw*.62*clamp(uWaveH*.9+.15,0.,1.),0.,1.);fo=max(fo,smoothstep(1.-sf,1.4-sf*.8,fn+.36)*clamp(sf*1.7,0.,1.));}
fo=clamp(fo,0.,1.);vec3 fcol=vec3(.86,.9,.92)*.3183*(sun*(max(dot(normalize(N+vec3(0,.6,0)),uSun),0.)*.85+.1*step(0.,uSun.y))+uAmb*.95+uMoonCol*max(uMoon.y,0.));
vec3 col=body*(1.-F)+refl*F+spec;col=mix(col,fcol,fo*.94);
vec3 vw=vec3(vW.x,max(vW.y,0.),vW.z);col=applyAir(col,vw,cp);o=vec4(col,1.);}`;

export class Ocean {
  constructor(renderer, q) {
    this.r = renderer; this.q = q; const R = q.rings, A = q.segs, pos = [], idx = []; const k = 1 + 6.2832 / A * 1.05; let r = .6;
    pos.push(0, 0, 0); const radii = []; while (r < 90000) { radii.push(r); r *= r > 4000 ? Math.pow(k, 3) : r > 1200 ? Math.pow(k, 1.7) : k; }
    for (const r of radii) for (let i = 0; i < A; i++) { const a = i / A * 2 * Math.PI; pos.push(Math.cos(a) * r, 0, Math.sin(a) * r); }
    for (let i = 0; i < A; i++) idx.push(0, 1 + (i + 1) % A, 1 + i);
    for (let j = 0; j < radii.length - 1; j++) for (let i = 0; i < A; i++) { const a = 1 + j * A + i, b = 1 + j * A + (i + 1) % A, c = a + A, d = b + A; idx.push(a, b, c, b, d, c); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(new THREE.Uint32BufferAttribute(idx, 1)); this.tris = idx.length / 3;
    const F32 = { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, count: 2 };
    this.ping = [rt(N, N, F32), rt(N, N, F32)];
    const an = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    this.casc = CASC.map(c => { const o = rt(N, N, { count: 2, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, anisotropy: an }); for (const t of o.textures) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = an; } return { ...c, out: o, h: [this.dtex(), this.dtex()], cur: 0, mix: 1, slope: 0 }; });
    this.pTime = new Pass(TIME_F, { uA: { value: null }, uB: { value: null }, uMix: { value: 1 }, uL: { value: 1 }, uT: { value: 0 } }, { mrt: 1 });
    this.pFFT = new Pass(FFT_F, { uA: { value: null }, uB: { value: null }, uS: { value: 2 }, uH: { value: true } }, { mrt: 1 });
    const fo = { type: THREE.HalfFloatType, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, anisotropy: an }; this.foam = [rt(N, N, fo), rt(N, N, fo)];
    this.pFoam = new Pass(FOAM_F, { uP: { value: null }, uJ: { value: null }, uDt: { value: 0 }, uBias: { value: .6 }, uGain: { value: 3 } });
    this.wk = [rt(512, 512), rt(512, 512)]; this.wkSize = 150; this.wkC = new THREE.Vector2();
    this.pWake = new Pass(WAKE_F, { uP: { value: null }, uShift: { value: new THREE.Vector2() }, uBoat: { value: new THREE.Vector4() }, uBoat2: { value: new THREE.Vector4() }, uDim: { value: new THREE.Vector4(10, 1.5, 0, 1) }, uDt: { value: 0 }, uC: { value: 1 }, uSpd: { value: 0 }, uSize: { value: this.wkSize }, uTurb: { value: 0 }, uCat: { value: 0 }, uIdle: { value: 0 } });
    this.depA = this.depTex(256, 6000); this.depB = this.depTex(256, 40000);
    this.u = {
      ...U, uWA: { value: waves.dataA }, uWB: { value: waves.dataB }, uAtt: { value: 1 }, uD0: { value: this.casc[0].out.textures[0] }, uS0: { value: this.casc[0].out.textures[1] }, uS1: { value: this.casc[1].out.textures[1] }, uF0: { value: null }, uWake: { value: null }, uWakeR: { value: new THREE.Vector4() },
      uDepA: { value: this.depA.tex }, uDepB: { value: this.depB.tex }, uDepAR: { value: this.depA.r }, uDepBR: { value: this.depB.r }, uCam: { value: new THREE.Vector2() }, uL0: { value: CASC[0].L }, uL1: { value: CASC[1].L }, uSeg: { value: 6.2832 / A }, uChop0: { value: -1.15 },
      uRefl: { value: null }, uReflOn: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) }, uMss: { value: .02 }, uWind: { value: 5 }, uTrop: { value: 0 }, uRain: { value: 0 }, uWaveH: { value: .5 }, uFoamAmt: { value: 0 }, uHull: { value: new THREE.Vector4() }, uHullD: { value: new THREE.Vector4(10, 1.5, 0, .8) }, uHullI: { value: new THREE.Matrix4() }, uHullY: { value: 0 }, uHullT: { value: null }, uWd: { value: new THREE.Vector2(1, 0) }
    };
    this.mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: this.u, vertexShader: VERT, fragmentShader: FRAG });
    this.mesh = new THREE.Mesh(g, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = 5; this.t = 0; this.wd = null;
    origin.listeners.push((dx, dz) => { this.wkC.x -= dx; this.wkC.y -= dz; if (this.last) { this.last.x -= dx; this.last.y -= dz; } this.depA.shift(dx, dz); this.depB.shift(dx, dz); this.off = this.off || [0, 0]; });
    this.stern = new THREE.Vector2(); this.gauss = null;
  }
  dtex() { const t = new THREE.DataTexture(new Float32Array(N * N * 4), N, N, THREE.RGBAFormat, THREE.FloatType); t.needsUpdate = true; return t; }
  depTex(n, size) {
    const data = new Uint16Array(n * n), tex = new THREE.DataTexture(data, n, n, THREE.RedFormat, THREE.HalfFloatType); tex.minFilter = tex.magFilter = THREE.LinearFilter; data.fill(THREE.DataUtils.toHalfFloat(60)); tex.needsUpdate = true;
    const o = { n, size, tex, data, work: new Uint16Array(n * n), r: new THREE.Vector4(-1e7, -1e7, size, 0), row: -1, nx: 0, nz: 0, shift(dx, dz) { this.r.x -= dx; this.r.y -= dz; this.nx -= dx; this.nz -= dz; } };
    return o;
  }
  stepDepth(o, cx, cz, elev, rows) {
    if (o.row < 0) { const dx = cx - (o.r.x + o.size / 2), dz = cz - (o.r.y + o.size / 2); if (!o.dirty && Math.hypot(dx, dz) < o.size * .12) return; o.dirty = false; o.row = 0; const c = o.size / o.n; o.nx = Math.round((cx - o.size / 2) / c) * c; o.nz = Math.round((cz - o.size / 2) / c) * c; }
    const c = o.size / o.n; for (let k = 0; k < rows && o.row < o.n; k++, o.row++) for (let i = 0; i < o.n; i++) { const d = -elev(o.nx + (i + .5) * c, o.nz + (o.row + .5) * c); o.work[o.row * o.n + i] = THREE.DataUtils.toHalfFloat(clamp(d, -5, 400)); }
    if (o.row >= o.n) { o.data.set(o.work); o.tex.needsUpdate = true; o.r.x = o.nx; o.r.y = o.nz; o.row = -1; }
  }
  fillDepth(cx, cz, elev) { for (const o of [this.depA, this.depB]) { o.dirty = true; o.row = -1; this.stepDepth(o, cx, cz, elev, 999); } }
  spectrum(U10, dir) {
    if (!this.gauss) { const r = new RNG(12345), g = this.gauss = new Float32Array(N * N * 4); for (let i = 0; i < g.length; i += 2) { const a = Math.sqrt(-2 * Math.log(r.next() + 1e-9)), b = r.next() * 6.2832; g[i] = a * Math.cos(b); g[i + 1] = a * Math.sin(b); } }
    const to = (dir + 180) * RAD, wx = Math.sin(to), wz = -Math.cos(to), u = Math.max(U10, .6);
    for (let ci = 0; ci < 2; ci++) {
      const c = this.casc[ci], nx = 1 - c.cur, d = c.h[nx].image.data, dk = 2 * Math.PI / c.L, kp = G * .76 / (u * u); const klo = 2 * Math.PI / c.hi, khi = 2 * Math.PI / c.lo; let ms = 0;
      const amp = (x, y) => { const kx = x * dk, kz = y * dk, k = Math.hypot(kx, kz); if (k < klo * .85 || k > khi * 1.15) return 0; const e = Math.min(1, (k - klo * .85) / (klo * .25), (khi * 1.15 - k) / (khi * .25)); const cs = (kx * wx + kz * wz) / k; const spr = cs > 0 ? .08 + 1.1 * cs * cs : .08 * (1 + cs) + .012; return Math.exp(-1.1 * (kp / k) ** 2) * Math.pow(k, -4) * spr * clamp(e); };
      const P = this.pw = this.pw || new Float32Array(N * N); for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const x = i < 128 ? i : i - 256, y = j < 128 ? j : j - 256, s = amp(x, y); P[j * N + i] = s; ms += s * 2 * (x * x + y * y) * dk * dk; }
      const target = (ci === 0 ? .0010 + .0011 * u : .0050 + .0036 * u) * clamp((u - .4) / 2.2, .04, 1); c.mss = target; const sc = target / (ms || 1);
      const g = this.gauss; for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const o = (j * N + i) * 4, m = (((N - j) % N) * N + (N - i) % N), a = Math.sqrt(P[j * N + i] * sc / 2), b = Math.sqrt(P[m] * sc / 2); d[o] = g[(j * N + i) * 4] * a; d[o + 1] = g[(j * N + i) * 4 + 1] * a; d[o + 2] = g[m * 4] * b; d[o + 3] = g[m * 4 + 1] * b; }
      c.h[nx].needsUpdate = true; c.cur = nx; c.mix = this.wd == null ? 1 : 0;
    }
    this.wd = dir; this.wu = u;
  }
  update(dt, wdt, o) { // o: {wind m/s, dir, camX, camZ, boat:{x,z,hx,hz,spec,speed,turb,matInv}, elev, trop, rain, shelter}
    const R = this.r; this.t += wdt; const u = o.wind * lerp(.45, 1, o.shelter);
    if (this.wd == null || ((Math.abs(wrap180(o.dir - this.wd)) > 14 || Math.abs(u - this.wu) > Math.max(.7, this.wu * .14)) && this.casc[0].mix >= 1)) this.spectrum(u, o.dir);
    for (const c of this.casc) {
      c.mix = Math.min(1, c.mix + dt / 3); const pt = this.pTime.u; pt.uA.value = c.h[1 - c.cur]; pt.uB.value = c.h[c.cur]; pt.uMix.value = c.mix; pt.uL.value = c.L; pt.uT.value = this.t; let a = 0; this.pTime.render(R, this.ping[0]);
      const f = this.pFFT.u; for (let ax = 0; ax < 2; ax++) for (let s = 2; s <= N; s *= 2) { f.uA.value = this.ping[a].textures[0]; f.uB.value = this.ping[a].textures[1]; f.uS.value = s; f.uH.value = ax === 0; const last = ax === 1 && s === N; this.pFFT.render(R, last ? c.out : this.ping[1 - a]); a = 1 - a; }
    }
    // foam accumulation
    const kn = o.wind / KN; const fu = this.pFoam.u; fu.uP.value = this.foam[0].texture; fu.uJ.value = this.casc[0].out.textures[1]; fu.uDt.value = Math.min(wdt, .1); fu.uBias.value = clamp(.62 + (kn - 14) * .014, .45, .95); this.pFoam.render(R, this.foam[1]); this.foam.reverse(); this.u.uF0.value = this.foam[0].texture; this.u.uFoamAmt.value = clamp((kn - 8.5) / 9, 0, 1.25) * lerp(.35, 1, o.shelter);
    // wake
    const b = o.boat; if (b) {
      const s = b.spec, w = this.pWake.u, cell = this.wkSize / 512; const f = 20; const wx = Math.round((b.x - b.hx * f) / cell) * cell, wz = Math.round((b.z - b.hz * f) / cell) * cell; const ox = this.wkC.x, oz = this.wkC.y; const st = { x: b.x - b.hx * s.lwl * .47, y: b.z - b.hz * s.lwl * .47 };
      if (!this.last || Math.hypot(st.x - this.last.x, st.y - this.last.y) > 70) this.last = { ...st };
      w.uBoat.value.set(b.x - wx, b.z - wz, b.hx, b.hz); w.uBoat2.value.set(this.last.x - wx, this.last.y - wz, st.x - wx, st.y - wz); this.last = st; const cat = s.kind === 'cat'; w.uDim.value.set(s.lwl, cat ? .62 : s.beam * .42, cat ? s.beam * .39 : 0, 1); w.uCat.value = cat ? 1 : 0; w.uSpd.value = Math.min(b.speed, 9); w.uTurb.value = b.turb; w.uC.value = clamp(b.speed * .36, .7, 2.4);
      const sub = 2; for (let i = 0; i < sub; i++) { w.uShift.value.set(i ? 0 : (wx - ox) / this.wkSize, i ? 0 : (wz - oz) / this.wkSize); w.uDt.value = Math.min(wdt, .05) / sub * 1; w.uP.value = this.wk[0].texture; this.pWake.render(R, this.wk[1]); this.wk.reverse(); if (i === 0) { w.uBoat2.value.set(w.uBoat2.value.z, w.uBoat2.value.w, w.uBoat2.value.z, w.uBoat2.value.w); } }
      this.wkC.set(wx, wz); this.u.uWake.value = this.wk[0].texture; this.u.uWakeR.value.set(wx - this.wkSize / 2, wz - this.wkSize / 2, this.wkSize, 0);
      this.u.uHullI.value.copy(b.matInv); this.u.uHullD.value.set(s.loa, cat ? .68 : s.beam * .5, cat ? s.beam * .39 : 0, b.free || 1.1);
    }
    this.stepDepth(this.depA, o.camX, o.camZ, o.elev, 6); this.stepDepth(this.depB, o.camX, o.camZ, o.elev, 3);
    this.u.uWd.value.set(-Math.sin(o.dir * RAD), Math.cos(o.dir * RAD)); this.u.uMss.value = (.003 + .00512 * u) * .62; this.u.uWaveH.value = waves.maxA * 1.1; this.u.uTrop.value = o.trop; this.u.uRain.value = o.rain;
  }
}
