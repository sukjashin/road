// 기상청 자료 받기 — api/obs.mjs · api/fcst.mjs · api/ultra.mjs가 함께 쓴다 (밑줄로 시작해 주소로는 열리지 않음)
// 인증키는 Vercel 환경변수에서 읽는다: KMA_AUTH_KEY(기상청 API허브), DATA_GO_KR_KEY(공공데이터포털 일반 인증키)

const HUB = 'https://apihub.kma.go.kr/api/typ01';
const API = 'https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0';
export const MAX_GRIDS = 15;   // 한 번 요청에 받을 격자 수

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

async function hub(env, path, params, enc){
  const u = new URL(`${HUB}/${path}`);
  Object.entries({ ...params, help: 0, authKey: (env.KMA_AUTH_KEY || '').trim() }).forEach(([k, v]) => u.searchParams.set(k, v));
  // API허브는 응답이 1분 넘게 걸리거나 500을 낼 때가 있다 → 100초에서 끊고, 실패하면 CDN 저장본이 대신 나간다
  const r = await fetch(u.toString(), { signal: AbortSignal.timeout(100e3) });
  // 특보처럼 한글이 든 자료는 EUC-KR(CP949)로 온다
  const text = enc ? new TextDecoder(enc).decode(await r.arrayBuffer()) : await r.text();
  if(!r.ok) throw new Error(`API허브 ${r.status}`);
  return text;
}

// 기상특보 현황(wrn_now_data): 전남광주(L118…) 육상 특보만 골라낸다
// 열: 상위구역코드, 상위구역명, 구역코드, 구역명, 발표시각, 발효시각, 특보종류, 수준, 명령, 해제예고
export async function warnings(env){
  const text = await hub(env, 'url/wrn_now_data.php', { fe: 'f', tm: '', disp: 0 }, 'euc-kr');
  const out = [];
  text.split(/\r?\n/).forEach(line => {
    if(!line.trim() || line.startsWith('#')) return;
    const c = line.replace(/=\s*$/, '').split(',').map(v => v.trim());
    if(c.length < 9 || !/^L118/.test(c[2])) return;
    out.push({ reg: c[2], name: c[3], tmFc: c[4], tmEf: c[5], wrn: c[6], lvl: c[7], cmd: c[8], ed: c[9] || '' });
  });
  return out;
}

// 최신 실측을 받아 하나로 합친다 (cron이 10분마다 부른다)
export async function collectObs(env, now = Date.now()){
  const t = kst(now - 3 * 60e3);   // 1분 자료는 2~3분 늦게 올라온다
  const visOf = async () => {
    for(const back of [0, 1, 2]){   // 정시 자료가 아직 없으면 한두 시간 전 자료
      const h = kst(now - back * 3600e3);
      const v = parseAsosVis(await hub(env, 'url/kma_sfctm2.php', { tm: `${h.date}${h.hh}00`, stn: 0 }));
      if(Object.keys(v).length) return v;
    }
    return {};
  };
  const [awsText, vis] = await Promise.all([   // 두 자료를 동시에 받는다
    hub(env, 'cgi-bin/url/nph-aws2_min', { tm2: `${t.date}${t.hh}${t.mi}`, stn: 0, disp: 0 }),
    visOf().catch(() => ({}))
  ]);
  const aws = parseAwsMin(awsText);
  if(!Object.keys(aws).length) throw new Error('AWS 1분 자료 없음');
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

export function parseGrids(q){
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

// 같은 기준시각·격자 결과를 잠시 기억해 둔다 (같은 서버가 다시 불릴 때만 효과. 주된 저장은 Vercel CDN이 맡는다)
const memo = new Map();
async function cached(key, fn){
  if(memo.has(key)) return memo.get(key);
  const data = await fn();
  if(data){ memo.set(key, data); if(memo.size > 500) memo.delete(memo.keys().next().value); }
  return data;
}

export async function ultra(env, nx, ny){
  for(const back of [0, 1]){   // 정각 직후 자료가 늦으면 한 시간 전 자료
    const base = ncstBase(Date.now(), back);
    const out = await cached(`ncst/${base.base_date}${base.base_time}/${nx},${ny}`, async () => {
      const items = await callKma(env, 'getUltraSrtNcst', base, nx, ny);
      if(!items || !items.length) return null;
      const v = c => { const it = items.find(i => i.category === c); return it ? +it.obsrValue : null; };
      return { time: isoKst(base.base_date + base.base_time), temp: v('T1H'), hum: v('REH') };
    });
    if(out) return out;
  }
  return null;
}

export async function fcst(env, nx, ny){
  for(const back of [0, 1]){
    const base = fcstBase(Date.now(), back);
    const out = await cached(`fcst/${base.base_date}${base.base_time}/${nx},${ny}`, async () => {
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

// 응답 공통: 다른 주소(GitHub Pages)에서 불러도 되게 하고, Vercel CDN이 잠시 저장해 두게 한다
export function reply(body, { status = 200, cdn = 300, swr = 1800 } = {}){
  return new Response(JSON.stringify(body), { status, headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': process.env.ALLOW_ORIGIN || '*',
    'Cache-Control': 'public, max-age=60',
    'CDN-Cache-Control': status === 200 ? (cdn ? `max-age=${cdn}, stale-while-revalidate=${swr}` : 'no-store') : 'no-store'
  } });
}

// 진단: /api/obs?diag=1 — 기상청 요청을 하나씩 보내 상태·걸린 시간을 돌려준다 (인증키 값은 보여 주지 않음)
export async function diagnose(env, now = Date.now()){
  const raw = env.KMA_AUTH_KEY || '', key = raw.trim();
  const t = kst(now - 3 * 60e3), h = kst(now);
  const tries = [
    ['AWS 1분', 'cgi-bin/url/nph-aws2_min', { tm2: `${t.date}${t.hh}${t.mi}`, stn: 0, disp: 0 }],
    ['ASOS 시간', 'url/kma_sfctm2.php', { tm: `${h.date}${h.hh}00`, stn: 0 }]
  ];
  const out = { key: { length: raw.length, hadSpace: /\s/.test(raw), usedLength: key.length }, results: [] };
  for(const [name, path, params] of tries){
    const u = new URL(`${HUB}/${path}`);
    Object.entries({ ...params, help: 0 }).forEach(([k, v]) => u.searchParams.set(k, v));
    const shown = u.toString();
    u.searchParams.set('authKey', key);
    const t0 = Date.now();
    try {
      const r = await fetch(u.toString(), { signal: AbortSignal.timeout(55e3) });
      const text = await r.text();
      out.results.push({ name, url: shown, status: r.status, ms: Date.now() - t0, rows: rowsOf(text).length, head: text.slice(0, 160) });
    } catch(e){
      out.results.push({ name, url: shown, error: String(e.message || e), ms: Date.now() - t0 });
    }
  }
  return out;
}

/* ---------- 단기예보(동네예보): 앞으로 약 3일, 1시간 간격 기온(TMP)·하늘(SKY)·강수형태(PTY)·강수확률(POP) ---------- */
// 기준시각 02·05·08·11·14·17·20·23시, 10분 뒤 제공
export function vilageBase(now = Date.now(), back = 0){
  const hours = [2, 5, 8, 11, 14, 17, 20, 23];
  let t = kst(now - 10 * 60e3);
  let ms = now - 10 * 60e3, h = +t.hh;
  let pick = [...hours].reverse().find(x => x <= h);
  if(pick == null){ ms -= 24 * 3600e3; t = kst(ms); pick = 23; }
  let idx = hours.indexOf(pick) - back;
  while(idx < 0){ idx += hours.length; ms -= 24 * 3600e3; }
  t = kst(ms);
  return { base_date: t.date, base_time: pad(hours[idx]) + '00' };
}
export async function vfcst(env, nx, ny){
  for(const back of [0, 1]){
    const base = vilageBase(Date.now(), back);
    const out = await cached(`vil/${base.base_date}${base.base_time}/${nx},${ny}`, async () => {
      let key = env.DATA_GO_KR_KEY || '';
      if(key.includes('%')) key = decodeURIComponent(key);
      const u = new URL(`${API}/getVilageFcst`);
      Object.entries({ serviceKey: key.trim(), pageNo: 1, numOfRows: 1000, dataType: 'JSON', ...base, nx, ny }).forEach(([k, v]) => u.searchParams.set(k, v));
      const r = await fetch(u.toString(), { signal: AbortSignal.timeout(20e3) });
      const text = await r.text();
      let j; try { j = JSON.parse(text); } catch(e){ throw new Error((text.match(/<returnAuthMsg>([^<]+)/) || [])[1] || `HTTP ${r.status}`); }
      const head = j.response?.header || {};
      if(head.resultCode === '03') return null;
      if(head.resultCode !== '00') throw new Error(head.resultMsg || '기상청 응답 오류');
      const items = j.response.body.items.item || [];
      // 시각별 기온(t)에 하늘(sky 1·3·4)·강수형태(pty 0~4)·강수확률(pop %)을 붙인다 — '오늘 날씨' 표시용
      const rows = new Map();
      items.forEach(i => { if(!['TMP', 'SKY', 'PTY', 'POP'].includes(i.category)) return;
        const k = i.fcstDate + i.fcstTime; if(!rows.has(k)) rows.set(k, { time: isoKst(k) });
        rows.get(k)[{ TMP: 't', SKY: 'sky', PTY: 'pty', POP: 'pop' }[i.category]] = +i.fcstValue; });
      return [...rows.values()].filter(r => r.t != null).sort((a, b) => a.time.localeCompare(b.time));
    });
    if(out) return out;
  }
  return [];
}
