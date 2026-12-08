// 들어온 웹훅이 정말 그 출처가 보낸 것인지 확인해요(docs/e2ee-design.md "서비스 봇", 서비스 봇 설계안 4절 "웹훅"). 본문을 풀기 전에, 받은 원문 바이트로 확인해요.
//   github  X-Hub-Signature-256: sha256=<HMAC-SHA256 16진수>
//   jira    X-Hub-Signature:     sha256=<HMAC-SHA256 16진수>(지라 Cloud 웹훅에 비밀값을 정했을 때)
//   gitlab  서명 토큰(whsec_…)이면 webhook-signature: v1,<base64>(webhook-id.webhook-timestamp.본문 에 HMAC-SHA256, 시각 ±5분),
//           아니면 X-Gitlab-Token 이 비밀값과 같은지
//   generic X-Ohabout-Timestamp: <유닉스 초> + X-Ohabout-Signature: sha256=<"<시각>.<본문>" 의 HMAC-SHA256 16진수>(서비스 봇 받기 주소, 서명 필수, 시각 ±5분.
//           시각을 서명에 넣어 가로챈 요청을 나중에 다시 보내지 못하게 해요)
//   generic-secret  X-Ohabout-Secret 이 비밀값과 같은지(옛 연결 hooks/ 의 범용 받기. hooks/ 를 지울 때 함께 지워요)
// 모든 비교는 두 값의 SHA-256 을 견주는 고정 시간 비교예요. 맞으면 true, 아니면 false(까닭은 알리지 않음).
// 이 폴더는 방 핵심이라 Node 전용 API 를 쓰지 않고 웹 crypto(globalThis.crypto.subtle)로 계산해요. 그래서 verify 는 Promise 를 돌려줘요.
// 방 서버는 같은 사본(server/src/hookPresets/verify.mjs)을 써요(app/test/hookPresets.test.mjs 가 글자 하나까지 견줘요).

export const SKEW_MS = 5 * 60e3; // 깃랩 서명 토큰·범용 서명의 시각 허용 범위
export const PRESETS = ['github', 'gitlab', 'jira', 'generic'];

const enc = new TextEncoder();
const subtle = () => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error('웹 crypto 가 없어 서명을 확인할 수 없어요.'); // hangul-ok: 실행 환경 불변식(WebCrypto 가 없는 환경), 화면 안내가 아님
  return s;
};
const bytes = (v) => (v instanceof Uint8Array ? v : enc.encode(String(v ?? '')));
const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
const base64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
function unbase64(text) {
  try {
    return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  } catch {
    return new Uint8Array(0);
  }
}
async function hmac(key, data) {
  const k = await subtle().importKey('raw', bytes(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return subtle().sign('HMAC', k, bytes(data));
}
// 길이가 달라도 같은 방식으로 견주게 두 값의 SHA-256 끼리 비교해요. 빈 값은 늘 틀림이에요.
async function same(a, b) {
  if (!a || !b) return false;
  const [x, y] = await Promise.all([subtle().digest('SHA-256', bytes(a)), subtle().digest('SHA-256', bytes(b))]);
  const p = new Uint8Array(x);
  const q = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < p.length; i += 1) diff |= p[i] ^ q[i];
  return diff === 0;
}
const concat = (a, b) => {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
};

/**
 * @param {{ source: string, secret: string }} hook 받기 설정(source 는 위 출처 이름)
 * @param {Record<string, string>} headers 소문자 이름의 요청 헤더
 * @param {Uint8Array} body 받은 원문 바이트(Node 의 Buffer 도 됨)
 * @param {number} [now] 지금 시각(ms, 시험에서만 바꿈)
 * @returns {Promise<boolean>}
 */
export async function verify(hook, headers, body, now = Date.now()) {
  const h = (name) => (typeof headers[name] === 'string' ? headers[name] : '');
  const secret = typeof hook?.secret === 'string' ? hook.secret : '';
  if (!secret) return false;
  switch (hook.source) {
    case 'github':
      return same(h('x-hub-signature-256'), `sha256=${hex(await hmac(secret, body))}`);
    case 'jira':
      return same(h('x-hub-signature'), `sha256=${hex(await hmac(secret, body))}`);
    case 'gitlab':
      if (secret.startsWith('whsec_')) return gitlabSigned(secret, h('webhook-id'), h('webhook-timestamp'), h('webhook-signature'), body, now);
      return same(h('x-gitlab-token'), secret);
    case 'generic': {
      const ts = h('x-ohabout-timestamp');
      if (!/^\d{1,12}$/.test(ts) || Math.abs(now - Number(ts) * 1000) > SKEW_MS) return false;
      return same(h('x-ohabout-signature'), `sha256=${hex(await hmac(secret, concat(enc.encode(`${ts}.`), bytes(body))))}`);
    }
    case 'generic-secret':
      return same(h('x-ohabout-secret'), secret);
    default:
      return false;
  }
}

// 깃랩 서명 토큰: 비밀값에서 whsec_ 를 떼고 base64 로 푼 값이 열쇠예요. 헤더에는 "v1,<서명>" 이 띄어쓰기로 여러 개 올 수 있어요.
async function gitlabSigned(secret, id, timestamp, header, body, now) {
  const at = Number(timestamp) * 1000;
  if (!id || !/^\d{1,12}$/.test(timestamp) || Math.abs(now - at) > SKEW_MS) return false;
  const key = unbase64(secret.slice('whsec_'.length));
  if (!key.length) return false;
  const expected = base64(await hmac(key, concat(enc.encode(`${id}.${timestamp}.`), bytes(body))));
  for (const part of header.split(' ')) if (part.startsWith('v1,') && (await same(part.slice(3), expected))) return true;
  return false;
}
