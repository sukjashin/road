# 중계 서버 (기상청 실측 + 단기예보)

웹페이지(GitHub Pages)에 인증키를 넣으면 누구나 볼 수 있습니다. 그래서 키는 이 중계 서버에만 두고, 웹페이지는 중계 서버에 묻습니다.

- `/obs`: **실측값**입니다. AWS 1분 자료의 기온·습도(지점 100곳 모두)와 ASOS 시간자료의 시정(유인 관측소 14곳)을 합친 것입니다. 기상청 API허브 응답이 1분 넘게 걸릴 때가 있어서, **10분마다 자동으로 받아 저장해 둔 값**을 바로 돌려줍니다.
- `/ultra?g=59,75;58,74`: 초단기실황. 격자별 **현재 기온·습도**이고, 실측이 없을 때 보조로 씁니다.
- `/fcst?g=59,75`: 초단기예보. **앞으로 6시간** 기온·습도
- 같은 시각 자료는 1시간 동안 저장해 두므로, 공공데이터포털 호출 수가 하루 수천 건을 넘지 않습니다.
- 시정은 ASOS 관측소(광주·목포·여수·순천·완도·해남 등 14곳)에만 있습니다. 나머지 지점은 "시정 관측 없음"으로 표시됩니다.

## 준비물

- `/obs`: **기상청 API허브**(apihub.kma.go.kr) 인증키(authKey)와 두 API의 활용 신청이 필요합니다. **AWS 매분자료**(`nph-aws2_min`), **지상관측 시간자료**(`kma_sfctm2.php`)
- `/fcst`, `/ultra`: 공공데이터포털(data.go.kr)의 **기상청_단기예보 조회서비스** 활용 승인과 **일반 인증키(Decoding)**가 필요합니다.

⚠ 인증키는 저장소 파일에 절대 넣지 마세요. Workers의 Secret에만 넣습니다.

## 설치 (Cloudflare Workers, 무료)

1. dash.cloudflare.com에 가입하고 로그인합니다.
2. **Workers & Pages → Create → Create Worker**를 누르고 이름을 `road-map`으로 정한 뒤 **Deploy**합니다.
3. **Edit code**를 누르고, 기존 코드를 지운 뒤 이 폴더의 `worker.js` 내용을 붙여 넣고 **Deploy**합니다.
4. **Settings → Variables and Secrets**에서 다음을 추가합니다.
   - `KMA_AUTH_KEY`: 종류 **Secret**, 값 = 기상청 API허브 인증키
   - `DATA_GO_KR_KEY`: 종류 **Secret**, 값 = 공공데이터포털 일반 인증키
   - `ALLOW_ORIGIN`: 종류 Text, 값 = `https://sukjashin.github.io`. 다른 사이트에서 이 서버를 쓰지 못하게 막습니다.
5. **실측값 저장소 만들기**: 왼쪽 메뉴 **Storage & Databases → KV → Create**에서 이름을 `road-kv`로 만듭니다. 그다음 Worker의 **Settings → Bindings → Add → KV namespace**에서 변수 이름 `ROAD_KV`, 저장소 `road-kv`를 연결합니다.
6. **10분마다 받기**: Worker의 **Settings → Triggers → Cron Triggers → Add**에서 `*/10 * * * *`를 넣습니다.
7. 브라우저에서 `https://road-map.<내 계정>.workers.dev/obs`를 열어 봅니다. 처음에는 1~2분 걸릴 수 있습니다. 지점별 `temp`, `hum`, `vis`가 나오면 성공입니다.
8. 브라우저에서 `https://road-map.<내 계정>.workers.dev/ultra?g=59,75`를 열어 봅니다.
   - 성공하면 `{"59,75":{"time":…,"temp":…,"hum":…}}`가 나옵니다.
   - `SERVICE_KEY_IS_NOT_REGISTERED_ERROR`가 나오면 키가 아직 등록되지 않은 것입니다. 승인 후 1~2시간 기다린 뒤 다시 열어 봅니다.
9. 저장소의 `road-map-config.js`에서 다음 두 줄을 바꾸고 올립니다.
   - `awsUrl: 'https://road-map.<내 계정>.workers.dev/obs'`
   - `fcstUrl: 'https://road-map.<내 계정>.workers.dev'`

## 동작 방식

- 웹페이지는 AWS 지점 위경도를 기상청 5km 격자로 바꿔, 15개씩 나눠 요청합니다. 무료 요금제의 한 번 요청당 호출 한도에 맞춘 것입니다.
- 실황 기준시각은 매시 정각이고, 40분쯤 공개됩니다. 예보 기준시각은 매시 30분이고, 45분쯤 공개됩니다. 최신 자료가 아직 없으면 1시간 전 자료를 씁니다.
- `/obs`의 값은 **관측소 실측값**입니다. `/ultra`의 값은 그 지점이 속한 **5km 격자의 분석값**이고, 화면에 그렇게 표시됩니다.
- AWS 1분 자료는 2~3분 늦게 올라와서 3분 전 시각을 요청합니다. ASOS 시정은 매시 자료이며, 아직 없으면 1~2시간 전 자료를 씁니다.
- ASOS 시정의 원래 단위는 10m입니다(예: 339 → 3,390m). 중계 서버가 m로 바꿔서 줍니다.
