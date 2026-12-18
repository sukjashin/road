// GET /api/vfcst?g=59,75;58,74 — 단기예보: 격자별 앞으로 약 3일, 1시간 간격 기온·하늘·강수 (출발 시각 예상 기온, 오늘 날씨용)
import { vfcst, parseGrids, reply } from './_lib/kma.mjs';

export async function GET(request){
  if(!process.env.DATA_GO_KR_KEY) return reply({ error: 'DATA_GO_KR_KEY 환경변수가 없습니다' }, { status: 500 });
  const grids = parseGrids(new URL(request.url).searchParams.get('g')).slice(0, 4);
  if(!grids.length) return reply({ error: 'g=nx,ny;nx,ny 형식으로 격자를 넣어 주세요' }, { status: 400 });
  const res = await Promise.all(grids.map(([x, y]) => vfcst(process.env, x, y).catch(e => ({ error: e.message }))));
  return reply(Object.fromEntries(grids.map(([x, y], i) => [`${x},${y}`, res[i]])), { cdn: 1800, swr: 3600 });
}
