// 한국어 검사 엄격 모드(8.1)에서 열쇠로 옮긴 남은 글: 한국어는 옛 글과 한 글자도 다르지 않고(message 그대로),
// 영어로 그리면 한글이 없어야 해요. 오류는 key·params 를 싣고 message 는 한국어 그대로예요(화면이 key 로 그림).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createI18n } from '../core/i18n/index.mjs';
import { checkApi } from '../core/apiPath.mjs';
import { Connection } from '../core/connection.mjs';
import { saveSealed, sealAtRest } from '../core/sealed.mjs';
import { chatAskBody } from '../core/serviceBotInbox.mjs';
import { BotMemoryStore } from '../core/botMemoryStore.mjs';
import { generateKeyPair } from '../core/e2ee.mjs';

const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;
const en = createI18n('en');
const caught = async (fn) => { try { await fn(); } catch (e) { return e; } throw new Error('did not throw'); };
// 오류 하나: 한국어 message 가 옛 글과 같고, key 로 그린 영어에 한글이 없어요.
function keyed(e, ko) {
  assert.equal(e.message, ko);
  assert.ok(e.key, `key for ${ko}`);
  const text = en.t(e.key, e.params);
  assert.ok(text && text !== e.key, `en text for ${e.key}`);
  assert.doesNotMatch(text, HANGUL, `${e.key}: ${text}`);
  return text;
}

test('apiPath: 막은 요청 방식·주소는 core.api.* 열쇠를 실어요', async () => {
  keyed(await caught(() => checkApi('TRACE', '/api/x')), '사용할 수 없는 요청 방식이에요.');
  keyed(await caught(() => checkApi('GET', '/nope')), '요청 주소가 맞지 않아요.');
  keyed(await caught(() => checkApi('POST', '/api/x?y=1')), '요청 주소가 맞지 않아요.');
});

test('connection: 앱이 쓰는 연결 오류는 core.conn.* 열쇠를 싣고, 서버가 준 글은 그대로 써요', async () => {
  const json = (status, body) => async () => ({ ok: status < 400, status, json: async () => body, headers: new Map() });
  const conn = (fetch) => { const c = new Connection({ fetch }); c.configure({ serverUrl: 'https://room.example', token: 't' }); return c; };
  const down = conn(async () => { throw new TypeError('fetch failed'); });
  const unreachable = await caught(() => down.api('POST', '/api/x', {}));
  assert.equal(unreachable.code, 'offline');
  assert.equal(keyed(unreachable, '서버에 연결할 수 없어요. 서버 주소와 네트워크를 확인해 주세요.'), "Can't connect to the server. Check the server address and your network.");
  down.everConnected = true;
  keyed(await caught(() => down.api('POST', '/api/x', {})), '서버와 연결이 끊겨 있어요. 다시 연결되면 다시 시도해 주세요.');
  keyed(await caught(() => down.upload('/api/files', new Uint8Array(1))), '파일을 올리지 못했어요. 연결을 확인하고 다시 시도해 주세요.');
  keyed(await caught(() => down.download('/api/files/1')), '파일을 받지 못했어요. 연결을 확인하고 다시 시도해 주세요.');
  keyed(await caught(() => down.probe('https://other.example')), '이 주소에 연결할 수 없어요. 주소와 네트워크를 확인해 주세요.');
  keyed(await caught(() => down.api('GET', 'https://evil.example/api/x')), '요청 주소가 맞지 않아요.');
  keyed(await caught(() => conn(json(502, null)).api('GET', '/api/x')), '서버가 잠시 응답하지 않아요. 조금 뒤에 다시 시도해 주세요.');
  keyed(await caught(() => conn(json(404, 'nope')).api('GET', '/api/x')), '이 주소에서 서버를 찾지 못했어요. 서버 주소를 확인해 주세요.');
  keyed(await caught(() => conn(json(429, { error: { code: 'too_fast' } })).api('GET', '/api/x')), '요청이 너무 잦아요. 잠시 뒤에 다시 시도해 주세요.');
  keyed(await caught(() => conn(json(413, { error: { code: 'file_too_large', message: 'file_too_large' } })).upload('/api/files', new Uint8Array(1))), '파일이 너무 커요. 하나에 20MB까지 올릴 수 있어요.');
  keyed(await caught(() => conn(json(500, { error: { code: 'oops' } })).upload('/api/files', new Uint8Array(1))), '파일을 올리지 못했어요.');
  keyed(await caught(() => conn(json(500, { error: {} })).download('/api/files/1')), '파일을 받지 못했어요.');
  // 서버가 요청 언어로 쓴 안내는 열쇠 없이 그대로
  const told = await caught(() => conn(json(400, { error: { code: 'bad_name', message: 'Name is too long.' } })).api('POST', '/api/x', {}));
  assert.equal(told.message, 'Name is too long.');
  assert.equal(told.key, undefined);
});

test('sealed·서비스 봇 대화·방 기억: 화면까지 닿는 안내는 열쇠를 실어요', async () => {
  const pair = generateKeyPair();
  const me = { userId: 7, publicKey: pair.publicKey, privateKey: pair.privateKey };
  const tooBig = await caught(() => sealAtRest('x'.repeat(300 * 1024), me, { key: 'botmem:1', rev: 1 }));
  assert.equal(tooBig.code, 'too_large');
  keyed(tooBig, '저장할 값이 너무 커요.');
  const old = await caught(() => saveSealed({ api: async () => { throw Object.assign(new Error('stale'), { code: 'stale', detail: { rev: 1 } }); }, me, key: 'botmem:1', value: {}, baseRev: 3 }));
  assert.equal(old.code, 'rollback');
  keyed(old, '서버의 값이 이 기기가 본 것보다 오래됐어요.');
  keyed(await caught(() => saveSealed({ api: async () => ({}), me, key: 'botmem:1', value: {}, tries: 0 })), '저장하지 못했어요. 다시 시도해 주세요.');
  keyed(await caught(() => chatAskBody(me, 3, { text: '  ' })), '보낼 글을 적어 주세요.');
  const long = await caught(() => chatAskBody(me, 3, { text: 'x'.repeat(4001) }));
  assert.equal(long.code, 'bad_request');
  assert.equal(keyed(long, '한 번에 4,000자까지 보낼 수 있어요.'), 'You can send up to 4,000 characters at a time.');
  const store = new BotMemoryStore({ api: async () => ({}), me: () => me });
  keyed(await caught(() => store.load(0)), '채널·다이렉트 메시지 번호가 맞지 않아요.');
});

test('aiError: AI 실행부 오류 안내는 이 Mac 의 언어로 쓰고, 한도가 풀리는 때는 글이 아니라 시각으로 읽어요', async () => {
  const { friendlyAiError } = await import('../electron/aiError.mjs');
  const { getLocale, setLocale } = await import('../core/i18n/index.mjs');
  const cases = [
    [new Error('model_not_found'), 'Claude에서 이 모델을 사용할 수 없어요. 모델 메뉴에서 다시 선택해 주세요.'],
    [Object.assign(new Error('spawn claude ENOENT'), { code: 'missing' }), 'Claude를 실행하지 못했어요. 설치를 확인해 주세요.'],
    [new Error('usage limit reached · resets 3:05pm'), 'Claude 사용 한도에 걸렸어요. 오후 3:05 이후에 다시 할 수 있어요.'],
    [new Error('rate limit, try again at 14:05'), 'Claude 사용 한도에 걸렸어요. 14:05 이후에 다시 할 수 있어요.'],
    [new Error('429 Too Many Requests'), 'Claude 사용 한도에 걸렸어요. 한도가 풀린 뒤 다시 시도해 주세요.'],
    [new Error('401 Unauthorized'), 'Claude 로그인이 필요해요. Claude 앱이나 터미널에서 로그인한 뒤 다시 시도해 주세요.'],
    [new Error('ECONNRESET'), 'Claude에 연결하지 못했어요. 인터넷 연결을 확인하고 잠시 뒤에 다시 시도해 주세요.'],
    [new Error(''), 'Claude 작업을 끝내지 못했어요.'],
    [new Error('weird thing'), 'Claude가 알려 준 오류를 그대로 옮겨요: weird thing'],
  ];
  const before = getLocale();
  try {
    setLocale('ko');
    for (const [e, ko] of cases) assert.equal(friendlyAiError(e, 'claude'), ko);
    setLocale('en');
    for (const [e] of cases) assert.doesNotMatch(friendlyAiError(e, 'claude'), HANGUL);
    assert.equal(friendlyAiError(new Error('usage limit reached · resets 3:05pm'), 'claude'), 'Claude hit its usage limit. You can try again after 3:05 PM.');
    const limited = new Error('usage limit reached · resets 3:05pm');
    friendlyAiError(limited, 'claude');
    assert.equal(limited.code, 'ai_limit');
    const at = new Date(limited.resetAt);
    assert.deepEqual([at.getHours(), at.getMinutes()], [15, 5]);
    assert.ok(limited.resetAt > Date.now() - 1000);
  } finally { setLocale(before); }
});
