// 시험에서 앱(메인 프로세스)이 하는 일을 흉내 냅니다.
// 앱은 비밀번호를 서버로 보내지 않습니다. 비밀번호로 로그인용 값을 계산해 보내고, 열쇠 쌍을 만들어 개인 열쇠를 잠가 올립니다.
// 시험은 예전처럼 { email, password } 로 적고, 여기서 앱이 하듯 바꿔서 보냅니다(암호 계산은 앱과 같은 코드인 e2ee.mjs).
// 비밀번호 길이 같은 확인도 앱이 하는 일이라 여기서 하고, 서버가 거절한 것과 같은 모양({ status, error })으로 돌려줍니다.
// 로그인한 뒤의 요청도 앱처럼 보냅니다: 내용은 방 열쇠로 잠가 올리고 받은 것은 풀어서 돌려주며(content.mjs),
// 공간·방 열쇠를 만들고 건네주는 일도 앱이 하듯 합니다(keys.mjs). 두 파일은 앱의 것(app/electron/)과 같은 사본입니다.
// 그래서 시험은 예전처럼 평문으로 적고 평문으로 확인합니다. 서버에 실제로 무엇이 남는지는 DB 와 소켓 이벤트를 직접 봅니다.
import crypto from 'node:crypto';
import * as e2ee from './e2ee.mjs';
import { KeyVault } from './keys.mjs';
import { Content as AppContent } from './content.mjs';

export { e2ee };
export const PROTO = '3'; // 앱이 요청마다 보내는 통신 판 번호(X-Room-Proto, 소켓의 proto)
export const PROTO_HEADER = { 'X-Room-Proto': PROTO };
// 받았다는 확인(POST /api/delivery/ack)에 옛 앱(0.5.38~0.5.48)이 붙이던 판 번호(X-Room-Ack). 서버는 이제 이 헤더를 보지 않습니다(있든 없든 받음).
export const ACK = '2';
// 시험이 빨리 돌게, 서버가 받아 주는 가장 낮은 세기를 씁니다. 실제 앱에 붙일 시험 계정을 만들 때는(앱은 낮은 세기를 거절함)
// OHABOUT_TEST_KDF_N=131072 처럼 앱의 기본 세기를 줍니다.
export const TEST_KDF_N = Number(process.env.OHABOUT_TEST_KDF_N) || e2ee.KDF_MIN_N;

const refused = (e) => ({ status: 400, error: { code: e.code || 'error', message: e.message } });
// 모양만 맞춘 가짜 잠긴 값. 열쇠가 없는 사람의 요청을 서버가 스스로 막는지 볼 때 씁니다(앱이라면 보내기 전에 멈춥니다).
const FAKE_SEALED = `v1.${'A'.repeat(16)}.${'A'.repeat(32)}`;
function fakeSealed(method, path, b) {
  if (method === 'POST' && /^\/api\/rooms\/\d+\/messages$/.test(path)) return { ...b, body: FAKE_SEALED, keyVersion: 0, requestBody: FAKE_SEALED };
  if (method === 'PATCH' && /^\/api\/rooms\/\d+\/messages\/\d+$/.test(path)) return { ...b, body: FAKE_SEALED, keyVersion: 0 };
  if (method === 'POST' && /^\/api\/rooms\/\d+\/decisions$/.test(path)) return { requestId: b.requestId, outcome: b.outcome, body: FAKE_SEALED, keyVersion: 0 };
  if (method === 'POST' && /^\/api\/rooms\/\d+\/artifacts$/.test(path)) return { id: b.id, status: b.status, body: FAKE_SEALED, keyVersion: 0 };
  if (method === 'PATCH' && /^\/api\/rooms\/\d+$/.test(path)) return { ...b, aiGuide: FAKE_SEALED, aiGuideKey: 0 };
  return b;
}

// 이메일을 보내지 않는 시험 서버는 임시 비밀번호로 들어올 때의 인증번호를 서버 로그(reset_code)에 남겨요. 같은 프로세스라 그 줄에서 읽어요.
// 1분 안에 다시 청하면 새 번호가 나오지 않으므로, 앞에서 받은 번호를 메일마다 기억해요.
const resetCodes = new Map();
export async function loggedResetCode(start, who = '') {
  const real = console.error;
  let code = resetCodes.get(who) || '';
  console.error = (line, ...rest) => {
    const found = /"msg":"reset_code".*"code":"(\d{8})"/.exec(String(line));
    if (found) code = found[1]; else real(line, ...rest);
  };
  try { await start(); } finally { console.error = real; }
  resetCodes.set(who, code);
  return code;
}

/**
 * 서버에 요청을 보내는 함수(raw)를 앱처럼 동작하게 감쌉니다.
 * raw 의 인자 가운데 method·path·body·token 이 놓인 자리는 at(method 의 자리)으로 알려 줍니다. 그 밖의 인자(헤더, 서버 주소)는 그대로 넘깁니다.
 * 돌려주는 함수에는 아래가 붙어 있습니다.
 *   vault(token)      그 로그인으로 푼 내 열쇠({ userId, privateKey, publicKey })
 *   content(token)    그 로그인의 내용 잠그기·풀기 계층(앱의 Content). 첨부 올리기·받기, 소켓 이벤트 풀기(openEvent)에 씁니다.
 *   syncAll()         로그인해 있는 모든 앱이 열쇠를 다시 맞춥니다(열쇠 요청·건네주기가 오가게).
 *   approve           열쇠 요청을 자동으로 건넬 수 없을 때(열쇠가 바뀐 사람, 믿는 구성원이 서명해 건넨 줄이 없는 사람) 앱은 화면에 물어 사람의 답을 기다립니다.
 *                     이 값이 그 "사람의 답"입니다: 'grant'(건네주기) · 'deny'(거절) · null(답하지 않음, 기본값).
 *                     함수를 넣으면 물음마다 불러 답을 정합니다((ask, 누구의 앱인지 token) => 'grant'|'deny'|null).
 *   asks              지금까지 화면에 뜬 물음들({ token, …ask })
 * auto: false 면 열쇠·내용을 스스로 다루지 않고 요청을 그대로 보냅니다(열쇠 API 자체를 한 단계씩 보는 시험용).
 * files: 첨부를 올리고 받는 함수 { upload(token, path, bytes), download(token, path) }. 시험 파일이 서버 주소를 알고 있어 거기서 넘깁니다.
 * store: true 면 로그인마다 "이 Mac 의 대화 보관소"(TestStore)를 둡니다. 푼 글이 거기에 들어가고, 서버가 내용을 지운 글은 거기서 꺼내 보여 줍니다.
 *        없으면 보관소 없이 서버에 있는 것만 봅니다(새 기기와 같음).
 * Vault: 열쇠 보관소 클래스. 옛 앱의 것(support/keys-old-app.mjs)을 넣어 업데이트하지 않은 앱을 흉내 낼 때 씁니다.
 * Content: 내용 계층 클래스. 옛 앱의 것(support/content-old-app.mjs)을 넣으면 받은 글을 서버에 알리던 옛 앱(drain)을 흉내 냅니다.
 *   store(token)      그 로그인의 보관소
 */
export function appClient(raw, { at = 0, auto = true, files = null, approve = null, store = false, mac = true, Vault = KeyVault, Content = AppContent } = {}) {
  const vaults = new Map(); // 로그인 토큰 → 그 로그인으로 푼 개인 열쇠
  // 사람마다 "쓰던 Mac" 한 대: 열쇠 기억의 사본을 이 Mac 에 둡니다(앱의 trustStore.mjs). 같은 사람이 다시 로그인하면 앱을 다시 켠 것과 같아
  // 이 사본이 남아 있습니다. mac: false 면 로그인할 때마다 새 Mac(사본 없음)입니다. call.macs.delete(사용자 번호)로 한 사람만 새 Mac 으로 만들 수 있습니다.
  const macs = new Map(); // 사용자 번호 → 이 Mac 에 둔 열쇠 기억의 사본
  // 로그인 하나가 앱 하나입니다: 열쇠 보관소와 내용 계층을 로그인마다 따로 둡니다.
  function sessionOf(token, args) {
    const keys = vaults.get(token);
    if (!keys || !auto) return null;
    if (!keys.session) {
      const ctx = { args };
      const api = async (method, path, body) => {
        const next = [...ctx.args];
        next[at] = method;
        next[at + 1] = path;
        next[at + 2] = body;
        next[at + 3] = token;
        const out = await raw(...next);
        if (out?.error) throw Object.assign(new Error(out.error.message), { code: out.error.code, status: out.status, raw: out });
        return out;
      };
      const vault = new Vault({ api, delayMs: 0, jitterMs: 0, lookMs: 0 });
      vault.on('problem', (e) => call.problems.push(e));
      // 사람의 확인이 필요한 물음: 시험이 정해 둔 답(call.approve)이 있을 때만 답합니다. 없으면 사람이 아직 보지 않은 것입니다.
      vault.on('ask', (ask) => {
        call.asks.push({ token, ...ask });
        const answer = typeof call.approve === 'function' ? call.approve(ask, token) : call.approve;
        if (answer === 'grant' || answer === 'deny') vault.answer(ask.id, answer);
      });
      // 열쇠 기억이 풀리지 않거나, 이 Mac 의 사본보다 과거로 돌아가 있어 앱이 멈춘 것(사람이 정하기 전에는 열쇠를 받지도 건네지도 않음)
      vault.on('trust-broken', (info) => call.broken.push({ token, ...(info || {}) }));
      // 사본은 서버·계정마다 따로 둡니다(앱도 그렇게 함). 시험이 서버를 여럿 띄울 때는 요청에 함께 넘기는 서버 주소로 구분합니다.
      const where = JSON.stringify((args || []).filter((x, i) => (i < at || i > at + 3) && typeof x === 'string'));
      const macKey = where === '[]' ? keys.userId : `${where}:${keys.userId}`;
      const local = mac ? { load: async () => macs.get(macKey) || null, save: (data) => { macs.set(macKey, JSON.parse(JSON.stringify(data))); } } : null;
      vault.open({ userId: keys.userId, publicKey: keys.publicKey, privateKey: Buffer.from(keys.privateKey), signPublicKey: keys.signPublicKey, signKey: Buffer.from(keys.signKey), local });
      const content = new Content({
        vault, api, resyncGapMs: 0, store: store ? new TestStore() : null, liveNames: () => true,
        upload: files?.upload ? (path, bytes, headers) => files.upload(token, path, bytes, headers) : null,
        download: files?.download ? (path) => files.download(token, path) : null,
      });
      keys.session = { ctx, vault, content };
    }
    if (args) keys.session.ctx.args = args;
    return keys.session;
  }
  // 로그인해 있는 모든 앱이 열쇠를 맞춥니다. 요청을 남기고 → 가진 앱이 건네주고 → 받는 데 두 바퀴가 듭니다.
  // 사람이 답한 뒤 건네주는 데 한 바퀴가 더 들 수 있어 세 바퀴를 돕니다.
  async function syncAll() {
    for (let round = 0; round < 3; round += 1) {
      for (const [token, keys] of vaults) if (keys.session || auto) await sessionOf(token, keys.session?.ctx.args)?.vault.sync().catch(() => {});
    }
  }
  const send = (args, method, path, body) => {
    const next = [...args];
    next[at] = method;
    next[at + 1] = path;
    next[at + 2] = body;
    return raw(...next);
  };
  // 로그인 전에 소금값·세기를 받아 비밀번호로 값을 계산합니다.
  async function derive(args, email, password) {
    const pre = await send(args, 'POST', '/api/prelogin', { email });
    if (pre.error) return { failed: pre };
    return e2ee.derivePasswordKeys(password, pre.kdfSalt, pre.kdfN);
  }
  async function remember(args, out, unlockKey) {
    if (!out?.token || !out.keys) return out;
    vaults.set(out.token, {
      userId: out.user.id, publicKey: out.keys.publicKey, privateKey: e2ee.unlockPrivateKey(out.keys.encPrivateKey, unlockKey, out.keys.publicKey),
      signPublicKey: out.keys.signPublicKey, signKey: e2ee.unlockSignKey(out.keys.encSignKey, unlockKey, out.keys.signPublicKey),
    });
    await opened(args, out.token);
    return out;
  }
  // 로그인 직후: 앱이 연결되자마자 하듯 공간·방 열쇠를 받아 풀고, 내가 할 일(새 열쇠 만들기·건네주기)을 합니다.
  async function opened(args, token) {
    await sessionOf(token, args)?.vault.sync().catch(() => {});
  }

  // 방에 들어가기: 방은 초대받은 사람만 들어옵니다. 시험이 예전처럼 "○○이 방에 들어감"(POST /api/rooms/:id/join)으로 적어 둔 준비 단계는,
  // 서버가 invite_only 로 거절하면 로그인해 있는 그 방 구성원의 앱이 초대한 뒤(POST /members, 앱처럼 열쇠를 실어) 다시 보내 역할·AI 를 정합니다.
  // 서버의 거절 자체를 보는 시험은 call.inviteOnJoin = false 로 끄거나 rawCall 을 씁니다.
  async function call(...args) {
    leaseIn(args);
    const out = await callOnce(...args);
    leaseOut(args, out);
    const [method, path, body, token] = args.slice(at, at + 4);
    const m = method === 'POST' && typeof path === 'string' ? /^\/api\/rooms\/(\d+)\/join$/.exec(path) : null;
    if (!m || !call.inviteOnJoin || out?.error?.code !== 'invite_only' || !vaults.has(token)) return out;
    for (const other of [...vaults.keys()]) {
      if (other === token) continue;
      const next = [...args];
      next[at + 1] = `/api/rooms/${m[1]}/members`;
      next[at + 2] = { userId: vaults.get(token).userId, role: (body && body.role) || '' };
      next[at + 3] = other;
      const invited = await callOnce(...next);
      if (!invited?.error) return callOnce(...args);
    }
    return out;
  }
  // 서비스 봇 실행 Mac 처럼 임대 토큰을 기억해 보내요(서버 보안 검토 4번 계약): 받기(claim) 답의 leaseToken 을 요청·실행마다 기억했다가,
  // 연장·끝·돌려놓기와 실행 고치기·원본 답(reply·local-reply)에 body.leaseToken 으로 실어요. 시험이 body 에 leaseToken 을 직접 적으면 그 값을 그대로 보내요.
  const leases = new Map(); // 'i:<요청>' · 'r:<실행>' → 토큰
  function leaseIn(args) {
    const [method, path, body] = args.slice(at, at + 3);
    if (typeof path !== 'string' || (body !== undefined && (body === null || typeof body !== 'object'))) return;
    if (body && 'leaseToken' in body) return;
    const m = method === 'POST' ? /^\/api\/svc-bots\/inbox\/([A-Za-z0-9_-]{22})\/(?:lease|ack|release)$/.exec(path) : null;
    const r = /^\/api\/svc-bots\/runs\/(\d+)(?:\/(reply|local-reply))?$/.exec(path);
    const key = m ? `i:${m[1]}` : r && ((method === 'PATCH' && !r[2]) || (method === 'POST' && r[2])) ? `r:${r[1]}` : '';
    if (key && leases.has(key)) args[at + 2] = { ...(body || {}), leaseToken: leases.get(key) };
  }
  function leaseOut(args, out) {
    const [method, path] = args.slice(at, at + 2);
    if (method !== 'POST') return;
    const ack = /^\/api\/svc-bots\/inbox\/([A-Za-z0-9_-]{22})\/ack$/.exec(path);
    if (ack && out?.ok) {
      leases.delete(`i:${ack[1]}`);
      if (out.runId != null) leases.delete(`r:${out.runId}`);
    }
    if (path !== '/api/svc-bots/inbox/claim' || !Array.isArray(out?.items)) return;
    for (const i of out.items) {
      if (!i?.leaseToken) continue;
      leases.set(`i:${i.id}`, i.leaseToken);
      if (i.runId != null) leases.set(`r:${i.runId}`, i.leaseToken);
    }
  }
  call.leases = leases;
  async function callOnce(...args) {
    const [method, path, body, token] = args.slice(at, at + 4);
    const b = body && typeof body === 'object' ? body : null;
    try {
      if (method === 'POST' && path === '/api/signup' && b && b.password !== undefined) {
        const { password, ...rest } = b;
        e2ee.checkPassword(password, rest.email);
        const made = await e2ee.passwordBundle(password, { N: TEST_KDF_N });
        return await send(args, method, path, { ...rest, ...made.upload });
      }
      if (method === 'POST' && path === '/api/login' && b && b.password !== undefined) {
        const keys = await derive(args, b.email, b.password);
        if (keys.failed) return keys.failed;
        // 폰 앱은 기기 종류와 이름(client·device)을, 새 앱은 설치 번호(install)와 자기 옛 로그인의 해시(ends)도 함께 보냅니다.
        const device = { ...(b.client !== undefined ? { client: b.client } : {}), ...(b.device !== undefined ? { device: b.device } : {}), ...(b.install !== undefined ? { install: b.install } : {}), ...(b.ends !== undefined ? { ends: b.ends } : {}) };
        return await remember(args, await send(args, method, path, { email: b.email, loginKey: keys.loginKey, ...device }), keys.unlockKey);
      }
      if (method === 'POST' && path === '/api/password/reset-finish' && b && b.newPassword !== undefined) {
        e2ee.checkPassword(b.newPassword, b.email, '새 비밀번호');
        if (b.newPassword === b.tempPassword) throw new e2ee.E2eeError('same_password', '임시 비밀번호와 다른 비밀번호로 정해 주세요.');
        const temp = await derive(args, b.email, b.tempPassword);
        if (temp.failed) return temp.failed;
        // 예전 비밀번호로 잠근 개인 열쇠는 풀 수 없으므로 새 열쇠 쌍을 만듭니다.
        const made = await e2ee.passwordBundle(b.newPassword, { N: TEST_KDF_N });
        const code = b.code ?? await loggedResetCode(() => send(args, 'POST', '/api/password/recovery/start', { email: b.email }), b.email);
        const out = await send(args, method, path, { email: b.email, tempLoginKey: temp.loginKey, code, ...made.upload });
        if (out.token) {
          vaults.set(out.token, { userId: out.user.id, publicKey: made.upload.publicKey, privateKey: made.privateKey, signPublicKey: made.upload.signPublicKey, signKey: made.signKey });
          await opened(args, out.token);
        }
        return out;
      }
      if (method === 'PATCH' && path === '/api/me' && b && b.newPassword !== undefined) {
        const { currentPassword, newPassword, ...rest } = b;
        const me = (await send(args, 'GET', '/api/me')).user;
        e2ee.checkPassword(newPassword, me.email, '새 비밀번호');
        const cur = await derive(args, me.email, currentPassword);
        if (cur.failed) return cur.failed;
        // 열쇠 쌍은 그대로 두고, 개인 열쇠를 새 비밀번호로 다시 잠급니다.
        const made = await e2ee.passwordBundle(newPassword, { privateKey: vaults.get(token).privateKey, signKey: vaults.get(token).signKey, N: TEST_KDF_N });
        return await send(args, method, path, { ...rest, currentLoginKey: cur.loginKey, ...made.upload });
      }
      if (method === 'POST' && /^\/api\/admin\/users\/\d+\/reset-password$/.test(path) && !(b && b.loginKey !== undefined)) {
        // 임시 비밀번호는 관리자의 앱이 만들고, 서버에는 그 로그인용 값만 올립니다.
        const tempPassword = crypto.randomBytes(12).toString('base64url');
        const { kdfSalt, kdfN, loginKey } = (await e2ee.passwordBundle(tempPassword, { N: TEST_KDF_N })).upload;
        const out = await send(args, method, path, { kdfSalt, kdfN, loginKey });
        return out.error ? out : { ...out, tempPassword };
      }
    } catch (e) {
      if (e instanceof e2ee.E2eeError) return refused(e);
      throw e;
    }
    // 로그인한 뒤의 요청: 앱의 내용 계층을 거칩니다(잠가 보내고, 풀어 받고, 열쇠가 바뀌었으면 다시 잠가 보냄).
    const session = typeof token === 'string' && typeof path === 'string' && path.startsWith('/api/') ? sessionOf(token, args) : null;
    if (!session) return raw(...args);
    const viaApp = () => session.content.request(method, path, body);
    try {
      try {
        return await viaApp();
      } catch (e) {
        if (!['key_waiting', 'locked'].includes(e?.code)) throw e;
        // 열쇠를 아직 못 받았습니다. 다른 구성원의 앱이 접속해 건네준 뒤에 다시 해 봅니다.
        await syncAll();
        try {
          return await viaApp();
        } catch (again) {
          if (again?.code !== 'key_waiting') throw again;
          // 그래도 열쇠가 없으면(구성원이 아님 등) 앱은 여기서 멈춥니다. 서버가 스스로 막는지 보려고 모양만 맞춘 값을 보내 봅니다.
          const out = await send(args, method, path, fakeSealed(method, path, b || {}));
          return out?.error?.code === 'key_stale' || !out?.error ? refused(again) : out;
        }
      }
    } catch (e) {
      if (e?.raw) return e.raw;
      if (e instanceof e2ee.E2eeError) return refused(e);
      throw e;
    }
  }
  call.vault = (token) => vaults.get(token);
  call.content = (token) => sessionOf(token)?.content;
  call.store = (token) => sessionOf(token)?.content.store;
  call.keys = (token) => sessionOf(token)?.vault; // 그 로그인의 열쇠 보관소(앱의 KeyVault)
  call.syncAll = syncAll;
  call.inviteOnJoin = true;
  call.approve = approve;
  call.asks = [];
  call.problems = [];
  call.broken = [];
  call.macs = macs;
  return call;
}

/**
 * 시험용 대화 보관소. 앱의 ChatStore(app/electron/chatStore.mjs)와 같은 모양이고 메모리에 둡니다.
 * persistent 를 false 로 바꾸면 "디스크에 남길 수 없는 Mac"(키체인을 쓸 수 없음)을 흉내 냅니다.
 */
export class TestStore {
  constructor() {
    this.rooms = new Map();
    this.files = new Map();
    this.persistent = true;
    this.ready = Promise.resolve();
  }
  get(roomId, id) { return this.rooms.get(roomId)?.get(id) || null; }
  *cachedMessages() {
    for (const [roomId, list] of this.rooms) {
      for (const [id, content] of list) yield { roomId, id, content };
    }
  }
  // 앱의 ChatStore.put 과 같은 규칙: 같은 글 식별자(mid)일 때만, 고친 횟수가 같거나 높을 때만 바꿉니다. 다른 글 식별자면 덮지 않고 false.
  put(roomId, id, content) {
    const had = this.get(roomId, id);
    if (had && typeof had.mid === 'string' && had.mid !== content.mid) return false;
    if (had && (Number(had.rev) || 0) > (Number(content.rev) || 0)) return true;
    (this.rooms.get(roomId) || this.rooms.set(roomId, new Map()).get(roomId)).set(id, content);
    return true;
  }
  remove(roomId, id) {
    for (const f of this.get(roomId, id)?.files || []) this.files.delete(String(f?.id));
    this.rooms.get(roomId)?.delete(id);
  }
  flush() {}
  hasFile(id) { return this.persistent && this.files.has(String(id)); }
  readFile(id) { return (this.persistent && this.files.get(String(id))) || null; }
  writeFile(id, bytes) { if (!this.persistent) return false; this.files.set(String(id), Buffer.from(bytes)); return true; }
  removeFile(id) { this.files.delete(String(id)); }
}

/**
 * 첨부를 올리고 받는 함수 묶음(appClient 의 files 에 넘김). base 는 서버 주소를 돌려주는 함수입니다.
 * 앱의 Connection.upload·download 와 같은 일을 합니다: 잠긴 바이트만 주고받고, 이름·종류는 보내지 않습니다.
 */
export function fileTransport(base) {
  const fail = async (res) => {
    const json = await res.json().catch(() => ({}));
    return Object.assign(new Error(json.error?.message || '실패'), { code: json.error?.code || 'error', status: res.status, raw: { status: res.status, ...json } });
  };
  return {
    async upload(token, path, bytes, headers = {}) {
      const res = await fetch(base() + path, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream', ...headers }, body: bytes });
      if (!res.ok) throw await fail(res);
      return res.json();
    },
    async download(token, path) {
      const res = await fetch(base() + path, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) throw await fail(res);
      return { bytes: Buffer.from(await res.arrayBuffer()), messageId: Number(res.headers.get('x-message-id')) || null };
    },
  };
}

/**
 * 앱처럼 실시간 연결을 엽니다: 주소에 토큰을 싣지 않고 붙은 뒤 첫 메시지로 인증합니다(주소에 토큰을 실은 연결은 서버가 받지 않습니다).
 * 서버가 받아들여 hello 를 보내면 소켓을 돌려줍니다. 받은 메시지는 socket.events 에 쌓입니다. WebSocket 은 ws 패키지의 것을 넘깁니다.
 */
export function openSocket(WebSocket, base, token, { proto = PROTO, headers = undefined } = {}) {
  return new Promise((resolve, reject) => {
    const s = new WebSocket(`${String(base).replace(/^http/, 'ws')}/ws`, headers ? { headers } : undefined);
    s.events = [];
    let ready = false;
    s.on('message', (raw) => {
      const msg = JSON.parse(raw);
      s.events.push(msg);
      if (!ready && msg.type === 'hello') { ready = true; resolve(s); }
    });
    s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: Number(proto) })));
    s.on('close', (code, reason) => { if (!ready) reject(Object.assign(new Error(`socket closed ${code}`), { code, reason: String(reason) })); });
    s.on('error', (e) => { if (!ready) reject(e); });
  });
}
