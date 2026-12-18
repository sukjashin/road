// GET /api/kma?p=1~4 — 기상청 광주청 서버 자료 페이지(api1 기온·습도, api2 시정, api3 특보, api4 단기예보)를 그대로 전달 (시험 모드 ?kma 용)
// 브라우저가 www.kma.go.kr을 직접 부르면 다른 주소라 막히므로(CORS) 여기서 받아 넘긴다. 실패 응답이면 2번 더 받는다.
const PAGES = { 1: 'api1.jsp', 2: 'api2.jsp', 3: 'api3.jsp', 4: 'api4.jsp' };

export async function GET(request){
  const page = PAGES[new URL(request.url).searchParams.get('p')];
  const head = { 'Content-Type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
  if(!page) return new Response('p=1~4', { status: 400, headers: head });
  let last = '';
  for(let i = 0; i < 3; i++){
    try {
      const r = await fetch(`https://www.kma.go.kr/gwangju/comis5_ftp/${page}`, { signal: AbortSignal.timeout(15e3) });
      const t = await r.text();
      // 실제 자료 줄(시각 또는 구역코드+시각으로 시작)이 있어야 정상
      if(r.ok && /^\s*(VISOBS\d+\s+)?\d{12}[\s,]|^[0-9A-Z]{8}\s+\d{12}\s/m.test(t)) return new Response(t, { headers: { ...head, 'CDN-Cache-Control': 'max-age=60' } });
      last = `기상청 페이지 ${r.status}`;
    } catch(e){ last = e.message; }
  }
  return new Response(last || '실패', { status: 502, headers: head });
}
