#!/usr/bin/env python3
"""Sculpt passengers as smooth signed-distance bodies, mesh them, colour by garment and skin to a small rig.
Output play/people/people.bin + people.json. All geometry is original."""
import numpy as np, json, os, sys
from skimage.measure import marching_cubes
OUT=sys.argv[1]; os.makedirs(OUT,exist_ok=True)
V=.0125
def smin(a,b,k): h=np.clip(.5+.5*(b-a)/k,0,1); return b*(1-h)+a*h-k*h*(1-h)
def cap(P,a,b,ra,rb):
    a=np.array(a,'f4');b=np.array(b,'f4');ab=b-a; t=np.clip(((P-a)@ab)/(ab@ab),0,1); d=np.linalg.norm(P-a-t[...,None]*ab,axis=-1); return d-(ra+(rb-ra)*t)
def ell(P,c,r):
    q=(P-np.array(c,'f4'))/np.array(r,'f4'); k0=np.linalg.norm(q,axis=-1); k1=np.linalg.norm(q/np.array(r,'f4'),axis=-1); return k0*(k0-1)/np.maximum(k1,1e-6)
rng=np.random.default_rng(3)
def nz(P,f,s): return np.sin(P[...,0]*f+s)*np.sin(P[...,1]*f*1.3+s*2)*np.sin(P[...,2]*f*.9+s*3)
# axes: x right(left hand -), y up, z forward
BONES=['hips','spine','chest','head','armL','foreL','armR','foreR','legL','shinL','legR','shinR']
def build(c):
    f=c['f']; sh=.185 if f else .215; hip=.105 if f else .095; J={}
    J['hips']=(0,.95,0);J['spine']=(0,1.08,0);J['chest']=(0,1.26,0);J['head']=(0,1.50,.005)
    el=.30; A=.42
    for s,n in((-1,'L'),(1,'R')):
        S=np.array([s*sh*.94,1.385,-.01]); E=S+np.array([s*np.sin(A)*.285,-np.cos(A)*.285,0]); W=E+np.array([s*np.sin(A*.8)*.255,-np.cos(A*.8)*.255,.03]); J['arm'+n]=tuple(S);J['fore'+n]=tuple(E);J['w'+n]=tuple(W)
        J['leg'+n]=(s*hip,.93,0);J['shin'+n]=(s*hip*1.05,.50,.012);J['an'+n]=(s*hip*1.05,.085,-.02)
    xs=np.arange(-.62,.62,V,'f4'); ys=np.arange(-.02,1.98,V,'f4'); zs=np.arange(-.30,.36,V,'f4'); P=np.stack(np.meshgrid(xs,ys,zs,indexing='ij'),-1)
    X,Y,Z=P[...,0],P[...,1],P[...,2]
    # torso
    t=ell(P,(0,.965,-.005),(.168 if f else .16,.12,.118)); t=smin(t,ell(P,(0,1.12,.0),(.122 if f else .146,.15,.098)),.07); t=smin(t,ell(P,(0,1.29,-.002),(.150 if f else .178,.165,.112 if f else .122)),.07); t=smin(t,cap(P,(-sh*.70,1.392,-.015),(sh*.70,1.392,-.015),.050,.050),.075)
    if f: 
        for s in(-1,1): t=smin(t,ell(P,(s*.068,1.285,.082),(.062,.060,.055)),.035)
    if c.get('belly'): t=smin(t,ell(P,(0,1.09,.05),(.145,.13,.10)),.06)
    neck=cap(P,(0,1.40,-.012),(0,1.53,.008),.056 if not f else .047,.053 if not f else .044)
    hd=ell(P,(0,1.655,.004),(.074,.108,.092)); hd=smin(hd,ell(P,(0,1.592,.030),(.053,.056,.060)),.035); hd=smin(hd,ell(P,(0,1.632,.098),(.0115,.024,.019)),.014); hd=smin(hd,ell(P,(0,1.614,.107),(.015,.010,.012)),.010)
    for s in(-1,1): hd=smin(hd,ell(P,(s*.076,1.636,-.004),(.010,.030,.019)),.008)
    hd=smin(hd,ell(P,(0,1.665,.080),(.052,.012,.018)),.018); lips=np.minimum(ell(P,(0,1.5845,.090),(.024,.0055,.012)),ell(P,(0,1.5765,.089),(.021,.0065,.012)))
    skin=smin(smin(t,neck,.04),hd,.03)
    arms=np.full(X.shape,9.,'f4'); sl=np.full(X.shape,9.,'f4'); legs=arms.copy(); pan=arms.copy(); shoe=arms.copy(); sock=arms.copy()
    th=1 if not f else .86
    for n in'LR':
        s=-1 if n=='L' else 1; S,E,W=J['arm'+n],J['fore'+n],J['w'+n]
        a=cap(P,S,E,.047*th,.036*th); a=smin(a,ell(P,np.array(S)+[0,-.02,0],(.050*th,.066,.050*th)),.03); a=smin(a,cap(P,E,np.array(E)*.55+np.array(W)*.45,.037*th,.036*th),.02); a=smin(a,cap(P,np.array(E)*.6+np.array(W)*.4,W,.036*th,.0245*th),.02)
        d=(np.array(W)-np.array(E)); d/=np.linalg.norm(d); H=np.array(W)+d*.055; a=smin(a,ell(P,H,(.018,.047,.036)),.018)
        for i in range(4): 
            z=.027-.018*i; b0=np.array(W)+d*.085+[0,0,z]; b1=b0+d*(.062 if i in(1,2) else .052)+[-s*.010,0,.004]; a=smin(a,cap(P,b0,b1,.0092,.0075),.007)
        a=smin(a,cap(P,np.array(W)+d*.03+[-s*.004,0,.030],np.array(W)+d*.085+[-s*.014,0,.052],.012,.009),.012)
        arms=np.minimum(arms,a)
        k=c['sleeve']; if_=np.array(S)+(np.array(E)-np.array(S))*min(k,1)
        q=cap(P,S,if_,.053*th+.006,.052*th+.006); 
        if k>1: q=smin(q,cap(P,E,np.array(E)+(np.array(W)-np.array(E))*(k-1),.050*th,.043*th),.02)
        cut=((P-if_)@((np.array(E)-np.array(S))/.285)) if k<=1 else ((P-(np.array(E)+(np.array(W)-np.array(E))*(k-1)))@d); q=np.maximum(q,cut); sl=np.minimum(sl,q)
        Lg,K,An=J['leg'+n],J['shin'+n],J['an'+n]
        l=cap(P,Lg,K,.083 if not f else .086,.052); l=smin(l,cap(P,K,(K[0],.33,-.012),.050,.054),.03); l=smin(l,cap(P,(K[0],.33,-.012),An,.053,.034),.03); legs=np.minimum(legs,l)
        ft=smin(cap(P,(K[0],.045,-.045),(K[0]+s*.012,.036,.125),.040,.036),cap(P,An,(K[0],.06,-.03),.043,.043),.03); ft=np.maximum(ft,-(Y-.004)); shoe=np.minimum(shoe,ft-.006)
        yk=c['hem']; pn=smin(cap(P,Lg,K,.098,.074),cap(P,(K[0],K[1],K[2]-.008),(An[0],.12,An[2]-.004),.079,.068),.03); pn=np.maximum(pn,yk-Y); pan=np.minimum(pan,pn)
    skin=smin(skin,arms,.035); skin=smin(skin,legs,.03); skin=np.minimum(skin,lips)
    # clothes
    wr=(nz(P,38,1)*.0035+nz(P,71,2)*.0018)
    shirt=smin(t-.013-.026*np.clip((1.10-Y)/.10,0,1),sl,.028)+wr; shirt=np.maximum(shirt,c.get('shirtlo',.90)-Y); shirt=np.maximum(shirt,-(np.sqrt((X/1.15)**2+(Z-.035)**2+((Y-1.485)*.9)**2)-.082))
    trs=smin(pan,ell(P,(0,.955,-.005),(.180 if f else .172,.115,.130)),.05)+wr; trs=np.maximum(trs,Y-1.035); trs=np.maximum(trs,c['hem']-Y)
    if c.get('skirt'):
        y0=c['skirt']; w=.146+(1.03-Y)*.17; r=np.sqrt((X/1.18)**2+(Z/.95)**2); an=np.arctan2(Z,X); sk=(r-w-.012*np.sin(an*9)*(1.05-Y)*1.6)*.8; sk=np.maximum(np.maximum(sk,y0-Y),Y-1.05); sk=np.maximum(sk,-(np.minimum((w-.012)-r,1.0-Y))*1.0) if False else sk; trs=sk+wr
    parts=[('skin',skin),('shirt',shirt),('pants',trs),('shoes',shoe)]
    h0=ell(P,(0,1.668,-.010),(.0865,.112,.106)); cutf=np.maximum(-(Y-1.655)*.9+(Z-.030)*1.9-.02,-9)
    hair=np.maximum(h0,cutf*.55); hair=np.maximum(hair,1.585-Y); hair=hair+nz(P*np.array([1,.3,1],'f4'),95,4)*.003
    st=c['hair']
    if st=='long': hair=smin(hair,cap(P,(0,1.64,-.062),(0,1.38,-.105),.078,.050),.04)
    if st=='bun': hair=smin(hair,ell(P,(0,1.735,-.095),(.044,.042,.042)),.012)
    if st=='pony': hair=smin(hair,cap(P,(0,1.70,-.11),(0,1.47,-.135),.030,.014),.02)
    if st=='short' or st=='grey': hair=np.maximum(hair,-( .0+ (np.abs(X)*0+ (Y*0-1)) )*0+hair)
    if st: parts.append(('hair',hair))
    if c.get('hat')=='cap':
        hc=np.maximum(ell(P,(0,1.690,-.008),(.093,.095,.112)),1.692-Y); hc=np.maximum(hc,-ell(P,(0,1.68,-.008),(.083,.085,.102))); br=np.maximum(np.maximum(np.abs(Y-1.698+(Z-.09)*.16+X*X*2.2)-.0055,np.sqrt((X*1.0)**2+(Z-.075)**2)-.098),.07-Z); parts.append(('hat',np.minimum(hc,br)))
    if c.get('hat')=='sun':
        cr=np.maximum(ell(P,(0,1.705,-.008),(.093,.095,.108)),1.700-Y); r=np.sqrt(X**2+(Z+.006)**2); brm=np.maximum(np.abs(Y-1.702+r*r*1.0-.012*np.sin(np.arctan2(Z,X)*2))-.006,r-.215); parts.append(('hat',np.minimum(cr,brm)))
    if c.get('glasses'):
        g=np.full(X.shape,9.,'f4')
        for s in(-1,1): g=np.minimum(g,ell(P,(s*.034,1.6445,.0905),(.0285,.021,.013))); g=np.minimum(g,cap(P,(s*.062,1.652,.082),(s*.081,1.648,-.005),.0055,.0055))
        g=np.minimum(g,cap(P,(-.03,1.650,.099),(.03,1.650,.099),.0055,.0055)); parts.append(('glasses',g))
    else:
        e_=np.minimum(ell(P,(-.032,1.6455,.0855),(.0125,.0068,.009)),ell(P,(.032,1.6455,.0855),(.0125,.0068,.009))); br_=np.minimum(cap(P,(-.050,1.664,.078),(-.018,1.667,.090),.0042,.0042),cap(P,(.050,1.664,.078),(.018,1.667,.090),.0042,.0042)); parts.append(('glasses',e_)); parts.append(('hair',br_))
    if c.get('harness'):
        hx=np.maximum(np.maximum(t-.026,-(t-.008)),np.minimum(np.abs(np.abs(X)-.085+(Y-1.3)*.1)-.024,np.abs(Y-1.20)-.022)); hx=np.maximum(hx,1.02-Y); nk=np.maximum(np.sqrt((np.sqrt((X/1.15)**2+(Z+.005)**2)-.108)**2+((Y-1.445-np.abs(Z+.0)*.10))**2)-.030,-9); parts.append(('gear',np.minimum(hx,nk)))
    D=np.stack([p[1] for p in parts]); F=D.min(0); v,tri,n,_=marching_cubes(F,0,spacing=(V,V,V)); v+=np.array([xs[0],ys[0],zs[0]]); 
    ix=np.clip(np.round((v-[xs[0],ys[0],zs[0]])/V).astype(int),0,np.array(X.shape)-1)
    from scipy.ndimage import map_coordinates
    co=((v-[xs[0],ys[0],zs[0]])/V).T; vals=np.stack([map_coordinates(d,co,order=1) for d in D]); mid=vals.argmin(0); names=['skin','shirt','pants','shoes','hair','hat','glasses','gear']; ids=np.array([names.index(parts[i][0]) for i in mid])
    lp=map_coordinates(lips,co,order=1); ids=np.where((ids==0)&(lp<.0015),8,ids)
    # normals from gradient
    g=np.stack(np.gradient(F,V)); nn=np.stack([map_coordinates(q,co,order=1) for q in g],1); nn/=np.linalg.norm(nn,axis=1,keepdims=True)+1e-9
    # crevice darkening: compare smoothed field
    from scipy.ndimage import gaussian_filter
    occ=gaussian_filter((F<0).astype('f4'),4); ao=np.clip(1.55-map_coordinates(occ,co,order=1)*1.45,.35,1)
    # skin weights
    seg={'hips':[(0,.86,0),(0,1.0,0),.13],'spine':[(0,1.08,0),(0,1.18,0),.12],'chest':[(0,1.27,0),(0,1.42,0),.13],'head':[(0,1.53,0),(0,1.72,0),.09]}
    for q in'LR':
        S,E,W=[np.array(J[k+q]) for k in('arm','fore','w')]; s=-1 if q=='L' else 1
        seg['arm'+q]=[S+[s*.02,-.02,0],E,.05];seg['fore'+q]=[E,W+(W-E)*.65,.042];seg['leg'+q]=[(J['leg'+q][0],.84,0),J['shin'+q],.085];seg['shin'+q]=[J['shin'+q],(J['an'+q][0],.03,.05),.06]
    W_=np.stack([np.maximum(cap(v[None],*seg[b][:2],0,0)[0]-seg[b][2],-.03) for b in BONES],1); 
    # no cross-talk between sides
    for i,b in enumerate(BONES):
        if b[-1] in'LR' and b not in('head',): 
            s=-1 if b[-1]=='L' else 1; W_[:,i]+=np.where(v[:,0]*s<-.012,.25,0)
    if c.get('skirt'):
        for i,b in enumerate(BONES):
            if 'shin' in b: W_[:,i]+=np.where(ids==2,.3,0)
    w=np.exp(-W_/.020); w/=w.sum(1,keepdims=True); o=np.argsort(-w,1)[:,:3]; ww=np.take_along_axis(w,o,1); ww/=ww.sum(1,keepdims=True)
    print(c['id'],len(v),len(tri)); return v,nn,ids,ao,o,ww,tri[:,::-1],J
C=[dict(id='skipper',f=0,sleeve=.55,hem=.46,hair='short',hat='cap',glasses=1,harness=1),dict(id='man',f=0,sleeve=1.35,hem=.13,hair='short',glasses=1,belly=1),dict(id='man2',f=0,sleeve=.5,hem=.47,hair='short'),
   dict(id='woman',f=1,sleeve=.42,hem=.60,hair='bun',glasses=1),dict(id='woman2',f=1,sleeve=.28,hem=.55,skirt=.50,hair='long',hat='sun',glasses=1),dict(id='woman3',f=1,sleeve=1.6,hem=.14,hair='pony')]
buf=bytearray(); idx={'bones':BONES,'parent':[-1,0,1,2,2,4,2,6,0,8,0,10],'chars':[]}
for c in C:
    v,n,ids,ao,o,w,tri,J=build(c); e=dict(id=c['id'],f=c['f'],nv=len(v),nt=len(tri),joints=[[round(float(x),4) for x in J[b]] for b in BONES],off={})
    def put(k,a):
        while len(buf)%4: buf.append(0)
        e['off'][k]=len(buf); buf.extend(a.tobytes())
    put('p',np.round(v*16000).astype('<i2')); put('n',np.round(n*127).astype('i1')); put('m',np.stack([ids,np.round(ao*255)],1).astype('u1')); put('b',np.concatenate([o,np.zeros((len(o),1),int)],1).astype('u1')); wq=np.round(w*255).astype(int); wq[:,0]+=255-wq.sum(1); put('w',np.concatenate([wq,np.zeros((len(o),1),int)],1).astype('u1')); put('i',tri.astype('<u2')); idx['chars'].append(e)
    if '--view' in sys.argv:
        import cv2; im=np.full((700,900,3),200,'u1'); pal=np.array([[150,180,225],[230,235,240],[90,70,40],[50,50,60],[30,45,70],[200,215,225],[10,10,10],[30,30,30],[120,130,200]])
        for k,(ax,s,ox) in enumerate(((0,1,150),(2,1,420),(0,-1,700))):
            d=2 if ax==0 else 0; q=np.argsort(v[:,d]*(s if ax==0 else -1)); L=np.clip(n@np.array([.4*s if ax==0 else .3,.6,.7*s if ax==0 else .3]),0,1)*.7+.3
            for i in q: x=int(ox+v[i,ax]*s*330); y=int(660-v[i,1]*330); cv2.circle(im,(x,y),2,tuple(int(z) for z in pal[ids[i]]*L[i]*ao[i]),-1)
        cv2.imwrite(f'/tmp/p_{c["id"]}.png',im)
open(OUT+'/people.bin','wb').write(buf); json.dump(idx,open(OUT+'/people.json','w'),separators=(',',':')); print(len(buf)/1e6,'MB')
