// 도로결빙 지도용 중계 서버 (Cloudflare Workers)
// 하는 일: 공공데이터포털 인증키를 숨긴 채 기상청 단기예보 API를 대신 불러 주고, 결과를 잠시 저장(캐시)해 둔다.
//
//   GET /ultra?g=59,75;58,74      초단기실황 — 격자별 현재 기온(T1H)·습도(REH)
//   GET /fcst?g=59,75             초단기예보 — 앞으로 6시간 기온·습도
//
// 설정(Workers > Settings > Variables and Secrets)
//   DATA_GO_KR_KEY  (Secret) 공공데이터포털 인증키 — 일반 인증키(Decoding)를 넣는다
//   ALLOW_ORIGIN    (Text, 선택) 이 주소의 웹페이지만 허용. 예: https://sukjashin.github.io

const API = 'https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0';
const MAX_GRIDS = 15;   // 한 번 요청에 받을 격자 수 (무료 요금제 하위 요청 한도 50 안쪽)

const pad = n => String(n).padStart(2, '0');
// 한국 시각(KST) 기준 날짜·시각 문자열
function kst(ms){
  const d = new Date(ms + 9 * 3600e3);
  return { date: `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`, hh: pad(d.getUTCHours()), mm: d.getUTCMinutes() };
}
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
      const d = base.base_date, t = base.base_time;
      return { time: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}T${t.slice(0, 2)}:${t.slice(2)}:00+09:00`, temp: v('T1H'), hum: v('REH') };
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
        if(!rows.has(k)) rows.set(k, { time: `${k.slice(0, 4)}-${k.slice(4, 6)}-${k.slice(6, 8)}T${k.slice(8, 10)}:${k.slice(10)}:00+09:00` });
        rows.get(k)[i.category === 'T1H' ? 't' : 'h'] = +i.fcstValue;
      });
      return [...rows.keys()].sort().map(k => rows.get(k));
    });
    if(out) return out;
  }
  return [];
}

export default {
  async fetch(request, env, ctx){
    const origin = env.ALLOW_ORIGIN || '*';
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': origin, 'Cache-Control': 'public, max-age=300' };
    if(request.method === 'OPTIONS') return new Response(null, { headers: { ...headers, 'Access-Control-Allow-Methods': 'GET' } });
    const url = new URL(request.url);
    const send = (body, status = 200) => new Response(JSON.stringify(body), { status, headers });
    if(!env.DATA_GO_KR_KEY) return send({ error: '인증키(DATA_GO_KR_KEY)가 설정되지 않았습니다' }, 500);
    const grids = parseGrids(url.searchParams.get('g'));
    if(!grids.length) return send({ error: 'g=nx,ny;nx,ny 형식으로 격자를 넣어 주세요' }, 400);
    try {
      if(url.pathname.endsWith('/ultra')){
        const res = await Promise.all(grids.map(([x, y]) => ultra(env, ctx, x, y).catch(e => ({ error: e.message }))));
        return send(Object.fromEntries(grids.map(([x, y], i) => [`${x},${y}`, res[i]])));
      }
      if(url.pathname.endsWith('/fcst')){
        const [x, y] = grids[0];
        return send(await fcst(env, ctx, x, y));
      }
      return send({ error: '주소는 /ultra 또는 /fcst 입니다' }, 404);
    } catch(e){
      return send({ error: e.message }, 502);
    }
  }
};
