// 실시간 지도(index.html) 설정.
// 인증키는 여기에 넣지 마세요(공개 사이트라 누구나 볼 수 있음). 키를 숨겨 주는 중계 서버 주소나, 저장소에 올린 자료 파일 이름만 넣습니다.
// 주소가 비어 있으면 해당 버튼은 '준비 중'으로 표시됩니다. 화면만 미리 보려면 index.html?demo 로 여세요.
window.ROAD_MAP_CONFIG = {
  // Vercel에 올린 사이트 주소. 예: 'https://road-map.vercel.app'
  //   사이트를 Vercel 주소(*.vercel.app)로 열면 같은 곳의 /api를 씁니다.
  //   다른 곳(기상청 서버·GitHub Pages 등)에서 열면 이 주소의 /api를 씁니다. Vercel의 ALLOW_ORIGIN은 비워 두세요(모든 사이트 허용).
  apiBase: 'https://road-murex.vercel.app',   // 기상청 서버 등 다른 곳에 올려도 기온·시정은 Vercel 중계를 씀
  // (직접 지정할 때) 기온·습도·시정 실측 주소. 비워 두면 apiBase + '/api/obs'
  //   파일(예: 'aws-latest.csv')도 됩니다. JSON·CSV·공백 구분 표 모두 읽습니다.
  //   표 머리글 예: 지점,지점명,위도,경도,시각,기온,시정   (기상청 이름 STN,TM,TA,VIS,LAT,LON 도 됨)
  //   한 지점에 여러 시각 줄이 있으면 마지막 줄 = 현재값, 최근 3시간 = 그래프
  awsUrl: '',
  // (직접 지정할 때) 시정 자료 주소 — 기온 자료와 따로 받을 때만. 지점번호로 합쳐 표시함
  //   기상청 서버에 올릴 때 예: awsUrl: '/gwangju/comis5_ftp/api1.jsp', visUrl: '/gwangju/comis5_ftp/api2.jsp'
  visUrl: '',
  // (기상청 서버에 올릴 때) 특보 이력 주소(api3.jsp), 시군 단기예보 주소(api4.jsp). 비워 두면 Vercel /api/wrn·/api/vfcst 사용
  wrnUrl: '',
  fcstRegUrl: '',
  // (직접 지정할 때) 단기예보 주소. 비워 두면 apiBase + '/api'. 지점 팝업에 '앞으로 6시간 예보' 그래프를 붙임
  fcstUrl: '',
  fcstChunk: 15,
  // 지점 위치: 비워 두면 aws-stations.js(aws-stations.csv에서 만든 100개 지점)를 씀
  awsStations: [],
  // 고속도로 노면 실측(기상청 도로기상정보시스템). 비워 두면 기본 주소 사용, '' 대신 null이 아닌 빈 문자열을 주면 끔
  // rwisUrl: 'https://rwis.kma.go.kr/ops/gis/getRoadTxtDataList.do',
  awsRefreshMin: 10,   // 자동 갱신 주기(분): 1 또는 10
  basemap: 'tiles',    // 'tiles' = 인터넷 지도(못 받으면 자동으로 내장 배경), 'vector' = 항상 내장 배경
  pressFrom: '2025.01.01',  // 이 날짜 이전 언론보도는 숨김
  sampleNotice: ''     // 예시 자료를 쓸 때 화면에 띄울 안내 문구
};

// apiBase로 실측·예보 주소 채우기 (Vercel 주소로 열었으면 같은 곳)
(function(c){
  const sameSite = /\.vercel\.app$/.test(location.hostname);
  const base = sameSite ? '' : (c.apiBase || '').replace(/\/+$/, '');
  if(!sameSite && !base) return;
  // 시험 모드: 주소 끝에 ?kma → 기상청 광주청 서버 자료 페이지(api1 기온·습도, api2 시정)로 표시
  if(/[?&]kma\b/.test(location.search)){ c.awsUrl = base + '/api/kma?p=1'; c.visUrl = base + '/api/kma?p=2'; c.wrnUrl = base + '/api/kma?p=3'; c.fcstRegUrl = base + '/api/kma?p=4'; c.kmaTest = true; }
  if(!c.awsUrl) c.awsUrl = base + '/api/obs';
  if(!c.fcstUrl) c.fcstUrl = base + '/api';
})(window.ROAD_MAP_CONFIG);

