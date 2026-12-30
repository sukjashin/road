// 결빙지도 '취약구간' 층 자료(ri-data.js)를 만든다.
// 근거: 박문수 외(2021), 「도로기상차량으로 관측한 노면온도자료를 이용한 도로살얼음 취약 구간 산정」, 『대기』 31(5), 525-537.
// 기준: 12/4·12/23 이틀 비교 보고서(reports/ri-report.cjs)에서 관측자와 정한 것을 모든 1초 관측에 넓혀 쓴다.
//   ① 주행마다 그날 주행 안에서 노면온도 편차(DT)·편차 변화량(ΔDT)의 하위 5%·10% 지점을 고른다(새벽 09:30 전·밤 18시 뒤만).
//   ② 같은 곳(75m 안)을 지난 주행끼리 비교한다.
//      위험 = 지난 횟수의 절반 넘게 하위 5%(두 번 지났으면 두 번 모두)
//      주의 = 절반 넘게 하위 10% 안(위험 제외)
//      관심 = 하위 5%가 있었지만 절반이 안 됨(한 번만 지나간 길의 하위 5% 포함)   해당없음 = 그 밖
//   ③ 1km 안에 있는 위험·주의는 한 구간으로 묶고 그 사이 전체를 가장 높은 단계로 칠한다.
// 실행: node build-ri-data.cjs   → ri-data.js
const fs = require('fs');
const path = require('path');
const ROOT = __dirname;
const { P, toSpace, driveIndex } = require('./fingerprint.cjs');
const bsrc = fs.readFileSync(path.join(ROOT, 'build-driver-data.cjs'), 'utf8');
const part = bsrc.slice(bsrc.indexOf('/* 판정 기준'), bsrc.indexOf('/* 화물 목적지')).replace("['대불산단',", "['완도', 34.311, 126.755], ['대불산단',");
const { parseRows, isBreak, km, labelOf, BASE, BASE_R } = new Function(part + '\nreturn { parseRows, isBreak, km, labelOf, BASE, BASE_R };')();

const MATCH_KM = 0.075, CLUSTER_KM = 1, MIN_PTS = 200;   // 10km 미만 주행은 하위 % 기준이 흔들려 뺀다
const hourOf = r => { const d = new Date(r.ms); return d.getUTCHours() + d.getUTCMinutes() / 60; };
const night = r => hourOf(r) < P.dawnEnd || hourOf(r) >= P.nightStart;
const quantile = (a, q) => { const t = [...a].sort((x, y) => x - y); return t[Math.floor(q * (t.length - 1))]; };

/* ① 주행별 단계 — 1초(_real_) 자료만 */
const drives = [];
fs.readdirSync(path.join(ROOT, 'aws_1분')).filter(y => /^\d{4}$/.test(y)).sort().forEach(y => {
  fs.readdirSync(path.join(ROOT, 'aws_1분', y)).filter(f => /_real_\d{8}\.txt$/.test(f)).sort().forEach(f => {
    const day = f.match(/(\d{8})/)[1];
    const all = parseRows(fs.readFileSync(path.join(ROOT, 'aws_1분', y, f), 'utf8')).filter(r => night(r) && km(r, BASE) > BASE_R);
    // 새벽과 밤은 다른 주행으로 나눈다(같은 날 저녁·다음 날 새벽 등)
    [all.filter(r => hourOf(r) < 12), all.filter(r => hourOf(r) >= 12)].forEach(rows => {
      if(rows.length < 100) return;
      const sp = toSpace(rows, km, isBreak);
      if(!sp.dense || sp.pts.length < MIN_PTS) return;
      const idx = driveIndex(sp), pts = sp.pts;
      const dDT = idx.DT.map((v, i) => i && pts[i].seg === pts[i - 1].seg ? v - idx.DT[i - 1] : 0);
      const th = q => [quantile(idx.DT, q), quantile(dDT, q)];
      const [a5, b5] = th(.05), [a10, b10] = th(.10);
      pts.forEach((p, i) => { p.lv = idx.DT[i] < a5 || dDT[i] < b5 ? 3 : idx.DT[i] < a10 || dDT[i] < b10 ? 2 : 0; });
      // 관측 시각(가장 가까운 원자료 행)
      let j = 0;
      pts.forEach(p => { let best = Infinity, bi = j; for(let k = Math.max(0, j - 50); k < rows.length && k < j + 400; k++){ const d = (rows[k].lat - p.lat) ** 2 + (rows[k].lon - p.lon) ** 2; if(d < best){ best = d; bi = k; } } j = bi; p.time = rows[bi].time.slice(11, 16); });
      const id = `${day}${hourOf(rows[0]) >= 12 ? '밤' : '새벽'}`;
      drives.push({ id, day, label: `${+day.slice(4, 6)}/${+day.slice(6)} ${hourOf(rows[0]) >= 12 ? '밤' : '새벽'}`, year: day.slice(0, 4),
        t0: rows[0].time.slice(11, 16), t1: rows[rows.length - 1].time.slice(11, 16), km: +(pts.length * P.stepM / 1000).toFixed(1), pts });
    });
  });
});

/* 주행별 격자(가까운 점 찾기) */
const CELL = 0.001, key = (a, b) => `${a}:${b}`;
drives.forEach(d => { d.grid = new Map(); d.pts.forEach((p, i) => { const k = key(Math.round(p.lat / CELL), Math.round(p.lon / CELL)); (d.grid.get(k) || d.grid.set(k, []).get(k)).push(i); }); });
const nearest = (d, q) => { const a = Math.round(q.lat / CELL), b = Math.round(q.lon / CELL); let best = null, bd = MATCH_KM;
  for(let da = -1; da <= 1; da++) for(let db = -1; db <= 1; db++) (d.grid.get(key(a + da, b + db)) || []).forEach(i => { const dd = km(q, d.pts[i]); if(dd <= bd){ bd = dd; best = d.pts[i]; } });
  return best; };

/* 기준 선: 긴 주행부터, 이미 깔린 선과 겹치지 않는 점만 덧붙인다(같은 길은 한 줄) */
const base = [], bgrid = new Map();
const nearBase = q => { const a = Math.round(q.lat / CELL), b = Math.round(q.lon / CELL);
  for(let da = -1; da <= 1; da++) for(let db = -1; db <= 1; db++) for(const i of (bgrid.get(key(a + da, b + db)) || [])) if(km(q, base[i]) <= MATCH_KM) return true; return false; };
[...drives].sort((x, y) => y.pts.length - x.pts.length).forEach(d => {
  const add = d.pts.filter(q => !nearBase(q));
  add.forEach(q => { const i = base.push({ lat: q.lat, lon: q.lon, x: q.x, seg: `${d.id}|${q.seg}` }) - 1; const k = key(Math.round(q.lat / CELL), Math.round(q.lon / CELL)); (bgrid.get(k) || bgrid.set(k, []).get(k)).push(i); });
});

/* ② 같은 곳을 지난 주행끼리 비교 */
base.forEach(b => {
  b.obs = [];
  drives.forEach(d => { const q = nearest(d, b); if(q) b.obs.push({ d, q }); });
  const n3 = b.obs.filter(o => o.q.lv === 3).length, n2 = b.obs.filter(o => o.q.lv >= 2).length;
  // 이틀 비교의 '이틀 모두'를 여러 번 지난 곳에서는 '지난 횟수의 절반 넘게'로 넓힌다(2번 → 2번, 3번 → 2번, 4번 → 3번)
  const maj = Math.floor(b.obs.length / 2) + 1;
  b.raw = b.obs.length >= 2 ? (n3 >= maj ? 3 : n2 >= maj ? 2 : n3 >= 1 ? 1 : 0) : (n3 === 1 ? 1 : 0);
  b.lv = b.raw;
});
// 기준 선 안에서 토막(seg)·달린 거리(x) 순서로 정리
const order = [...base.keys()].sort((i, j) => base[i].seg < base[j].seg ? -1 : base[i].seg > base[j].seg ? 1 : base[i].x - base[j].x);
const B = order.map(i => base[i]);

/* ③ 1km 안의 위험·주의는 한 구간으로, 가장 높은 단계로 */
{ let cur = null; const cl = [];
  B.forEach((p, i) => { if(p.raw < 2) return; if(cur && B[cur.e].seg === p.seg && p.x - B[cur.e].x <= CLUSTER_KM) cur.e = i; else { cur = { s: i, e: i }; cl.push(cur); } });
  cl.forEach(r => { let mx = 0; for(let i = r.s; i <= r.e; i++) mx = Math.max(mx, B[i].raw); for(let i = r.s; i <= r.e; i++) B[i].lv = mx; }); }

/* 같은 단계가 이어지는 선으로 */
const r5 = v => +v.toFixed(5);
const segs = [];
let cur = null;
B.forEach((p, i) => {
  const prev = B[i - 1], linked = prev && prev.seg === p.seg && p.x - prev.x <= 0.15;
  if(!cur || !linked || cur.lv !== p.lv){
    cur = { lv: p.lv, ix: linked && cur ? [i - 1] : [] }; segs.push(cur);
  }
  cur.ix.push(i);
});
const NAME = ['해당없음', '관심', '주의', '위험'];
const out = segs.filter(s => s.ix.length > 1 || s.lv > 0).map(s => {
  const pts = s.ix.map(i => B[i]);
  const c = (s.lv ? pts : pts.filter((_, k) => k % 3 === 0 || k === pts.length - 1)).map(p => [r5(p.lat), r5(p.lon)]);
  if(!s.lv) return [0, c];
  const mid = pts[Math.floor(pts.length / 2)];
  // 이 구간을 지난 주행과 그때의 단계
  const seen = new Map();
  pts.forEach(p => p.obs.forEach(o => { const v = seen.get(o.d.id) || { d: o.d, lv: 0, t: o.q.time, road: Infinity }; v.lv = Math.max(v.lv, o.q.lv); v.road = Math.min(v.road, o.q.road); seen.set(o.d.id, v); }));
  const by = [...seen.values()].sort((a, b) => a.d.id < b.d.id ? -1 : 1).map(v => [v.d.label, v.lv, v.t, +v.road.toFixed(1)]);
  return [s.lv, c, labelOf(mid.lat, mid.lon), Math.round((pts[pts.length - 1].x - pts[0].x) * 1000 + P.stepM), by];
});
const kmBy = lv => +(B.filter(p => p.lv === lv).length * P.stepM / 1000).toFixed(1);
const cntBy = lv => out.filter(s => s[0] === lv).length;
const RI = {
  generated: new Date().toISOString().slice(0, 10),
  method: '박문수 외(2021) 결빙지수(RI) — 주행마다 노면온도 편차 하위 5%·10%를 고르고, 같은 곳을 지난 주행끼리 비교',
  rule: { 3: '지난 횟수의 절반 넘게 하위 5%', 2: '절반 넘게 하위 10% 안', 1: '하위 5%가 있었지만 절반이 안 됨', clusterKm: CLUSTER_KM, matchM: MATCH_KM * 1000 },
  drives: drives.map(d => ({ id: d.id, label: d.label, year: d.year, t: `${d.t0}~${d.t1}`, km: d.km })),
  total: { km: +(B.length * P.stepM / 1000).toFixed(1), 3: kmBy(3), 2: kmBy(2), 1: kmBy(1), n3: cntBy(3), n2: cntBy(2), n1: cntBy(1) },
  segs: out
};
fs.writeFileSync(path.join(ROOT, 'ri-data.js'),
  '// 결빙지도 \'취약구간\' 층 자료 — node build-ri-data.cjs 로 만든다. 직접 고치지 마세요.\n' +
  '// segs: [단계(0 해당없음·1 관심·2 주의·3 위험), [[위도,경도]…], 위치, 길이(m), [[주행, 그때 단계(0·2·3), 시각, 최저 노면온도]…]]\n' +
  'const RI_DATA = ' + JSON.stringify(RI) + ';\n');
console.log(`주행 ${drives.length}회: ${drives.map(d => `${d.label}(${d.km}km)`).join(', ')}`);
console.log(`도로 ${RI.total.km}km → 위험 ${RI.total[3]}km(${RI.total.n3}곳) · 주의 ${RI.total[2]}km(${RI.total.n2}곳) · 관심 ${RI.total[1]}km(${RI.total.n1}곳)`);
console.log(`ri-data.js ${(fs.statSync(path.join(ROOT, 'ri-data.js')).size / 1024).toFixed(0)}KB`);
