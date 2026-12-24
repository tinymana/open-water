#!/usr/bin/env python3
"""Bake open geographic data into streamed Open Waters tiles.
Inputs (in GEO dir): GSHHG full-res coastlines (basemap-data-hires wheel, LGPL),
Natural Earth 10m bathymetry contours (public domain), Patterson elevation bump map (public domain).
Output: world/*.png  (16-bit decimetre/metre heights, delta-coded, hi byte plane above lo byte plane)
        world/index.json (tiles + regions + ports with verified, reachable berths)
Mountain shapes on region tiles are modelled from surveyed summit positions/heights plus ridge noise."""
import sys,json,os,numpy as np,cv2
from PIL import Image,ImageDraw
from collections import deque
from skimage.graph import MCP_Geometric
GEO=sys.argv[1]; OUT=sys.argv[2]; os.makedirs(OUT,exist_ok=True)
D=GEO+'/mpl_toolkits/basemap_data/'
meta=[l.split() for l in open(D+'gshhsmeta_f.dat')]
dat=np.memmap(D+'gshhs_f.dat',dtype='<f4',mode='r')
print('polys',len(meta))
bath={n:json.load(open(f'{GEO}/ne/{f}.json')) for n,f in {200:'K_200',1000:'J_1000',2000:'I_2000',3000:'H_3000',4000:'G_4000',5000:'F_5000',6000:'E_6000'}.items()}
def polys(level,box):
    w,s,e,n=box
    for m in meta:
        if int(m[0])!=level: continue
        if float(m[4])<s or float(m[3])>n: continue
        a=np.array(dat[int(m[5])//4:(int(m[5])+int(m[6]))//4]).reshape(-1,2)
        lo,hi=a[:,0].min(),a[:,0].max()
        for off in(-360,0,360):
            if hi+off>=w and lo+off<=e: yield a+np.array([off,0],'f4')
def raster(it,box,W,H):
    w,s,e,n=box; im=Image.new('L',(W,H),0); d=ImageDraw.Draw(im)
    for a,v in it:
        p=np.empty_like(a); p[:,0]=(a[:,0]-w)/(e-w)*W; p[:,1]=(n-a[:,1])/(n-s)*H
        if len(p)>2: d.polygon(p.ravel().tolist(),fill=v)
    return np.asarray(im)
def neraster(n_,box,W,H):
    w,s,e,n=box; im=Image.new('L',(W,H),0); d=ImageDraw.Draw(im)
    def put(rings):
        for i,r in enumerate(rings):
            a=np.asarray(r,'f8')
            if a[:,0].max()<w or a[:,0].min()>e or a[:,1].max()<s or a[:,1].min()>n: 
                if i==0: return
                continue
            q=np.stack([(a[:,0]-w)/(e-w)*W,(n-a[:,1])/(n-s)*H],1)
            d.polygon(q.ravel().tolist(),fill=0 if i else 1)
    for f in bath[n_]['features']:
        g=f['geometry']
        if g is None: continue
        for r in ([g['coordinates']] if g['type']=='Polygon' else g['coordinates']): put(r)
    return np.asarray(im)
def edt(mask): return cv2.distanceTransform(mask.astype('u1'),cv2.DIST_L2,5)
def vnoise(W,H,cell,rng):
    g=rng.random((int(H/cell)+4,int(W/cell)+4),dtype='f4')*2-1
    k=cell; M=np.float32([[k,0,-k*1.5],[0,k,-k*1.5]])
    return cv2.warpAffine(g,M,(W,H),flags=cv2.INTER_CUBIC,borderMode=cv2.BORDER_REFLECT)
def ridged(W,H,cell,octs,seed):
    rng=np.random.default_rng(seed); out=np.zeros((H,W),'f4'); amp=1; tot=0; prev=1
    for o in range(octs):
        r=1-np.abs(vnoise(W,H,max(cell/2**o,2),rng))*1.6; r=np.clip(r,0,1)**2
        out+=r*amp*prev; prev=np.clip(r*1.3,0,1); tot+=amp; amp*=.5
    return out/tot*1.6
def save(name,a):
    a=np.round(a).astype('i4'); 
    d=np.diff(a,axis=1,prepend=0); d[:,0]=np.diff(a[:,0],prepend=0)
    z=((d<<1)^(d>>31)).astype('u4')&0xffff
    Image.fromarray(np.vstack([(z>>8).astype('u1'),(z&255).astype('u1')]),'L').save(f'{OUT}/{name}.png',compress_level=9)
bump=cv2.imread(GEO+'/bump.jpg',0).astype('f4')
def bumpm(lon,lat):   # metres; calibrated on known massifs
    x=((lon+180)%360)/360*4096-.5; y=(90-lat)/180*2048-.5
    return cv2.remap(bump,x.astype('f4'),y.astype('f4'),cv2.INTER_CUBIC,borderMode=cv2.BORDER_WRAP)
for nm,la,lo in(('Tibet',33,88),('Baldy',34.29,-117.65),('MLoa',19.47,-155.6),('Denver',39.7,-105),('sea',0,-150),('Paris',48.8,2.3)): print(nm,bumpm(np.float32([[lo]]),np.float32([[la]]))[0,0])

def ocean_depth(dcoast,box,W,H,mpp,shelf):
    """depth (m, positive) from distance to coast blended through real depth contours"""
    depth=np.minimum(shelf['a']*np.maximum(dcoast,0)**shelf['p'],185)
    prev=None; lvls=[200,1000,2000,3000,4000,5000,6000]
    masks={}
    for l in lvls:
        m=neraster(l,box,W,H)
        if m.any(): masks[l]=m
    seq=[l for l in lvls if l in masks]
    for i,l in enumerate(seq):
        m=masks[l].astype(bool)
        inn=edt(m)*mpp                      # distance inside this contour
        if i==0:
            out=edt(~m)*mpp if m.any() else None
            t=dcoast/np.maximum(dcoast+out,1); shelfd=l*t**1.7
            near_=np.minimum(depth,shelf.get('floor',0))   # wide island shelves stay deep in the sounds between islands
            depth=np.where(m,depth,np.minimum(np.maximum(np.maximum(np.minimum(depth,shelfd*1.4),near_),shelfd*.55),l))
        if i+1<len(seq):
            o2=edt(~masks[seq[i+1]].astype(bool))*mpp
            t=inn/np.maximum(inn+o2,1); d=l+(seq[i+1]-l)*t
        else: d=l+np.minimum(inn*.012,700)
        w=np.clip(dcoast/1500,0,1)
        depth=np.where(m,np.maximum(depth,d*w+depth*(1-w)) ,depth)
    return depth
exec(open(os.path.dirname(os.path.abspath(__file__))+'/regions.py').read())
index={'global':{'file':'global','w':2881,'h':1441,'scale':1},'tiles':{},'regions':[]}
def bake_region(R):
    PD=2048; w,s,e,n=R['box']; mid=(s+n)/2; cl=np.cos(np.radians(mid))
    W=int(round((e-w)*PD)); H=int(round((n-s)*PD))
    m=.06; BB=(w-m/cl,s-m,e+m/cl,n+m)
    h2=int((BB[3]-BB[1])*PD*1.6); w2=int((BB[2]-BB[0])*PD*1.6*cl); mpp=111320*(BB[3]-BB[1])/h2
    print(R['id'],'raster',w2,h2,'mpp',round(mpp,1))
    land=raster(((a,1) for a in polys(1,BB)),BB,w2,h2)
    dl=edt(land); ds=edt(1-land); sd=((dl-ds)*mpp).astype('f4'); del dl,ds
    # work at final grid (isotropic, half res of raster) for the heavy fields
    h1,w1=h2//2,w2//2; mp=mpp*2
    sd1=cv2.resize(sd,(w1,h1),interpolation=cv2.INTER_AREA); del sd
    land1=sd1>0
    yy,xx=np.mgrid[0:h1,0:w1].astype('f4'); lon=BB[0]+(xx+.5)/w1*(BB[2]-BB[0]); lat=BB[3]-(yy+.5)/h1*(BB[3]-BB[1])
    P=np.zeros((h1,w1),'f4')
    wn=np.random.default_rng(5); wx=vnoise(w1,h1,60,wn)*900+vnoise(w1,h1,22,wn)*350; wy=vnoise(w1,h1,60,wn)*900+vnoise(w1,h1,22,wn)*350
    for (la,lo,hh,k) in R['peaks']:
        rad=hh*k; r=np.hypot((lon-lo)*111320*cl+wx*min(1,rad/3000),(lat-la)*111320+wy*min(1,rad/3000))
        P+= (hh*np.exp(-(r/rad)**1.25))**4
    P=P**.25
    b=np.maximum(bumpm(lon,lat)-R['b0'],0)*R['bk']; b=cv2.GaussianBlur(b,(0,0),12)
    rg=ridged(w1,h1,2600/mp,5,7); big=ridged(w1,h1,9000/mp,4,11)
    peakness=np.clip(P/ (P.max()+1),0,1)
    HH=np.maximum(P*(.66+.42*rg), b*(.35+.8*big*(.6+.5*rg)))
    d=np.maximum(sd1,0)
    ramp=1-np.exp(-d/R['ramp']); HH=HH*ramp+np.minimum(d*.035,14)+1.2
    if R.get('cliff'): HH+= np.clip((HH-10)/30,0,1)*R['cliff']*np.clip(d/70,0,1)*(.4+.8*rg)
    dep=ocean_depth(np.maximum(-sd1,0),BB,w1,h1,mp,R['shelf'])
    dep*=1+.18*vnoise(w1,h1,14,wn)*np.clip(dep/8,0,1)
    Z=np.where(land1,np.maximum(HH,.3),-np.maximum(dep,.3)).astype('f4')
    # near the waterline use the signed distance itself so the shoreline stays smooth
    k=np.clip(np.abs(sd1)/45,0,1); Z=Z*k+(sd1*.06)*(1-k)
    del HH,P,b,rg,big,dep,wx,wy
    # dredge each real harbour, then keep only water connected to the open sea
    sea=cv2.erode((sd1<-60).astype('u1'),np.ones((3,3),'u1')); nl,lab=cv2.connectedComponents(sea,connectivity=4); main=np.argmax(np.bincount(lab[lab>0])); near_={}
    for p in R['ports']:
        px=(p[2]-BB[0])/(BB[2]-BB[0])*w1; py=(BB[3]-p[1])/(BB[3]-BB[1])*h1
        r2=np.hypot(xx-px,yy-py)*mp; r2=np.where(lab==main,r2+np.abs(-sd1-130)*2,1e12); cy,cx=np.unravel_index(np.argmin(r2),r2.shape)
        g=np.hypot(xx-cx,yy-cy)*mp; f=np.clip((1500-g)/500,0,1); want=np.minimum(8.,np.maximum(-sd1-12,0)*.075)
        Z=np.where((sd1<0)&(f>0),np.minimum(Z,-want*f),Z)
    q=Z<-2.4; q=(q&(sd1<-75)).astype('u1')
    nl,lab=cv2.connectedComponents(q,connectivity=4); main=np.argmax(np.bincount(lab[lab>0])); 
    ports=[]
    for p in R['ports']:
        px=(p[2]-BB[0])/(BB[2]-BB[0])*w1; py=(BB[3]-p[1])/(BB[3]-BB[1])*h1
        r2=np.hypot(xx-px,yy-py); want=125
        # berth: connected water near shore, close to the real harbour
        cost=np.where((lab==main),r2*mp+np.abs(-sd1-want)*3,1e12)
        j=np.unravel_index(np.argmin(cost),cost.shape); cy,cx=j
        # shore direction = gradient of signed distance (toward land)
        sm=cv2.GaussianBlur(sd1[max(0,cy-40):cy+41,max(0,cx-40):cx+41],(0,0),5); c=(min(cy,40),min(cx,40))
        gx=sm[c[0],c[1]+2]-sm[c[0],c[1]-2]; gy=sm[c[0]+2,c[1]]-sm[c[0]-2,c[1]]
        brg=float(np.degrees(np.arctan2(gx,-gy))%360)
        q_=dict(id=p[0].lower().replace(' ','-').replace('.',''),name=p[0],lat=round(float(lat[cy,cx]),6),lon=round(float(lon[cy,cx]),6),shore=round(brg,1),off=round(float(-sd1[cy,cx])),depth=round(float(-Z[cy,cx]),1),region=R['id'],size=p[3],info=p[4])
        print('  ',q_['name'],q_['off'],'m off, moved',round(float(r2[cy,cx]*mp)),'m, depth',q_['depth'],'shore',brg); ports.append(q_)
    # a dredged entrance channel from every berth to deep open water; its points are the pilot's first waypoints
    deep=((Z<-10)&(sd1<-420)).astype('u1'); nl,lab=cv2.connectedComponents(deep,connectivity=4); main=np.argmax(np.bincount(lab[lab>0])); deep=lab==main
    for q_ in ports:
        cx=(q_['lon']-BB[0])/(BB[2]-BB[0])*w1; cy=(BB[3]-q_['lat'])/(BB[3]-BB[1])*h1; a=np.radians(q_['shore']+180); c0=(int(round(cy)),int(round(cx)))
        best=None
        for da in(0,-20,20,-40,40,-60,60):
            b_=a+np.radians(da); x1=cx+np.sin(b_)*330/mp; y1=cy-np.cos(b_)*330/mp; o=-sd1[int(round(y1)),int(round(x1))]-abs(da)*1.5
            if best is None or o>best[0]: best=(o,int(round(y1)),int(round(x1)))
        R_=330; ya,yb=max(0,c0[0]-R_),min(h1,c0[0]+R_+1); xa,xb=max(0,c0[1]-R_),min(w1,c0[1]+R_+1)
        sw=-sd1[ya:yb,xa:xb]; zw=-Z[ya:yb,xa:xb]
        cost=np.where(sw<50,-1,1+3.5*np.clip((10-zw)/10,0,1)+4*np.clip((230-sw)/180,0,1)); st=(best[1]-ya,best[2]-xa); cost[st]=max(cost[st],1)
        g=MCP_Geometric(cost); cum,_=g.find_costs([st]); cum=np.where(deep[ya:yb,xa:xb]&(cost>0),cum,np.inf); e_=np.unravel_index(np.argmin(cum),cum.shape)
        if not np.isfinite(cum[e_]): print('   NO CHANNEL',q_['name']); q_['chan']=[]; continue
        path=np.array(g.traceback(e_))+[ya,xa]
        line=np.ones((yb-ya,xb-xa),'u1'); pts_=np.vstack([[c0],path])[:,::-1]-[xa,ya]; cv2.polylines(line,[pts_.astype('i4').reshape(-1,1,2)],False,0,1)
        dl=cv2.distanceTransform(line,cv2.DIST_L2,5)*mp; want=np.minimum(np.clip((260-dl)/110,0,1)*9.5,np.maximum(sw-14,0)*.11)
        Z[ya:yb,xa:xb]=np.where(sw>0,np.minimum(Z[ya:yb,xa:xb],-want),Z[ya:yb,xa:xb])
        sm=path.astype('f8')
        for _ in range(6): sm[1:-1]=(sm[:-2]+sm[1:-1]*2+sm[2:])/4
        rd=cv2.approxPolyDP(sm[:,::-1].astype('f4').reshape(-1,1,2),1.1,False).reshape(-1,2)
        q_['chan']=[[round(float(BB[3]-(y+.5)/h1*(BB[3]-BB[1])),5),round(float(BB[0]+(x+.5)/w1*(BB[2]-BB[0])),5)] for x,y in rd]
        print('   channel',q_['name'],len(rd),'pts',round(len(path)*mp),'m, shoalest',round(float(min(-Z[int(y),int(x)] for y,x in path)),1))
    # flatten land behind ports for a town
    for q_ in ports:
        a=np.radians(q_['shore']); X=(lon-q_['lon'])*111320*cl-np.sin(a)*q_['off']*1.6; Y=(lat-q_['lat'])*111320-np.cos(a)*q_['off']*1.6
        g=np.exp(-(X*X+Y*Y)/(2*260**2)); tgt=3+np.minimum(np.maximum(sd1,0)*.07,18); Z=np.where(Z>tgt,Z*(1-g*.72)+tgt*g*.72,Z)
    def sample(lo0,la0,span,N):
        lo=np.linspace(lo0,lo0+span,N+1,dtype='f8'); la=np.linspace(la0+span,la0,N+1,dtype='f8')
        X,Y=np.meshgrid((lo-BB[0])/(BB[2]-BB[0])*w1-.5,(BB[3]-la)/(BB[3]-BB[1])*h1-.5)
        return cv2.remap(Z,X.astype('f4'),Y.astype('f4'),cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE)
    pts=[(q_['lon'],q_['lat']) for q_ in ports]+[(x[2],x[1]) for x in R['pois']]
    keys=[]
    for i in range(int(round(w)),int(round(e))+1):
        pass
    fine=0
    y=s
    while y<n-1e-6:
        x=w
        while x<e-1e-6:
            t=sample(x,y,.25,512); near=min(np.hypot((x+.125-a)*cl,y+.125-b_) for a,b_ in pts)
            if t.max()>.3 and t.min()<-.3 and (near<.27 or (R.get('islands') and t.mean()<0)):
                nm=f"f_{round(x*4)}_{round(y*4)}"; save(nm,np.clip(t*10,-32000,32000)); index['tiles'][nm]=1; fine+=1
            x+=.25
        y+=.25
    y=np.floor(s)
    # coarse region sheet
    xs=int(np.ceil((e-w)*256))+1; ys=int(np.ceil((n-s)*256))+1
    lo=np.linspace(w,e,xs); la=np.linspace(n,s,ys); X,Y=np.meshgrid((lo-BB[0])/(BB[2]-BB[0])*w1-.5,(BB[3]-la)/(BB[3]-BB[1])*h1-.5)
    zs=cv2.GaussianBlur(Z,(0,0),2.2); zs=np.where(Z>0,np.maximum(zs,.5),zs)
    t=cv2.remap(zs,X.astype('f4'),Y.astype('f4'),cv2.INTER_LINEAR); save('r_'+R['id'],np.clip(t,-32000,32000))
    index['regions'].append(dict(id=R['id'],name=R['name'],box=R['box'],w=xs,h=ys,biome=R['biome'],climate=R['climate'],tz=R['tz'],ports=ports,pois=[dict(name=p[0],lat=p[1],lon=p[2],kind=p[3],text=p[4]) for p in R['pois']],blurb=R['blurb'],peaks=[p[:3] for p in R['peaks']]))
    print('  fine tiles',fine)
    v=np.clip(Z[::max(1,h1//900),::max(1,h1//900)],-200,2500); im=np.zeros(v.shape+(3,),'u1'); im[...,0]=np.where(v<0,200+v/2,40); im[...,1]=np.where(v<0,160+v/2,90+v/18); im[...,2]=np.where(v<0,90,70+v/14); cv2.imwrite(f'/tmp/{R["id"]}.png',im)
ONLY=sys.argv[3].split(',') if len(sys.argv)>3 else None   # optional: rebake just these regions into an existing world folder
if ONLY:
    old=json.load(open(OUT+'/index.json')); index['tiles']=old['tiles']; done={}
    for R in REGIONS:
        if R['id'] in ONLY: index['regions']=[]; bake_region(R); done[R['id']]=index['regions'][0]
    ids=[r['id'] for r in old['regions']]; index['regions']=[done.get(i) or next(r for r in old['regions'] if r['id']==i) for i in ids]
    json.dump(index,open(OUT+'/index.json','w'),separators=(',',':')); sys.exit()
for R in REGIONS: bake_region(R)
# --- global sheet, 1/8 degree
box=(-180,-90,180,90); S=3
W,H=2881*S,1441*S
hd=D
def gp():
    for m in meta:
        if int(m[0])!=1 or float(m[1])<8: continue
        a=np.array(dat[int(m[5])//4:(int(m[5])+int(m[6]))//4]).reshape(-1,2)[::3]
        for off in(-360,0,360):
            if a[:,0].max()+off>=-180 and a[:,0].min()+off<=180 and len(a)>2: yield a+np.array([off,0],'f4'),1
land=raster(gp(),box,W,H).copy(); land[int(H*.944):]=1
cov=cv2.resize(land.astype('f4'),(2881,1441),interpolation=cv2.INTER_AREA)
l=(cov>.3); sd=(edt(l)-edt(~l)); mpp=13900
lon,lat=np.meshgrid(np.linspace(-180,180,2881,dtype='f4'),np.linspace(90,-90,1441,dtype='f4'))
b=np.maximum(bumpm(lon,lat)-R['b0'],0)*28
dep=ocean_depth(np.maximum(-sd,0)*mpp,box,2881,1441,mpp,dict(a=.25,p=.62))
Z=np.where(l,np.maximum(b,6)+4,-np.maximum(dep,6)); save('global',Z)
json.dump(index,open(OUT+'/index.json','w'),separators=(',',':'))
print('total MB',sum(os.path.getsize(OUT+'/'+f) for f in os.listdir(OUT))/1e6,len(os.listdir(OUT)))
