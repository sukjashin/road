<?php
/*
 * ITS(국가교통정보센터) CCTV 중계 — 지도(index.html)와 같은 폴더에 올린다.
 * 지도에 보이는 범위의 국도(its)·고속도로(ex) CCTV를 ITS에서 받아 그대로 돌려준다: {"its": ITS응답, "ex": ITS응답}
 *
 * 인증키: 아래 ITS_KEY 칸에 넣는다. (이 파일은 서버에서 실행되므로 방문자에게 키가 보이지 않는다)
 *         GitHub 저장소에 있는 이 파일에는 키를 넣지 말 것 — 서버에 올린 파일에만 넣는다.
 *         서버 환경변수 ITS_KEY가 있으면 그것을 먼저 쓴다.
 */
$ITS_KEY = getenv('ITS_KEY') ?: '여기에_ITS_인증키';

header('Content-Type: application/json; charset=UTF-8');
header('Cache-Control: public, max-age=120');

$p = [];
foreach (['minX', 'maxX', 'minY', 'maxY'] as $k) $p[$k] = isset($_GET[$k]) && is_numeric($_GET[$k]) ? (float)$_GET[$k] : null;
if (in_array(null, $p, true)) $p = ['minX' => 126.6, 'maxX' => 127.1, 'minY' => 34.9, 'maxY' => 35.4];   // 범위가 없으면 광주 주변
if ($p['maxX'] - $p['minX'] > 3 || $p['maxY'] - $p['minY'] > 3) {
  http_response_code(400);
  echo json_encode(['error' => '지도를 조금 더 확대해 주세요'], JSON_UNESCAPED_UNICODE);
  exit;
}

$out = [];
foreach (['its', 'ex'] as $type) {
  $url = 'https://openapi.its.go.kr:9443/cctvInfo?' . http_build_query([
    'apiKey' => trim($ITS_KEY), 'type' => $type, 'cctvType' => 1,
    'minX' => $p['minX'], 'maxX' => $p['maxX'], 'minY' => $p['minY'], 'maxY' => $p['maxY'], 'getType' => 'json'
  ]);
  $ch = curl_init($url);
  curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_CONNECTTIMEOUT => 8, CURLOPT_TIMEOUT => 15]);
  $body = curl_exec($ch);
  $err = curl_error($ch);
  curl_close($ch);
  $j = $body !== false ? json_decode($body, true) : null;
  $out[$type] = is_array($j) ? $j : ['error' => $err ?: 'ITS 응답이 JSON이 아님'];
}
echo json_encode($out, JSON_UNESCAPED_UNICODE);
