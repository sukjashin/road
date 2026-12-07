// GET /api/obs — AWS 1분 기온·습도(모든 지점) + ASOS 시간 시정(유인 관측소)
// 기상청 응답이 1분 넘게 걸릴 때가 있어, Vercel CDN이 5분간 저장하고 그 뒤 30분까지는 저장본을 먼저 주며 뒤에서 새로 받는다.
import { collectObs, diagnose, reply } from './_lib/kma.mjs';

export async function GET(request){
  if(!process.env.KMA_AUTH_KEY) return reply({ error: 'KMA_AUTH_KEY 환경변수가 없습니다' }, { status: 500 });
  if(new URL(request.url).searchParams.has('diag')) return reply(await diagnose(process.env), { status: 200, cdn: 0, swr: 0 });
  // 저장본을 6시간까지 먼저 주고 뒤에서 새로 받는다 → 기상청이 느려도 화면이 기다리지 않음
  try { return reply(await collectObs(process.env), { cdn: 300, swr: 21600 }); }
  catch(e){ return reply({ error: e.message }, { status: 502 }); }
}
