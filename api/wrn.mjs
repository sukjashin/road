// GET /api/wrn — 지금 전남광주에 발효 중이거나 예고된 기상특보(대설·한파·강풍 등)
import { warnings, reply } from './_lib/kma.mjs';

export async function GET(){
  if(!process.env.KMA_AUTH_KEY) return reply({ error: 'KMA_AUTH_KEY 환경변수가 없습니다' }, { status: 500 });
  try {
    return reply({ time: new Date().toISOString(), items: await warnings(process.env) }, { cdn: 300, swr: 900 });
  } catch(e){
    return reply({ error: e.message }, { status: 502 });
  }
}
