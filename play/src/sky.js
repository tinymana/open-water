// Physically based sky: transmittance, multiple-scattering and sky-view tables (after Hillaire 2020),
// ray-marched volumetric clouds accumulated into a panorama, sun, moon and stars.
import * as THREE from 'three';
import { RAD, clamp, lerp, smooth } from './geo.js';

const tri = new THREE.BufferGeometry(); tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
const cam0 = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
export class Pass {
  constructor(frag, uniforms = {}, opt = {}) {
    this.mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms, depthTest: false, depthWrite: false, toneMapped: false, vertexShader: 'out vec2 vUv;void main(){vUv=position.xy*.5+.5;gl_Position=vec4(position.xy,0.,1.);}', fragmentShader: 'in vec2 vUv;\n' + (opt.mrt ? '' : 'out vec4 o;\n') + frag, ...opt.mat });
    this.scene = new THREE.Scene(); const m = new THREE.Mesh(tri, this.mat); m.frustumCulled = false; this.scene.add(m); this.u = uniforms;
  }
  render(r, target, layer) { const a = r.autoClear, s = r.shadowMap.autoUpdate; r.autoClear = false; r.shadowMap.autoUpdate = false; r.setRenderTarget(target, layer); r.render(this.scene, cam0); r.autoClear = a; r.shadowMap.autoUpdate = s; }
}
export const rt = (w, h, o = {}) => new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, stencilBuffer: false, generateMipmaps: false, ...o });

// ---------- uniforms shared by every shader in the game ----------
export const U = {
  uSun: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color(20, 19, 17) }, uMoon: { value: new THREE.Vector3(0, -1, 0) }, uMoonCol: { value: new THREE.Color(0, 0, 0) },
  uAmb: { value: new THREE.Color(3, 4, 6) }, uSkyLUT: { value: null }, uPanoA: { value: null }, uPanoB: { value: null }, uPanoLow: { value: null }, uPanoMix: { value: 0 },
  uHaze: { value: 1 }, uFog: { value: 0 }, uTime: { value: 0 }, uNight: { value: 0 }, uFlash: { value: 0 }, uCov: { value: .3 }, uCloudOff: { value: new THREE.Vector2() }, uNoise: { value: null }, uN3: { value: null }, uWet: { value: 0 }, uMirror: { value: 0 }, uShadowAmt: { value: .7 }
};
export const ATM = /* glsl */`
uniform vec3 uSun,uSunCol,uMoon,uMoonCol,uAmb; uniform sampler2D uSkyLUT,uPanoA,uPanoB,uPanoLow,uNoise; uniform float uPanoMix,uHaze,uFog,uTime,uNight,uFlash,uCov,uShadowAmt; uniform vec2 uCloudOff;
#define PI_ 3.14159265
vec2 panoUV(vec3 d){float e=asin(clamp(d.y,0.,1.))/(PI_*.5);return vec2(atan(d.z,d.x)/(2.*PI_)+.5,sqrt(e)*.992+.004);}
vec2 skyUV(vec3 d){vec2 h=normalize(d.xz+1e-6),s=normalize(uSun.xz+1e-6);float a=acos(clamp(dot(h,s),-1.,1.))/PI_;float e=asin(clamp(d.y,-1.,1.))/(PI_*.5);return vec2(sqrt(a)*.99609+.00195,.5+.5*sign(e)*sqrt(abs(e))*.985);}
vec3 nightSky(vec3 d){return (vec3(.0016,.0026,.0052)*(1.+1.5*exp(-max(d.y,0.)*5.))+uMoonCol*.02*(vec3(.35,.55,1.)*(.7+.5*exp(-max(d.y,0.)*4.))+pow(max(dot(d,uMoon),0.),24.)*.8));}
vec3 clearSky(vec3 d){return texture2D(uSkyLUT,skyUV(d)).rgb+nightSky(d);}
vec3 skyRefl(vec3 d,float lod){d.y=max(d.y,.004);vec4 c=texture2DLodEXT(uPanoLow,panoUV(d),lod);return clearSky(d)*c.a+c.rgb+uFlash*.6*(1.-c.a);}
vec3 fogCol(vec3 d){d.y=max(d.y,.0)+.018;d=normalize(d);vec3 c=clearSky(d);vec3 g=uAmb*.3183;float k=smoothstep(.5,.9,uCov);c=mix(c,vec3(dot(c,vec3(.3,.55,.15)))*vec3(.10,.105,.115)+g*vec3(.62,.66,.68),k*.94);return mix(c,g*.95,clamp(uFog*1.2,0.,1.))+uFlash*.12;}
float aerial(float dist,float y){float hz=.0000105*uHaze;return exp(-dist*(hz*exp(-max(y,0.)*.00045)+uFog*uFog*.0085));}
vec3 airT(float dist,float y){float k=exp(-max(y,0.)*.00035);return exp(-dist*(vec3(5.8,13.5,33.1)*.0000011*k+.0000082*uHaze*exp(-max(y,0.)*.0006)+uFog*uFog*.0085));}
vec3 applyAir(vec3 c,vec3 wp,vec3 cp){vec3 v=wp-cp;float d=length(v);vec3 T=airT(d,(wp.y+cp.y)*.5);return c*T+fogCol(v/max(d,.001))*(1.-T);}
float cloudShadow(vec2 xz){vec2 p=(xz+uCloudOff+uSun.xz/max(uSun.y,.12)*1200.)*.001;float n=texture2D(uNoise,p*.042).r*.66+texture2D(uNoise,p*.105+.3).g*.34;float c=smoothstep(.70-uCov*.58,.84-uCov*.42,n);return 1.-c*uShadowAmt;}
`.replace(/texture2DLodEXT/g, 'textureLod').replace(/texture2D\(/g, 'texture(');

const AT = /* glsl */`
#define PI 3.14159265359
const float Rg=6360.,Rt=6460.; uniform float uHz;
vec3 rayS(float h){return vec3(5.802,13.558,33.1)*1e-3*exp(-h/8.);} float mieS(float h){return 3.996e-3*uHz*exp(-h/1.2);}
vec3 ext(float h){return rayS(h)+vec3(4.44e-3*uHz*exp(-h/1.2))+vec3(.650,1.881,.085)*1e-3*max(0.,1.-abs(h-25.)/15.);}
float sph(vec3 o,vec3 d,float R){float b=dot(o,d),c=dot(o,o)-R*R,q=b*b-c;if(q<0.)return -1.;q=sqrt(q);float t=-b-q;if(t>0.)return t;t=-b+q;return t>0.?t:-1.;}
vec2 tUV(float r,float mu){float H=sqrt(Rt*Rt-Rg*Rg),rho=sqrt(max(0.,r*r-Rg*Rg));float disc=r*r*(mu*mu-1.)+Rt*Rt;float d=max(0.,-r*mu+sqrt(max(disc,0.)));float a=Rt-r,b=rho+H;return vec2((d-a)/(b-a),rho/H);}
`;
const T_FRAG = AT + /* glsl */`void main(){float H=sqrt(Rt*Rt-Rg*Rg),rho=H*vUv.y,r=sqrt(rho*rho+Rg*Rg);float a=Rt-r,b=rho+H,d=a+vUv.x*(b-a);float mu=d==0.?1.:(H*H-rho*rho-d*d)/(2.*r*d);mu=clamp(mu,-1.,1.);vec3 p=vec3(0,r,0),v=vec3(sqrt(1.-mu*mu),mu,0);float L=sph(p,v,Rt);vec3 s=vec3(0);for(int i=0;i<40;i++){float t=(float(i)+.5)/40.*L;s+=ext(max(0.,length(p+v*t)-Rg))*L/40.;}o=vec4(exp(-s),1);}`;
const LUTF = /* glsl */`uniform sampler2D uT;vec3 trans(vec3 p,vec3 l){float r=length(p),mu=dot(p,l)/r;float hz=-sqrt(max(0.,1.-Rg*Rg/(r*r)));return texture(uT,tUV(r,mu)).rgb*smoothstep(-.0046,.0046,mu-hz);}`;
const MS_FRAG = AT + LUTF + /* glsl */`void main(){float cs=vUv.x*2.-1.;vec3 l=vec3(sqrt(max(0.,1.-cs*cs)),cs,0);vec3 p=vec3(0,Rg+.01+vUv.y*(Rt-Rg-.02),0);vec3 L2=vec3(0),f=vec3(0);for(int i=0;i<64;i++){float a=PI*(3.-sqrt(5.))*float(i),y=1.-2.*(float(i)+.5)/64.,q=sqrt(1.-y*y);vec3 d=vec3(cos(a)*q,y,sin(a)*q);float g=sph(p,d,Rg),t=sph(p,d,Rt);bool hit=g>0.;if(hit)t=g;vec3 T=vec3(1);float dt=t/20.;for(int j=0;j<20;j++){vec3 x=p+d*(float(j)+.4)*dt;float h=max(0.,length(x)-Rg);vec3 e=ext(h),s=rayS(h)+mieS(h),st=exp(-e*dt);vec3 S=s*trans(x,l)/(4.*PI);L2+=T*(S-S*st)/e;f+=T*(s-s*st)/e;T*=st;}if(hit){vec3 n=normalize(p+d*t);L2+=T*trans(n*(Rg+.001),l)*max(0.,dot(n,l))*.06/PI;}}L2/=64.;f/=64.;o=vec4(L2/(1.-f),1);}`;
const SKY_FRAG = AT + LUTF + /* glsl */`uniform sampler2D uM;uniform vec3 uS;uniform float uE,uH;
void main(){float a=(vUv.x-.00195)/.99609;a=max(a,0.);a=a*a*PI;float v=(vUv.y-.5)*2./.985;float e=sign(v)*v*v*PI*.5;vec3 d=vec3(cos(a)*cos(e),sin(e),sin(a)*cos(e));vec3 l=vec3(length(uS.xz),uS.y,0);vec3 p=vec3(0,Rg+uH,0);float g=sph(p,d,Rg),t=sph(p,d,Rt);if(g>0.)t=g;t=min(t,900.);float c=dot(d,l);float pr=3./(16.*PI)*(1.+c*c);float G=.8;float pm=3./(8.*PI)*((1.-G*G)*(1.+c*c))/((2.+G*G)*pow(1.+G*G-2.*G*c,1.5));vec3 T=vec3(1),L=vec3(0);float pt=0.;
for(int i=0;i<40;i++){float q=(float(i)+1.)/40.;float nt=t*q*q;float dt=nt-pt;vec3 x=p+d*(pt+dt*.4);pt=nt;float r=length(x),h=max(0.,r-Rg);vec3 rs=rayS(h);float ms=mieS(h);vec3 E=ext(h),st=exp(-E*dt);float mu=dot(x,l)/r;vec3 m=texture(uM,vec2(mu*.5+.5,h/100.)).rgb;vec3 S=(rs*pr+ms*pm)*trans(x,l)+(rs+ms)*m;L+=T*(S-S*st)/E;T*=st;}
o=vec4(max(L,0.)*uE,1);}`;

// tiling 3D noise for the clouds
const N3_FRAG = /* glsl */`uniform float uZ;vec3 h3(vec3 p,float n){p=mod(p,n);p=vec3(dot(p,vec3(127.1,311.7,74.7)),dot(p,vec3(269.5,183.3,246.1)),dot(p,vec3(113.5,271.9,124.6)));return fract(sin(p)*43758.5453123);}
float wor(vec3 p,float n){p*=n;vec3 i=floor(p),f=p-i;float d=1.;for(int x=-1;x<=1;x++)for(int y=-1;y<=1;y++)for(int z=-1;z<=1;z++){vec3 g=vec3(x,y,z),r=g+h3(i+g,n)-f;d=min(d,dot(r,r));}return 1.-sqrt(d);}
float per(vec3 p,float n){p*=n;vec3 i=floor(p),f=p-i,u=f*f*f*(f*(f*6.-15.)+10.);float r=0.;for(int k=0;k<8;k++){vec3 c=vec3(k&1,(k>>1)&1,(k>>2)&1);vec3 g=h3(i+c,n)*2.-1.;vec3 w=mix(1.-u,u,c);r+=w.x*w.y*w.z*dot(g,f-c);}return r;}
void main(){vec3 p=vec3(vUv,uZ);float pf=per(p,4.)+.5*per(p,8.)+.25*per(p,16.);pf=clamp(pf*.62+.5,0.,1.);float w1=wor(p,4.)*.625+wor(p,8.)*.25+wor(p,16.)*.125;float w2=wor(p,8.)*.625+wor(p,16.)*.25+wor(p,32.)*.125;float pw=clamp((pf-(1.-w1)*.0)*.5+w1*.62-.05,0.,1.);o=vec4(pw,w1,w2,pf);}`;
// 2D tiling noise used everywhere
const N2_FRAG = /* glsl */`vec2 h2(vec2 p,float n){p=mod(p,n);p=vec2(dot(p,vec2(127.1,311.7)),dot(p,vec2(269.5,183.3)));return fract(sin(p)*43758.5453);}
float per(vec2 p,float n){p*=n;vec2 i=floor(p),f=p-i,u=f*f*f*(f*(f*6.-15.)+10.);float r=0.;for(int k=0;k<4;k++){vec2 c=vec2(k&1,(k>>1)&1);vec2 g=normalize(h2(i+c,n)*2.-1.+1e-4);vec2 w=mix(1.-u,u,c);r+=w.x*w.y*dot(g,f-c);}return r;}
vec2 wor(vec2 p,float n){p*=n;vec2 i=floor(p),f=p-i;float d=9.,e=9.;for(int x=-1;x<=1;x++)for(int y=-1;y<=1;y++){vec2 g=vec2(x,y),r=g+h2(i+g,n)-f;float q=dot(r,r);if(q<d){e=d;d=q;}else e=min(e,q);}return sqrt(vec2(d,e));}
float fb(vec2 p,float n){float a=.5,s=0.;for(int i=0;i<6;i++){s+=a*per(p,n);n*=2.;a*=.52;}return s;}
void main(){vec2 p=vUv;float a=fb(p,5.)*.95+.5,b=fb(p+.37,11.)*.95+.5;vec2 w=wor(p+vec2(per(p,9.),per(p+.5,9.))*.03,22.),w2=wor(p+vec2(per(p,16.),per(p+.3,16.))*.02,58.);float foam=smoothstep(.02,.42,w.y-w.x)*.6+smoothstep(.02,.4,w2.y-w2.x)*.4;o=vec4(a,b,1.-foam,fb(p+.71,28.)+.5);}`;

const CLOUD_FRAG = ATM + /* glsl */`precision highp sampler3D;uniform sampler3D uN3;uniform vec4 uTile;uniform float uBase,uTop,uStorm,uE,uSteps,uFrame;uniform vec2 uOff;uniform vec3 uSunHigh;uniform vec2 uCir,uDrift;uniform sampler2D uPrev;uniform float uHist;
const float R=6360.;
float hg(float c,float g){return (1.-g*g)/(4.*PI_*pow(1.+g*g-2.*g*c,1.5));}
float remap(float v,float a,float b){return clamp((v-a)/(b-a),0.,1.);}
float cover(vec2 p){float n=texture(uNoise,p*.042).r*.66+texture(uNoise,p*.105+.3).g*.34;return smoothstep(.66-uCov*.58,.86-uCov*.40,n);}
float dens(vec3 q,float h,float lod,out float cv){vec2 p=q.xz+uOff;cv=cover(p);if(cv<=.001)return 0.;float top=mix(.22,1.,cv*cv);float hh=h/top;float prof=smoothstep(0.,.07,h)*(1.-clamp(hh*hh*hh,0.,1.));cv=smoothstep(0.,.55,cv);vec3 s=vec3(p.x,q.y*1.15,p.y);vec4 n3=textureLod(uN3,s*.23,lod);float b=remap(n3.r*.75+n3.g*.25,.18,.80);b=mix(b,textureLod(uN3,s*.47+.3,lod).g,.32);float sh=remap(b,1.-cv*prof*mix(.80,1.0,uStorm),1.)*min(1.,prof*1.6);if(sh<=0.)return 0.;vec3 d=textureLod(uN3,s*.93+vec3(0,uTime*.0006,0),lod).rgb;float er=mix(d.b,1.-d.b,clamp(h*4.,0.,1.));sh=remap(sh,er*.42*(1.-sh*.6),1.);return sh*mix(.6,1.25,h)*mix(1.,1.6,uStorm);}
void main(){vec2 uv=uTile.xy+vUv*uTile.zw;float az=(uv.x-.5)*2.*PI_;float e=max(0.,(uv.y-.004)/.992);e=e*e*PI_*.5;vec3 d=vec3(cos(az)*cos(e),sin(e),sin(az)*cos(e));
vec3 c0=vec3(0,R+.01,0);float b=dot(c0,d);float r0=R+uBase,r1=R+uTop;float cc=dot(c0,c0);float t0=-b+sqrt(b*b-cc+r0*r0),t1=-b+sqrt(b*b-cc+r1*r1);
vec3 L=vec3(0);float T=1.,wd=0.,wt=0.;float mc=dot(d,uSun);float day=smoothstep(-.09,-.02,uSun.y);vec3 sl=uSunHigh*smoothstep(-.12,-.03,uSun.y)+uMoonCol*.13;vec3 ldir=day>.01?uSun:uMoon;if(ldir.y<.02)ldir=normalize(vec3(ldir.x,.02,ldir.z));if(day<=.01)mc=dot(d,uMoon);
if(t0<110.){float len=min(t1-t0,34.);float n=uSteps;float dt=max(.045+t0*.013,len/n*.55);float j=fract(52.9829189*fract(dot(gl_FragCoord.xy+uFrame*5.588,vec2(.06711056,.00583715))));float t=t0+dt*j;float tE=t0+len;
for(int i=0;i<128;i++){if(float(i)>=n||T<.012||t>tE)break;vec3 x=c0+d*t;float r=length(x);float h=(r-r0)/(uTop-uBase);vec3 q=vec3(x.x,r-R,x.z);float lod=clamp(log2(t*.06),0.,3.);float cv;float s=dens(q,clamp(h,0.,1.),lod,cv);
if(s>.002){float od=0.;float ls=.06;vec3 y=q;for(int k=0;k<5;k++){y+=ldir*ls;float hh=(y.y-uBase)/(uTop-uBase);float cq;if(hh<1.&&hh>0.)od+=dens(y,hh,lod+.5,cq)*ls;ls*=1.75;}
float ex=s*19.;float od2=od*22.;float ph=mix(hg(mc,.8),hg(mc,-.18),.42);float lt=exp(-od2)*ph*1.+exp(-od2*.34)*.62*mix(hg(mc,.45),.0796,.6)+exp(-od2*.10)*.20*.0796;float pw=1.-.72*exp(-ex*.16)*clamp(.5-.5*mc,0.,1.);vec3 am=uAmb*(.3183)*mix(.16,.95,clamp(h*1.2,0.,1.))*mix(1.,.45,uStorm);vec3 S=(sl*lt*3.9*pw+am*.92)+uFlash*2.*(1.-h);float st=exp(-ex*dt*.5);vec3 li=S*(1.-st);L+=T*li;wd+=t*T*(1.-st);wt+=T*(1.-st);T*=st;}
t+=s>.002?dt*.5:cv>.001?dt*.7:dt*1.9;}}
// aerial perspective on the clouds
if(wt>0.){float dd=wd/wt*1000.;float ov=smoothstep(.55,.9,uCov);vec3 A=exp(-dd*.8*(vec3(5.8,13.5,33.1)*.0000008+.0000060*uHaze));float a=1.-T;vec3 cs0=clearSky(normalize(vec3(d.x,max(d.y,.01),d.z)));vec3 gy=vec3(dot(cs0,vec3(.3,.5,.2)))*vec3(.92,.97,1.05);L=L*A+mix(cs0,gy*mix(.42,.20,uStorm),ov)*(1.-A)*a;L*=mix(1.,.62,uStorm*ov);}
// high cirrus
{float tc=-b+sqrt(b*b-cc+(R+8.2)*(R+8.2));if(tc<190.&&T>.02){vec2 p=(c0+d*tc).xz+uOff*1.6;vec2 w=vec2(p.x*.86+p.y*.5,-p.x*.5+p.y*.86);w.x*=.33;float n=texture(uNoise,w*.016).r*.6+texture(uNoise,w*.058+.2).g*.28+texture(uNoise,w*.17).a*.12;float m=texture(uNoise,p*.0045+.6).r;float a=smoothstep(.52,.86,n+(m-.5)*.7+uCir.x*.12)*uCir.y;a*=exp(-tc*.011);vec3 cs=(sl*(hg(mc,.72)*.9+.07)+uAmb*.32);vec3 A=exp(-tc*620.*(vec3(5.8,13.5,33.1)*.0000005+.0000020*uHaze));cs=cs*A+clearSky(normalize(vec3(d.x,max(d.y,.02),d.z)))*(1.-A);L+=T*a*cs;T*=1.-a*.82;}}
vec4 cur=vec4(L,T);if(uHist<1.){float tm=-b+sqrt(b*b-cc+(R+(uBase+uTop)*.42)*(R+(uBase+uTop)*.42));vec3 q=c0+d*min(tm,60.);vec3 pd=normalize(vec3(q.x+uDrift.x,q.y-R,q.z+uDrift.y));vec4 h=texture(uPrev,panoUV(vec3(pd.x,max(pd.y,.0),pd.z)));cur=mix(h,cur,uHist);}o=cur;}`;

const DOME_V = /* glsl */`out vec3 vD;void main(){vD=(modelMatrix*vec4(position,0.)).xyz;vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*vD,1.);gl_Position=p;}`;
const DOME_F = ATM + /* glsl */`in vec3 vD;out vec4 o;uniform float uSid;
float h1(vec3 p){p=fract(p*.1031);p+=dot(p,p.zyx+31.32);return fract((p.x+p.y)*p.z);}
vec3 stars(vec3 d){float c=cos(uSid),s=sin(uSid);d=vec3(d.x,d.y*.83-d.z*.55,d.y*.55+d.z*.83);d.xy=mat2(c,-s,s,c)*d.xy;vec3 r=vec3(0);for(int k=0;k<2;k++){float sc=k==0?95.:210.;vec3 p=d*sc,i=floor(p);float h=h1(i+float(k)*17.);vec3 f=vec3(h1(i+3.1),h1(i+7.7),h1(i+13.3))*.6+.2;float q=length(p-i-f);float m=step(k==0?.965:.95,h);r+=m*smoothstep(.16,.0,q)*mix(vec3(1.,.8,.6),vec3(.7,.85,1.),h1(i+21.))*(k==0?pow(h1(i+5.),6.)*3.+.35:.22);}float mw=smoothstep(.32,.0,abs(dot(d,normalize(vec3(.4,.25,.88)))))*texture(uNoise,d.xz*.7).r;return (r+vec3(.35,.4,.5)*mw*.09)*.05;}
void main(){vec3 d=normalize(vD);vec3 q=vec3(d.x,max(d.y,.0005),d.z);vec3 c=clearSky(q);float n=uNight;if(n>.01)c+=stars(d)*n*smoothstep(0.,.12,d.y);
float mc=dot(d,uSun);float disk=smoothstep(.999985,.999991,mc);c+=uSunCol*(disk*900.+pow(max(mc,0.),2600.)*5.)*smoothstep(-.006,.004,d.y);
float mm=dot(d,uMoon);if(mm>.99995){vec3 u=normalize(cross(uMoon,vec3(0,1,0))),w=cross(u,uMoon);vec2 p=vec2(dot(d,u),dot(d,w))/.0088;float r=dot(p,p);if(r<1.){vec3 nn=normalize(u*p.x+w*p.y-uMoon*sqrt(1.-r));float l=max(0.,dot(nn,uSun));float t=texture(uNoise,p*.12+.4).r;c+=vec3(1.,.97,.9)*l*(.45+.8*t)*.42;}}c+=uMoonCol*pow(max(mm,0.),900.)*.05;
vec2 uv=panoUV(q);vec4 p=mix(texture(uPanoA,uv),texture(uPanoB,uv),uPanoMix);c=c*p.a+p.rgb+uFlash*.5*(1.-p.a);
vec3 f=fogCol(q);float T=exp(-(uHaze*.05+uFog*uFog*30.)/(max(d.y,0.)*14.+.35));c=mix(f,c,mix(1.,T,clamp(uHaze*.12+uFog*2.,0.,1.)));o=vec4(c,1.);}`;

export class Sky {
  constructor(renderer, q) {
    this.r = renderer; this.q = q; this.haze = -1; this.sunE = 20; this.cycle = 0; this.front = 0; this.mix = 0; this.lastPM = -99; this.exposure = 1; this.first = true;
    const hz = { value: 1 };
    this.tT = rt(256, 64); this.tM = rt(32, 32); this.tS = rt(256, 160); U.uSkyLUT.value = this.tS.texture; this.tS.texture.wrapS = THREE.ClampToEdgeWrapping;
    this.pT = new Pass(T_FRAG, { uHz: hz }); this.pM = new Pass(MS_FRAG, { uHz: hz, uT: { value: this.tT.texture } });
    this.pS = new Pass(SKY_FRAG, { uHz: hz, uT: { value: this.tT.texture }, uM: { value: this.tM.texture }, uS: { value: new THREE.Vector3() }, uE: { value: 20 }, uH: { value: .02 } }); this.hz = hz;
    const n2 = this.n2 = rt(512, 512, { type: THREE.UnsignedByteType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, anisotropy: 8 }); new Pass(N2_FRAG).render(renderer, n2); U.uNoise.value = n2.texture;
    const S = q.noise3; this.n3 = new THREE.WebGL3DRenderTarget(S, S, S, { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false }); const t = this.n3.texture; t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
    const pz = new Pass(N3_FRAG, { uZ: { value: 0 } }); for (let i = 0; i < S; i++) { pz.u.uZ.value = (i + .5) / S; pz.render(renderer, this.n3, i); } U.uN3.value = t;
    this.pw = q.pano; this.ph = q.pano / 4; const po = { wrapS: THREE.RepeatWrapping }; this.pano = [rt(this.pw, this.ph, po), rt(this.pw, this.ph, po), rt(this.pw, this.ph, po)];
    this.low = rt(512, 128, { wrapS: THREE.RepeatWrapping, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }); U.uPanoLow.value = this.low.texture; U.uPanoA.value = this.pano[0].texture; U.uPanoB.value = this.pano[1].texture;
    this.cu = { ...U, uTile: { value: new THREE.Vector4() }, uBase: { value: 1 }, uTop: { value: 2.4 }, uStorm: { value: 0 }, uE: { value: 20 }, uSteps: { value: q.cloudSteps }, uFrame: { value: 0 }, uOff: { value: new THREE.Vector2() }, uSunHigh: { value: new THREE.Color() }, uCir: { value: new THREE.Vector2(.5, .6) }, uDrift: { value: new THREE.Vector2() }, uPrev: { value: null }, uHist: { value: 1 } }; this.hist = 1;
    this.pC = new Pass(CLOUD_FRAG, this.cu); this.pL = new Pass('uniform sampler2D uX;void main(){vec4 s=vec4(0);for(int i=0;i<4;i++)for(int j=0;j<4;j++)s+=texture(uX,vUv+(vec2(i,j)-1.5)/vec2(2048.,512.));o=s/16.;}', { uX: { value: null } });
    this.tE = rt(256, 128, { wrapS: THREE.RepeatWrapping }); this.tE.texture.mapping = THREE.EquirectangularReflectionMapping;
    this.pE = new Pass(ATM + 'uniform float uSea;void main(){float a=(vUv.x-.5)*2.*PI_,e=(vUv.y-.5)*PI_;vec3 d=vec3(cos(a)*cos(e),sin(e),sin(a)*cos(e));vec3 c=skyRefl(vec3(d.x,abs(d.y),d.z),2.);float s=max(dot(d,uSun),0.);if(d.y<0.){c=mix(c*(.05+.55*pow(1.+d.y,6.)),vec3(.012,.024,.033)*(uAmb+uSunCol*max(uSun.y,0.)),.6);}o=vec4(min(c,vec3(60.)),1.);}', { ...U, uSea: { value: 0 } });
    this.pm = new THREE.PMREMGenerator(renderer);
    this.tA = new THREE.WebGLRenderTarget(1, 1, { type: THREE.FloatType, depthBuffer: false }); this.pA = new Pass(ATM + 'void main(){vec3 s=vec3(0);for(int i=0;i<128;i++){float u=(float(i)+.5)/128.,a=float(i)*2.399963;float r=sqrt(u);vec3 d=vec3(cos(a)*r,sqrt(1.-u),sin(a)*r);vec4 c=textureLod(uPanoLow,panoUV(d),3.);s+=clearSky(d)*c.a+c.rgb;}o=vec4(s/128.*PI_,1.);}', { ...U }); this.ab = new Float32Array(4);
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: { ...U, uSid: { value: 0 } }, vertexShader: DOME_V, fragmentShader: DOME_F, side: THREE.BackSide, depthTest: false, depthWrite: false })); this.dome.frustumCulled = false; this.dome.renderOrder = -1000;
    this.tilesX = q.pano >= 4096 ? 8 : q.pano >= 2048 ? 8 : 4; this.tilesY = 4; this.tile = 0; this.cw = { cov: .3, storm: 0 };
  }
  static sunPos(t, lat, lon) { // solar direction in local axes (x east, y up, z south)
    const d = t / 864e5 - 10957.5, g = (357.529 + .98560028 * d) * RAD, L = (280.459 + .98564736 * d + 1.915 * Math.sin(g) + .02 * Math.sin(2 * g)) * RAD, e = 23.436 * RAD;
    const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L)), gm = (18.697374558 + 24.06570982441908 * d) % 24 * 15 * RAD, H = gm + lon * RAD - ra, la = lat * RAD;
    return Sky.eq(H, dec, la);
  }
  static eq(H, dec, la) { return new THREE.Vector3(-Math.cos(dec) * Math.sin(H), Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(H), -(Math.cos(la) * Math.sin(dec) - Math.sin(la) * Math.cos(dec) * Math.cos(H))); }
  static moonPos(t, lat, lon) { const d = t / 864e5 - 10957.5, L = (218.316 + 13.176396 * d) * RAD, M = (134.963 + 13.064993 * d) * RAD, F = (93.272 + 13.22935 * d) * RAD, l = L + 6.289 * RAD * Math.sin(M), b = 5.128 * RAD * Math.sin(F), e = 23.436 * RAD; const ra = Math.atan2(Math.sin(l) * Math.cos(e) - Math.tan(b) * Math.sin(e), Math.cos(l)), dec = Math.asin(Math.sin(b) * Math.cos(e) + Math.cos(b) * Math.sin(e) * Math.sin(l)), gm = (18.697374558 + 24.06570982441908 * d) % 24 * 15 * RAD; return Sky.eq(gm + lon * RAD - ra, dec, lat * RAD); }
  transJS(mu, h0 = .02) { // sun colour through the air
    const Rg = 6360, r0 = Rg + h0; const m = Math.max(mu, -.02), b = r0 * m, L = -b + Math.sqrt(b * b + 6460 * 6460 - r0 * r0); const s = [0, 0, 0]; const N = 48;
    for (let i = 0; i < N; i++) { const q0 = i / N, q1 = (i + 1) / N, a = L * q0 * q0, c = L * q1 * q1, t = (a + c) / 2, h = Math.max(0, Math.sqrt(r0 * r0 + t * t + 2 * r0 * t * m) - Rg), er = Math.exp(-h / 8), em = 4.44e-3 * this.hz.value * Math.exp(-h / 1.2), oz = Math.max(0, 1 - Math.abs(h - 25) / 15); s[0] += (5.802e-3 * er + em + .65e-3 * oz) * (c - a); s[1] += (13.558e-3 * er + em + 1.881e-3 * oz) * (c - a); s[2] += (33.1e-3 * er + em + .085e-3 * oz) * (c - a); }
    const f = smooth(-.012, .008, mu); return s.map(x => Math.exp(-x) * f);
  }
  /** per frame. w: weather, t: ms, dt real seconds */
  update(dt, t, lat, lon, w, off) {
    const R = this.r, sun = Sky.sunPos(t, lat, lon), moon = Sky.moonPos(t, lat, lon); U.uSun.value.copy(sun); U.uMoon.value.copy(moon);
    const haze = .9 + (w.fog || 0) * 3 + w.rain * 2.5 + (w.temp > 24 ? .25 : 0) + (1 - Math.min(1, w.speed / 14)) * .3;
    if (Math.abs(haze - this.haze) > .08) { this.haze = haze; this.hz.value = haze; this.pT.render(R, this.tT); this.pM.render(R, this.tM); this.lastS = null; }
    if (!this.lastS || this.lastS.distanceTo(sun) > .0012) { this.lastS = sun.clone(); this.pS.u.uS.value.copy(sun); this.pS.u.uE.value = this.sunE; this.pS.render(R, this.tS); const T = this.transJS(sun.y), H = this.transJS(sun.y + .018, 1.6); this.sunT = T; this.cu.uSunHigh.value.setRGB(H[0] * this.sunE, H[1] * this.sunE, H[2] * this.sunE); }
    const over = clamp((w.cloud - .62) / .38), dim = lerp(1, .05, over * over) * (1 - w.fog * .85) * (1 - w.rain * .6); this.dim = dim; const k = this.sunE * dim; U.uSunCol.value.setRGB(this.sunT[0] * k, this.sunT[1] * k, this.sunT[2] * k);
    const ph = (1 - sun.dot(moon)) / 2, mo = smooth(-.02, .15, moon.y) * ph * .055 * dim; U.uMoonCol.value.setRGB(mo * .8, mo * .9, mo * 1.05); U.uNight.value = smooth(-.03, -.16, sun.y); 
    U.uHaze.value = haze * .9; U.uFog.value = w.fog * .85 + w.rain * .24; U.uCov.value += (clamp(w.cloud * .92) - U.uCov.value) * (this.first ? 1 : 1 - Math.exp(-dt / 5)); U.uShadowAmt.value = .72 * (1 - over) * smooth(0, .1, sun.y);
    U.uCloudOff.value.set(off.x, off.y); this.cu.uStorm.value += (Math.max(w.storm, w.rain * .7) - this.cu.uStorm.value) * (this.first ? 1 : .01); const st = this.cu.uStorm.value; this.cu.uBase.value = lerp(1.05, .55, st); this.cu.uTop.value = lerp(1.05 + 1.15 + w.cloud * .7, 4.2, st); this.cu.uCir.value.set(w.cloud, clamp(.75 - st)); this.dome.material.uniforms.uSid.value = (t / 864e5 * 366.24 / 365.24 % 1) * 6.2832;
    // cloud panorama, a few tiles per frame
    const N = this.tilesX * this.tilesY; let per = this.first ? N : this.q.tilesPerFrame; const back = (this.front + 2) % 3;
    this.mix = Math.min(1, this.mix + dt / Math.max(.4, this.cyc || .6)); U.uPanoMix.value = this.mix;
    while (per--) {
      if (this.tile === 0) { this.cu.uDrift.value.set(off.x / 1000 - this.cu.uOff.value.x, off.y / 1000 - this.cu.uOff.value.y); this.cu.uPrev.value = this.pano[this.front].texture; this.cu.uHist.value = this.first || this.cu.uDrift.value.length() > .25 ? 1 : .28; this.cu.uOff.value.set(off.x / 1000, off.y / 1000); this.cu.uFrame.value = (this.cu.uFrame.value + 1) % 64; this.t0 = performance.now(); }
      const x = this.tile % this.tilesX, y = Math.floor(this.tile / this.tilesX), W = this.pw / this.tilesX, H = this.ph / this.tilesY, T = this.pano[back];
      T.viewport.set(x * W, y * H, W, H); T.scissor.set(x * W, y * H, W, H); T.scissorTest = true; this.cu.uTile.value.set(x / this.tilesX, y / this.tilesY, 1 / this.tilesX, 1 / this.tilesY); this.pC.render(R, T);
      if (++this.tile >= N) { this.tile = 0; this.cyc = clamp((performance.now() - this.t0) / 1000, .3, 3); const cur = this.front; this.front = back; U.uPanoA.value = this.pano[this.first ? back : cur].texture; U.uPanoB.value = this.pano[back].texture; this.mix = 0; U.uPanoMix.value = 0; this.front = back; this.cycleDone(); if (this.first) break; break; }
    }
    this.first = false; const L = this.lum || 5; const target = this.expo(L); this.exposure += (target - this.exposure) * (this.snapExp ? 1 : 1 - Math.exp(-dt * .9)); if (this.wbT) { this.wb = this.wb || [1, 1, 1]; for (let i = 0; i < 3; i++) this.wb[i] += (this.wbT[i] - this.wb[i]) * (this.snapExp ? 1 : 1 - Math.exp(-dt * .9)); } this.snapExp = false;
  }
  expo(L) { return 1.16 / Math.pow(Math.max(L, .0035), .55) * (1 - .36 * U.uNight.value); } // nights stay dark, so lamps and windows carry them
  // panorama ring: front shown as B, previous front as A, third buffer is written next
  cycleDone() {
    const R = this.r; this.pL.u.uX.value = this.pano[this.front].texture; this.pL.render(R, this.low);
    this.pA.render(R, this.tA); const apply = () => { const b = this.ab; if (isFinite(b[0]) && b[2] > 0) { U.uAmb.value.setRGB(b[0], b[1], b[2]); const s = U.uSunCol.value, y = Math.max(U.uSun.value.y, 0); const e = [b[0] * .6 + s.r * y, b[1] * .6 + s.g * y, b[2] * .6 + s.b * y], m = (e[0] + e[1] + e[2]) / 3 || 1; this.wbT = e.map(v => lerp(1, m / Math.max(v, 1e-4), .55 * smooth(.02, .3, U.uSun.value.y))); this.lum = (.2126 * (b[0] + s.r * y) + .7152 * (b[1] + s.g * y) + .0722 * (b[2] + s.b * y)) / Math.PI + .0025; } };
    if (this.lum == null) { R.readRenderTargetPixels(this.tA, 0, 0, 1, 1, this.ab); apply(); this.snapExp = true; this.pC && 0; } else R.readRenderTargetPixelsAsync(this.tA, 0, 0, 1, 1, this.ab).then(apply).catch(() => { });
    const now = performance.now(); const k0 = this.pmKey || [9, 9, 9], k1 = [U.uSun.value.y, U.uCov.value, (this.dim || 0) * 1.5]; if (now - this.lastPM > 25000 || this.forcePM || (now - this.lastPM > 1800 && Math.hypot(k1[0] - k0[0], k1[1] - k0[1], k1[2] - k0[2]) > .035)) { this.pmKey = k1; this.lastPM = now; this.forcePM = false; this.pE.render(R, this.tE); const old = this.env; this.env = this.pm.fromEquirectangular(this.tE.texture, old); this.onEnv && this.onEnv(this.env.texture); }
  }
  /** redraw everything at once after a jump in time or place */
  reset() { this.first = true; this.tile = 0; this.lastS = null; this.lum = null; this.forcePM = true; }
}
