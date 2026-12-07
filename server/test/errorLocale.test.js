// 서버가 요청의 언어(Accept-Language)로 API 오류 문구를 만드는지 봅니다.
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
    headers: { 'Content-Type': 'application/json', ...PROTO_HEADER, ...(lang === undefined ? {} : { 'Accept-Language': lang }), ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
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

test('requestLocale: q 값을 따라 등록된 언어 팩을 고르고, 맞는 것이 없으면 ko', () => {
  const at = (v) => requestLocale({ headers: v === undefined ? {} : { 'accept-language': v } });
  assert.equal(at(undefined), 'ko', '헤더 없음(예전 앱)');
  assert.equal(at(''), 'ko');
  assert.equal(at('   '), 'ko');
  assert.equal(at('en-US,en;q=0.9'), 'en');
  assert.equal(at('en'), 'en');
  assert.equal(at('ko-KR'), 'ko');
  assert.equal(at('ko'), 'ko');
  assert.equal(at('fr'), 'ko', '없는 언어');
  assert.equal(at('fr, en;q=0.5'), 'en');
  assert.equal(at('fr-FR,fr;q=0.9,de;q=0.8'), 'ko');
  assert.equal(at('en;q=0.4, ko;q=0.8'), 'ko', 'q 값이 큰 쪽');
  assert.equal(at('en;q=0.8, ko;q=0.8'), 'en', 'q 가 같으면 적힌 순서');
  assert.equal(at('en;q=0, ko'), 'ko', 'q=0 은 받지 않겠다는 뜻');
  assert.equal(at('*'), 'ko');
  assert.equal(at('en_US'), 'en', '밑줄도 읽음');
  assert.equal(at(';;;,,,'), 'ko', '깨진 값');
  assert.equal(at('x'.repeat(5000)), 'ko', '아주 긴 값');
  assert.deepEqual(acceptedLanguages('fr;q=0.2, en-GB, ko;q=0.7'), ['en-GB', 'ko', 'fr']);
  assert.equal(requestLocale(undefined), 'ko');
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

test('Accept-Language: en-US,en;q=0.9 → 영어 문구(code·detail 은 그대로)', async () => {
  const bad = await messageWith('en-US,en;q=0.9', 'POST', '/api/login', { email: 'loc@example.com', password: 'wrong-password-1' });
  assert.deepEqual([bad.code, bad.message], ['bad_login', 'The email or password is wrong.']);
  const room = await messageWith('en-US,en;q=0.9', 'GET', '/api/rooms/999999', null, token);
  assert.deepEqual([room.code, room.message], ['no_room', "Couldn't find that channel or direct message."]);
  lang = 'en-US,en;q=0.9';
  const game = (await sendGame()).error;
  lang = undefined;
  assert.deepEqual([game.code, game.message], ['bad_game', "That game can't be started yet."]);
  const limit = await messageWith('en-US,en;q=0.9', 'GET', `/api/rooms/${roomId}?limit=0`, null, token);
  assert.deepEqual([limit.code, limit.message], ['bad_limit', 'limit must be a whole number from 1 to 120.']);
  const path = await messageWith('en-US,en;q=0.9', 'GET', '/api/nope', null, token);
  assert.equal(path.message, "That path doesn't exist.");
});

test('없는 언어는 한국어, 섞여 있으면 q 값 순서로 맞는 언어, ko-KR 은 한국어', async () => {
  const ask = (header) => messageWith(header, 'GET', '/api/rooms/999999', null, token).then((e) => e.message);
  const KO = '채널이나 다이렉트 메시지를 찾을 수 없어요.';
  const EN = "Couldn't find that channel or direct message.";
  assert.equal(await ask('fr'), KO);
  assert.equal(await ask('fr, en;q=0.5'), EN);
  assert.equal(await ask('ko-KR'), KO);
  assert.equal(await ask('en;q=0.3, ko-KR;q=0.9'), KO);
  assert.equal(await ask(''), KO);
});

test('앱 버전 확인(426)·서버 오류의 안내 문구도 요청의 언어를 따름', async () => {
  const old = async (header) => {
    const res = await fetch(`${base}/api/me`, { headers: header === undefined ? {} : { 'Accept-Language': header } }); // X-Room-Proto 없음
    return { status: res.status, error: (await res.json()).error };
  };
  const ko426 = await old(undefined);
  assert.equal(ko426.status, 426);
  assert.equal(ko426.error.message, '앱을 업데이트해야 사용할 수 있어요. 왼쪽 아래 "업데이트"를 눌러 주세요.');
  const en426 = await old('en');
  assert.equal(en426.error.code, 'update_required');
  assert.equal(en426.error.message, 'You need to update the app to use it. Click "Update" at the bottom left.');
});

test('사전: 서버 코드가 쓰는 errors.* 키는 두 언어에 모두 있고, 두 언어의 키가 같고, 쓰지 않는 키가 없음', () => {
  const dir = new URL('../src/', import.meta.url).pathname;
  const files = ['server.js', 'games.js', 'svcBots.js', 'svcConnect.js', 'svcTriggers.js', ...readdirSync(join(dir, 'connectors')).filter((f) => f.endsWith('.js')).map((f) => `connectors/${f}`)];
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
