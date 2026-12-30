// 노면온도 편차(열 지문) 계산 — build-driver-data.cjs가 불러 쓴다.
//
// 근거: 박문수 외(2021) 「도로기상차량으로 관측한 노면온도자료를 이용한 도로살얼음 취약 구간 산정」, 『대기』 31(5), 525-537.
// 목적: 그날 날씨가 전체적으로 춥든 따뜻하든 상관없이 "주변보다 늘 차가운 곳"을 찾는다.
//
// 계산 순서
//   ① 자료: aws_1분 폴더를 직접 읽는다. 같은 날 1초(real) 파일이 있으면 그것을, 없으면 1분(aws) 파일을 쓴다.
//      (화면용 road-observations.js는 10초로 줄인 자료라 여기서는 쓰지 않는다)
//   ①-2 시간: 논문처럼 해 뜬 뒤 낮 관측은 뺀다 — 09:30 이전, 18:00 이후만 (낮에는 햇빛·그늘 때문에 무늬가 다르다)
//   ② 공간 자료로 바꾸기: 점 간격이 촘촘한 주행(중앙값 100m 이하)은 달린 거리 50m 간격으로 보간한다(논문과 같음).
//      간격이 넓은 1분 자료는 원래 점을 그대로 쓴다(없는 값을 만들어 내지 않기 위해).
//   ③ 세부 구간: 달린 거리로 약 10km씩 나눈다(논문: 10~25km).
//   ④ 추세 제거: 촘촘한 자료는 저역통과(LPF) — 1차 추세 + 푸리에 저주파(파수 1~K)를 '배경'으로 보고 뺀다(논문에서 가장 잘 맞은 방법).
//      성긴 자료는 1차 추세만 뺀다(LDN).
//   ⑤ 노면온도 편차  DT(x)  = (T(x) − 배경(x)) ÷ 구간 표준편차   (표준편차가 0.3℃보다 작으면 0.3℃로 — 잡음이 부풀지 않게)
//   ⑥ 편차 변화량    ΔDT(x) = DT(x) − DT(x−1)
//   ⑦ 결빙지수       RI = max(RI1, RI2) — DT·ΔDT가 그 주행의 하위 10%면 1, 하위 5%면 2 (논문 식 4~6)
//   ⑧ 칸마다 여러 주행을 모은다: 촘촘한 자료는 약 100m 칸(fine), 전체 자료는 약 500m 칸(coarse)
//   ⑨ 반복성 점검: 같은 칸을 지난 두 주행의 DT 상관계수. 중앙값이 0.5 이상(주행 쌍 10개 이상)이면 ready
//      → ready인 단계만 화면(index.html)이 '주변보다 늘 차가운 곳' 표시와 지점 보정에 쓴다.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { prepareObservationEntries } = require('./observation-targets.js');

const P = {
  denseM: 100,        // 점 간격 중앙값이 이보다 작으면 '촘촘한 자료'
  stepM: 50,          // 보간 간격 (논문 50m)
  maxGapM: 200,       // 보간할 두 점 사이가 이보다 멀면 보간하지 않고 끊는다
  jitterM: 3,         // 서 있을 때 GPS 흔들림 — 이보다 덜 움직인 점은 거리 계산에서 뺀다
  chunkKm: 10,        // 세부 구간 길이
  lpfK: 10,           // 저역통과에서 '배경'으로 보는 최고 파수 (논문: 1~10)
  minSd: 0.3,         // 구간 표준편차 하한(℃)
  q1: 0.10, q2: 0.05, // 결빙지수 기준: 하위 10% → 1, 하위 5% → 2
  readyR: 0.5, minPairs: 10, minCommon: 15,
  levels: { fine: 0.001, coarse: 0.005 },
  dawnEnd: 9.5, nightStart: 18   // 이 시각 사이(낮) 관측은 쓰지 않는다
};

const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
const sd = a => { const m = mean(a); return Math.sqrt(mean(a.map(v => (v - m) ** 2))); };
const quant = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(p * (s.length - 1))]; };

// 1차 추세 + 저주파(파수 1~K) — 등간격 자료에 쓴다
function background(T, K){
  const n = T.length, x = T.map((_, i) => i), mx = mean(x), mT = mean(T);
  const den = x.reduce((s, v) => s + (v - mx) ** 2, 0);
  const slope = den ? x.reduce((s, v, i) => s + (v - mx) * (T[i] - mT), 0) / den : 0;
  const lin = x.map(v => mT + slope * (v - mx));
  if(!K) return lin;
  const r = T.map((v, i) => v - lin[i]), low = new Array(n).fill(0);
  const kMax = Math.min(K, Math.floor(n / 4));
  for(let k = 1; k <= kMax; k++){
    let a = 0, b = 0;
    for(let i = 0; i < n; i++){ const w = 2 * Math.PI * k * i / n; a += r[i] * Math.cos(w); b += r[i] * Math.sin(w); }
    a *= 2 / n; b *= 2 / n;
    for(let i = 0; i < n; i++){ const w = 2 * Math.PI * k * i / n; low[i] += a * Math.cos(w) + b * Math.sin(w); }
  }
  return lin.map((v, i) => v + low[i]);
}

// 한 주행 → [{lat, lon, road, x(km), seg}] (촘촘하면 50m 등간격)
function toSpace(rows, km, isBreak){
  const pts = [];
  let seg = 0, x = 0, last = null;
  rows.forEach(r => {
    if(last && isBreak(last, r)){ seg++; last = null; }
    if(last){
      const d = km(last, r);
      if(d * 1000 < P.jitterM) return;
      if(d * 1000 > P.maxGapM * 5){ seg++; }   // 1km 넘게 건너뛴 곳은 다른 토막으로
      x += d;
    }
    pts.push({ lat: r.lat, lon: r.lon, road: r.road, x, seg });
    last = r;
  });
  const gaps = [];
  for(let i = 1; i < pts.length; i++) if(pts[i].seg === pts[i-1].seg) gaps.push((pts[i].x - pts[i-1].x) * 1000);
  const spacing = gaps.length ? quant(gaps, .5) : Infinity;
  if(spacing > P.denseM) return { pts, dense: false, spacing };
  // 50m 등간격 보간
  const out = [];
  let s = 0;
  for(let i = 1; i < pts.length; i++){
    const a = pts[i-1], b = pts[i];
    if(a.seg !== b.seg || (b.x - a.x) * 1000 > P.maxGapM){ s++; continue; }
    const step = P.stepM / 1000;
    let t = Math.ceil(a.x / step) * step;
    for(; t <= b.x; t += step){
      const f = b.x > a.x ? (t - a.x) / (b.x - a.x) : 0;
      out.push({ lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f, road: a.road + (b.road - a.road) * f, x: t, seg: `${a.seg}.${s}` });
    }
  }
  return { pts: out, dense: true, spacing };
}

// 한 주행의 DT·ΔDT·RI
function driveIndex(sp){
  const { pts, dense } = sp;
  const DT = new Array(pts.length).fill(0), groups = new Map(), spread = [];
  pts.forEach((p, i) => { const g = `${p.seg}|${Math.floor(p.x / P.chunkKm)}`; (groups.get(g) || groups.set(g, []).get(g)).push(i); });
  groups.forEach(ix => {
    if(ix.length < (dense ? 40 : 6)) return;   // 너무 짧은 토막은 편차 0
    const T = ix.map(i => pts[i].road);
    let bg;
    if(dense) bg = background(T, P.lpfK);
    else {   // 성긴 자료: 거리에 대한 1차 추세(LDN)
      const X = ix.map(i => pts[i].x), mx = mean(X), mT = mean(T), den = X.reduce((s, v) => s + (v - mx) ** 2, 0);
      const slope = den ? X.reduce((s, v, k) => s + (v - mx) * (T[k] - mT), 0) / den : 0;
      bg = X.map(v => mT + slope * (v - mx));
    }
    const res = T.map((v, k) => v - bg[k]), s0 = sd(res);
    spread.push(s0);
    ix.forEach((i, k) => { DT[i] = res[k] / Math.max(s0, P.minSd); });
  });
  const dDT = DT.map((v, i) => i && pts[i].seg === pts[i-1].seg ? v - DT[i-1] : 0);
  const a1 = quant(DT, P.q1), a2 = quant(DT, P.q2), b1 = quant(dDT, P.q1), b2 = quant(dDT, P.q2);
  const RI = DT.map((v, i) => Math.max(v < a2 ? 2 : v < a1 ? 1 : 0, dDT[i] < b2 ? 2 : dDT[i] < b1 ? 1 : 0));
  return { DT, RI, spread };
}

function summarize(drives, cell, labelOf){
  const cells = new Map(), spread = [];
  drives.forEach(d => {
    spread.push(...d.idx.spread);
    d.sp.pts.forEach((p, i) => {
      const key = `${Math.round(p.lat / cell)}:${Math.round(p.lon / cell)}`;
      if(!cells.has(key)) cells.set(key, { lat: [], lon: [], dt: new Map(), ri: new Map(), cold: new Set() });
      const c = cells.get(key); c.lat.push(p.lat); c.lon.push(p.lon);
      (c.dt.get(d.id) || c.dt.set(d.id, []).get(d.id)).push(d.idx.DT[i]);
      c.ri.set(d.id, Math.max(c.ri.get(d.id) || 0, d.idx.RI[i]));
      if(p.road <= -1) c.cold.add(d.id);
    });
  });
  const list = [...cells.values()].map(c => ({ c, lat: mean(c.lat), lon: mean(c.lon), n: c.dt.size,
    dt: mean([...c.dt.values()].map(mean)), riN: [...c.ri.values()].filter(v => v >= 1).length, coldN: c.cold.size }));
  const ids = drives.map(d => d.id), rs = [];
  for(let i = 0; i < ids.length; i++) for(let j = i + 1; j < ids.length; j++){
    const x = [], y = [];
    list.forEach(e => { if(e.c.dt.has(ids[i]) && e.c.dt.has(ids[j])){ x.push(mean(e.c.dt.get(ids[i]))); y.push(mean(e.c.dt.get(ids[j]))); } });
    if(x.length < P.minCommon) continue;
    const mx = mean(x), my = mean(y), sx = x.reduce((s, v) => s + (v - mx) ** 2, 0), sy = y.reduce((s, v) => s + (v - my) ** 2, 0);
    if(sx && sy) rs.push({ a: ids[i], b: ids[j], n: x.length, r: x.reduce((s, v, k) => s + (v - mx) * (y[k] - my), 0) / Math.sqrt(sx * sy) });
  }
  const medianR = rs.length ? +quant(rs.map(p => p.r), .5).toFixed(2) : null;
  return {
    drives: drives.length, pairs: rs.length, medianR,
    ready: rs.length >= P.minPairs && medianR != null && medianR >= P.readyR,
    stableSd: spread.length ? +quant(spread, .5).toFixed(2) : null,   // 구간 안 노면온도 퍼짐(℃) 중앙값 — DT를 ℃로 되돌릴 때 쓴다
    topPairs: rs.sort((a, b) => b.n - a.n).slice(0, 6).map(p => ({ a: p.a, b: p.b, n: p.n, r: +p.r.toFixed(2) })),
    cells: list.filter(e => e.n >= 3 && e.riN / e.n >= 0.5 && e.dt < 0).sort((a, b) => a.dt - b.dt).slice(0, 200)
      .map(e => ({ lat: +e.lat.toFixed(4), lon: +e.lon.toFixed(4), n: e.n, riN: e.riN, dt: +e.dt.toFixed(2), coldN: e.coldN, label: labelOf(e.lat, e.lon) }))
  };
}

async function buildFingerprint(root, { parseRows, isBreak, km, labelOf }){
  const srcDir = path.join(root, 'aws_1분');
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(d => d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]);
  const files = [];
  fs.readdirSync(srcDir, { withFileTypes: true }).filter(d => d.isDirectory()).forEach(d => {
    walk(path.join(srcDir, d.name)).filter(f => /\.(txt|csv|xlsx)$/i.test(f)).sort()
      .forEach(f => files.push({ name: path.basename(f), target: d.name.trim(), data: fs.readFileSync(f) }));
  });
  const { entries } = await prepareObservationEntries(files, buf => Promise.resolve(zlib.inflateRawSync(buf)), { preferReal: true });
  const drives = [];
  entries.forEach(e => {
    const hourOf = r => { const d = new Date(r.ms); return d.getUTCHours() + d.getUTCMinutes() / 60; };   // parseRows는 현지시각을 UTC 칸에 담는다
    const rows = parseRows(e.text).filter(r => isFinite(r.road) && (hourOf(r) < P.dawnEnd || hourOf(r) >= P.nightStart));
    if(rows.length < 20) return;
    const la = rows.map(r => r.lat), lo = rows.map(r => r.lon);
    if(km({ lat: Math.min(...la), lon: Math.min(...lo) }, { lat: Math.max(...la), lon: Math.max(...lo) }) <= 2) return;   // 서 있던 기록
    const sp = toSpace(rows, km, isBreak);
    if(sp.pts.length < 20) return;
    drives.push({ id: `${e.date} ${e.name}`, sp, idx: driveIndex(sp) });
  });
  const dense = drives.filter(d => d.sp.dense);
  const fine = summarize(dense, P.levels.fine, labelOf), coarse = summarize(drives, P.levels.coarse, labelOf);
  const use = fine.ready ? 'fine' : coarse.ready ? 'coarse' : null;
  return {
    method: '박문수 외(2021) 노면온도편차 DT·결빙지수 RI — 1초 자료는 50m 보간·저역통과(약 100m 칸), 1분 자료는 1차 추세 제거(약 500m 칸)',
    params: { chunkKm: P.chunkKm, stepM: P.stepM, lpfK: P.lpfK, readyR: P.readyR },
    sources: { dense: dense.length, sparse: drives.length - dense.length, spacingM: drives.map(d => ({ id: d.id, m: Math.round(d.sp.spacing) })) },
    use, fine, coarse
  };
}

module.exports = { buildFingerprint, P, toSpace, driveIndex, background };
