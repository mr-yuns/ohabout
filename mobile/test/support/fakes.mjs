// 시험용 가짜: 방 서버(fetch), WebSocket, 기기 보관소, 설정, 저장소, 알림 플러그인.
import * as e2ee from '../../../app/core/e2ee.mjs';

export const N = 16384; // 시험에서만 낮춘 비밀번호 계산 세기

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const fail = (status, code, message = code, detail = undefined) => json(status, { error: { code, message, ...(detail ? { detail } : {}) } });

/** 가짜 방 서버: 요청을 calls 에 남기고, 로그인·계정·알림 등록에 답합니다. */
export function fakeServer() {
  const users = new Map(); // email → { id, upload, user }
  const sessions = new Map(); // token → userId
  const ended = new Map(); // token → 끝난 까닭(서버의 endedSessions)
  const calls = [];
  let nextId = 1;
  const server = {
    calls,
    sessions,
    ended,
    down: false,
    async addUser(email, password, extra = {}) {
      const { upload } = await e2ee.passwordBundle(password, { N });
      const id = nextId++;
      users.set(email, { id, upload, user: { id, email, name: extra.name || '시험', status: 'active', ...extra } });
      return users.get(email);
    },
    rotateKeys(email) {
      const u = users.get(email);
      u.upload = { ...u.upload, publicKey: e2ee.generateKeyPair().publicKey };
    },
    fetch: async (url, init = {}) => {
      if (server.down) throw new TypeError('fetch failed');
      const u = new URL(url);
      const method = init.method || 'GET';
      const body = init.body ? JSON.parse(init.body) : undefined;
      const token = (init.headers?.Authorization || '').replace(/^Bearer /, '');
      calls.push({ method, path: u.pathname, body, token, headers: init.headers || {} });
      const me = sessions.has(token) ? [...users.values()].find((x) => x.id === sessions.get(token)) : null;
      const notificationSession = (value) => String(value || '').slice(1).padStart(24, '0');
      const route = `${method} ${u.pathname}`;
      if (route === 'GET /api/health') return json(200, { ok: true, product: 'ohabout', passwordMin: 10, wsAuth: 'message', signupCode: true });
      if (route === 'POST /api/prelogin') {
        const x = users.get(body.email);
        return json(200, { kdfSalt: x ? x.upload.kdfSalt : '0'.repeat(32), kdfN: N });
      }
      if (route === 'POST /api/login') {
        const x = users.get(body.email);
        if (!x || x.upload.loginKey !== body.loginKey) return fail(401, 'bad_login', '이메일 또는 비밀번호가 맞지 않아요.');
        const t = `t${calls.length}`;
        sessions.set(t, x.id);
        const { publicKey, encPrivateKey, signPublicKey, encSignKey } = x.upload;
        return json(200, { token: t, user: { ...x.user, notificationSession: notificationSession(t) }, keys: { publicKey, encPrivateKey, signPublicKey, encSignKey } });
      }
      if (route === 'POST /api/session-ends') return json(200, { reasons: Object.fromEntries([...ended].map(([t, reason]) => [e2ee.sha256Hex(t), reason]).filter(([h]) => body.sessions.slice(0, 20).includes(h))) });
      if (route === 'POST /api/signup/code') return json(200, { ok: true, expiresInSec: 600 });
      if (route === 'POST /api/signup') return json(200, { user: { email: body.email, name: body.name, status: 'pending' } });
      if (!me) return fail(401, 'unauthorized', '다시 로그인해 주세요.', ended.has(token) ? { reason: ended.get(token) } : undefined);
      if (route === 'GET /api/me') return json(200, { user: { ...me.user, notificationSession: notificationSession(token) } });
      if (route === 'GET /api/keys') return json(200, { publicKey: me.upload.publicKey, signPublicKey: me.upload.signPublicKey });
      if (route === 'POST /api/logout') { sessions.delete(token); return json(200, { ok: true }); }
      if (route === 'POST /api/me/push' || route === 'DELETE /api/me/push') return json(200, { ok: true });
      if (route === 'PATCH /api/me/push-prefs') return json(200, { prefs: { enabled: true, ...body } });
      if (route === 'GET /api/rooms') return json(200, { rooms: [] });
      if (route === 'GET /api/me/left-rooms' && server.leftRooms) return json(200, { rooms: await server.leftRooms(me.id) }); // 없으면 이 물음을 모르는 옛 서버
      if (/^POST \/api\/rooms\/\d+\/read$/.test(route)) return json(200, { ok: true, lastId: Number(body?.lastId) || 0 });
      if (route === 'GET /api/me/badge') return json(200, { n: 0 });
      // 나만 읽는 잠긴 값(서버 server.js 의 /api/me/sealed 와 같은 규칙: 판 번호 확인·409 와 지금 값). 사람마다 따로 둬요.
      const sealedRows = (server.sealed ||= new Map());
      if (route === 'GET /api/me/sealed' || route.startsWith('GET /api/me/sealed?')) return json(200, { items: [...sealedRows].filter(([k]) => k.startsWith(`${me.id}|`)).map(([k, v]) => ({ key: k.split('|')[1], rev: v.rev, updatedAt: v.updatedAt })) });
      const sealedKey = /^(GET|PUT) \/api\/me\/sealed\/([a-z]+:[A-Za-z0-9_-]+)$/.exec(route);
      if (sealedKey) {
        const id = `${me.id}|${sealedKey[2]}`;
        const row = sealedRows.get(id);
        if (sealedKey[1] === 'GET') return json(200, row ? { key: sealedKey[2], ...row } : { key: sealedKey[2], rev: 0, body: null, updatedAt: null });
        if ((row?.rev || 0) !== body.baseRev) return fail(409, 'stale', '다른 기기에서 먼저 바꿨어요.', { key: sealedKey[2], rev: row?.rev || 0, body: row?.body ?? null, updatedAt: row?.updatedAt ?? null });
        const next = { rev: body.baseRev + 1, body: body.body, updatedAt: new Date().toISOString() };
        sealedRows.set(id, next);
        return json(200, { key: sealedKey[2], rev: next.rev, updatedAt: next.updatedAt });
      }
      return fail(404, 'not_found');
    },
  };
  return server;
}

/** 가짜 WebSocket: 열리지 않은 채로 보낸 것만 남깁니다(open() 을 부르면 열린 것으로). */
export function fakeSockets() {
  const list = [];
  class FakeSocket {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.sent = [];
      this.handlers = {};
      list.push(this);
    }
    addEventListener(name, fn) { (this.handlers[name] ||= []).push(fn); }
    send(text) { this.sent.push(JSON.parse(text)); }
    close() { this.readyState = 3; }
    fire(name, event = {}) { for (const fn of this.handlers[name] || []) fn(event); }
    open() { this.readyState = 1; this.fire('open'); this.fire('message', { data: JSON.stringify({ type: 'hello' }) }); }
  }
  return { list, FakeSocket };
}

export function memorySecure() {
  const map = new Map();
  return { native: true, map, get: async (k) => map.get(k) ?? null, set: async (k, v) => { map.set(k, v); }, remove: async (k) => { map.delete(k); } };
}

export function memoryPrefs(init = {}) {
  const map = new Map(Object.entries(init));
  return { map, get: (k) => map.get(k) ?? null, set: (k, v) => (v ? map.set(k, v) : map.delete(k)) };
}

/** 이름별 메모리 저장소(StoreBackend 모양)와 지운 이름 기록 */
export function memoryBackends() {
  const dbs = new Map();
  const dropped = [];
  return {
    dbs,
    dropped,
    open(name) {
      const m = dbs.get(name) || dbs.set(name, new Map()).get(name);
      return {
        entries: async () => [...m],
        set: async (k, v) => { m.set(k, v); },
        delete: async (k) => { m.delete(k); },
        clear: async () => { m.clear(); },
        close() {},
      };
    },
    async drop(name) { dropped.push(name); dbs.delete(name); },
  };
}

export const tick = () => new Promise((r) => setTimeout(r, 0));
