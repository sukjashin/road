// GET /api/ultra?g=59,75;58,74 — 초단기실황: 격자별 현재 기온·습도 (실측 /api/obs가 없을 때 보조)
import { ultra, parseGrids, reply } from './_lib/kma.mjs';

export async function GET(request){
  if(!process.env.DATA_GO_KR_KEY) return reply({ error: 'DATA_GO_KR_KEY 환경변수가 없습니다' }, { status: 500 });
  const grids = parseGrids(new URL(request.url).searchParams.get('g'));
  if(!grids.length) return reply({ error: 'g=nx,ny;nx,ny 형식으로 격자를 넣어 주세요' }, { status: 400 });
  const res = await Promise.all(grids.map(([x, y]) => ultra(process.env, x, y).catch(e => ({ error: e.message }))));
  return reply(Object.fromEntries(grids.map(([x, y], i) => [`${x},${y}`, res[i]])), { cdn: 900 });
}
