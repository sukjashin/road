<%@ page contentType="application/json; charset=UTF-8" pageEncoding="UTF-8" trimDirectiveWhitespaces="true"
    import="java.io.*, java.net.*, java.nio.charset.StandardCharsets" %><%
/*
 * ITS(국가교통정보센터) CCTV 중계 — 지도(index.html)와 같은 폴더에 올린다.
 * 지도에 보이는 범위의 국도(its)·고속도로(ex) CCTV를 ITS에서 받아 그대로 돌려준다: {"its": ITS응답, "ex": ITS응답}
 *
 * 인증키: 아래 ITS_KEY 칸에 넣는다. (이 파일은 서버에서 실행되므로 방문자에게 키가 보이지 않는다)
 *         GitHub 저장소에 있는 이 파일에는 키를 넣지 말 것 — 서버에 올린 파일에만 넣는다.
 *         서버 환경변수 ITS_KEY가 있으면 그것을 먼저 쓴다.
 */
String ITS_KEY = System.getenv("ITS_KEY") != null ? System.getenv("ITS_KEY") : "여기에_ITS_인증키";

response.setHeader("Cache-Control", "public, max-age=120");

double minX, maxX, minY, maxY;
try {
  minX = Double.parseDouble(request.getParameter("minX"));
  maxX = Double.parseDouble(request.getParameter("maxX"));
  minY = Double.parseDouble(request.getParameter("minY"));
  maxY = Double.parseDouble(request.getParameter("maxY"));
} catch (Exception e) {          // 범위가 없으면 광주 주변
  minX = 126.6; maxX = 127.1; minY = 34.9; maxY = 35.4;
}
if (maxX - minX > 3 || maxY - minY > 3) {
  response.setStatus(400);
  out.print("{\"error\":\"지도를 조금 더 확대해 주세요\"}");
  return;
}

String[] types = { "its", "ex" };
StringBuilder sb = new StringBuilder("{");
for (int t = 0; t < types.length; t++) {
  String q = "apiKey=" + URLEncoder.encode(ITS_KEY.trim(), "UTF-8") + "&type=" + types[t] + "&cctvType=1"
           + "&minX=" + minX + "&maxX=" + maxX + "&minY=" + minY + "&maxY=" + maxY + "&getType=json";
  String body;
  try {
    HttpURLConnection con = (HttpURLConnection) new URL("https://openapi.its.go.kr:9443/cctvInfo?" + q).openConnection();
    con.setConnectTimeout(8000);
    con.setReadTimeout(15000);
    InputStream in = con.getResponseCode() < 400 ? con.getInputStream() : con.getErrorStream();
    ByteArrayOutputStream buf = new ByteArrayOutputStream();
    byte[] b = new byte[8192]; int n;
    while (in != null && (n = in.read(b)) > 0) buf.write(b, 0, n);
    body = buf.toString("UTF-8").trim();
    if (!body.startsWith("{")) body = "{\"error\":\"ITS 응답이 JSON이 아님 (HTTP " + con.getResponseCode() + ")\"}";
  } catch (Exception e) {
    body = "{\"error\":\"" + String.valueOf(e).replace("\\", "/").replace("\"", "'") + "\"}";
  }
  sb.append(t == 0 ? "" : ",").append("\"").append(types[t]).append("\":").append(body);
}
sb.append("}");
out.print(sb.toString());
%>
