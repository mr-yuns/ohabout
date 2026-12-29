// 컨테이너 상태 확인(Dockerfile 의 HEALTHCHECK): 컨테이너 안에서 /api/health 를 불러 healthy 가 true 면 0, 아니면 1 로 끝납니다.
// healthy 는 서버가 DB 에 실제로 쓸 수 있는지입니다(server.js 의 /api/health). HTTPS 로 띄웠으면(ROOM_TLS_CERT) HTTPS 로 부릅니다.
// Docker 는 unhealthy 인 컨테이너를 스스로 다시 띄우지 않으므로, 오래 이어지는 고장은 서버가 스스로 끝내 재시작 정책에 맡깁니다(server.js 의 onFatal).
import http from 'node:http';
import https from 'node:https';

const tls = !!process.env.ROOM_TLS_CERT;
// ALLOWED_HOSTS 를 정한 서버는 다른 이름으로 온 요청을 421 로 거절하므로, 그 이름(PUBLIC_URL 의 호스트, 없으면 ALLOWED_HOSTS 의 첫 값)으로 묻습니다.
function healthHost(env = process.env) {
  try { if (env.PUBLIC_URL) return new URL(env.PUBLIC_URL).host; } catch {}
  return String(env.ALLOWED_HOSTS || '').split(',').map((h) => h.trim()).find(Boolean) || '';
}
const hostName = healthHost();
const req = (tls ? https : http).get({ host: '127.0.0.1', port: Number(process.env.PORT) || 4610, path: '/api/health', ...(hostName ? { headers: { host: hostName } } : {}), rejectUnauthorized: false, timeout: 4000 }, (r) => {
  let s = '';
  r.setEncoding('utf8');
  r.on('data', (c) => { s += c; });
  r.on('end', () => {
    let h = null;
    try { h = JSON.parse(s); } catch {}
    if (h?.healthy === true) process.exit(0);
    console.error(`unhealthy: ${h ? (h.problems || []).join(',') || 'healthy 값 없음' : `응답 ${r.statusCode}`}`); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    process.exit(1);
  });
});
req.on('timeout', () => { req.destroy(); console.error('unhealthy: 응답 없음'); process.exit(1); }); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
req.on('error', (e) => { console.error(`unhealthy: ${e.message}`); process.exit(1); });
