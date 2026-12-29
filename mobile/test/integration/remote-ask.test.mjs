// 로컬 ohabout 서버의 실제 WebSocket 중계를 거친 폰 ↔ Mac AI에게 묻기·메시지 찾기 왕복.
// Mac 쪽은 실제 RemoteAi + 실제 묻기 시작(startAskRun, 검사·발췌 범위·도구 없는 실행 요청)이고 에이전트 실행만 가짜예요. 운영 서버·계정·Mac은 쓰지 않아요.
// 서버가 본 모든 틀과 서버 DB 에 질문·답·메시지 글이 평문으로 없는지도 확인해요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createRoomServer } from '../../../server/src/server.js';
import { appClient, PROTO } from '../../../server/test/support/client.js';
import * as e2ee from '../../../app/core/e2ee.mjs';
import { RemoteAi as MacRemoteAi } from '../../../app/electron/remoteAi.mjs';
import { RemoteAi as MobileRemoteAi } from '../../src/bridge/remote.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SearchIndex } from '../../../app/electron/searchIndex.mjs';
import { askRequest } from '../../../app/electron/ipcGuard.mjs';
import { askNoticeKey } from '../../../app/core/appActions.mjs';
import { createAskSession } from '../../../app/electron/askTools.mjs';
import { startAskRun } from '../../../app/electron/askRun.mjs';
import { until } from '../../../app/test/support/until.mjs';

// ws is an optional integration dependency. Resolve it from server/package.json
// so the default mobile unit-test install never needs server/node_modules.
const serverRequire = createRequire(new URL('../../../server/package.json', import.meta.url));
const WebSocket = serverRequire('ws');

const wait = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

async function setupServer() {
  const srv = createRoomServer({ rateLimit: false });
  await new Promise((resolve) => srv.server.listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${srv.server.address().port}`;
    const raw = async (method, path, body, token) => {
      const res = await fetch(base + path, {
        method,
        headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: res.status, ...(await res.json()) };
    };
    const call = appClient(raw);
    const signup = await call('POST', '/api/signup', { email: 'local-remote@example.com', name: '로컬 승인 시험', password: 'password-test-1' });
    const mobileToken = (await call('POST', '/api/login', { email: 'local-remote@example.com', password: 'password-test-1', client: 'mobile', device: 'local-iPhone' })).token;
    const macToken = (await call('POST', '/api/login', { email: 'local-remote@example.com', password: 'password-test-1', device: 'local-Mac' })).token;
    assert.ok(signup.user?.id && mobileToken && macToken);
    return { srv, base, raw, userId: signup.user.id, mobileToken, macToken, stop: () => srv.close() };
  } catch (error) {
    await srv.close();
    throw error;
  }
}

function connect(base, token, device) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`${base.replace('http', 'ws')}/ws`);
    const messages = [];
    socket.on('open', () => socket.send(JSON.stringify({ type: 'auth', token, proto: PROTO, device })));
    socket.on('message', (raw) => {
      const message = JSON.parse(raw);
      messages.push(message);
      if (message.type === 'hello') resolve({ socket, messages });
    });
    socket.on('error', reject);
  });
}


const fakeSafeStorage = () => ({ isEncryptionAvailable: () => true, encryptString: (t) => Buffer.from(t, 'utf8'), decryptString: (b) => Buffer.from(b).toString('utf8') });
const msg = (id, body, more = {}) => ({ id, roomId: 1, kind: 'chat', threadId: null, authorId: 5, authorName: '가온', authorIsAi: false, createdAt: `2026-12-05T00:${String(id % 60).padStart(2, '0')}:00.000Z`, body, meta: {}, ...more });
const QUESTION = '이번 주 배포 일정 알려줘';
const ANSWER = '금요일 오후 네 시로 잡혀 있어요 [1]';

async function mac(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-ask-it-'));
  const index = new SearchIndex({ dir, safeStorage: fakeSafeStorage() });
  t.after(() => { index.close(); rmSync(dir, { recursive: true, force: true }); });
  await index.open('http://a', 7);
  index.setRooms([{ id: 1, spaceId: 10, title: '배포 준비', dm: false }, { id: 2, spaceId: 10, title: '점심방', dm: false }, { id: 3, spaceId: 20, title: '다른 회사 배포', dm: false }]);
  index.put([
    msg(1, '배포 일정은 금요일 오후 4시예요'),
    msg(2, '롤백 담당은 박서준 님이에요', { authorName: '박서준', authorId: 9 }),
    msg(4, '다른 워크스페이스의 배포 일정 비밀', { roomId: 3 }),
    msg(5, '차단한 사람이 쓴 배포 일정', { authorId: 99, authorName: '차단됨' }),
    msg(6, '지운 글의 배포 일정', { deleted: true }),
  ]);
  index.setBlockedAuthors([99]);
  return index;
}

async function withAskPair({ index, setup = {} }, run) {
  const t = await setupServer();
  const pair = e2ee.generateKeyPair();
  const me = { userId: t.userId, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
  const prompts = [];
  const runs = new Map();
  const state = { prefs: { remoteAi: true, remoteApprovals: true }, askAi: true, noticed: true, agent: { id: 'codex', name: 'Codex', maker: 'OpenAI', via: 'native' }, ready: 'ok', answer: ANSWER, ...setup };
  const frames = []; // 서버가 중계한 모든 틀(양쪽이 보낸 것과 받은 것)
  let phone;
  let macSocket;
  try {
    phone = await connect(t.base, t.mobileToken, 'local-iPhone');
    macSocket = await connect(t.base, t.macToken, 'local-Mac');
    for (const s of [phone, macSocket]) { const send = s.socket.send.bind(s.socket); s.socket.send = (x, ...r) => { frames.push(String(x)); return send(x, ...r); }; s.socket.on('message', (raw) => frames.push(String(raw))); }
    const macRemote = new MacRemoteAi({
      send: (message) => macSocket.socket.send(JSON.stringify({ type: 'remote', ...message })),
      me: () => me,
      prefs: () => state.prefs,
      device: () => 'mac-test',
      deps: {
        aiProvider: () => state.agent?.id,
        aiConsents: () => t.raw('GET', '/api/me/ai-consents', undefined, t.macToken),
        askStatus: async () => ({ enabled: state.askAi, connected: true, noticed: state.noticed, agent: state.agent, ready: state.ready, assist: state.assist, noticeKey: state.agent ? askNoticeKey(state.agent.id, state.assist !== false) : '' }),
        askNotice: async (key) => { if (!state.agent || key !== askNoticeKey(state.agent.id, state.assist !== false)) return false; state.noticed = true; return true; },
        askStart: async (req, emit, sid) => startAskRun({ runs, req, owner: `remote:${sid}`, emit, askAi: state.askAi, noticed: state.noticed, agent: state.agent, ready: state.ready, index,
          session: createAskSession({ provider: state.agent?.id, spaceId: req.spaceId, deps: {
            aiConsents: async (roomId, provider) => ({ authors: roomId === 1 && provider === 'codex' ? [5] : [] }),
          } }),
          run: async (o) => { prompts.push(o); return state.answer; }, timers: { set: () => 0, clear() {} } }),
        askStop: async (id, sid) => { const r = runs.get(id); if (!sid || r?.owner !== `remote:${sid}`) return false; r.ac.abort('stopped'); return true; },
        askAbort: () => {},
        askFind: async (query, spaceId) => index.find(query, spaceId, 20),
      },
      log: { info() {}, warn() {}, error() {} },
      timers: { set: (fn) => ({ fn }), clear() {} },
    });
    const authorizeAi = async (grant) => {
      const saved = await t.raw('PUT', '/api/me/ai-consents', { ...grant, version: 1, allowed: true }, t.mobileToken);
      assert.equal(saved.status, 200);
      return true;
    };
    const mobile = new MobileRemoteAi({ authorizeAi, send: (message) => phone.socket.send(JSON.stringify({ type: 'remote', ...message })), me: () => me });
    phone.socket.on('message', (raw) => { const m = JSON.parse(raw); if (['remote', 'remote_error', 'mac_status'].includes(m.type)) mobile.onMessage(m); });
    macSocket.socket.on('message', (raw) => { const m = JSON.parse(raw); if (m.type === 'remote') macRemote.onMessage(m); });
    await until(() => mobile.mac?.device === 'local-Mac');
    await run({ mobile, state, prompts, frames, srv: t.srv, phone, macSocket, runs });
  } finally {
    phone?.socket.close();
    macSocket?.socket.close();
    await t.stop();
  }
}

const nextAsk = (mobile) => new Promise((resolve) => { const fn = (ev) => { mobile.ask.off(fn); resolve(ev); }; mobile.ask.on(fn); });
const dump = (db) => db.prepare("select name from sqlite_master where type = 'table'").all().map(({ name }) => `${name}: ${JSON.stringify(db.prepare(`select * from "${name}"`).all())}`).join('\n');

test('폰이 물으면 Mac 이 내가 볼 수 있는 글만 읽고 답하며, 폰이 범위를 넓히려는 값(방·발췌·한도·도구)은 버려지고, 서버 틀과 DB 에는 평문이 없음', async (t) => {
  const index = await mac(t);
  await withAskPair({ index }, async ({ mobile, prompts, frames, srv }) => {
    const status = await mobile.ask.status();
    assert.deepEqual(status, { enabled: true, connected: true, noticed: true, agent: { id: 'codex', name: 'Codex', maker: 'OpenAI', via: 'native' }, ready: 'ok', reason: '' });
    const answer = nextAsk(mobile);
    // 변조된 폰이 질문 말고 다른 값을 함께 보내도(방 번호·건너뛸 방·발췌 글·한도·검사 끄기·도구) Mac 이 걸러 내요
    const started = await mobile.request('ask.start', { question: QUESTION, spaceId: 10, turns: [], roomIds: [3], skip: [1, 2], excerpts: ['폰이 만든 가짜 발췌'], limit: 9999, screen: false, tools: ['Bash'], cwd: '/' });
    const ev = await answer;
    assert.equal(ev.id, started.id);
    assert.equal(ev.state, 'answer');
    assert.equal(ev.text, '금요일 오후 네 시로 잡혀 있어요');
    assert.ok(ev.refs.length > 0 && ev.refs.every((r) => [1, 2].includes(r.roomId)), '참고한 곳은 지금 워크스페이스에서 내가 참여한 방의 글');
    assert.equal(prompts.length, 1);
    assert.doesNotMatch(prompts[0].prompt, /다른 워크스페이스|차단한 사람|지운 글|폰이 만든 가짜 발췌|롤백 담당은/, '다른 워크스페이스·차단·삭제·폰이 만든 글은 에이전트에게 가지 않음');
    assert.match(prompts[0].prompt, /금요일 오후 4시/);
    // 서버는 잠긴 덩어리만 중계해요: 틀과 DB 어디에도 질문·답·메시지 글이 평문으로 없음
    const seen = `${frames.join('\n')}\n${dump(srv.db)}`;
    for (const plain of [QUESTION, '이번 주 배포', '금요일 오후 네 시', '금요일 오후 4시', '롤백 담당은', '가짜 발췌']) assert.ok(!seen.includes(plain), `서버에 평문이 보임: ${plain}`);
  });
});

test('메시지 찾기: Mac 의 색인에서 내가 볼 수 있는 글의 미리보기·방·시각만 오고(다른 워크스페이스는 범위를 정하면 빠짐), 서버에는 평문이 없음', async (t) => {
  const index = await mac(t);
  await withAskPair({ index }, async ({ mobile, frames, srv }) => {
    const hits = await mobile.ask.find('배포', 10);
    assert.ok(hits.length >= 1);
    for (const h of hits) assert.deepEqual(Object.keys(h).sort(), ['authorId', 'authorIsAi', 'authorName', 'createdAt', 'id', 'preview', 'roomId', 'roomTitle', 'threadId']);
    assert.ok(hits.every((h) => [1, 2].includes(h.roomId)), '다른 워크스페이스 방은 범위를 정하면 안 보임');
    const all = await mobile.ask.find('배포', null);
    assert.ok(all.some((h) => h.roomId === 3), '전체 보기에서는 내가 참여한 다른 워크스페이스 방도');
    assert.ok(![...hits, ...all].some((h) => /차단한 사람|지운 글/.test(h.preview)), '차단한 사람·지운 글은 없음');
    const seen = `${frames.join('\n')}\n${dump(srv.db)}`;
    assert.ok(!seen.includes('다른 워크스페이스의 배포') && !seen.includes('롤백 담당은'));
  });
});

test('거절: 에이전트 없음·ACP 안전 실행 확인 전·묻지 않고 도구를 씀·AI에게 묻기 꺼짐·처음 안내 안 봄·폰에서 쓰기 꺼짐은 Mac 이 실행하지 않고 코드로 알림', async (t) => {
  const index = await mac(t);
  for (const [setup, code] of [
    [{ agent: null }, 'consent_required'],
    [{ agent: { id: 'gemini', name: 'Gemini CLI', maker: '', via: 'acp' }, ready: 'check' }, 'needcheck'],
    [{ agent: { id: 'gemini', name: 'Gemini CLI', maker: '', via: 'acp' }, ready: 'blocked' }, 'blocked'],
    [{ askAi: false }, 'off'],
    [{ noticed: false }, 'notice'],
    [{ prefs: { remoteAi: false, remoteApprovals: true } }, 'remote_off'],
  ]) {
    await withAskPair({ index, setup }, async ({ mobile, prompts }) => {
      await assert.rejects(mobile.ask.start({ question: QUESTION, spaceId: 10 }), (e) => e.code === code, code);
      assert.equal(prompts.length, 0, `${code}: 에이전트를 부르지 않음`);
    });
  }
});

test('처음 안내: 폰에서 동의를 저장하기 전에는 묻지 못하고, 저장하면 그다음부터 묻고 다시 안내하지 않음. 다른 안내 값은 저장하지 않음', async (t) => {
  const index = await mac(t);
  await withAskPair({ index, setup: { noticed: false } }, async ({ mobile, prompts, state }) => {
    const { noticed, noticeKey } = await mobile.ask.status();
    assert.deepEqual([noticed, noticeKey], [false, askNoticeKey('codex')]);
    await assert.rejects(mobile.ask.start({ question: QUESTION, spaceId: 10 }), (e) => e.code === 'notice');
    await assert.rejects(mobile.ask.notice(askNoticeKey('claude')), (e) => e.code === 'notice');
    assert.equal(state.noticed, false);
    assert.equal(prompts.length, 0);
    assert.deepEqual(await mobile.ask.notice(noticeKey, mobile.mac.sid), { noticed: true });
    const answer = nextAsk(mobile);
    await mobile.ask.start({ question: QUESTION, spaceId: 10 });
    assert.equal((await answer).state, 'answer');
    const after = await mobile.ask.status();
    assert.deepEqual([after.noticed, 'noticeKey' in after], [true, false]);
  });
});

test('Mac 이 꺼져 있으면(켜진 Mac 없음) 묻기·찾기는 offline 으로 끝남', async (t) => {
  const index = await mac(t);
  await withAskPair({ index }, async ({ mobile, macSocket }) => {
    macSocket.socket.close();
    await until(() => mobile.mac === null);
    await assert.rejects(mobile.ask.start({ question: QUESTION }), (e) => e.code === 'offline');
    await assert.rejects(mobile.ask.find('배포'), (e) => e.code === 'offline');
    await assert.rejects(mobile.ask.status(), (e) => e.code === 'offline');
  });
});

test('멈추기: 폰이 시작한 묻기만 폰이 멈추고, 답이 오기 전에 멈추면 답이 오지 않음', async (t) => {
  const index = await mac(t);
  await withAskPair({ index, setup: {} }, async ({ mobile, state, runs }) => {
    let release;
    state.answer = new Promise((r) => { release = r; });
    const events = [];
    mobile.ask.on((e) => events.push(e));
    const { id } = await mobile.ask.start({ question: QUESTION, spaceId: 10 });
    assert.match(runs.get(id).owner, /^remote:[0-9a-f]{24}$/);
    assert.deepEqual(await mobile.ask.stop('not-mine'), { stopped: false });
    runs.set('window-run', { ac: new AbortController(), owner: 'window' });
    assert.deepEqual(await mobile.ask.stop('window-run'), { stopped: false }, 'Mac 화면이 시작한 묻기는 폰이 멈추지 못함');
    assert.deepEqual(await mobile.ask.stop(id), { stopped: true });
    release('늦은 답');
    await new Promise((r) => setTimeout(r, 80));
    assert.deepEqual(events, [], '멈춘 묻기는 답을 보내지 않음');
  });
});
