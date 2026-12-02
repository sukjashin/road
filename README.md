# road

도로 기상 이동관측(노면온도) 결과를 보여주는 정적 웹 화면입니다.

- `index.html` — **도로결빙 실시간 지도 (사이트 첫 화면)**. 지도 전용, 목적지·국도번호·2025년 이후 언론보도·AWS 기온·습도·시정. 설정은 `road-map-config.js`. `index.html?demo`로 예시 화면 확인. 지도 그림을 못 받으면 내장 배경(`basemap.js`)으로 바뀜
- `guide.html` — 화물운전자용 새벽 결빙 안내 (지도 오른쪽 위 '안내'). 수치는 `driver-data.js`에서 읽음
- `road-map.html` — 예전 지도 주소용, 첫 화면으로 넘겨줌
- `api/` — Vercel 중계 함수. 인증키를 숨긴 채 기상청 자료를 받아 옴 (아래 'Vercel에 올리기')
- `map.html` — 관측 지도 (예전 첫 화면). 관측 경로 · 결빙위험 · 현장 제보

## Vercel에 올리기 (실시간 기상 자료)

인증키는 **Vercel 환경변수에만** 넣습니다. 저장소 파일에는 절대 넣지 마세요.

| 주소 | 내용 | 필요한 키 |
|---|---|---|
| `/api/obs` | AWS 1분 기온·습도(지점 100곳) + ASOS 시정(유인 관측소 14곳), 실측 | `KMA_AUTH_KEY` |
| `/api/fcst?g=59,75` | 앞으로 6시간 기온·습도 (초단기예보, 5km 격자) | `DATA_GO_KR_KEY` |
| `/api/ultra?g=59,75;58,74` | 격자 현재 기온·습도 (초단기실황, 보조) | `DATA_GO_KR_KEY` |
| `/api/cctv?minX=…&minY=…&maxX=…&maxY=…` | 지도에 보이는 범위의 국도·고속도로 CCTV (국가교통정보센터 ITS, 없으면 VWorld) | `ITS_KEY` (또는 `VWORLD_KEY`, `VWORLD_DOMAIN`) |

### CCTV 중계 (Cloudflare Workers)

ITS(국가교통정보센터)와 VWorld는 Vercel 같은 클라우드 서버의 접속을 막습니다(진단 결과: 연결 시간 초과). 그래서 ITS CCTV 중계만 Cloudflare Workers에 맡깁니다. VWorld의 `LT_P_UTISCCTV`는 방범용 CCTV 위치만 있고 영상 주소가 없어서 쓰지 않습니다.

1. dash.cloudflare.com에 가입하고 **Workers & Pages → Create → Create Worker**를 누릅니다. 이름을 `road-cctv`로 정하고 **Deploy**합니다.
2. **Edit code**에서 `cloudflare/cctv-worker.js` 내용을 통째로 붙여 넣고 **Deploy**합니다.
3. **Settings → Variables and Secrets**에 다음을 넣습니다.
   - `ITS_KEY`: Secret
   - `ALLOW_ORIGIN`: Text, `https://road-murex.vercel.app`
4. `https://road-cctv.<계정>.workers.dev/?diag=1`을 열어 `"ok": true`와 CCTV 개수가 나오는지 봅니다.
5. `road-map-config.js`의 `cctvUrl`에 Worker 주소를 넣습니다.

진단: `/api/obs?diag=1`, `/api/cctv?diag=1`은 외부 API에 실제로 요청해서 응답 상태와 걸린 시간, 항목 이름을 보여 줍니다. 인증키 값은 보여 주지 않습니다.

1. vercel.com에 GitHub 계정으로 로그인합니다.
2. **Add New → Project**에서 `road` 저장소를 고릅니다.
   - Framework Preset은 **Other**로 둡니다.
   - Build Command와 Output Directory는 비워 둡니다.
3. **Environment Variables**에 다음을 넣고 **Deploy**합니다.
   - `KMA_AUTH_KEY`: 기상청 API허브 인증키(authKey)
   - `DATA_GO_KR_KEY`: 공공데이터포털 일반 인증키(Decoding). 아직 없으면 나중에 넣어도 됩니다.
   - `ITS_KEY`(CCTV용): 국가교통정보센터 오픈API 인증키. CCTV 정보 활용신청 필요
   - `VWORLD_KEY`, `VWORLD_DOMAIN`(CCTV 대안, 선택): VWorld 인증키와 키를 발급받을 때 등록한 서비스 주소(예: `https://road-murex.vercel.app`). 넣은 뒤 `road-map-config.js`의 `cctv`를 `true`로 바꿉니다.
   - `ALLOW_ORIGIN`(선택): `https://sukjashin.github.io`. GitHub Pages 사이트에서만 부를 수 있게 막습니다.
4. 배포가 끝나면 `https://<프로젝트>.vercel.app/api/obs`를 열어 봅니다.
   - 처음에는 1~2분 걸릴 수 있습니다.
   - 지점별 `temp`, `hum`, `vis`가 나오면 성공입니다.
5. `https://<프로젝트>.vercel.app/` 첫 화면이 바로 실시간 지도입니다. 운전자 안내 화면은 `/guide.html`에 있습니다.
   - GitHub Pages 주소에서도 쓰려면 `road-map-config.js`의 `apiBase`에 Vercel 주소를 넣습니다.

동작 방식

- 기상청 API허브는 응답이 1분 넘게 걸리거나 가끔 오류(500)가 납니다. 그래서 Vercel이 결과를 **5분간 저장**합니다.
- 그 뒤 30분까지는 **저장본을 먼저 보여 주고**, 뒤에서 새로 받아 옵니다.
- 서버 위치는 서울(`icn1`)로 정해 두었습니다(`vercel.json`).
- `api/obs.mjs`는 최대 120초까지 기다립니다. 배포할 때 시간 제한 오류가 나면 `vercel.json`에서 120을 60으로 줄입니다.
- 시정의 원래 단위는 10m입니다(예: 339 → 3,390m). 함수가 m 단위로 바꿔서 줍니다.

### 첫 화면 수치 갱신

관측 자료를 바꾼 뒤(아래 '새 관측 자료 넣기') 다음을 실행하면 `driver-data.js`가 새로 만들어집니다. `--report`를 붙이면 분석 결과가 화면에 출력됩니다.

```bash
node build-driver-data.cjs --report
```

## GitHub 저장소에 현장 사진 제보 올리기

이 사이트는 정적 GitHub Pages 사이트라 웹페이지에서 저장소에 직접 사진을 업로드하지 않습니다. 현장 사진과 제보를 저장소에 직접 추가하면, 사이트가 `road-reports.json`을 읽어 지도에 표시합니다.

현재 GitHub의 `aws_1분/`에는 실제로 반영되는 원본만 `2023/` 7개, `2024/` 5개, `2025/` 9개가 있습니다(2026-11-03 정리: 건너뛰던 `_real_` 초 단위 자료·누적 중복 csv·위치 없는 고정 관측소 자료 35개 삭제, 필요하면 Git 기록에서 되살릴 수 있음). 분석 가능한 GPS·노면온도 자료는 내장 지도에 각각 9개, 7개, 9개 주행으로 포함되어 있습니다. `24번국도(담양~신안)/`, `27번국도(곡성~고흥)/` 자료 폴더는 현재 없으므로 노선 번호를 붙이지 않습니다.

관측 경로 범례와 위험구간 팝업의 제목은 실제 내장 관측자료의 `target`(자료 폴더명)을 사용합니다. 연도 폴더의 자료는 `2023년 관측자료`처럼 표시하고, 자료 폴더에 실제로 기록된 대상명만 사용합니다.

1. 사진 파일을 저장소의 `reports/` 폴더에 추가합니다. 예: `reports/20261102-road-icing.jpg`
2. `road-reports.json`의 `reports` 배열에 제보를 추가합니다.

   ```json
   {
     "id": "20261102-001",
     "date": "2026-11-02 17:00",
     "lat": 34.70000,
     "lon": 126.30000,
     "description": "도로 결빙 의심 구간",
     "photo": "reports/20261102-road-icing.jpg"
   }
   ```

   `내 위치 확인` 버튼으로 지도에 표시된 좌표를 확인해 `lat`(위도), `lon`(경도)에 입력합니다. 보고 싶은 위성영상이 있으면 화면을 캡처해 이미지 파일로 저장한 뒤 같은 방식으로 추가할 수 있습니다.
3. 사진과 JSON을 GitHub 저장소에 커밋·푸시합니다. GitHub Pages 배포가 끝나면 현장 제보 점과 사진이 웹 지도에 표시됩니다.

`road-reports.json`은 공개 웹사이트에서 읽을 수 있으므로 그 안에 개인정보를 넣지 마세요. 팝업에서 위험구간에 첨부한 사진은 기존처럼 해당 브라우저에만 저장되며, GitHub 공유 제보와는 별개입니다. 다른 사람이 올린 파일을 웹 화면에서 직접 저장하는 기능은 포함하지 않습니다.

## 휴대폰에 앱처럼 설치하기

사이트(https://sukjashin.github.io/road/)는 웹 앱(PWA)이라 홈 화면에 아이콘으로 설치해 앱처럼 쓸 수 있습니다.

- 안드로이드(크롬): 사이트를 열고 메뉴(⋮) → **앱 설치** 또는 **홈 화면에 추가**
- 아이폰(사파리): 사이트를 열고 공유 버튼 → **홈 화면에 추가**

한 번 열어 본 화면·관측자료는 휴대폰에 저장되어 인터넷이 약해도 열립니다(지도 배경은 인터넷 필요).
인터넷이 되면 항상 최신 자료를 먼저 받아오므로 따로 업데이트할 필요는 없습니다.
관련 파일: `manifest.webmanifest`(앱 이름·아이콘), `sw.js`(저장 규칙), `icons/`.

## 새 관측 자료 넣기

1. `aws_1분/<이름>/` 폴더에 관측파일(`.txt` `.csv` `.xlsx`)을 넣습니다. 하위 폴더까지 모두 읽습니다.
   - 연도별로 쓰려면 `aws_1분/2023/`, `aws_1분/2024/` … 처럼 연도 폴더에 넣으면 됩니다.
   - 노선별로 쓰고 싶으면 `aws_1분/27번국도(곡성~고흥)/`처럼 노선 이름 폴더도 됩니다. 연도는 파일 날짜로 자동 구분됩니다.
   - 자동으로 건너뛰는 파일: 같은 날 `_aws_` 파일이 있는 `_real_` 파일(같은 주행의 초 단위 원시자료),
     다른 파일과 시각이 모두 겹치는 파일(누적 덤프), 위치·노면온도가 없는 고정 관측소 파일.
   - 15분 넘게 끊긴 곳에서 주행을 나눕니다(일출전/일출후 등).
2. 다음을 실행합니다.

   ```bash
   node build-observations.cjs
   ```

   폴더에 읽을 수 있는 파일이 있는 이름은 내장자료가 **폴더 내용으로 통째로 교체**되고, 건너뛴 파일과 이유가 출력됩니다.
   지도 화면이 새 자료를 바로 읽도록 버전 값도 갱신됩니다.
3. `node build-driver-data.cjs`로 첫 화면 수치도 갱신합니다.
4. 바뀐 파일(`road-observations.js`, `driver-data.js`, `map.html`)을 커밋·업로드합니다.

그 밖의 명령:

```bash
node build-observations.cjs --list
```

```bash
node build-observations.cjs --remove "2023"
```

### 읽을 수 있는 파일 형식

- AWS 1분 관측파일: `#Time,Site,기온(℃),…` 머리글, 위·경도가 정수/소수 칸으로 나뉜 형식 (txt·csv, UTF-8 또는 EUC-KR)
- 열 이름 머리글 csv·xlsx: 시각·노면온도·위도·경도 열이 있으면 됩니다. 예: `wdate_,temp_,r_temp_,humi_,alti_,longi_,lati_`
  - 최신 행이 위에 있어도 시간순으로 정렬하고, 1초에 여러 건인 자료는 10초에 1건으로 줄여 반영합니다.
  - 알아보는 열 이름: 시각 `wdate_`/`time`/`일시`, 노면온도 `r_temp_`/`노면온도`, 기온 `temp_`/`기온`, 위도 `lati_`/`lat`/`위도`, 경도 `longi_`/`lon`/`경도`
