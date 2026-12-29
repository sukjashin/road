// 하루 관측자료로 결빙지수(RI) 취약구간을 계산해 지도·표·PDF를 만든다.
// 근거: 박문수 외(2021), 『대기』 31(5), 525-537 — 계산 자체는 ../fingerprint.cjs와 같다(DT·ΔDT·RI).
// 실행: node reports/ri-report.cjs 20261204
// 출력: reports/RI_<날짜>/  취약구간표.csv, 결빙지수_지도.html, 결빙지수_보고서.html, 결빙지수_보고서.pdf
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { P, toSpace, driveIndex, background } = require(path.join(ROOT, 'fingerprint.cjs'));

// build-driver-data.cjs의 판독 함수(parseRows·isBreak·km·labelOf)를 그대로 가져와 쓴다(두 곳이 어긋나지 않게)
const bsrc = fs.readFileSync(path.join(ROOT, 'build-driver-data.cjs'), 'utf8');
const part = bsrc.slice(bsrc.indexOf('/* 판정 기준'), bsrc.indexOf('/* 화물 목적지'));
// 보고서에서는 완도 쪽 관측도 있어 지명 하나를 더한다(앱 자료는 그대로)
const part2 = part.replace("['대불산단',", "['완도', 34.311, 126.755], ['대불산단',");
const { parseRows, isBreak, km, labelOf, BASE, BASE_R } = new Function(part2 + '\nreturn { parseRows, isBreak, km, labelOf, BASE, BASE_R };')();

const day = process.argv[2] || '20261204';
const file = fs.readdirSync(path.join(ROOT, 'aws_1분', day.slice(0, 4))).find(f => f.includes(`_real_${day}`));
if(!file) throw new Error(`1초 자료가 없습니다: ${day}`);
const OUT = path.join(__dirname, `RI_${day}`);
fs.mkdirSync(OUT, { recursive: true });

const hourOf = r => { const d = new Date(r.ms); return d.getUTCHours() + d.getUTCMinutes() / 60; };
const all = parseRows(fs.readFileSync(path.join(ROOT, 'aws_1분', day.slice(0, 4), file), 'utf8'));
const night = r => hourOf(r) < P.dawnEnd || hourOf(r) >= P.nightStart;
const rows = all.filter(r => night(r) && km(r, BASE) > BASE_R);
const dayRows = all.filter(r => !night(r));

const sp = toSpace(rows, km, isBreak);
const idx = driveIndex(sp);
const pts = sp.pts;

// 4단계: 논문의 RI(하위 10%→1, 5%→2)에 '관심'(하위 20%)을 한 단계 더했다.
//   위험(3) = DT 또는 ΔDT가 하위 5%  (= RI 2)
//   주의(2) = 하위 5~10%              (= RI 1)
//   관심(1) = 하위 10~20%
//   해당없음(0) = 그 밖
const LVQ = { 3: 0.05, 2: 0.10, 1: 0.20 };
const NAME = { 0: '해당없음', 1: '관심', 2: '주의', 3: '위험' };
const quantile = (a, q) => { const t = [...a].sort((x, y) => x - y); return t[Math.floor(q * (t.length - 1))]; };
const dDT = idx.DT.map((v, i) => i && pts[i].seg === pts[i - 1].seg ? v - idx.DT[i - 1] : 0);
const TH = {}; [1, 2, 3].forEach(k => { TH[k] = { dt: quantile(idx.DT, LVQ[k]), ddt: quantile(dDT, LVQ[k]) }; });
const LV = idx.DT.map((v, i) => [3, 2, 1].find(k => v < TH[k].dt || dDT[i] < TH[k].ddt) || 0);
LV.forEach((l, i) => { if(Math.max(0, l - 1) !== idx.RI[i]) throw new Error('RI와 단계가 어긋남'); });

// 배경(LPF)도 그림용으로 다시 구한다 — driveIndex와 같은 구간 나눔
const bg = new Array(pts.length).fill(null);
const groups = new Map();
pts.forEach((p, i) => { const g = `${p.seg}|${Math.floor(p.x / P.chunkKm)}`; (groups.get(g) || groups.set(g, []).get(g)).push(i); });
groups.forEach(ix => { if(ix.length < 40) return; const b = background(ix.map(i => pts[i].road), P.lpfK); ix.forEach((i, k) => { bg[i] = b[k]; }); });

// 각 점의 관측 시각: 가장 가까운 원자료 행
let j = 0;
pts.forEach(p => {
  let best = Infinity, bi = j;
  for(let k = Math.max(0, j - 50); k < rows.length && k < j + 400; k++){ const d = (rows[k].lat - p.lat) ** 2 + (rows[k].lon - p.lon) ** 2; if(d < best){ best = d; bi = k; } }
  j = bi; p.time = rows[bi].time.slice(11, 16); p.air = rows[bi].air;
});

// 취약구간: '관심' 이상인 점을 이어 붙인다(같은 토막, 150m 이내 틈은 한 덩어리). 100m 미만 한 점짜리는 뺀다.
const sections = [];
let cur = null;
pts.forEach((p, i) => {
  if(LV[i] < 1) return;
  if(cur && p.seg === pts[cur.end].seg && p.x - pts[cur.end].x <= 0.15) cur.end = i;
  else { if(cur) sections.push(cur); cur = { start: i, end: i }; }
});
if(cur) sections.push(cur);
const secs = sections.map(s => {
  const ix = []; for(let i = s.start; i <= s.end; i++) ix.push(i);
  const hit = ix.filter(i => LV[i] >= 1);
  const mid = pts[ix[Math.floor(ix.length / 2)]];
  const dtMin = Math.min(...ix.map(i => idx.DT[i]));
  const roads = ix.map(i => pts[i].road);
  return {
    ix, riMax: Math.max(...ix.map(i => LV[i])), ri2: ix.filter(i => LV[i] === 3).length,
    len: (pts[s.end].x - pts[s.start].x) * 1000 + P.stepM, hit: hit.length,
    dtMin, roadMin: Math.min(...roads), roadMean: roads.reduce((a, b) => a + b, 0) / roads.length,
    t0: pts[s.start].time, t1: pts[s.end].time, x0: pts[s.start].x, x1: pts[s.end].x,
    lat: mid.lat, lon: mid.lon, label: labelOf(mid.lat, mid.lon)
  };
}).filter(s => s.len >= 100)
  .sort((a, b) => b.riMax - a.riMax || b.ri2 - a.ri2 || a.dtMin - b.dtMin)
  .map((s, k) => ({ ...s, rank: k + 1 }));

const f1 = v => v.toFixed(1), f2 = v => v.toFixed(2);
const n1 = idx.RI.filter(v => v === 1).length, n2 = idx.RI.filter(v => v === 2).length;
// 한눈에 보이게(지도·보고서·표 공통): 1km 안에 이어지는 구간들을 한 '묶음'으로 합치고, 묶음 단계는 그 안의 가장 높은 단계(합치기 규칙과 같음)
const ZONE_GAP_KM = Number(process.env.ZONE_GAP || 1);
const zones = [];
[...secs].sort((a, b) => a.ix[0] - b.ix[0]).forEach(sc => {
  const z = zones[zones.length - 1];
  if(z && pts[z.end].seg === pts[sc.ix[0]].seg && sc.x0 - pts[z.end].x <= ZONE_GAP_KM){ z.end = sc.ix[sc.ix.length - 1]; z.secs.push(sc); }
  else zones.push({ start: sc.ix[0], end: sc.ix[sc.ix.length - 1], secs: [sc] });
});
zones.forEach(z => {
  z.lv = Math.max(...z.secs.map(s => s.riMax));
  z.len = (pts[z.end].x - pts[z.start].x) * 1000 + P.stepM;
  z.roadMin = Math.min(...z.secs.map(s => s.roadMin));
  z.dtMin = Math.min(...z.secs.map(s => s.dtMin));
  z.best = Math.min(...z.secs.map(s => s.rank));
  z.ri2 = z.secs.reduce((a, s) => a + s.ri2, 0);
  z.hot = z.secs.reduce((a, s) => a + s.len, 0);   // 묶음 안 실제 취약구간 길이 합
  z.x0 = pts[z.start].x; z.x1 = pts[z.end].x;
  const mid = pts[Math.floor((z.start + z.end) / 2)];
  z.lat = mid.lat; z.lon = mid.lon; z.label = labelOf(mid.lat, mid.lon);
  z.t = `${pts[z.start].time}~${pts[z.end].time}`;
});
zones.sort((a, b) => b.lv - a.lv || b.ri2 - a.ri2 || a.dtMin - b.dtMin).forEach((z, k) => { z.rank = k + 1; });
console.log(`지도 묶음(${ZONE_GAP_KM}km): ${zones.length}곳 ${(zones.reduce((a, z) => a + z.len, 0) / 1000).toFixed(1)}km — 위험 ${zones.filter(z => z.lv === 3).length}·주의 ${zones.filter(z => z.lv === 2).length}·관심 ${zones.filter(z => z.lv === 1).length}`);
// 연달아 있는 구간은 그 안의 가장 높은 단계로 통일한다(관측자 요청):
//   위험+주의 → 위험, 주의+관심 → 주의, 위험+주의+관심 → 위험, 관심만 → 관심
const SL = new Array(pts.length).fill(0);
zones.forEach(z => z.secs.forEach(sc => sc.ix.forEach(i => { SL[i] = z.lv; })));   // 색은 실제 취약구간 위에만, 단계는 묶음 단계
const nLv = [0, 1, 2, 3].map(k => SL.filter(v => v === k).length);
const nPt = [0, 1, 2, 3].map(k => LV.filter(v => v === k).length);
const total = pts.length ? pts[pts.length - 1].x : 0;
const lenSum = secs.reduce((a, s) => a + s.len, 0);
const roadAll = pts.map(p => p.road);
const summary = {
  day: `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}`, file,
  t0: rows[0] && rows[0].time.slice(11, 16), t1: rows.length && rows[rows.length - 1].time.slice(11, 16),
  rawN: rows.length, dayN: dayRows.length, ptsN: pts.length, total, n1, n2, secN: secs.length, lenSum,
  roadMin: Math.min(...roadAll), roadMax: Math.max(...roadAll), spread: idx.spread
};
console.log(`${summary.day} ${summary.t0}~${summary.t1} | 원자료 ${rows.length}행(낮 ${dayRows.length}행 제외) → 50m 점 ${pts.length}개, ${f1(total)}km`);
console.log(`점 단계 위험 ${nPt[3]}·주의 ${nPt[2]}·관심 ${nPt[1]} / 구간 통일 후 위험 ${nLv[3]}·주의 ${nLv[2]}·관심 ${nLv[1]}·해당없음 ${nLv[0]}점 → 관심 이상 구간 ${secs.length}곳 (합 ${f1(lenSum / 1000)}km)`);
zones.slice(0, 12).forEach(z => console.log(`${z.rank}. ${NAME[z.lv]} ${z.label} ${z.t} ${Math.round(z.len)}m(구간 ${z.secs.length}개) DTmin ${f2(z.dtMin)} 노면 ${f1(z.roadMin)}℃`));

/* ---------- 표(CSV, 엑셀에서 바로 열리게 BOM) ---------- */
const csvHead = ['순위', '단계', '위치', '시각', '묶음 길이(m)', '묶은 구간 수', '취약구간 길이 합(m)', '위험 점 수(50m)', '주행거리(km) 시작', '주행거리(km) 끝', '최저 노면온도편차(DT)', '최저 노면온도(℃)', '위도', '경도'];
const csv = [csvHead, ...zones.map(z => [z.rank, NAME[z.lv], z.label, z.t, Math.round(z.len), z.secs.length, Math.round(z.hot), z.ri2, f2(z.x0), f2(z.x1), f2(z.dtMin), f1(z.roadMin), z.lat.toFixed(5), z.lon.toFixed(5)])]
  .map(r => r.map(v => /[",]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(',')).join('\r\n');
fs.writeFileSync(path.join(OUT, '취약구간표.csv'), '\ufeff' + csv);

/* ---------- 색 (상태색: 관심 노랑, 주의 주황, 위험 빨강 — 늘 글자와 함께) ---------- */
const C = { 0: '#9a9a9a', 1: '#fbb315', 2: '#f18a59', 3: '#dc3c3d' };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ---------- 정적 지도(SVG) — 시군 경계는 basemap.js ---------- */
const BM = new Function(fs.readFileSync(path.join(ROOT, 'basemap.js'), 'utf8') + '\nreturn BASEMAP;')();
function svgMap(W, H){
  const la = pts.map(p => p.lat), lo = pts.map(p => p.lon);
  let y0 = Math.min(...la), y1 = Math.max(...la), x0 = Math.min(...lo), x1 = Math.max(...lo);
  const padY = (y1 - y0) * .08 + .02, padX = (x1 - x0) * .08 + .02; y0 -= padY; y1 += padY; x0 -= padX; x1 += padX;
  const k = Math.cos((y0 + y1) / 2 * Math.PI / 180);
  const s = Math.min(W / ((x1 - x0) * k), H / (y1 - y0));
  const ox = (W - (x1 - x0) * k * s) / 2, oy = (H - (y1 - y0) * s) / 2;
  const X = lon => (ox + (lon - x0) * k * s).toFixed(1), Y = lat => (oy + (y1 - lat) * s).toFixed(1);
  let g = '';
  BM.areas.forEach(a => {
    const d = a.g.map(poly => poly.map(ring => 'M' + ring.map(([lon, lat]) => `${X(lon)},${Y(lat)}`).join('L') + 'Z').join('')).join('');
    g += `<path d="${d}" fill="#f4f4f1" stroke="#d6d6d0" stroke-width=".8"/>`;
  });
  BM.areas.forEach(a => {   // 시군 이름(화면 안에 들어오는 것만)
    const ring = a.g[0][0]; const cx = ring.reduce((t, p) => t + p[0], 0) / ring.length, cy = ring.reduce((t, p) => t + p[1], 0) / ring.length;
    if(cx > x0 && cx < x1 && cy > y0 && cy < y1) g += `<text x="${X(cx)}" y="${Y(cy)}" font-size="11" fill="#9a9a94" text-anchor="middle">${esc(a.n)}</text>`;
  });
  // 주행선: 전체는 회색(해당없음), 그 위에 구간마다 통일한 단계 색
  const poly = (ix, col, w) => `<polyline points="${ix.map(i => `${X(pts[i].lon)},${Y(pts[i].lat)}`).join(' ')}" fill="none" stroke="${col}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
  let run = [];
  pts.forEach((p, i) => { if(i && pts[i - 1].seg !== p.seg){ if(run.length > 1) g += poly(run, C[0], 2.5); run = []; } run.push(i); });
  if(run.length > 1) g += poly(run, C[0], 2.5);
  [1, 2, 3].forEach(r => {
    let ix = [];
    const out = () => { if(ix.length) g += poly(ix.length > 1 ? ix : [ix[0], ix[0]], C[r], r === 1 ? 4.5 : 5.5); ix = []; };
    pts.forEach((p, i) => {
      if(SL[i] === r){ if(ix.length && pts[ix[ix.length - 1]].seg !== p.seg) out(); ix.push(i); }
      else out();
    });
    out();
  });
  zones.slice(0, 10).forEach(sc => {
    g += `<circle cx="${X(sc.lon)}" cy="${Y(sc.lat)}" r="9" fill="#fff" stroke="#222" stroke-width="1.5"/><text x="${X(sc.lon)}" y="${(+Y(sc.lat) + 4).toFixed(1)}" font-size="11" font-weight="700" text-anchor="middle" fill="#222">${sc.rank}</text>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" xmlns="http://www.w3.org/2000/svg" style="background:#eaf1f6;border-radius:8px">${g}</svg>`;
}

/* ---------- 거리 단면 그림(노면온도·배경 / 결빙지수) ---------- */
function svgProfile(W, H){
  const L = 44, R = 10, T = 14, B = 26, H1 = H * .62, H2 = H - H1 - 18;
  const xs = v => L + v / total * (W - L - R);
  const rv = roadAll.concat(bg.filter(v => v != null)), lo = Math.floor(Math.min(...rv)), hi = Math.ceil(Math.max(...rv));
  const ys = v => T + (hi - v) / (hi - lo) * (H1 - T - 6);
  let g = '';
  for(let v = lo; v <= hi; v++) g += `<line x1="${L}" x2="${W - R}" y1="${ys(v)}" y2="${ys(v)}" stroke="#e7e7e7"/><text x="${L - 6}" y="${ys(v) + 4}" font-size="10" text-anchor="end" fill="#666">${v}℃</text>`;
  if(lo <= 0 && hi >= 0) g += `<line x1="${L}" x2="${W - R}" y1="${ys(0)}" y2="${ys(0)}" stroke="#c2c2c2" stroke-dasharray="3 3"/>`;
  const line = (arr, col, w) => {
    let d = '', pen = false;
    arr.forEach((v, i) => { if(v == null || (i && pts[i].seg !== pts[i - 1].seg)){ pen = false; if(v == null) return; } d += `${pen ? 'L' : 'M'}${xs(pts[i].x).toFixed(1)},${ys(v).toFixed(1)}`; pen = true; });
    return `<path d="${d}" fill="none" stroke="${col}" stroke-width="${w}"/>`;
  };
  g += line(roadAll, '#3a6fb0', 1.2) + line(bg, '#222', 2);
  g += `<text x="${W - R}" y="${T}" font-size="11" text-anchor="end" fill="#3a6fb0">— 노면온도</text><text x="${W - R - 74}" y="${T}" font-size="11" text-anchor="end" fill="#222">— 배경(저역통과)</text>`;
  const y2 = H1 + 18, bh = H2 - B;
  g += `<text x="${L - 6}" y="${y2 + bh / 2 + 4}" font-size="10" text-anchor="end" fill="#666">단계</text>`;
  [1, 2, 3].forEach(r => pts.forEach((p, i) => { if(SL[i] === r) g += `<rect x="${xs(p.x).toFixed(1)}" y="${(y2 + bh * (1 - r / 3)).toFixed(1)}" width="${Math.max(1.2, (W - L - R) * .05 / total).toFixed(1)}" height="${(bh * r / 3).toFixed(1)}" fill="${C[r]}"/>`; }));
  g += `<line x1="${L}" x2="${W - R}" y1="${y2 + bh}" y2="${y2 + bh}" stroke="#c2c2c2"/>`;
  for(let v = 0; v <= total; v += 20) g += `<text x="${xs(v)}" y="${H - 6}" font-size="10" text-anchor="middle" fill="#666">${v}km</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" xmlns="http://www.w3.org/2000/svg">${g}</svg>`;
}

const tableRows = zones.map(z => `<tr><td>${z.rank}</td><td><span class="b r${z.lv}">${NAME[z.lv]}</span></td><td class="l">${esc(z.label)}</td><td>${z.t}</td><td>${z.len >= 1000 ? f1(z.len / 1000) + 'km' : Math.round(z.len) + 'm'}</td><td>${z.secs.length}</td><td>${f2(z.dtMin)}</td><td>${f1(z.roadMin)}</td><td>${z.lat.toFixed(4)}, ${z.lon.toFixed(4)}</td></tr>`).join('');

const css = `
@page{size:A4;margin:14mm 12mm}
*{box-sizing:border-box}body{font-family:'Noto Sans KR','Malgun Gothic','WenQuanYi Zen Hei',sans-serif;color:#1d1d1d;margin:0;font-size:12.5px;line-height:1.55}
.wrap{max-width:900px;margin:0 auto;padding:18px}
h1{font-size:21px;margin:0 0 2px}h2{font-size:15px;margin:22px 0 8px;padding-bottom:4px;border-bottom:2px solid #1f3b63;color:#1f3b63}
.sub{color:#666;margin-bottom:14px}
.kpi{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}.kpi div{background:#f5f7fa;border-radius:8px;padding:9px 11px}.kpi b{display:block;font-size:19px}.kpi span{color:#666;font-size:11.5px}
table{border-collapse:collapse;width:100%;font-size:11.5px}th,td{border-bottom:1px solid #e3e3e3;padding:5px 6px;text-align:center}th{background:#f0f3f7}th,td{white-space:nowrap}td.l{text-align:left;white-space:normal}
tr{page-break-inside:avoid}
.b{display:inline-block;border-radius:10px;padding:0 8px;font-weight:700;font-size:11px;color:#fff}.b.r1{background:${C[1]};color:#0b0b0b}.b.r2{background:${C[2]}}.b.r3{background:${C[3]}}.lvt td:first-child{text-align:left}
.leg{display:flex;gap:16px;font-size:11.5px;margin:6px 0}.leg i{display:inline-block;width:22px;height:5px;border-radius:3px;vertical-align:middle;margin-right:5px}
ul{margin:4px 0;padding-left:18px}.note{background:#fff8ec;border-left:4px solid #f1a640;padding:8px 12px;border-radius:4px}
.pb{page-break-before:always}`;

const legend = `<div class="leg">${[3, 2, 1, 0].map(k => `<span><i style="background:${C[k]}"></i>${NAME[k]}</span>`).join('')}<span>①… 구간 순위(상위 10곳)</span></div>`;
const LVDESC = { 3: '하위 5%(논문 RI 2) 지점이 들어 있는 구간 — 위험+주의(+관심)', 2: '하위 5~10%(논문 RI 1) 지점이 가장 높은 구간 — 주의+관심', 1: '하위 10~20% 지점만 있는 구간', 0: '그 밖' };
const lvRows = [3, 2, 1, 0].map(k => `<tr><td><span class="b r${k}"${k ? '' : ' style="background:#9a9a9a"'}>${NAME[k]}</span></td><td class="l">${LVDESC[k]}</td><td>${f1(nLv[k] * P.stepM / 1000)}km</td><td>${(nLv[k] / pts.length * 100).toFixed(1)}%</td><td>${k ? zones.filter(z => z.lv === k).length + '곳' : '—'}</td></tr>`).join('');
const report = `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>도로살얼음 취약구간 4단계 — ${summary.day}</title><style>${css}</style></head><body><div class="wrap">
<h1>도로살얼음 취약구간 산정 결과 — ${summary.day}</h1>
<div class="sub">광주지방기상청 관측과 · 도로기상관측차량 1초 자료 · 결빙지수(RI) 방법(박문수 외, 2021) · 4단계(위험·주의·관심·해당없음)</div>
<div class="kpi">
<div><b>${f1(total)}km</b><span>분석 주행거리 (${summary.t0}~${summary.t1})</span></div>
<div><b style="color:${C[3]}">${zones.filter(z => z.lv === 3).length}곳</b><span>위험 (취약구간 ${zones.length}곳 중)</span></div>
<div><b style="color:#c4621f">${zones.filter(z => z.lv === 2).length}곳</b><span>주의 · 관심 ${zones.filter(z => z.lv === 1).length}곳</span></div>
<div><b>${f1(summary.roadMin)}~${f1(summary.roadMax)}℃</b><span>노면온도 범위</span></div></div>
<h2>1. 단계별 요약 <small style="font-weight:400;color:#666;font-size:11.5px">(${ZONE_GAP_KM}km 안에 이어진 구간은 한 곳으로 묶고 가장 높은 단계로 표시)</small></h2>
<table class="lvt"><thead><tr><th>단계</th><th>기준</th><th>취약구간 길이</th><th>비율</th><th>묶음 수</th></tr></thead><tbody>${lvRows}</tbody></table>
<h2>2. 취약구간 지도</h2>${legend}${svgMap(860, 400)}
<h2>3. 거리에 따른 노면온도와 단계</h2>${svgProfile(860, 190)}
<h2 class="pb">4. 취약구간 표 (위험한 순, ${zones.length}곳)</h2>
<table><thead><tr><th>순위</th><th>단계</th><th>위치</th><th>시각</th><th>묶음 길이</th><th>묶은 구간</th><th>최저 DT</th><th>최저 노면(℃)</th><th>위도, 경도</th></tr></thead><tbody>${tableRows}</tbody></table>
<h2>5. 계산 방법</h2><ul>
<li><b>자료</b>: ${esc(file)} 중 새벽 관측(${summary.t0}~${summary.t1}) ${rows.length.toLocaleString()}행. 낮 관측 ${dayRows.length.toLocaleString()}행(09:30~18:00)은 햇빛·그늘 영향으로 논문처럼 뺐습니다. 기상청 주차장 안 기록도 뺐습니다.</li>
<li><b>공간 자료</b>: 달린 거리 ${P.stepM}m 간격으로 보간 → ${pts.length.toLocaleString()}점.</li>
<li><b>배경 빼기</b>: 약 ${P.chunkKm}km 구간마다 1차 추세 + 푸리에 파수 1~${P.lpfK}(저역통과, LPF)를 배경으로 보고 뺍니다.</li>
<li><b>노면온도 편차</b> DT = (노면온도 − 배경) ÷ 구간 표준편차 (하한 ${P.minSd}℃), <b>편차 변화량</b> ΔDT = DT(x) − DT(x−50m).</li>
<li><b>결빙지수(논문)</b>: DT·ΔDT가 이날 주행의 하위 10%면 RI 1, 하위 5%면 RI 2. RI = max(RI1, RI2).</li>
<li><b>4단계</b>: 위험 = RI 2(하위 5%), 주의 = RI 1(하위 5~10%), 관심 = 하위 10~20%(논문 기준에 한 단계를 더한 것), 해당없음 = 그 밖. DT와 ΔDT 중 더 높은 단계를 씁니다.</li>
<li><b>연달아 있는 단계 합치기</b>: 붙어 있는 구간은 가장 높은 단계로 통일합니다 — 위험+주의 → <b>위험</b>, 주의+관심 → <b>주의</b>, 위험+주의+관심 → <b>위험</b>, 관심만 → 관심. 지도·그래프·표 모두 이 단계로 표시합니다.</li>
<li><b>취약구간</b>: 관심 이상인 점을 150m 이내 틈까지 한 구간으로 묶고, 100m 미만은 뺐습니다(${secs.length}개).</li>
<li><b>한 곳으로 묶기</b>: ${ZONE_GAP_KM}km 안에 이어진 구간들은 한 곳으로 묶어 ${zones.length}곳으로 정리했습니다. 단계는 위 합치기 규칙대로 그 안의 가장 높은 단계이고, 지도 색은 실제 취약구간 위에만 칠했습니다(빈 도로까지 칠하면 위험 거리가 부풀어 보이므로). 순위는 단계 → 위험 점 수 → 최저 DT 순입니다.</li></ul>
<h2>6. 읽을 때 주의</h2><div class="note"><ul>
<li>단계는 <b>그날 주변보다 상대적으로 차가운 곳</b>입니다. 이날 노면온도는 ${f1(summary.roadMin)}~${f1(summary.roadMax)}℃였고, 취약구간 중 최저 노면온도가 1℃ 이하인 곳은 ${zones.filter(z => z.roadMin <= 1).length}곳입니다. 단계가 높아도 실제 결빙 여부는 노면온도와 함께 봐야 하며, 추워지는 날 먼저 얼 가능성이 큰 곳으로 봅니다.</li>
<li>하루(한 번 주행) 결과입니다. 같은 곳이 다른 날에도 취약하게 나오는지 반복 확인이 필요합니다.</li>
<li>위치 이름은 가까운 시·군·생활권 기준이며 도로명은 자료에 없어 쓰지 않았습니다.</li><li>근거:  박문수 외(2021), 「도로기상차량으로 관측한 노면온도자료를 이용한 도로살얼음 취약 구간 산정」, 『대기』 31(5), 525–537. doi:10.14191/Atmos.2021.31.5.525</li></ul></div>
</div></body></html>`;
fs.writeFileSync(path.join(OUT, '결빙지수_보고서.html'), report);

/* ---------- 인터랙티브 지도(Leaflet, 인터넷 지도 배경) ---------- */
// 경로(회색, 토막별)와 묶음별 취약구간 선 — 묶음 안 구간은 모두 묶음 단계 색
const route = [];
let rr = null;
pts.forEach((p, i) => { if(!rr || pts[i - 1].seg !== p.seg){ rr = []; route.push(rr); } rr.push([+p.lat.toFixed(4), +p.lon.toFixed(4)]); });
const ll = ix => ix.map(i => [+pts[i].lat.toFixed(5), +pts[i].lon.toFixed(5)]);
const mapData = {
  route: route.filter(r => r.length > 1).map(r => r.filter((_, k) => k % 4 === 0 || k === r.length - 1)),
  zones: zones.map(z => ({ rank: z.rank, lv: z.lv, label: z.label, t: z.t, len: Math.round(z.len), n: z.secs.length,
    road: +f1(z.roadMin), lat: +z.lat.toFixed(5), lon: +z.lon.toFixed(5), lines: z.secs.map(sc => ll(sc.ix)) }))
};
const lf = fs.readFileSync(path.join(ROOT, 'lib/leaflet/leaflet.js'), 'utf8'), lcss = fs.readFileSync(path.join(ROOT, 'lib/leaflet/leaflet.css'), 'utf8');
const mapHtml = `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>도로살얼음 취약 4단계 지도 — ${summary.day}</title>
<style>${lcss}html,body,#m{height:100%;margin:0;font-family:'Noto Sans KR','Malgun Gothic',sans-serif}.box{position:absolute;z-index:999;top:10px;left:50px;background:#fff;padding:8px 12px;border-radius:8px;box-shadow:0 1px 6px #0003;font-size:13px}.box{max-width:300px}.box small{color:#666;display:block;margin-top:4px;line-height:1.4}.lv{display:flex;gap:10px;margin-top:6px}.lv label{cursor:pointer;white-space:nowrap}.box i{display:inline-block;width:18px;height:6px;border-radius:3px;margin:0 4px 0 2px;vertical-align:middle}.n{background:#fff;border:2px solid #222;border-radius:50%;font:700 12px sans-serif;text-align:center;line-height:18px}</style></head><body>
<div id="m"></div><div class="box"><b>${summary.day} 도로살얼음 취약구간</b>
<div class="lv">${[3, 2, 1].map(k => `<label><input type="checkbox" data-lv="${k}" checked><i style="background:${C[k]}"></i>${NAME[k]} ${zones.filter(z => z.lv === k).length}곳</label>`).join('')}</div>
<small>${ZONE_GAP_KM}km 안에 이어진 구간은 한 곳으로 묶고 가장 높은 단계로 표시 · 숫자 = 위험 순위 상위 10곳 · 선을 누르면 자세히</small></div>
<script>${lf}</script><script>
const D=${JSON.stringify(mapData)},C=${JSON.stringify(C)},N=${JSON.stringify(NAME)};
const m=L.map('m');L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:18,attribution:'© OpenStreetMap contributors'}).addTo(m);
const all=[];D.route.forEach(r=>{all.push(...r);L.polyline(r,{color:'#7a7a7a',weight:3,opacity:.7,interactive:false}).addTo(m)});
const groups={1:L.layerGroup().addTo(m),2:L.layerGroup().addTo(m),3:L.layerGroup().addTo(m)};
[1,2,3].forEach(lv=>D.zones.filter(z=>z.lv===lv).forEach(z=>{
  const pop='<b>'+z.rank+'위 · '+N[z.lv]+'</b><br>'+z.label+'<br>'+z.t+' · 약 '+(z.len>=1000?(z.len/1000).toFixed(1)+'km':z.len+'m')+(z.n>1?' (구간 '+z.n+'개 묶음)':'')+'<br>최저 노면온도 '+z.road+'℃';
  z.lines.forEach(c=>L.polyline(c,{color:C[z.lv],weight:8,opacity:.95}).bindPopup(pop).addTo(groups[lv]));
  if(z.rank<=10)L.marker([z.lat,z.lon],{icon:L.divIcon({className:'n',html:z.rank,iconSize:[22,22]})}).bindPopup(pop).addTo(groups[lv]);
}));
document.querySelectorAll('[data-lv]').forEach(cb=>cb.onchange=()=>cb.checked?groups[cb.dataset.lv].addTo(m):groups[cb.dataset.lv].remove());
m.fitBounds(all,{padding:[20,20]});
</script></body></html>`;
fs.writeFileSync(path.join(OUT, '결빙지수_지도.html'), mapHtml);

/* ---------- PDF ---------- */
(async () => {
  const { chromium } = require('playwright');
  const b = await chromium.launch();
  const pg = await b.newPage();
  await pg.goto('file://' + path.join(OUT, '결빙지수_보고서.html'));
  await pg.pdf({ path: path.join(OUT, '결빙지수_보고서.pdf'), format: 'A4', printBackground: true, margin: { top: '12mm', bottom: '12mm', left: '10mm', right: '10mm' } });
  await b.close();
  console.log('완료:', OUT);
})();
