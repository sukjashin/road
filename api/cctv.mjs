// GET /api/cctv?minX=126.7&minY=35.0&maxX=127.0&maxY=35.3 — 지도에 보이는 범위의 도로 CCTV (VWorld 2D 데이터 API)
// 환경변수: VWORLD_KEY(VWorld 인증키), VWORLD_DOMAIN(키를 발급받을 때 등록한 서비스 주소, 예: https://road-murex.vercel.app)
//           VWORLD_CCTV_DATA(선택, 데이터 코드 — 기본 LT_P_UTISCCTV)
// GET /api/cctv?diag=1 — VWorld 응답 상태와 첫 자료의 항목 이름을 보여 준다 (인증키 값은 보여 주지 않음)
import { reply } from './_lib/kma.mjs';

const API = 'https://api.vworld.kr/req/data';
const pick = (o, names) => { for(const n of names){ const k = Object.keys(o).find(x => x.toLowerCase() === n); if(k && o[k] != null && o[k] !== '') return o[k]; } return null; };

function box(sp){
  const v = ['minX', 'minY', 'maxX', 'maxY'].map(k => +sp.get(k));
  if(v.some(isNaN)) return [125.0, 33.9, 127.9, 35.6];   // 범위가 없으면 전남광주 전체
  const [x1, y1, x2, y2] = v;
  if(x2 - x1 > 3 || y2 - y1 > 3) return null;           // 너무 넓은 범위는 막는다
  return v;
}

async function vworld(bbox, page = 1){
  const u = new URL(API);
  Object.entries({
    service: 'data', version: '2.0', request: 'GetFeature', format: 'json', errorformat: 'json',
    data: process.env.VWORLD_CCTV_DATA || 'LT_P_UTISCCTV', size: 1000, page,
    geomfilter: `BOX(${bbox.join(',')})`, crs: 'EPSG:4326', geometry: 'true', attribute: 'true',
    key: (process.env.VWORLD_KEY || '').trim(), domain: process.env.VWORLD_DOMAIN || ''
  }).forEach(([k, v]) => u.searchParams.set(k, v));
  const r = await fetch(u.toString(), { signal: AbortSignal.timeout(20e3) });
  const text = await r.text();
  let j; try { j = JSON.parse(text); } catch(e){ throw new Error(`VWorld 응답을 읽을 수 없음 (HTTP ${r.status})`); }
  return j.response || j;
}

function toItems(res){
  const feats = res?.result?.featureCollection?.features || [];
  return feats.map((f, i) => {
    const p = f.properties || {}, c = f.geometry?.coordinates || [];
    return {
      id: String(pick(p, ['cctvid', 'cctv_id', 'id', 'gid']) ?? f.id ?? 'cctv' + i),
      name: pick(p, ['cctvname', 'cctv_nm', 'cctvnm', 'name', 'locate']) || 'CCTV',
      lat: +(pick(p, ['ycoord', 'coordy', 'lat']) ?? c[1]), lon: +(pick(p, ['xcoord', 'coordx', 'lon']) ?? c[0]),
      road: pick(p, ['roadname', 'road_nm', 'roadnm', 'locate']) || '',
      url: pick(p, ['cctvurl', 'cctv_url', 'url', 'streamurl', 'stream_url']) || ''
    };
  }).filter(c => !isNaN(c.lat) && !isNaN(c.lon));
}

export async function GET(request){
  if(!process.env.VWORLD_KEY) return reply({ error: 'VWORLD_KEY 환경변수가 없습니다' }, { status: 500 });
  const sp = new URL(request.url).searchParams;
  const bbox = box(sp);
  if(!bbox) return reply({ error: '지도를 조금 더 확대해 주세요' }, { status: 400 });
  try {
    const res = await vworld(bbox);
    if(sp.has('diag')){
      const f = res?.result?.featureCollection?.features?.[0];
      return reply({ status: res.status, error: res.error, record: res.record, page: res.page,
        fields: f ? Object.keys(f.properties || {}) : [], sample: f ? f.properties : null, geometry: f?.geometry?.type }, { cdn: 0 });
    }
    if(res.status && res.status !== 'OK') throw new Error(res.error?.text || res.status);
    return reply(toItems(res), { cdn: 600, swr: 3600 });
  } catch(e){
    return reply({ error: e.message }, { status: 502 });
  }
}
