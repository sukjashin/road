// GET /api/cctv?minX=126.7&minY=35.0&maxX=127.0&maxY=35.3 — 지도에 보이는 범위의 도로 CCTV
//   1순위 ITS_KEY가 있으면 국가교통정보센터(ITS) CCTV 정보: 국도(its) + 고속도로(ex), 실시간 영상(HLS) 주소 포함
//   2순위 VWORLD_KEY가 있으면 VWorld 2D 데이터 API (VWORLD_DOMAIN, VWORLD_CCTV_DATA)
// GET /api/cctv?diag=1 — 응답 상태와 첫 자료의 항목 이름을 보여 준다 (인증키 값은 보여 주지 않음)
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
  const r = await fetch(u.toString(), { signal: AbortSignal.timeout(12e3) });
  const text = await r.text();
  let j; try { j = JSON.parse(text); } catch(e){ throw new Error(`VWorld 응답을 읽을 수 없음 (HTTP ${r.status}): ${text.slice(0, 120)}`); }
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

/* ---------- 국가교통정보센터(ITS) ---------- */
const why = e => [e.message, e.cause?.code, e.cause?.message].filter(Boolean).join(' / ');

// 진단: 같은 서버에 여러 방식으로 접속해 보고 결과를 모은다 (인증키 값은 보여 주지 않음)
async function itsProbe(){
  const key = encodeURIComponent((process.env.ITS_KEY || '').trim());
  const q = `cctvInfo?apiKey=${key}&type=its&cctvType=1&minX=126.7&maxX=127&minY=35&maxY=35.3&getType=json`;
  const tries = ['https://openapi.its.go.kr:9443/', 'https://openapi.its.go.kr/', 'http://openapi.its.go.kr:9443/', 'http://openapi.its.go.kr/'];
  return Promise.all(tries.map(async base => {
    const t0 = Date.now();
    try {
      const r = await fetch(base + q, { signal: AbortSignal.timeout(12e3), redirect: 'manual' });
      const text = await r.text();
      return { base, status: r.status, ms: Date.now() - t0, head: text.slice(0, 160) };
    } catch(e){ return { base, error: why(e), ms: Date.now() - t0 }; }
  }));
}
const ITS = 'https://openapi.its.go.kr:9443/cctvInfo';
async function its(type, [x1, y1, x2, y2]){
  const u = new URL(ITS);
  Object.entries({ apiKey: (process.env.ITS_KEY || '').trim(), type, cctvType: 1, minX: x1, maxX: x2, minY: y1, maxY: y2, getType: 'json' })
    .forEach(([k, v]) => u.searchParams.set(k, v));
  let r;
  try { r = await fetch(u.toString(), { signal: AbortSignal.timeout(8e3) }); }
  catch(e){ throw new Error(why(e)); }   // 연결 실패 원인(인증서·시간 초과 등)을 그대로 보여 준다
  const text = await r.text();
  let j; try { j = JSON.parse(text); } catch(e){ throw new Error(`ITS 응답을 읽을 수 없음 (HTTP ${r.status}): ${text.slice(0, 120)}`); }
  const res = j.response || j;
  const rows = res.data ?? [];
  return { raw: res, rows: Array.isArray(rows) ? rows : [rows] };
}
const itsItem = (c, type, i) => ({
  id: `${type}-${pick(c, ['roadsectionid']) || ''}-${i}`,
  name: pick(c, ['cctvname']) || 'CCTV',
  lat: +pick(c, ['coordy']), lon: +pick(c, ['coordx']),
  road: type === 'ex' ? '고속도로' : '국도',
  url: pick(c, ['cctvurl']) || ''
});

// 출처별로 CCTV 목록 받기. 실패하면 오류를 던진다
async function fromVworld(bbox){
  const res = await vworld(bbox).catch(e => { throw new Error(why(e)); });
  if(res.status && res.status !== 'OK' && res.status !== 'NOT_FOUND') throw new Error(`VWorld ${res.status}: ${res.error?.text || ''}`);
  return { items: toItems(res), cdn: 600, diag: () => {
    const f = res?.result?.featureCollection?.features?.[0];
    return { status: res.status, error: res.error, record: res.record, page: res.page,
      fields: f ? Object.keys(f.properties || {}) : [], sample: f ? f.properties : null, geometry: f?.geometry?.type };
  } };
}
async function fromIts(bbox){
  const [a, b] = await Promise.all([its('its', bbox), its('ex', bbox).catch(e => ({ rows: [], error: e.message }))]);
  const items = [...a.rows.map((c, i) => itsItem(c, 'its', i)), ...b.rows.map((c, i) => itsItem(c, 'ex', i))]
    .filter(c => !isNaN(c.lat) && !isNaN(c.lon));
  return { items, cdn: 120, diag: () => ({ its: { count: a.rows.length, fields: Object.keys(a.rows[0] || {}), sample: a.rows[0] || a.raw },
    ex: { count: b.rows.length, error: b.error, sample: b.rows[0] || null } }) };
}

export async function GET(request){
  const sp = new URL(request.url).searchParams;
  const bbox = box(sp);
  if(!bbox) return reply({ error: '지도를 조금 더 확대해 주세요' }, { status: 400 });
  if(sp.get('diag') === 'net') return reply({ probe: await itsProbe() }, { cdn: 0 });
  // 키가 있는 출처를 차례로 시도한다: VWorld → ITS (ITS는 클라우드 서버 접속을 막아 두어 뒤로 보냄)
  const sources = [['VWorld', 'VWORLD_KEY', fromVworld], ['ITS', 'ITS_KEY', fromIts]].filter(([, k]) => process.env[k]);
  if(!sources.length) return reply({ error: 'VWORLD_KEY 또는 ITS_KEY 환경변수가 없습니다' }, { status: 500 });
  const tried = [];
  for(const [name, , load] of sources){
    try {
      const r = await load(bbox);
      if(sp.has('diag')) return reply({ source: name, count: r.items.length, ...r.diag(), failedBefore: tried }, { cdn: 0 });
      return reply(r.items, { cdn: r.cdn, swr: 300 });
    } catch(e){ tried.push({ source: name, error: e.message }); }
  }
  return reply({ error: tried.map(t => `${t.source}: ${t.error}`).join(' | '), tried }, { status: 502 });
}
