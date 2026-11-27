// road-map.html 실시간 자료 설정.
// 인증키는 여기에 넣지 마세요(공개 사이트라 누구나 볼 수 있음). 키를 숨겨 주는 중계 서버 주소만 넣습니다.
// 주소가 비어 있으면 해당 버튼은 '준비 중'으로 표시됩니다. 화면만 미리 보려면 road-map.html?demo 로 여세요.
window.ROAD_MAP_CONFIG = {
  awsUrl: '',          // 예: 'https://중계서버/aws'  → [{ id, name, lat, lon, temp, vis, hasVis, time, hist:[{t,v}] }]
  cctvUrl: '',         // 예: 'https://중계서버/cctv' → [{ id, name, lat, lon, road, url(HLS 영상 주소) }]
  awsRefreshMin: 10,   // 기온·시정 자동 갱신 주기(분): 1 또는 10
  pressFrom: '2025.01.01'  // 이 날짜 이전 언론보도는 숨김
};
