// 실시간 지도(index.html) 설정.
// 인증키는 여기에 넣지 마세요(공개 사이트라 누구나 볼 수 있음). 키를 숨겨 주는 중계 서버 주소나, 저장소에 올린 자료 파일 이름만 넣습니다.
// 주소가 비어 있으면 해당 버튼은 '준비 중'으로 표시됩니다. 화면만 미리 보려면 index.html?demo 로 여세요.
window.ROAD_MAP_CONFIG = {
  // Vercel에 올린 사이트 주소. 예: 'https://road-map.vercel.app'
  //   사이트를 Vercel 주소(*.vercel.app)로 열면 비워 둬도 자동으로 같은 곳의 /api를 씁니다.
  //   GitHub Pages에서 열 때만 이 주소가 필요합니다.
  apiBase: '',
  // (직접 지정할 때) 기온·습도·시정 실측 주소. 비워 두면 apiBase + '/api/obs'
  //   파일(예: 'aws-latest.csv')도 됩니다. JSON·CSV·공백 구분 표 모두 읽습니다.
  //   표 머리글 예: 지점,지점명,위도,경도,시각,기온,시정   (기상청 이름 STN,TM,TA,VIS,LAT,LON 도 됨)
  //   한 지점에 여러 시각 줄이 있으면 마지막 줄 = 현재값, 최근 3시간 = 그래프
  awsUrl: '',
  // (직접 지정할 때) 단기예보 주소. 비워 두면 apiBase + '/api'. 지점 팝업에 '앞으로 6시간 예보' 그래프를 붙임
  fcstUrl: '',
  fcstChunk: 15,
  // 지점 위치: 비워 두면 aws-stations.js(aws-stations.csv에서 만든 100개 지점)를 씀
  awsStations: [],
  awsRefreshMin: 10,   // 자동 갱신 주기(분): 1 또는 10
  // CCTV (1순위): VWorld 인증키. 휴대폰 브라우저가 VWorld에 직접 요청한다.
  //   VWorld 키는 발급 때 등록한 사이트 주소에서만 동작하므로 이 파일에 넣어도 된다(다른 키는 넣지 말 것).
  vworldKey: '360546E3-8F4A-48F1-ABC6-7343345593F4',   // 개발키, 2027-06-02 만료 — 만료 전에 연장 신청
  vworldDomain: 'https://road-murex.vercel.app/',      // VWorld에 등록한 서비스 URL과 똑같이
  // CCTV (2순위): apiBase + '/api/cctv' (Vercel 환경변수 ITS_KEY·VWORLD_KEY). 공공 서버가 클라우드 접속을 막아 지금은 안 됨
  cctv: false,
  cctvUrl: '',         // (직접 지정할 때) CCTV 주소 → [{ id, name, lat, lon, road, url(HLS 영상 주소) }]
  basemap: 'tiles',    // 'tiles' = 인터넷 지도(못 받으면 자동으로 내장 배경), 'vector' = 항상 내장 배경
  pressFrom: '2025.01.01',  // 이 날짜 이전 언론보도는 숨김
  sampleNotice: ''     // 예시 자료를 쓸 때 화면에 띄울 안내 문구
};

// apiBase로 실측·예보 주소 채우기 (Vercel 주소로 열었으면 같은 곳)
(function(c){
  const sameSite = /\.vercel\.app$/.test(location.hostname);
  const base = sameSite ? '' : (c.apiBase || '').replace(/\/+$/, '');
  if(!sameSite && !base) return;
  if(!c.awsUrl) c.awsUrl = base + '/api/obs';
  if(!c.fcstUrl) c.fcstUrl = base + '/api';
  if(c.cctv && !c.cctvUrl) c.cctvUrl = base + '/api/cctv';
})(window.ROAD_MAP_CONFIG);

