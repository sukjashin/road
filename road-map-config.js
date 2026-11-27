// road-map.html 실시간 자료 설정.
// 인증키는 여기에 넣지 마세요(공개 사이트라 누구나 볼 수 있음). 키를 숨겨 주는 중계 서버 주소나, 저장소에 올린 자료 파일 이름만 넣습니다.
// 주소가 비어 있으면 해당 버튼은 '준비 중'으로 표시됩니다. 화면만 미리 보려면 road-map.html?demo 로 여세요.
window.ROAD_MAP_CONFIG = {
  // 기온·시정: 중계 서버 주소 또는 파일(예: 'aws-latest.csv'). JSON·CSV·공백 구분 표 모두 읽습니다.
  //   표 머리글 예: 지점,지점명,위도,경도,시각,기온,시정   (기상청 이름 STN,TM,TA,VIS,LAT,LON 도 됨)
  //   한 지점에 여러 시각 줄이 있으면 마지막 줄 = 현재값, 최근 3시간 = 그래프
  awsUrl: '',
  // 자료에 위경도가 없을 때 쓰는 지점 목록: [{ id: '156', name: '광주', lat: 35.17, lon: 126.89, hasVis: true }, ...]
  awsStations: [],
  awsRefreshMin: 10,   // 자동 갱신 주기(분): 1 또는 10
  cctvUrl: '',         // CCTV 중계 서버 주소 → [{ id, name, lat, lon, road, url(HLS 영상 주소) }]
  basemap: 'tiles',    // 'tiles' = 인터넷 지도(못 받으면 자동으로 내장 배경), 'vector' = 항상 내장 배경
  pressFrom: '2025.01.01',  // 이 날짜 이전 언론보도는 숨김
  sampleNotice: ''     // 예시 자료를 쓸 때 화면에 띄울 안내 문구
};
