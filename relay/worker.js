// 도로결빙 지도용 중계 서버 (Cloudflare Workers)
// 인증키를 숨긴 채 기상청 자료를 대신 받아 오고, 받아 둔 결과를 웹페이지에 바로 돌려준다.
//
//   GET /obs                      실측 — AWS 1분 기온·습도(모든 지점) + ASOS 시간 시정(유인 관측소)
//                                 10분마다 자동으로 받아 저장해 둔 값을 준다 (기상청 응답이 1분 넘게 걸릴 때가 있어서)
//   GET /fcst?g=59,75             단기예보 — 앞으로 6시간 기온·습도 (5km 격자)
//   GET /ultra?g=59,75;58,74      단기예보 초단기실황 — 격자별 현재 기온·습도 (실측이 없을 때 보조)
//
// 설정(Workers > Settings)
//   KMA_AUTH_KEY    (Secret) 기상청 API허브 인증키(authKey)            — /obs
//   DATA_GO_KR_KEY  (Secret) 공공데이터포털 일반 인증키(Decoding)       — /fcst, /ultra
//   ALLOW_ORIGIN    (Text, 선택) 이 주소의 웹페이지만 허용. 예: https://sukjashin.github.io
//   ROAD_KV         (KV 바인딩) 받아 둔 실측값 저장소
//   Triggers > Cron:  */10 * * * *

const HUB = 'https://apihub.kma.go.kr/api/typ01';
const API = 'https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0';
const MAX_GRIDS = 15;   // 한 번 요청에 받을 격자 수 (무료 요금제 하위 요청 한도 50 안쪽)

const pad = n => String(n).padStart(2, '0');
// 한국 시각(KST) 기준 날짜·시각
function kst(ms){
  const d = new Date(ms + 9 * 3600e3);
  return { date: `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`, hh: pad(d.getUTCHours()), mi: pad(d.getUTCMinutes()), mm: d.getUTCMinutes() };
}
const isoKst = s => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(8, 10)}:${s.slice(10, 12)}:00+09:00`;

/* ---------- 실측: 기상청 API허브 ---------- */
// 공백으로 나뉜 표 → 머리글 위치 기준으로 읽기. -50 이하(또는 -9 계열)는 결측
function rowsOf(text){
  return text.split(/\r?\n/).filter(l => /^\s*\d{12}\s/.test(l)).map(l => l.trim().split(/\s+/));
}
const num = (v, min = -50) => { const n = +v; return isNaN(n) || n <= min ? null : n; };

// AWS 1분 자료: 모든 AWS·ASOS 지점의 기온(TA)·습도(HM)
// 열: YYMMDDHHMI STN WD1 WS1 WDS WSS WD10 WS10 TA RE RN-15m RN-60m RN-12H RN-DAY HM PA PS TD
export function parseAwsMin(text){
  const out = {};
  rowsOf(text).forEach(c => { out[c[1]] = { time: isoKst(c[0]), temp: num(c[8]), hum: num(c[14], -1) }; });
  return out;
}
// ASOS 시간자료(kma_sfctm2): 33번째 열 VS = 시정(10m 단위) → m
export function parseAsosVis(text){
  const out = {};
  rowsOf(text).forEach(c => { const v = num(c[32], 0); if(v != null) out[c[1]] = { vis: v * 10, visTime: isoKst(c[0]) }; });
  return out;
}

async function hub(env, path, params){
  const u = new URL(`${HUB}/${path}`);
  Object.entries({ ...params, help: 0, authKey: env.KMA_AUTH_KEY }).forEach(([k, v]) => u.searchParams.set(k, v));
  const r = await fetch(u.toString());
  const text = await r.text();
  if(!r.ok) throw new Error(`API허브 ${r.status}`);
  return text;
}

// 최신 실측을 받아 하나로 합친다 (cron이 10분마다 부른다)
export async function collectObs(env, now = Date.now()){
  const t = kst(now - 3 * 60e3);   // 1분 자료는 2~3분 늦게 올라온다
  const aws = parseAwsMin(await hub(env, 'cgi-bin/url/nph-aws2_min', { tm2: `${t.date}${t.hh}${t.mi}`, stn: 0, disp: 0 }));
  if(!Object.keys(aws).length) throw new Error('AWS 1분 자료 없음');
  let vis = {};
  for(const back of [0, 1, 2]){   // 정시 자료가 아직 없으면 한두 시간 전 자료
    const h = kst(now - back * 3600e3);
    vis = parseAsosVis(await hub(env, 'url/kma_sfctm2.php', { tm: `${h.date}${h.hh}00`, stn: 0 }));
    if(Object.keys(vis).length) break;
  }
  const stations = Object.entries(aws).map(([id, a]) => ({ id, ...a, vis: vis[id]?.vis ?? null, visTime: vis[id]?.visTime ?? null, hasVis: !!vis[id] }));
  return { updated: new Date(now).toISOString(), stations };
}

/* ---------- 예보: 공공데이터포털 단기예보 ---------- */
// 초단기실황: 매시 정각 자료, 40분쯤 제공
export function ncstBase(now = Date.now(), back = 0){
  const t = kst(now - 40 * 60e3 - back * 3600e3);
  return { base_date: t.date, base_time: t.hh + '00' };
}
// 초단기예보: 매시 30분 자료, 45분쯤 제공 (기준시각 + 15분)
export function fcstBase(now = Date.now(), back = 0){
  let ms = now - 15 * 60e3 - back * 3600e3;
  if(kst(ms).mm < 30) ms -= 3600e3;
  const t = kst(ms);
  return { base_date: t.date, base_time: t.hh + '30' };
}

function parseGrids(q){
  return (q || '').split(';').map(s => s.split(',').map(Number))
    .filter(([x, y]) => Number.isInteger(x) && Number.isInteger(y) && x > 0 && x < 200 && y > 0 && y < 300)
    .slice(0, MAX_GRIDS);
}

async function callKma(env, op, base, nx, ny){
  let key = env.DATA_GO_KR_KEY || '';
  if(key.includes('%')) key = decodeURIComponent(key);   // 인코딩된 키를 넣었어도 동작하게
  const u = new URL(`${API}/${op}`);
  Object.entries({ serviceKey: key, pageNo: 1, numOfRows: 100, dataType: 'JSON', ...base, nx, ny })
    .forEach(([k, v]) => u.searchParams.set(k, v));
  const r = await fetch(u.toString());
  const text = await r.text();
  let j;
  try { j = JSON.parse(text); }
  catch(e){   // 인증 오류 등은 XML로 온다
    const msg = (text.match(/<returnAuthMsg>([^<]+)/) || text.match(/<resultMsg>([^<]+)/) || [])[1] || `HTTP ${r.status}`;
    throw new Error(msg);
  }
  const head = j.response?.header || {};
  if(head.resultCode === '03') return null;              // 아직 자료 없음
  if(head.resultCode !== '00') throw new Error(head.resultMsg || '기상청 응답 오류');
  return j.response.body.items.item || [];
}

// 같은 기준시각·격자 결과는 1시간 동안 다시 부르지 않는다
async function cached(ctx, key, fn){
  const cache = caches.default;
  const req = new Request('https://cache.road-map/' + key);
  const hit = await cache.match(req);
  if(hit) return hit.json();
  const data = await fn();
  if(data) ctx.waitUntil(cache.put(req, new Response(JSON.stringify(data), { headers: { 'Cache-Control': 'max-age=3600' } })));
  return data;
}

async function ultra(env, ctx, nx, ny){
  for(const back of [0, 1]){   // 정각 직후 자료가 늦으면 한 시간 전 자료
    const base = ncstBase(Date.now(), back);
    const out = await cached(ctx, `ncst/${base.base_date}${base.base_time}/${nx},${ny}`, async () => {
      const items = await callKma(env, 'getUltraSrtNcst', base, nx, ny);
      if(!items || !items.length) return null;
      const v = c => { const it = items.find(i => i.category === c); return it ? +it.obsrValue : null; };
      return { time: isoKst(base.base_date + base.base_time), temp: v('T1H'), hum: v('REH') };
    });
    if(out) return out;
  }
  return null;
}

async function fcst(env, ctx, nx, ny){
  for(const back of [0, 1]){
    const base = fcstBase(Date.now(), back);
    const out = await cached(ctx, `fcst/${base.base_date}${base.base_time}/${nx},${ny}`, async () => {
      const items = await callKma(env, 'getUltraSrtFcst', base, nx, ny);
      if(!items || !items.length) return null;
      const rows = new Map();
      items.filter(i => i.category === 'T1H' || i.category === 'REH').forEach(i => {
        const k = i.fcstDate + i.fcstTime;
        if(!rows.has(k)) rows.set(k, { time: isoKst(k) });
        rows.get(k)[i.category === 'T1H' ? 't' : 'h'] = +i.fcstValue;
      });
      return [...rows.keys()].sort().map(k => rows.get(k));
    });
    if(out) return out;
  }
  return [];
}

export default {
  // 10분마다: 최신 실측을 받아 KV에 저장
  async scheduled(event, env, ctx){
    const data = await collectObs(env);
    await env.ROAD_KV.put('obs', JSON.stringify(data));
  },

  async fetch(request, env, ctx){
    const origin = env.ALLOW_ORIGIN || '*';
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': origin, 'Cache-Control': 'public, max-age=120' };
    if(request.method === 'OPTIONS') return new Response(null, { headers: { ...headers, 'Access-Control-Allow-Methods': 'GET' } });
    const url = new URL(request.url);
    const send = (body, status = 200) => new Response(JSON.stringify(body), { status, headers });
    try {
      if(url.pathname.endsWith('/obs')){
        if(!env.KMA_AUTH_KEY || !env.ROAD_KV) return send({ error: 'KMA_AUTH_KEY 또는 ROAD_KV 설정이 없습니다' }, 500);
        let saved = await env.ROAD_KV.get('obs');
        if(!saved){   // 처음 설치 직후: 한 번 직접 받아 둔다
          saved = JSON.stringify(await collectObs(env));
          ctx.waitUntil(env.ROAD_KV.put('obs', saved));
        }
        return new Response(saved, { headers });
      }
      if(!env.DATA_GO_KR_KEY) return send({ error: '인증키(DATA_GO_KR_KEY)가 설정되지 않았습니다' }, 500);
      const grids = parseGrids(url.searchParams.get('g'));
      if(!grids.length) return send({ error: 'g=nx,ny;nx,ny 형식으로 격자를 넣어 주세요' }, 400);
      if(url.pathname.endsWith('/ultra')){
        const res = await Promise.all(grids.map(([x, y]) => ultra(env, ctx, x, y).catch(e => ({ error: e.message }))));
        return send(Object.fromEntries(grids.map(([x, y], i) => [`${x},${y}`, res[i]])));
      }
      if(url.pathname.endsWith('/fcst')){
        const [x, y] = grids[0];
        return send(await fcst(env, ctx, x, y));
      }
      return send({ error: '주소는 /obs, /fcst, /ultra 입니다' }, 404);
    } catch(e){
      return send({ error: e.message }, 502);
    }
  }
};
