// GET /api/fcst?g=59,75 — 초단기예보: 앞으로 6시간 기온·습도 (5km 격자)
import { fcst, parseGrids, reply } from './_lib/kma.mjs';

export async function GET(request){
  if(!process.env.DATA_GO_KR_KEY) return reply({ error: 'DATA_GO_KR_KEY 환경변수가 없습니다' }, { status: 500 });
  const [g] = parseGrids(new URL(request.url).searchParams.get('g'));
  if(!g) return reply({ error: 'g=nx,ny 형식으로 격자를 넣어 주세요' }, { status: 400 });
  try { return reply(await fcst(process.env, g[0], g[1]), { cdn: 900 }); }
  catch(e){ return reply({ error: e.message }, { status: 502 }); }
}
