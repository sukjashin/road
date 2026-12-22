#!/usr/bin/env python3
"""결빙지도 선을 실제 도로 위로 맞춘다(맵매칭) → road-match.js

쓰는 법 (driver-data.js 를 새로 만든 뒤):
  pip install pyarrow fsspec aiohttp requests shapely numpy
  python3 tools/match-roads.py

- 도로망: Overture Maps 공개 자료(OpenStreetMap 기반, ODbL). 처음 한 번 전남 범위만 받아 tools/.roads/ 에 저장(약 60MB, 커밋 안 함)
- 1초 자료(점 간격 300m 미만) 주행은 GPS가 정확하므로 그대로 두고, 그 길을 '우선 도로'로 쓴다
- 1분 자료는 1분 평균 위치라 굽은 길에서 안쪽으로 벗어난다 → 근처 1초 자료 길, 없으면 OSM 도로를 따라 다시 그린다
- 직선보다 30% 넘게 돌아가거나 직선에서 크게 벗어나는 길은 잘못 맞춘 것으로 보고 직선 그대로 둔다
"""
import os, sys, json, subprocess
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WORK = os.path.join(ROOT, 'tools', '.roads'); os.makedirs(WORK, exist_ok=True); os.chdir(WORK)
os.makedirs('roads', exist_ok=True)
# 관측 경로 꺼내기
subprocess.run(['node', '-e', "const D=new Function(require('fs').readFileSync(process.argv[1],'utf8')+';return DRIVER_DATA')();require('fs').writeFileSync('roads/tracks.json',JSON.stringify(D.tracks.map(t=>({key:t.date+' '+t.pts[0][4],pts:t.pts}))))", os.path.join(ROOT, 'driver-data.js')], check=True)

# ---- 1) 도로망 받기 (한 번만) ----
if not os.path.exists('roads/jn.parquet'):
    def _download():
        import fsspec, pyarrow.parquet as pq, re, requests, concurrent.futures as cf, pyarrow as pa, os
        B='https://overturemaps-us-west-2.s3.amazonaws.com/'
        keys=re.findall(r'<Key>([^<]*)', requests.get(B+'?list-type=2&prefix=release/2026-11-18.0/theme=transportation/type=segment/').text)
        fs=fsspec.filesystem('https')
        X0,X1,Y0,Y1=125.9,128.0,34.2,35.6
        def stats(rg, name):
            s=None
            for i in range(rg.num_columns):
                c=rg.column(i)
                if c.path_in_schema==name: return c.statistics
        def scan(k):
            f=pq.ParquetFile(fs.open(B+k, block_size=1<<20))
            md=f.metadata; hits=[]
            for r in range(md.num_row_groups):
                rg=md.row_group(r)
                xmin=stats(rg,'bbox.xmin'); xmax=stats(rg,'bbox.xmax'); ymin=stats(rg,'bbox.ymin'); ymax=stats(rg,'bbox.ymax')
                if xmin.min<=X1 and xmax.max>=X0 and ymin.min<=Y1 and ymax.max>=Y0: hits.append(r)
            return k,hits
        res=list(cf.ThreadPoolExecutor(16).map(scan, keys))
        tot=sum(len(h) for k,h in res); print('row groups',tot)
        hits=[[k,h] for k,h in res if h]
        
        import fsspec, pyarrow.parquet as pq, pyarrow.compute as pc, pyarrow as pa, json, concurrent.futures as cf
        B='https://overturemaps-us-west-2.s3.amazonaws.com/'; fs=fsspec.filesystem('https')
        
        X0,X1,Y0,Y1=125.9,128.0,34.2,35.6
        CL={'motorway','trunk','primary','secondary','tertiary','residential','unclassified','living_street','service'}
        def get(job):
            k,r=job
            f=pq.ParquetFile(fs.open(B+k, block_size=8<<20))
            t=f.read_row_group(r, columns=['id','subtype','class','bbox','geometry'])
            b=t.column('bbox').combine_chunks()
            m=pc.and_(pc.and_(pc.less_equal(b.field('xmin'),X1),pc.greater_equal(b.field('xmax'),X0)),pc.and_(pc.less_equal(b.field('ymin'),Y1),pc.greater_equal(b.field('ymax'),Y0)))
            m=pc.and_(m,pc.equal(t.column('subtype'),'road'))
            t=t.filter(m)
            return t.select(['id','class','geometry'])
        jobs=[(k,r) for k,h in hits for r in h]
        ts=list(cf.ThreadPoolExecutor(8).map(get,jobs))
        t=pa.concat_tables(ts); print(t.num_rows)
        pq.write_table(t,'roads/jn.parquet')
        print(pc.value_counts(t.column('class')).to_pylist()[:15])
    _download()

# ---- 2) 맵매칭 ----
def _match():
    import json, math, heapq, pyarrow.parquet as pq, shapely, numpy as np, collections
    T=json.load(open('roads/tracks.json'))
    t=pq.read_table('roads/jn.parquet').to_pydict()
    KEEP={'motorway','trunk','primary','secondary','tertiary','unclassified','residential','motorway_link','trunk_link','primary_link','secondary_link'}
    PEN={'service':2.0,'residential':1.4,'living_street':1.6,'unclassified':1.1}
    def km(a,b,c,d):
        r=math.pi/180; return 6371*math.hypot((c-a)*r,(d-b)*r*math.cos((a+c)/2*r))
    # 관측 근처 1.5km 칸만
    C=0.01; near=set()
    for tr in T:
        for p in tr['pts']:
            cy,cx=int(math.floor(p[0]/C)),int(math.floor(p[1]/C))
            for dy in (-1,0,1):
                for dx in (-1,0,1): near.add((cy+dy,cx+dx))
    geoms=shapely.from_wkb(t['geometry'])
    nid={}; coords=[]; adj=collections.defaultdict(list); edges=[]
    def node(x,y):
        k=(round(y,6),round(x,6))
        if k not in nid: nid[k]=len(coords); coords.append(k)
        return nid[k]
    for g,cl in zip(geoms,t['class']):
        if cl not in KEEP or g is None: continue
        xy=shapely.get_coordinates(g)
        if not any((int(math.floor(y/C)),int(math.floor(x/C))) in near for x,y in xy[::max(1,len(xy)//4)]): continue
        pen=PEN.get(cl,1.0); prev=None
        for x,y in xy:
            n=node(x,y)
            if prev is not None and prev!=n:
                a,b=coords[prev],coords[n]; w=km(a[0],a[1],b[0],b[1])
                adj[prev].append((n,w*pen,w)); adj[n].append((prev,w*pen,w)); edges.append((prev,n,pen))
            prev=n
    # 1초 자료(점 간격 300m 미만) 주행은 GPS가 정확하므로 그대로 두고, 그 길을 '우선 도로'로 그래프에 넣는다
    def spacing(P):
        L=n=0
        for i in range(1,len(P)):
            d=km(P[i-1][0],P[i-1][1],P[i][0],P[i][1])
            if d<3: L+=d; n+=1
        return L/n if n else 9
    DENSE={tr['key'] for tr in T if spacing(tr['pts'])<.3}
    print('1초 자료 주행',sorted(DENSE))
    osm_n=len(coords)
    OG=0.001; ogrid=collections.defaultdict(list)
    for n in range(osm_n):
        a_=coords[n]; ogrid[(int(math.floor(a_[0]/OG)),int(math.floor(a_[1]/OG)))].append(n)
    def near_osm(lat,lon,R=.04):
        best=None; cy,cx=int(math.floor(lat/OG)),int(math.floor(lon/OG))
        for dy in (-1,0,1):
            for dx in (-1,0,1):
                for n in ogrid.get((cy+dy,cx+dx),()):
                    d=km(lat,lon,*coords[n])
                    if d<R and (not best or d<best[0]): best=(d,n)
        return best
    for tr in T:
        if tr['key'] not in DENSE: continue
        prev=None; P=tr['pts']
        for j,p in enumerate(P):
            n=node(p[1],p[0])
            o=near_osm(p[0],p[1])
            if o: adj[n].append((o[1],o[0],o[0])); adj[o[1]].append((n,o[0],o[0]))
            if prev is not None and prev!=n and not p[5]:
                a_,b_=coords[prev],coords[n]; w=km(a_[0],a_[1],b_[0],b_[1])
                if w<1: adj[prev].append((n,w*.8,w)); adj[n].append((prev,w*.8,w)); edges.append((prev,n,.8))
            prev=n
    print('nodes',len(coords),'edges',len(edges))
    G=0.004; eg=collections.defaultdict(list)
    for ei,(u,v,pen) in enumerate(edges):
        a,b=coords[u],coords[v]
        for yy in range(int(math.floor(min(a[0],b[0])/G)),int(math.floor(max(a[0],b[0])/G))+1):
            for xx in range(int(math.floor(min(a[1],b[1])/G)),int(math.floor(max(a[1],b[1])/G))+1): eg[(yy,xx)].append(ei)
    def proj(lat,lon,R=.25):
        out=[]; cy,cx=int(math.floor(lat/G)),int(math.floor(lon/G)); seen=set(); c=math.cos(lat*math.pi/180)
        for dy in (-1,0,1):
            for dx in (-1,0,1):
                for ei in eg.get((cy+dy,cx+dx),()):
                    if ei in seen: continue
                    seen.add(ei); u,v,pen=edges[ei]; a,b=coords[u],coords[v]
                    ax,ay,bx,by,px,py=a[1]*c,a[0],b[1]*c,b[0],lon*c,lat
                    dx_,dy_=bx-ax,by-ay; L2=dx_*dx_+dy_*dy_
                    tt=max(0,min(1,((px-ax)*dx_+(py-ay)*dy_)/L2)) if L2 else 0
                    d=111.2*math.hypot(px-ax-tt*dx_,py-ay-tt*dy_)
                    if d<R: out.append((d,ei,tt))
        out.sort(); return out[:5]
    def ppoint(ei,tt):
        u,v,_=edges[ei]; a,b=coords[u],coords[v]; return (a[0]+(b[0]-a[0])*tt, a[1]+(b[1]-a[1])*tt)
    def route(c1,c2,limit):
        (d1,e1,t1),(d2,e2,t2)=c1,c2
        u1,v1,_=edges[e1]; u2,v2,_=edges[e2]; P1=ppoint(e1,t1); P2=ppoint(e2,t2)
        if e1==e2: return km(*P1,*P2),[P1,P2]
        src={u1:km(*P1,*coords[u1]), v1:km(*P1,*coords[v1])}
        tgt={u2:km(*P2,*coords[u2]), v2:km(*P2,*coords[v2])}
        dist={}; prev={}; h=[]
        for n,w in src.items(): dist[n]=w; prev[n]=None; heapq.heappush(h,(w,n))
        best=None
        while h:
            d,n=heapq.heappop(h)
            if d>dist.get(n,1e9): continue
            if d>limit: break
            if best and d>=best[0]: break
            if n in tgt:
                tot=d+tgt[n]
                if not best or tot<best[0]: best=(tot,n)
            for m,w,_ in adj[n]:
                nd=d+w
                if nd<dist.get(m,1e9): dist[m]=nd; prev[m]=n; heapq.heappush(h,(nd,m))
        if not best: return None
        path=[]; n=best[1]
        while n is not None: path.append(coords[n]); n=prev[n]
        path.reverse(); return best[0],[P1]+path+[P2]
    def maxdev(path,p,q):
        c=math.cos(p[0]*math.pi/180); ax,ay,bx,by=p[1]*c,p[0],q[1]*c,q[0]; dx,dy=bx-ax,by-ay; L2=dx*dx+dy*dy or 1e-12; m=0
        for la,lo in path:
            px,py=lo*c,la; t=max(0,min(1,((px-ax)*dx+(py-ay)*dy)/L2)); m=max(m,111.2*math.hypot(px-ax-t*dx,py-ay-t*dy))
        return m
    def backtrack(path,p,q):
        # 경로가 진행 방향 반대로 되돌아간 거리(km) — 고리·되돌이 경로 걸러내기
        c=math.cos(p[0]*math.pi/180); ax,ay=p[1]*c,p[0]; dx,dy=q[1]*c-ax,q[0]-ay; L=math.hypot(dx,dy) or 1e-12; best=-1e9; back=0
        for la,lo in path:
            t=((lo*c-ax)*dx+(la-ay)*dy)/L*111.2
            if t<best: back=max(back,best-t)
            best=max(best,t)
        return back
    def plen(path): return sum(km(*path[i-1],*path[i]) for i in range(1,len(path)))
    OUT={}; stats=collections.Counter()
    for tr in T:
        P=tr['pts']; res={}; snap={}; cur=None
        if tr['key'] in DENSE: OUT[tr['key']]={'m':{},'s':{}}; continue
        for i in range(1,len(P)):
            p,q=P[i-1],P[i]
            if q[5]: cur=None; continue
            d=km(p[0],p[1],q[0],q[1])
            if d<.12 or d>3: cur=None; stats['skip']+=1; continue   # 짧은 구간은 그대로(직선과 도로 차이 작음)
            c1=[cur] if cur else proj(p[0],p[1]); c2=proj(q[0],q[1])
            if not c1 or not c2: cur=None; stats['nocand']+=1; continue
            best=None
            for a in c1:
                for b in c2:
                    r=route(a,b,2*d+.5)
                    if not r: continue
                    L=plen(r[1]); score=r[0]+3*(a[0]*edges[a[1]][2]+b[0]*edges[b[1]][2])+2*max(0,L-d)
                    if L<=1.3*d+.15 and maxdev(r[1],p,q)<=max(.25*d,.1)+.5*(a[0]+b[0]) and backtrack(r[1],p,q)<.08 and (not best or score<best[0]): best=(score,b,r[1])
            if not best: cur=None; stats['noroute']+=1; continue
            cur=best[1]; path=best[2]
            snap[i-1]=[round(path[0][0],5),round(path[0][1],5)]; snap[i]=[round(path[-1][0],5),round(path[-1][1],5)]
            # 단순화: 15m 미만 굽힘은 버림
            g=shapely.simplify(shapely.LineString([(y,x) for x,y in path]),0.00012)
            mid=[(round(y,5),round(x,5)) for x,y in shapely.get_coordinates(g)[1:-1]]
            if mid: res[i]=mid; stats['matched']+=1
            else: stats['straight']+=1
        OUT[tr['key']]={'m':res,'s':snap}
    print(stats)
    json.dump(OUT,open('roads/match.json','w'),separators=(',',':'))
_match()

# ---- 3) road-match.js 쓰기 ----
import json,math
M=json.load(open('roads/match.json')); T={t['key']:t['pts'] for t in json.load(open('roads/tracks.json'))}
def km(a,b,c,d):
    r=math.pi/180; return 6371*math.hypot((c-a)*r,(d-b)*r*math.cos((a+c)/2*r))
out={}
for k,v in M.items():
    P=T[k]; s={i:[round((la-P[int(i)][0])*1e5),round((lo-P[int(i)][1])*1e5)] for i,(la,lo) in v['s'].items() if km(la,lo,P[int(i)][0],P[int(i)][1])>.015}
    m={}
    for i,pts in v['m'].items():
        b=P[int(i)-1]; m[i]=[x for la,lo in pts for x in (round((la-b[0])*1e5),round((lo-b[1])*1e5))]
    out[k]={'m':m,'s':s}
js='/* 관측 점을 실제 도로 위로 맞춘 결과(맵매칭) — tools/match-roads.py 로 만든다. 도로망: Overture Maps(OpenStreetMap 기반, ODbL)\n   m: 점 i 앞에 끼워 넣을 도로 모양 점(앞 점 기준 1e-5도 차이), s: 점 i를 옮길 도로 위 위치(원래 점 기준 1e-5도 차이) */\nconst ROAD_MATCH = '+json.dumps(out,separators=(',',':'))+';\n'
open(os.path.join(ROOT,'road-match.js'),'w').write(js); print(len(js))
