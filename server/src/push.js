// 폰 알림 발송부(docs/mobile-design.md 6절): Apple(APNs)과 Google(FCM)로 보내기만 합니다(바깥에서 들어오는 연결은 받지 않음).
// 외부 라이브러리 없이 node:http2·node:crypto·fetch 로 만듭니다.
//   APNs: HTTP/2, .p8 키로 서명한 ES256 JWT(50분마다 새로 만듦).
//   FCM:  HTTP v1, 서비스 계정 JSON 의 키로 서명한 RS256 JWT 를 OAuth 토큰으로 바꿔 씀(만료 1분 전에 새로 받음).
// 키 파일은 room.env 가 가리키는 경로로만 읽고, DB·로그·오류 문구에 키 내용이나 기기 토큰을 남기지 않습니다.
// send() 는 던지지 않고 { status, reason } 을 돌려줍니다.
//   ok     보냄
//   gone   더는 쓸 수 없는 토큰(APNs 410·BadDeviceToken·DeviceTokenNotForTopic, FCM UNREGISTERED) → 서버가 그 토큰을 지움
//   retry  잠시 뒤 다시 보낼 만한 실패(망 오류, 429, 5xx, 인증 토큰 만료)
//   fail   다시 보내도 안 될 실패(요청 모양 등). 로그만 남김
import http2 from 'node:http2';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';

export const APNS_TOPIC = 'com.ohabout.mobile';
const APNS_HOSTS = { production: 'https://api.push.apple.com', development: 'https://api.sandbox.push.apple.com' };
const APNS_JWT_MS = 50 * 60e3; // Apple 은 20~60분 사이에 새 토큰을 쓰라고 합니다.
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const FCM_ENDPOINT = 'https://fcm.googleapis.com';
const SEND_TIMEOUT_MS = 15e3;
const b64u = (v) => Buffer.from(v).toString('base64url');
// 기기 토큰의 모양: APNs 는 16진수, FCM 은 영문·숫자·_-: 로 된 긴 값입니다.
export const PUSH_TOKEN_RE = { ios: /^[0-9a-fA-F]{32,200}$/, android: /^[A-Za-z0-9_:-]{20,4096}$/ };

/** 환경 변수에서 발송부 설정을 읽습니다. 잘못 적은 값은 오류로 멈춥니다(키 파일은 아직 읽지 않음). */
export function pushConfigFromEnv(env = process.env) {
  const bad = (name, why) => new Error(`환경 변수 ${name} 의 값이 올바르지 않아요: "${env[name]}" (${why})`); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  let apns = null;
  const apnsNames = ['APNS_KEY_FILE', 'APNS_KEY_ID', 'APNS_TEAM_ID'];
  // 알림은 com.ohabout.mobile 앱 하나로만 보냅니다. 예전 두 앱용 설정이 남아 있으면 지우라고 알립니다.
  for (const name of ['APNS_TOPIC', 'APNS_OHABOUT_ENV']) {
    if (env[name] !== undefined) throw new Error(`환경 변수 ${name} 는 더 쓰지 않아요. room.env 에서 지워 주세요(알림 앱 식별자는 ${APNS_TOPIC} 로 고정).`); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  }
  if (apnsNames.some((n) => env[n])) {
    const missing = apnsNames.filter((n) => !env[n]);
    if (missing.length) throw new Error(`iOS 알림(APNs)을 켜려면 ${apnsNames.join('·')} 가 모두 있어야 해요. 비어 있는 것: ${missing.join(', ')}`); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    if (!/^[A-Z0-9]{10}$/.test(env.APNS_KEY_ID)) throw bad('APNS_KEY_ID', 'Apple 키 ID 10자(영문 대문자·숫자)여야 해요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    if (!/^[A-Z0-9]{10}$/.test(env.APNS_TEAM_ID)) throw bad('APNS_TEAM_ID', 'Apple 팀 ID 10자(영문 대문자·숫자)여야 해요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    if (!['', 'production', 'development'].includes(env.APNS_ENV ?? '')) throw bad('APNS_ENV', 'production 이나 development 여야 해요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    apns = { keyFile: env.APNS_KEY_FILE, keyId: env.APNS_KEY_ID, teamId: env.APNS_TEAM_ID, topic: APNS_TOPIC, env: env.APNS_ENV || 'production' };
  } else if (env.APNS_ENV) {
    throw new Error('APNS_ENV 는 APNS_KEY_FILE·APNS_KEY_ID·APNS_TEAM_ID 와 함께 적어야 해요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  }
  const fcm = env.FCM_SERVICE_ACCOUNT_FILE ? { serviceAccountFile: env.FCM_SERVICE_ACCOUNT_FILE } : null;
  return { apns, fcm };
}

/** 설정으로 발송부를 만듭니다(키 파일을 읽고 모양을 확인함). 없는 쪽은 null 입니다. */
export function createPushSenders({ apns = null, fcm = null } = {}) {
  return {
    ios: apns ? createApns(apns) : null,
    android: fcm ? createFcm(fcm) : null,
  };
}

// 응답을 끝까지 읽는 HTTP/2 요청 하나. 시간이 지나면 끊고 오류로 돌려줍니다.
function h2request(session, headers, body) {
  return new Promise((resolve, reject) => {
    let req;
    try { req = session.request(headers); } catch (e) { reject(e); return; }
    let status = 0;
    let text = '';
    req.setEncoding('utf8');
    req.setTimeout(SEND_TIMEOUT_MS, () => { req.close(http2.constants.NGHTTP2_CANCEL); reject(new Error('timeout')); });
    req.on('response', (h) => { status = Number(h[':status']) || 0; });
    req.on('data', (c) => { if (text.length < 8192) text += c; });
    req.on('end', () => resolve({ status, text }));
    req.on('error', reject);
    req.end(body);
  });
}

/**
 * APNs 발송부. key 는 시험용(파일 대신 PEM 문자열), origin 은 시험용 주소(가짜 HTTP/2 서버, http:// 면 암호화 없는 h2c).
 * send({ token, title, body, badge, data, threadId }), sendBadge({ token, badge }): 배지 수만 바꾸는 소리 없는 알림.
 */
export function createApns({ keyFile, keyId, teamId, topic = APNS_TOPIC, env = 'production', key = null, origin = null, clock = Date.now }) {
  let signKey;
  try { signKey = crypto.createPrivateKey(key ?? readFileSync(keyFile, 'utf8')); } catch (e) {
    throw new Error(`iOS 알림 키(APNS_KEY_FILE)를 읽을 수 없어요: ${e.code === 'ENOENT' ? '파일이 없어요' : e.code === 'EACCES' ? '읽을 권한이 없어요' : 'PEM 형식의 .p8 키가 아니에요'}`); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  }
  if (signKey.asymmetricKeyType !== 'ec') throw new Error('iOS 알림 키(APNS_KEY_FILE)는 Apple 에서 받은 .p8(EC) 키여야 해요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  const host = origin || APNS_HOSTS[env] || APNS_HOSTS.production;
  let jwt = null;
  let jwtAt = 0;
  let session = null;
  function bearer() {
    const t = clock();
    if (!jwt || t - jwtAt >= APNS_JWT_MS) {
      const head = b64u(JSON.stringify({ alg: 'ES256', kid: keyId }));
      const claims = b64u(JSON.stringify({ iss: teamId, iat: Math.floor(t / 1000) }));
      const sig = crypto.sign('sha256', Buffer.from(`${head}.${claims}`), { key: signKey, dsaEncoding: 'ieee-p1363' });
      jwt = `${head}.${claims}.${b64u(sig)}`;
      jwtAt = t;
    }
    return jwt;
  }
  function connect() {
    if (session && !session.closed && !session.destroyed) return session;
    const s = http2.connect(host);
    s.on('error', () => {});
    s.on('close', () => { if (session === s) session = null; });
    s.on('goaway', () => { if (session === s) session = null; s.close(); });
    s.unref();
    session = s;
    return s;
  }
  // 한 기기로 보내고 결과를 나눕니다(send·sendBadge 가 함께 씀).
  async function post(token, payload, priority) {
    let res;
    try {
      const s = connect();
      s.ref();
      try {
        res = await h2request(s, {
          ':method': 'POST', ':path': `/3/device/${token}`, authorization: `bearer ${bearer()}`,
          'apns-topic': topic, 'apns-push-type': 'alert', 'apns-priority': priority, 'content-type': 'application/json',
        }, payload);
      } finally { s.unref(); }
    } catch (e) {
      session?.destroy();
      session = null;
      return { status: 'retry', reason: e.message === 'timeout' ? 'timeout' : 'network' };
    }
    if (res.status === 200) return { status: 'ok' };
    let reason = '';
    try { reason = String(JSON.parse(res.text).reason || ''); } catch {}
    if (res.status === 410 || (res.status === 400 && ['BadDeviceToken', 'DeviceTokenNotForTopic'].includes(reason))) return { status: 'gone', reason: reason || 'Unregistered' };
    if (res.status === 403 && ['ExpiredProviderToken', 'InvalidProviderToken'].includes(reason)) { jwt = null; return { status: 'retry', reason }; }
    if (res.status === 429 || res.status >= 500) return { status: 'retry', reason: reason || String(res.status) };
    return { status: 'fail', reason: reason || String(res.status) };
  }
  return {
    platform: 'ios',
    async send({ token, title, body, hiddenBody = '새 알림이 있어요.', badge, data = {}, threadId = '', preview = false }) { // hangul-ok: 알림 본문 숨김 기본값(기기로 가는 글, 푸시 확장은 언어를 몰라 한국어)
      if (!PUSH_TOKEN_RE.ios.test(String(token))) return { status: 'gone', reason: 'BadDeviceToken' };
      const inspectSession = typeof data.notificationSession === 'string' && /^[0-9a-f]{24}$/.test(data.notificationSession);
      const useExtension = preview || inspectSession;
      // 확장이 실행되지 않을 때 iOS가 직접 표시하는 문구에는 대화나 발신자 이름을 넣지 않습니다.
      const alert = useExtension ? { title: 'Oh! About', body: hiddenBody } : { title, body };
      const displayDetails = inspectSession ? { ohaboutAlert: { title, body } } : {};
      const aps = { alert, ...(useExtension ? { 'mutable-content': 1 } : {}), sound: 'default', ...(Number.isInteger(badge) ? { badge } : {}), ...(threadId ? { 'thread-id': threadId } : {}) };
      return post(token, JSON.stringify({ ...data, ...displayDetails, aps }), '10');
    },
    // 앱 아이콘 배지 수만 바꿉니다(문구·소리 없음). Apple 은 배지만 바꾸는 알림도 push-type alert 로 보내라고 하고, 급하지 않으니 우선순위 5 로 보냅니다.
    async sendBadge({ token, badge }) {
      if (!PUSH_TOKEN_RE.ios.test(String(token))) return { status: 'gone', reason: 'BadDeviceToken' };
      if (!Number.isInteger(badge) || badge < 0) return { status: 'fail', reason: 'BadBadge' };
      return post(token, JSON.stringify({ aps: { badge } }), '5');
    },
    close() { session?.close(); session = null; },
  };
}

/**
 * FCM HTTP v1 발송부. account 는 시험용(파일 대신 서비스 계정 값), endpoint 는 시험용 주소, fetchImpl 은 시험용 fetch.
 * sendBadge 는 없습니다: Android 의 아이콘 숫자는 알림 창에 남은 알림에서 나오고(notification_count 도 알림을 띄울 때만 붙음),
 * 알림을 띄우지 않고 숫자만 바꾸는 FCM 메시지는 없습니다.
 */
export function createFcm({ serviceAccountFile, account = null, endpoint = FCM_ENDPOINT, fetchImpl = fetch, clock = Date.now }) {
  let acc;
  try { acc = account ?? JSON.parse(readFileSync(serviceAccountFile, 'utf8')); } catch (e) {
    throw new Error(`Android 알림 서비스 계정(FCM_SERVICE_ACCOUNT_FILE)을 읽을 수 없어요: ${e.code === 'ENOENT' ? '파일이 없어요' : e.code === 'EACCES' ? '읽을 권한이 없어요' : 'JSON 형식이 아니에요'}`); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  }
  if (!acc || typeof acc !== 'object' || !acc.project_id || !acc.client_email || !acc.private_key) {
    throw new Error('Android 알림 서비스 계정(FCM_SERVICE_ACCOUNT_FILE)에 project_id·client_email·private_key 가 있어야 해요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  }
  let signKey;
  try { signKey = crypto.createPrivateKey(acc.private_key); } catch { throw new Error('Android 알림 서비스 계정의 private_key 가 PEM 형식이 아니에요.'); } // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  const tokenUri = acc.token_uri || 'https://oauth2.googleapis.com/token';
  const sendUrl = `${endpoint}/v1/projects/${encodeURIComponent(acc.project_id)}/messages:send`;
  let access = null; // { token, exp }
  let pending = null;
  async function accessToken() {
    if (access && access.exp - 60e3 > clock()) return access.token;
    pending ||= (async () => {
      const iat = Math.floor(clock() / 1000);
      const head = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
      const claims = b64u(JSON.stringify({ iss: acc.client_email, scope: FCM_SCOPE, aud: tokenUri, iat, exp: iat + 3600 }));
      const sig = crypto.sign('sha256', Buffer.from(`${head}.${claims}`), signKey);
      const res = await fetchImpl(tokenUri, {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claims}.${b64u(sig)}` }).toString(),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok || !out.access_token) throw Object.assign(new Error('oauth'), { status: res.status });
      access = { token: out.access_token, exp: clock() + (Number(out.expires_in) || 3600) * 1000 };
      return access.token;
    })().finally(() => { pending = null; });
    return pending;
  }
  return {
    platform: 'android',
    async send({ token, title, body, badge, data = {}, threadId = '', preview = false }) {
      if (!PUSH_TOKEN_RE.android.test(String(token))) return { status: 'gone', reason: 'UNREGISTERED' };
      let res;
      let out = {};
      try {
        const bearer = await accessToken();
        const message = {
          token, notification: { title, body },
          data: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, String(v)])),
          android: { priority: 'high', notification: { ...(Number.isInteger(badge) ? { notification_count: badge } : {}), ...(threadId ? { tag: threadId } : {}) } },
        };
        // notification을 함께 보내면 Android 백그라운드에서 OS가 먼저 표시해
        // 앱의 복호화 서비스가 호출되지 않습니다. 지원 기기만 data 메시지를 씁니다.
        if (preview) {
          delete message.notification;
          message.data = { ...message.data, previewTitle: String(title || ''), previewFallback: String(body || ''), previewBadge: String(badge || 0), previewThread: threadId };
          message.android = { priority: 'high', ttl: '300s' };
        }
        res = await fetchImpl(sendUrl, {
          method: 'POST', headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ message }),
          signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
        });
        out = await res.json().catch(() => ({}));
      } catch (e) {
        if (e.message === 'oauth') return e.status >= 400 && e.status < 500 && e.status !== 429 ? { status: 'fail', reason: `oauth_${e.status}` } : { status: 'retry', reason: 'oauth' };
        return { status: 'retry', reason: 'network' };
      }
      if (res.ok) return { status: 'ok' };
      const err = out?.error || {};
      const code = (err.details || []).map((d) => d?.errorCode).find(Boolean) || err.status || String(res.status);
      if (code === 'UNREGISTERED' || (res.status === 404 && err.status === 'NOT_FOUND')) return { status: 'gone', reason: 'UNREGISTERED' };
      if (res.status === 401) { access = null; return { status: 'retry', reason: 'UNAUTHENTICATED' }; }
      if (res.status === 429 || res.status >= 500) return { status: 'retry', reason: code };
      return { status: 'fail', reason: code };
    },
    close() {},
  };
}
