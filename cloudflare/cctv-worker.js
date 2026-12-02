// ITS(국가교통정보센터) CCTV 중계 — Cloudflare Workers에 붙여 넣어 쓴다
// ITS가 Vercel(클라우드) 서버 접속을 막아 두어서, CCTV 중계만 Cloudflare에 맡긴다.
//
//   GET /?minX=126.7&maxX=127.0&minY=35.0&maxY=35.3   지도에 보이는 범위의 국도·고속도로 CCTV
//   GET /?diag=1                                      ITS 연결 상태 확인 (인증키 값은 보여 주지 않음)
//
// 설정(Workers > Settings > Variables and Secrets)
//   ITS_KEY       (Secret) 국가교통정보센터 오픈API 인증키
//   ALLOW_ORIGIN  (Text, 선택) https://road-murex.vercel.app — 이 사이트에서만 부를 수 있게

const ITS = 'https://openapi.its.go.kr:9443/cctvInfo';

function box(sp){
  const v = ['minX', 'minY', 'maxX', 'maxY'].map(k => +sp.get(k));
  if(v.some(isNaN)) return [126.6, 34.9, 127.1, 35.4];   // 범위가 없으면 광주 주변
  if(v[2] - v[0] > 3 || v[3] - v[1] > 3) return null;     // 너무 넓은 범위는 막는다
  return v;
}

async function its(env, type, [x1, y1, x2, y2]){
  const u = new URL(ITS);
  Object.entries({ apiKey: (env.ITS_KEY || '').trim(), type, cctvType: 1, minX: x1, maxX: x2, minY: y1, maxY: y2, getType: 'json' })
    .forEach(([k, v]) => u.searchParams.set(k, v));
  const r = await fetch(u.toString(), { signal: AbortSignal.timeout(15000) });
  const text = await r.text();
  let j; try { j = JSON.parse(text); } catch(e){ throw new Error(`ITS 응답을 읽을 수 없음 (HTTP ${r.status}): ${text.slice(0, 120)}`); }
  const res = j.response || j;
  const rows = res.data ?? [];
  return { raw: res, rows: Array.isArray(rows) ? rows : [rows] };
}

const item = (c, type, i) => ({
  id: `${type}${i}`,
  name: c.cctvname || 'CCTV',
  lat: +c.coordy, lon: +c.coordx,
  road: type === 'ex' ? '고속도로' : '국도',
  url: c.cctvurl || ''
});

export default {
  async fetch(request, env){
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': env.ALLOW_ORIGIN || '*', 'Cache-Control': 'public, max-age=120' };
    const send = (body, status = 200) => new Response(JSON.stringify(body), { status, headers });
    if(request.method === 'OPTIONS') return new Response(null, { headers: { ...headers, 'Access-Control-Allow-Methods': 'GET' } });
    if(!env.ITS_KEY) return send({ error: 'ITS_KEY가 설정되지 않았습니다' }, 500);
    const sp = new URL(request.url).searchParams;
    const b = box(sp);
    if(!b) return send({ error: '지도를 조금 더 확대해 주세요' }, 400);
    try {
      const [a, e] = await Promise.all([its(env, 'its', b), its(env, 'ex', b).catch(err => ({ rows: [], error: err.message }))]);
      if(sp.has('diag')) return send({ ok: true, its: { count: a.rows.length, sample: a.rows[0] || a.raw }, ex: { count: e.rows.length, error: e.error, sample: e.rows[0] || null } });
      const list = [...a.rows.map((c, i) => item(c, 'its', i)), ...e.rows.map((c, i) => item(c, 'ex', i))].filter(c => !isNaN(c.lat) && !isNaN(c.lon));
      return send(list);
    } catch(err){
      return send({ error: `${err.message}${err.cause ? ' / ' + (err.cause.code || err.cause.message) : ''}` }, 502);
    }
  }
};
