// 화물운전자용 안내 화면(guide.html)에 쓸 요약 자료를 만든다.
// 입력: road-observations-*.js + road-observations.js (build-observations.cjs가 만든 내장 관측자료)
// 출력: driver-data.js  — 실행: node build-driver-data.cjs
const fs = require('fs');
const path = require('path');

const src = require('./build-observations.cjs').loadBundleSource();   // road-observations-1.js … 조각 + road-observations.js
const OBS = new Function(src + '\nreturn BUILTIN_OBSERVATIONS;')();

/* 판정 기준 — guide.html / map.html과 같다 */
const DANGER = -1;   // 노면온도 -1℃ 이하: 결빙 위험
const CAUTION = 1;   // -1 ~ 1℃: 결빙 주의
const MAX_KMH = 200, MAX_GAP_MIN = 5;

function parseTimeMs(t){
  const m = String(t).match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  return m ? Date.UTC(+m[1], +m[2]-1, +m[3], +m[4], +m[5], +(m[6]||0)) : NaN; // 현지시각을 그대로 UTC 칸에 담아 계산
}
// 결빙지도에서 지운 구간(관측자 요청)
// - 2025-01-15 08:06~ : 곡성 삼기IC→겸면 원평리 호남고속도로 복귀길과 그 뒤 정차(27번 국도와 두 줄로 겹쳐 보임)
// 광주지방기상청 주차장(관측차 출발·도착지): 주차장 안을 천천히 움직인 기록은 도로 관측이 아니므로 뺀다
const BASE = { lat: 35.1733, lon: 126.8915 }, BASE_R = 0.12;
const CUT = [
  { from: '2025-01-15 08:06', to: '2025-01-15 23:59:59' },
];
function km(a, b){
  const R = 6371, r = Math.PI/180;
  const h = Math.sin((b.lat-a.lat)*r/2)**2 + Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin((b.lon-a.lon)*r/2)**2;
  return 2*R*Math.asin(Math.sqrt(h));
}
function parseRows(text){
  const rows = [];
  text.split(/\r?\n/).forEach(raw => {
    const line = raw.trim();
    if(!line || line.startsWith('#')) return;
    const p = line.split(',');
    if(p.length < 21) return;
    const latDec = (p[9]||'').trim(), lonDec = (p[11]||'').trim();
    if(!/^\d{1,4}$/.test(latDec) || !/^\d{1,4}$/.test(lonDec)) return;
    const lat = Number(p[8]) + Number(latDec)/10000, lon = Number(p[10]) + Number(lonDec)/10000;
    const road = parseFloat(p[14]), air = parseFloat(p[2]);
    if(!isFinite(lat) || !isFinite(lon) || !isFinite(road)) return;
    if(lat < 30 || lat > 40 || lon < 120 || lon > 135) return;
    rows.push({ time: p[0].trim(), ms: parseTimeMs(p[0].trim()), lat, lon, road, air });
  });
  rows.sort((a, b) => a.ms - b.ms);
  // 위·경도 정수부 자리올림 지연 보정 (guide.html repairIntegerCarry와 같음)
  for(let i = 0; i < rows.length; i++){
    const cur = rows[i], ref = rows[i-1] || rows[i+1];
    if(!ref) continue;
    const dt = Math.max(Math.abs(cur.ms-ref.ms)/3600000, 1/3600);
    if(km(ref, cur)/dt <= MAX_KMH) continue;
    let best = null;
    [-1,0,1].forEach(a => [-1,0,1].forEach(b => {
      if(!a && !b) return;
      const c = { lat: cur.lat+a, lon: cur.lon+b }, d = km(ref, c);
      if(!best || d < best.d) best = { ...c, d };
    }));
    if(best && best.d/dt <= MAX_KMH){ cur.lat = best.lat; cur.lon = best.lon; }
  }
  return rows;
}
function isBreak(a, b){
  const d = km(a, b), dt = Math.abs(b.ms-a.ms)/3600000;
  if(!(dt > 0)) return d > 1;
  return dt*60 > MAX_GAP_MIN || d/dt > MAX_KMH;
}

/* 지명 — 가장 가까운 시·군·생활권 이름으로 "○○ 부근"이라 부른다 */
const PLACES = [
  ['광주 도심', 35.160, 126.851], ['광주 송정', 35.137, 126.791], ['광주 첨단', 35.220, 126.845],
  ['광주 평동', 35.122, 126.742], ['광주 하남', 35.190, 126.800], ['나주', 35.016, 126.711],
  ['나주 혁신도시', 35.020, 126.788], ['목포', 34.812, 126.392], ['무안', 34.990, 126.481],
  ['남악(전남도청)', 34.812, 126.462], ['함평', 35.066, 126.517], ['영암', 34.800, 126.697],
  ['담양', 35.321, 126.988], ['화순', 35.064, 126.987], ['장성', 35.302, 126.785],
  ['순천', 34.950, 127.487], ['광양', 34.940, 127.696], ['여수', 34.760, 127.662],
  ['보성', 34.771, 127.080], ['벌교', 34.845, 127.342], ['곡성', 35.282, 127.292],
  ['구례', 35.202, 127.463], ['고흥', 34.611, 127.285], ['장흥', 34.682, 126.907],
  ['강진', 34.642, 126.767], ['해남', 34.573, 126.599], ['영광', 35.277, 126.512],
  ['율촌산단', 34.880, 127.580], ['여수산단', 34.830, 127.680], ['광양항', 34.905, 127.690],
  ['대불산단', 34.750, 126.440], ['남평', 34.990, 126.840], ['능주', 34.980, 126.990]
];
function placeOf(lat, lon){
  let best = null;
  PLACES.forEach(([name, a, b]) => {
    const d = km({ lat, lon }, { lat: a, lon: b });
    if(!best || d < best.d) best = { name, d, lat: a, lon: b };
  });
  return best;
}
// "담양 남서쪽 약 4km" 처럼 기준 지명에서의 방향·거리로 부른다 (도로명은 자료에 없어 쓰지 않음)
function labelOf(lat, lon){
  const p = placeOf(lat, lon);
  if(p.d < 2) return `${p.name} 부근`;
  const dy = lat - p.lat, dx = (lon - p.lon) * Math.cos(lat * Math.PI / 180);
  const ang = (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;
  const dir = ['북', '북동', '동', '남동', '남', '남서', '서', '북서'][Math.round(ang / 45) % 8];
  return `${p.name} ${dir}쪽 약 ${Math.round(p.d)}km`;
}

/* 화물 목적지 방면 — 관측 경로가 지나간 권역 */
const CORRIDORS = [
  { id: 'gwangju', name: '광주 도심·산단', desc: '하남·첨단·평동산단, 도심 외곽순환' },
  { id: 'west', name: '나주·무안·목포 방면', desc: '나주, 함평, 무안, 남악, 목포항·대불산단',
    focus: [[34.74, 126.33], [35.13, 126.80]] },   // 지도 맞춤은 나주·함평·무안·목포만(해남·완도 쪽 남쪽 관측은 빼고)
  { id: 'north', name: '장성·담양 방면', desc: '장성, 담양 — 호남고속도로·국도 북부 축' },
  { id: 'east', name: '순천·여수·광양 방면', desc: '화순·곡성·구례, 순천, 벌교·고흥, 여수·광양 산단' }
];
function corridorOf(lat, lon){
  if(lon >= 127.05) return 'east';
  if(lat >= 35.25) return 'north';
  if(lat >= 35.05 && lon >= 126.72) return 'gwangju';
  if(lon < 126.80) return 'west';
  return 'east';
}

/* ---- 주행별 분석 ---- */
const drives = OBS.map(f => {
  // 사용자가 지운 구간: 시작 시각 이상 ~ 끝 시각 미만 행을 뺀다
  const rows = parseRows(f.text).filter(r => !CUT.some(c => r.time >= c.from && r.time < c.to) && km(r, BASE) > BASE_R);
  weigh(rows);
  let dist = 0;
  for(let i = 1; i < rows.length; i++) if(!isBreak(rows[i-1], rows[i])) dist += km(rows[i-1], rows[i]);
  const year = f.date.slice(0, 4);
  // 겨울 시즌: 11~2월을 겨울 한 시즌으로 (2024-11 ~ 2025-02 = '2024-25 겨울')
  const m = +f.date.slice(5, 7);
  const season = m >= 10 ? `${year}-${String(+year+1).slice(2)}` : `${+year-1}-${year.slice(2)}`;
  return { name: f.name, date: f.date, year, season, rows, dist };
}).filter(d => d.rows.length > 5).filter(d => {
  // 광주 시내만 빙글빙글 돈 순환 관측(2023년)과 한 자리에 서 있던 기록은 뺀다 → 지도·통계 모두 '다른 지역으로 이어지는 길'만
  const inCity = r => r.lat > 35.05 && r.lat < 35.26 && r.lon > 126.74 && r.lon < 127.0;
  if(d.rows.every(inCity)){ console.log('제외(광주 시내 순환):', d.date, d.name); return false; }
  const la = d.rows.map(r => r.lat), lo = d.rows.map(r => r.lon);
  if(km({ lat: Math.min(...la), lon: Math.min(...lo) }, { lat: Math.max(...la), lon: Math.max(...lo) }) <= 2){ console.log('제외(정지 기록):', d.date, d.name); return false; }
  return true;
});

// 주행 거리 가중: 관측 간격이 자료마다 달라(1분/10초) 점 개수 대신 '달린 거리'로 비율을 낸다
function weigh(rows){
  rows.forEach((r, i) => {
    const prev = rows[i-1];
    r.w = prev && !isBreak(prev, r) ? km(prev, r) : 0;
  });
}
function kmShare(rows, test){
  const total = rows.reduce((s, r) => s + r.w, 0) || 1;
  return +(rows.filter(test).reduce((s, r) => s + r.w, 0) / total * 100).toFixed(1);
}
function stats(rows){
  const n = rows.length || 1;
  const danger = rows.filter(r => r.road <= DANGER).length;
  const caution = rows.filter(r => r.road > DANGER && r.road <= CAUTION).length;
  // '보이지 않는 결빙': 기온은 영상인데 노면은 0℃ 이하
  const hidden = rows.filter(r => isFinite(r.air) && r.air > 0 && r.road <= 0).length;
  const withAir = rows.filter(r => isFinite(r.air));
  const colder = withAir.filter(r => r.road < r.air).length;
  const diff = withAir.reduce((s, r) => s + (r.road - r.air), 0) / (withAir.length || 1);
  const min = rows.reduce((m, r) => !m || r.road < m.road ? r : m, null);
  return {
    n: rows.length,
    km: +rows.reduce((s, r) => s + r.w, 0).toFixed(1),
    dangerPct: kmShare(rows, r => r.road <= DANGER),
    cautionPct: kmShare(rows, r => r.road > DANGER && r.road <= CAUTION),
    hiddenPct: kmShare(rows, r => isFinite(r.air) && r.air > 0 && r.road <= 0),
    pointDangerPct: +(danger/n*100).toFixed(1),
    hiddenPts: hidden,
    colderPct: +(colder/(withAir.length||1)*100).toFixed(1),
    meanRoadMinusAir: +diff.toFixed(2),
    minRoad: min ? +min.road.toFixed(1) : null,
    minAt: min ? { time: min.time, lat: +min.lat.toFixed(4), lon: +min.lon.toFixed(4), air: min.air, place: placeOf(min.lat, min.lon).name } : null
  };
}

const allRows = drives.flatMap(d => d.rows.map(r => ({ ...r, date: d.date, year: d.year })));
const years = ['2023', '2024', '2025', '2026'].map(y => {
  const ds = drives.filter(d => d.year === y);
  const rows = ds.flatMap(d => d.rows);
  return { year: y, drives: ds.length, days: new Set(ds.map(d => d.date)).size, km: Math.round(ds.reduce((s, d) => s + d.dist, 0)), ...stats(rows) };
});
const overall = { drives: drives.length, days: new Set(drives.map(d => d.date)).size, km: Math.round(drives.reduce((s, d) => s + d.dist, 0)), ...stats(allRows) };

/* 시간대별: 관측 시각(시)별 위험 비율 */
const byHour = {};
allRows.forEach(r => {
  const h = new Date(r.ms).getUTCHours();
  (byHour[h] = byHour[h] || []).push(r);
});
const hours = Object.keys(byHour).map(Number).sort((a, b) => a - b).map(h => {
  const s = stats(byHour[h]);
  return { hour: h, n: s.n, km: s.km, days: new Set(byHour[h].map(r => r.date)).size, dangerPct: s.dangerPct, cautionPct: s.cautionPct, meanRoad: +(byHour[h].reduce((a, r) => a + r.road, 0)/byHour[h].length).toFixed(1) };
});

/* 상습 결빙 구간: 약 1km 격자(0.01°)마다, 위험 판정이 나온 '서로 다른 관측일·연도' 수를 센다 */
const CELL = 0.01;
const cells = new Map();
allRows.forEach(r => {
  const key = `${Math.round(r.lat/CELL)}:${Math.round(r.lon/CELL)}`;
  if(!cells.has(key)) cells.set(key, { rows: [], dates: new Set(), dangerDates: new Set(), dangerYears: new Set() });
  const c = cells.get(key);
  c.rows.push(r); c.dates.add(r.date);
  if(r.road <= DANGER){ c.dangerDates.add(r.date); c.dangerYears.add(r.year); }
});
const cellList = [...cells.values()].map(c => {
  const lat = c.rows.reduce((s, r) => s + r.lat, 0)/c.rows.length;
  const lon = c.rows.reduce((s, r) => s + r.lon, 0)/c.rows.length;
  const min = Math.min(...c.rows.map(r => r.road));
  const mean = c.rows.reduce((s, r) => s + r.road, 0)/c.rows.length;
  return {
    lat: +lat.toFixed(4), lon: +lon.toFixed(4),
    visits: c.dates.size, dangerDays: c.dangerDates.size, dangerYears: [...c.dangerYears].sort(),
    dangerRate: +(c.dangerDates.size / c.dates.size).toFixed(2),
    minRoad: +min.toFixed(1), meanRoad: +mean.toFixed(1), rows: c.rows
  };
});
// 가까운 상습 격자를 한 구간으로 묶는다 (3km 이내)
const repeat = cellList.filter(c => c.dangerDays >= 2).sort((a, b) => b.dangerDays - a.dangerDays || a.minRoad - b.minRoad);
const zones = [];
repeat.forEach(c => {
  const z = zones.find(z => km(z, c) <= 3);
  if(z){ z.cells.push(c); }
  else zones.push({ lat: c.lat, lon: c.lon, cells: [c] });
});
const hotspots = zones.map(z => {
  // 격자 평균 위치는 도로에서 벗어날 수 있다(굽은 길·여러 길 평균) → 평균에 가장 가까운 '실제 위험 관측 지점'으로 옮긴다
  const cLat = z.cells.reduce((s, c) => s + c.lat, 0)/z.cells.length;
  const cLon = z.cells.reduce((s, c) => s + c.lon, 0)/z.cells.length;
  let best = null, bd = 1e9;
  z.cells.forEach(c => c.rows.forEach(r => { if(r.road > DANGER) return; const d = km({ lat: cLat, lon: cLon }, r); if(d < bd){ bd = d; best = r; } }));
  const lat = best ? best.lat : cLat, lon = best ? best.lon : cLon;
  return {
    label: labelOf(lat, lon), corridor: corridorOf(lat, lon), lat: +lat.toFixed(4), lon: +lon.toFixed(4),
    dangerDays: Math.max(...z.cells.map(c => c.dangerDays)),
    visits: Math.max(...z.cells.map(c => c.visits)),
    years: [...new Set(z.cells.flatMap(c => c.dangerYears))].sort(),
    minRoad: Math.min(...z.cells.map(c => c.minRoad)),
    cells: z.cells.length
  };
}).sort((a, b) => b.years.length - a.years.length || b.dangerDays - a.dangerDays || a.minRoad - b.minRoad);

/* 지도용 경로: 연도별로 30초~1분 간격 점을 줄여 [lat, lon, 노면온도] 로 담는다 */
const tracks = drives.map(d => {
  const pts = [];
  let last = null, skipped = [];
  const put = r => { pts.push([+r.lat.toFixed(4), +r.lon.toFixed(4), +r.road.toFixed(1), isFinite(r.air) ? +r.air.toFixed(1) : null, r.time.slice(11, 16), last && isBreak(last, r) ? 1 : 0]); last = r; skipped = []; };
  // 선분 last→r 에서 r0 까지의 거리(km) — 굽은 길을 직선으로 질러가지 않게 확인
  const off = (a, b, q) => { const c = Math.cos(a.lat * Math.PI / 180), ax = a.lon * c, ay = a.lat, dx = b.lon * c - ax, dy = b.lat - ay, L2 = dx * dx + dy * dy;
    const t = L2 ? Math.max(0, Math.min(1, ((q.lon * c - ax) * dx + (q.lat - ay) * dy) / L2)) : 0; return 111.2 * Math.hypot(q.lon * c - ax - t * dx, q.lat - ay - t * dy); };
  d.rows.forEach(r => {
    // 안전 구간은 성기게(400m) 담되, 건너뛴 점이 직선에서 20m 넘게 벗어나면(굽은 길) 바로 앞 점을 남긴다
    if(last && !isBreak(last, r) && km(last, r) < 0.4 && r.road > CAUTION){
      if(skipped.length && skipped.some(q => off(last, r, q) > 0.02)) put(skipped[skipped.length - 1]);
      skipped.push(r); return;
    }
    if(last && skipped.length && !isBreak(last, r) && skipped.some(q => off(last, r, q) > 0.02)) put(skipped[skipped.length - 1]);
    put(r);
  });
  return { date: d.date, year: d.year, km: +d.dist.toFixed(1), pts };
});

/* 시즌별 첫 위험 관측일 (겨울 결빙이 언제부터 나오는지) */
const firstDanger = {};
drives.forEach(d => {
  if(d.rows.some(r => r.road <= DANGER)){
    if(!firstDanger[d.season] || d.date < firstDanger[d.season]) firstDanger[d.season] = d.date;
  }
});

// 주행이 지나간 생활권(5km 이내에 들어간 지명) — 목적지 필터에 쓴다
function placesOn(rows){
  const seen = [];
  rows.forEach(r => {
    const p = placeOf(r.lat, r.lon);
    if(p.d <= 6 && seen[seen.length-1] !== p.name && !seen.includes(p.name)) seen.push(p.name);
  });
  return seen;
}
const perDrive = drives.map(d => ({ date: d.date, year: d.year, start: d.rows[0].time.slice(11, 16), end: d.rows[d.rows.length-1].time.slice(11, 16), places: placesOn(d.rows), ...stats(d.rows), km: +d.dist.toFixed(1) }));

/* 새벽(04~08시) vs 낮(10~16시) */
const hourOf = r => new Date(r.ms).getUTCHours();
const isDawn = r => { const h = hourOf(r); return h >= 4 && h <= 8; };
const isDay = r => { const h = hourOf(r); return h >= 10 && h <= 16; };
const dawn = stats(allRows.filter(isDawn));
const day = stats(allRows.filter(isDay));

/* 방면별 */
const corridors = CORRIDORS.map(c => {
  const rows = allRows.filter(r => corridorOf(r.lat, r.lon) === c.id);
  const dRows = rows.filter(isDawn);
  const dates = new Set(rows.map(r => r.date));
  const dawnDates = new Set(dRows.map(r => r.date));
  const cs = stats(rows), ds = stats(dRows);
  // 지도에서 방면을 고르면 이 범위로 맞춘다 — 결빙지도에 그리는 새벽 관측 범위(없으면 전체)
  const inFocus = r => !c.focus || (r.lat >= c.focus[0][0] && r.lat <= c.focus[1][0] && r.lon >= c.focus[0][1] && r.lon <= c.focus[1][1]);
  const fd = dRows.filter(inFocus), bRows = fd.length ? fd : dRows.length ? dRows : rows;
  const lats = bRows.map(r => r.lat), lons = bRows.map(r => r.lon);
  return {
    ...c,
    days: dates.size, dawnDays: dawnDates.size,
    km: cs.km, dawnKm: ds.km,
    dangerPct: cs.dangerPct, dawnDangerPct: ds.dangerPct, dawnCautionPct: ds.cautionPct,
    hiddenPct: cs.hiddenPct, minRoad: cs.minRoad, minAt: cs.minAt && { ...cs.minAt, label: labelOf(cs.minAt.lat, cs.minAt.lon) },
    bounds: [[Math.min(...lats), Math.min(...lons)], [Math.max(...lats), Math.max(...lons)]],
    hotspots: hotspots.filter(h => h.corridor === c.id).length
  };
});

/* ---- 노면온도 편차(열 지문) — 계산법은 fingerprint.cjs 머리말 참고 ---- */
require('./fingerprint.cjs').buildFingerprint(__dirname, { parseRows, isBreak, km, labelOf }).then(fingerprint => {
const fp = fingerprint, lv = (n, l) => `${n} ${l.drives}회·쌍 ${l.pairs}개·반복성 r=${l.medianR}${l.ready ? '(사용)' : ''}·후보 ${l.cells.length}곳`;
console.log(`노면온도 편차: 1초 자료 ${fp.sources.dense}회·1분 자료 ${fp.sources.sparse}회 | ${lv('100m칸', fp.fine)} | ${lv('500m칸', fp.coarse)} → ${fp.use ? fp.use + ' 화면 사용' : '아직 점검만(화면 변화 없음)'}`);
const out = {
  generated: new Date().toISOString().slice(0, 10),
  criteria: { danger: DANGER, caution: CAUTION },
  overall, years, hours, dawn, day, corridors, hotspots, firstDanger, perDrive, tracks, fingerprint
};
fs.writeFileSync(path.join(__dirname, 'driver-data.js'),
  '// 화물운전자 안내 화면용 요약 자료. build-driver-data.cjs가 만든다 — 직접 고치지 마세요.\nconst DRIVER_DATA = ' + JSON.stringify(out) + ';\n');

if(process.argv.includes('--report')){
  console.log('OVERALL', JSON.stringify(overall));
  years.forEach(y => console.log('YEAR', JSON.stringify(y)));
  console.log('HOURS'); hours.forEach(h => console.log('  ', JSON.stringify(h)));
  console.log('FIRST DANGER', JSON.stringify(firstDanger));
  console.log('DAWN', JSON.stringify(dawn)); console.log('DAY', JSON.stringify(day));
  corridors.forEach(c => console.log('CORRIDOR', JSON.stringify(c)));
  console.log('HOTSPOTS (top 15)'); hotspots.slice(0, 15).forEach(h => console.log('  ', JSON.stringify(h)));
  console.log('DRIVES'); perDrive.forEach(d => console.log('  ', d.date, d.start + '-' + d.end, d.km + 'km', 'danger', d.dangerPct, 'caution', d.cautionPct, 'hidden', d.hiddenPct, 'min', d.minRoad, d.minAt && d.minAt.place, '|', d.places.join('>')));
}
console.log('driver-data.js 작성 완료 — 주행', drives.length, '건, 상습구간', hotspots.length, '곳, 크기', fs.statSync(path.join(__dirname, 'driver-data.js')).size, 'bytes');

});
