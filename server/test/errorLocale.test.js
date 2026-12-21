// 서버가 요청의 언어(Content-Language)로 API 오류 문구를 만드는지 봅니다.
// 헤더가 없거나 맞는 언어가 없으면 한국어(예전 앱은 헤더를 보내지 않음). 사전 키가 두 언어에 다 있는지도 봅니다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoomServer } from '../src/server.js';
import { acceptedLanguages, requestLocale } from '../src/requestLocale.mjs';
import ko from '../src/i18n/ko/errors.mjs';
import en from '../src/i18n/en/errors.mjs';
import { appClient, PROTO_HEADER } from './support/client.js';

let srv, base, lang, token, roomId;
const raw = async (method, path, body, tok) => {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...PROTO_HEADER, ...(lang === undefined ? {} : { 'Content-Language': lang }), ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
    body: body == null ? undefined : JSON.stringify(body),
  });
  return { status: res.status, ...(await res.json()) };
};
const call = appClient(raw);
// 앱(잠그기 계층)이 먼저 거르지 않게, 앱을 거치지 않은 요청으로 서버가 없는 게임 종류를 거절하게 합니다.
const sendGame = () => raw('POST', `/api/rooms/${roomId}/messages`, { kind: 'chat', body: `v1.${'A'.repeat(16)}.${'A'.repeat(32)}`, keyVersion: 1, meta: { game: { type: 'nope' } } }, token);
// 언어 머리말을 바꿔 가며 같은 요청을 보내고 오류 문구를 돌려줍니다.
const messageWith = async (header, ...args) => {
  lang = header;
  try { return (await call(...args)).error; } finally { lang = undefined; }
};

before(async () => {
  srv = createRoomServer({ rateLimit: false, dbPath: join(mkdtempSync(join(tmpdir(), 'ohabout-errloc-')), 'room.db') });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  await call('POST', '/api/signup', { email: 'loc@example.com', name: '언어', password: 'password-test-1' });
  token = (await call('POST', '/api/login', { email: 'loc@example.com', password: 'password-test-1' })).token;
  roomId = (await call('POST', '/api/rooms', { title: '언어 시험' }, token)).room.id;
});
after(async () => { await srv.close(); srv.db.close(); });

test('requestLocale: Content-Language 하나만 보고, 없거나 맞는 것이 없으면 ko(Accept-Language 는 보지 않음)', () => {
  const at = (h) => requestLocale({ headers: h || {} });
  assert.equal(at(), 'ko', '헤더 없음(예전 앱)');
  assert.equal(at({ 'accept-language': 'en-US' }), 'ko', '예전 폰 웹뷰가 스스로 붙인 Accept-Language');
  assert.equal(at({ 'content-language': 'en' }), 'en');
  assert.equal(at({ 'content-language': 'fr' }), 'ko');
  assert.equal(at({ 'content-language': 'en', 'accept-language': 'ko' }), 'en');
  assert.equal(at({ 'content-language': '' }), 'ko');
  assert.equal(at({ 'content-language': 'en, ko' }), 'en', '쉼표로 이은 목록은 첫 태그');
  assert.equal(at({ 'content-language': 'e n<>' }), 'ko', '맞지 않는 글자');
  assert.equal(at({ 'content-language': 'x'.repeat(5000) }), 'ko');
  assert.equal(at({ 'content-language': 'ko' }), 'ko');
  assert.equal(requestLocale(undefined), 'ko');
});

test('acceptedLanguages(사이트용): q 값 순서, q=0·깨진 q 는 뺌, q 는 1 로 제한', () => {
  assert.deepEqual(acceptedLanguages('fr;q=0.2, en-GB, ko;q=0.7'), ['en-GB', 'ko', 'fr']);
  assert.deepEqual(acceptedLanguages('en;q=0, ko'), ['ko']);
  assert.deepEqual(acceptedLanguages('en;q=abc, ko;q=0.1'), ['ko'], '깨진 q 는 버림');
  assert.deepEqual(acceptedLanguages('fr;q=0.5, en;q=9'), ['en', 'fr'], 'q 는 1 로 제한(9 → 1)');
  assert.deepEqual(acceptedLanguages('*, ko'), ['ko']);
  assert.deepEqual(acceptedLanguages(undefined), []);
});

test('예전 폰 웹뷰: Content-Language 없이 Accept-Language: en-US 만 보내도 한국어 문구', async () => {
  const res = await fetch(`${base}/api/rooms/999999`, { headers: { ...PROTO_HEADER, 'Accept-Language': 'en-US,en;q=0.9', Authorization: `Bearer ${token}` } });
  assert.equal((await res.json()).error.message, '채널이나 다이렉트 메시지를 찾을 수 없어요.');
});

test('헤더가 없으면 예전과 같은 한국어 문구: 로그인 실패·없는 채널·게임·끼워 넣은 문구·없는 경로', async () => {
  const bad = (await call('POST', '/api/login', { email: 'loc@example.com', password: 'wrong-password-1' })).error;
  assert.equal(bad.code, 'bad_login');
  assert.equal(bad.message, '이메일 또는 비밀번호가 맞지 않아요.');
  const room = (await call('GET', '/api/rooms/999999', null, token)).error;
  assert.deepEqual([room.code, room.message], ['no_room', '채널이나 다이렉트 메시지를 찾을 수 없어요.']);
  const game = (await sendGame()).error;
  assert.deepEqual([game.code, game.message], ['bad_game', '아직 열 수 없는 게임이에요.']);
  const limit = (await call('GET', `/api/rooms/${roomId}?limit=0`, null, token)).error;
  assert.deepEqual([limit.code, limit.message], ['bad_limit', 'limit 은 1~120 사이의 정수여야 해요.']);
  const path = (await call('GET', '/api/nope', null, token)).error;
  assert.deepEqual([path.code, path.message], ['not_found', '없는 경로예요.']);
});

test('Content-Language: en → 영어 문구(code·detail 은 그대로)', async () => {
  const bad = await messageWith('en', 'POST', '/api/login', { email: 'loc@example.com', password: 'wrong-password-1' });
  assert.deepEqual([bad.code, bad.message], ['bad_login', 'The email or password is wrong.']);
  const room = await messageWith('en', 'GET', '/api/rooms/999999', null, token);
  assert.deepEqual([room.code, room.message], ['no_room', "Couldn't find that channel or direct message."]);
  lang = 'en';
  const game = (await sendGame()).error;
  lang = undefined;
  assert.deepEqual([game.code, game.message], ['bad_game', "That game can't be started yet."]);
  const limit = await messageWith('en', 'GET', `/api/rooms/${roomId}?limit=0`, null, token);
  assert.deepEqual([limit.code, limit.message], ['bad_limit', "Couldn't load this list. The limit must be a whole number from 1 to 120."]);
  const path = await messageWith('en', 'GET', '/api/nope', null, token);
  assert.equal(path.message, 'Something went wrong with this request. Update the app and try again.');
});

test('없는 언어는 한국어, ko-KR 은 한국어', async () => {
  const ask = (header) => messageWith(header, 'GET', '/api/rooms/999999', null, token).then((e) => e.message);
  const KO = '채널이나 다이렉트 메시지를 찾을 수 없어요.';
  const EN = "Couldn't find that channel or direct message.";
  assert.equal(await ask('fr'), KO);
  assert.equal(await ask('en-GB'), EN);
  assert.equal(await ask('ko-KR'), KO);
  assert.equal(await ask(''), KO);
});

test('앱 버전 확인(426)·서버 오류의 안내 문구도 요청의 언어를 따름', async () => {
  const old = async (header) => {
    const res = await fetch(`${base}/api/me`, { headers: header === undefined ? {} : { 'Content-Language': header } }); // X-Room-Proto 없음
    return { status: res.status, error: (await res.json()).error };
  };
  const ko426 = await old(undefined);
  assert.equal(ko426.status, 426);
  assert.equal(ko426.error.message, '앱을 업데이트해야 사용할 수 있어요. 왼쪽 아래 "업데이트"를 눌러 주세요.');
  const en426 = await old('en');
  assert.equal(en426.error.code, 'update_required');
  assert.equal(en426.error.message, 'You need to update the app to use it. Click "Update" at the bottom left.');
});

const enFetch = (path, init = {}) => fetch(base + path, { ...init, headers: { 'Content-Type': 'application/json', ...PROTO_HEADER, 'Content-Language': 'en', ...(init.headers || {}) } });

test('영어: 파일 길(fileFail)·브라우저 출처 거절(refuse)·서버 오류(500)·게임 이름 문구도 영어, detail 은 그대로', async () => {
  const noFile = await (await enFetch(`/api/rooms/${roomId}/files/deadbeef`, { headers: { Authorization: `Bearer ${token}` } })).json();
  assert.equal(noFile.error.code, 'no_file');
  assert.ok(noFile.error.message && !/[가-힣]/.test(noFile.error.message), noFile.error.message);
  const cross = await enFetch('/api/login', { method: 'POST', headers: { Origin: 'https://evil.example' }, body: '{}' });
  assert.equal(cross.status, 403);
  assert.deepEqual((await cross.json()).error, { code: 'cross_site', message: en.cross_site });
  const crossKo = await fetch(`${base}/api/login`, { method: 'POST', headers: { ...PROTO_HEADER, Origin: 'https://evil.example' }, body: '{}' });
  assert.equal((await crossKo.json()).error.message, ko.cross_site, '헤더 없으면 한국어');
  const strict = createRoomServer({ rateLimit: false, allowedHosts: ['room.corp.example'], dbPath: join(mkdtempSync(join(tmpdir(), 'ohabout-errloc-')), 'room.db') });
  await new Promise((r) => strict.server.listen(0, '127.0.0.1', r));
  try {
    const bad = await fetch(`http://127.0.0.1:${strict.server.address().port}/api/me`, { headers: { 'Content-Language': 'en' } });
    assert.equal(bad.status, 421);
    assert.deepEqual((await bad.json()).error, { code: 'bad_host', message: en.bad_host_2 });
  } finally { await strict.close(); strict.db.close(); }
  // detail 은 번역하지 않고 그대로: 가입 인증번호 틀림의 남은 횟수
  const sc = createRoomServer({ rateLimit: false, backupDir: '', signupCode: true, mailer: { send: async () => {} }, dbPath: join(mkdtempSync(join(tmpdir(), 'ohabout-errloc-')), 'room.db') });
  await new Promise((r) => sc.server.listen(0, '127.0.0.1', r));
  try {
    const scBase = `http://127.0.0.1:${sc.server.address().port}`;
    const send = async (l) => appClient(async (method, path, body) => {
      const res = await fetch(scBase + path, { method, headers: { 'Content-Type': 'application/json', ...PROTO_HEADER, ...(l ? { 'Content-Language': l } : {}) }, body: body == null ? undefined : JSON.stringify(body) });
      return { status: res.status, ...(await res.json()) };
    })('POST', '/api/signup', { email: 'a@example.com', name: '가', password: 'password-test-1', code: '123456' });
    const [koErr, enErr] = [(await send()).error, (await send('en')).error];
    assert.equal(enErr.code, 'bad_code');
    assert.ok(enErr.detail && 'left' in enErr.detail, JSON.stringify(enErr));
    assert.deepEqual(enErr.detail, koErr.detail);
    assert.notEqual(enErr.message, koErr.message);
    assert.ok(!/[가-힣]/.test(enErr.message), enErr.message);
  } finally { await sc.close(); sc.db.close(); }
  // 서버 안에서 난 오류: 안내 문구만(내부 내용 없음)
  srv.db.exec("CREATE TRIGGER boom BEFORE UPDATE ON room_prefs BEGIN SELECT RAISE(ABORT, 'secret-internal-detail'); END; CREATE TRIGGER boom2 BEFORE INSERT ON room_prefs BEGIN SELECT RAISE(ABORT, 'secret-internal-detail'); END;");
  const quiet = console.error;
  console.error = () => {};
  try {
    const res = await enFetch(`/api/rooms/${roomId}/prefs`, { method: 'PATCH', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ muted: true }) });
    assert.equal(res.status, 500);
    assert.deepEqual((await res.json()).error, { code: 'server_error', message: en.server_error });
  } finally { console.error = quiet; srv.db.exec('DROP TRIGGER boom; DROP TRIGGER boom2;'); }
});

test('영어 게임 문구에 한국어 게임 이름이 섞이지 않음(주사위·돌림판)', async () => {
  const send = (type, extra) => raw('POST', `/api/rooms/${roomId}/messages`, { kind: 'chat', body: `v1.${'A'.repeat(16)}.${'A'.repeat(32)}`, keyVersion: 1, meta: { game: { type, ...extra } } }, token);
  const withLang = async (l, fn) => { lang = l; try { return await fn(); } finally { lang = undefined; } };
  const msgs = [];
  for (const [type, extra] of [['dice', { players: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] }], ['dice', { referee: { ai: true } }], ['quiz', { players: [1, 2] }]]) {
    const r = await withLang('en', () => send(type, extra));
    if (r.error?.code === 'bad_game') msgs.push(r.error.message);
  }
  assert.ok(msgs.some((m) => /^Dice can be played by 1 to 10 players\./.test(m)), msgs.join(' | '));
  assert.ok(msgs.some((m) => /^Dice has no referee\./.test(m)), msgs.join(' | '));
  for (const m of msgs) assert.ok(!/[가-힣]/.test(m), m);
});

test('사전: 서버 코드가 쓰는 errors.* 키는 두 언어에 모두 있고, 두 언어의 키가 같고, 쓰지 않는 키가 없음', () => {
  const dir = new URL('../src/', import.meta.url).pathname;
  const files = ['server.js', 'games.js', 'roomBot.js', 'svcBots.js', 'svcConnect.js', 'svcTriggers.js', 'serviceBotSchedule.mjs', 'userSettings.mjs', 'paging.mjs', ...['events', 'github', 'gitlab', 'jira', 'slack', 'google'].map((f) => `hookPresets/${f}.mjs`), 'stages.js', 'github.js', 'gitlab.js', ...readdirSync(join(dir, 'connectors')).filter((f) => f.endsWith('.js')).map((f) => `connectors/${f}`)];
  const used = new Set();
  for (const f of files) for (const m of readFileSync(join(dir, f), 'utf8').matchAll(/'errors\.(\w+)'/g)) used.add(m[1]);
  assert.ok(used.size > 500, `서버 코드에서 찾은 키 ${used.size}개`);
  assert.deepEqual(Object.keys(en).sort(), Object.keys(ko).sort());
  for (const key of used) {
    assert.ok(key in ko, `ko 에 errors.${key} 가 없어요`);
    assert.ok(key in en, `en 에 errors.${key} 가 없어요`);
  }
  assert.deepEqual(Object.keys(ko).filter((k) => !used.has(k)), [], '서버 코드가 쓰지 않는 키');
});

test('설정 값이 맞지 않으면(core cleanSetting) 요청의 언어로 안내하고, 한국어는 예전 글 그대로', async () => {
  const bad = (header) => messageWith(header, 'PUT', '/api/me/settings/theme', { value: 3 }, token);
  const ko = await bad('ko');
  assert.equal(ko.code, 'bad_setting');
  assert.equal(ko.message, '설정 값이 맞지 않아요.');
  assert.equal((await bad(undefined)).message, '설정 값이 맞지 않아요.');
  assert.equal((await bad('en')).message, "The setting value isn't valid.");
});
