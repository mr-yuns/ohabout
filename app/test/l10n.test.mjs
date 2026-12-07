// 메시지 번역 칸(core/l10n.mjs): 모양 검사, 보는 사람 언어로 그리기, 잠긴 본문에만 싣기, 고치면 떼기, 게임 줄 미리보기.
// 화면(Mac Message·목록 미리보기)은 i18nL10nUi.test.mjs, 폰은 mobile/test/i18n-l10n.test.mjs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import * as e2ee from '../electron/e2ee.mjs';
import { KeyVault } from '../electron/keys.mjs';
import { Content } from '../electron/content.mjs';
import { createI18n, getLocale, has, koT, setLocale, t } from '../core/i18n/index.mjs';
import { cleanL10n, messageText, renderL10n, withL10n, L10N_PARAMS_MAX } from '../core/l10n.mjs';
import { messagePreview } from '../core/notificationPreview.mjs';
import { gameLine } from '../core/games/index.mjs';

const HANGUL = /[가-힣]/;
const original = getLocale();
after(() => setLocale(original));
const KEY = 'flow.assignedLine'; // ko '{from} 님이 ‘{title}’ 분담을 요청했어요.' / en '{from} sent a split request for “{title}”.'
const PARAMS = { from: 'Dana', title: 'Deploy' };
const KO_TEXT = 'Dana 님이 ‘Deploy’ 분담을 요청했어요.';
const EN_TEXT = 'Dana sent a split request for “Deploy”.';

function vaultWith(roomId) {
  const pair = e2ee.generateKeyPair();
  const sign = e2ee.generateSignKeyPair();
  const vault = new KeyVault({ api: async () => { throw new Error('서버 없음'); } });
  vault.open({ userId: 1, publicKey: pair.publicKey, privateKey: pair.privateKey, ...sign });
  vault.roomKeys.set(roomId, new Map([[1, e2ee.newKey()]]));
  vault.rooms.set(roomId, { version: 1, stale: false, spaceId: 1, visibility: 'private', joined: true });
  return vault;
}
// 다른 기기가 잠근 것처럼 내용 덩어리를 그대로 잠가요(cleanL10n 을 거치지 않은 값).
const sealRaw = (vault, value, kind = 'chat') => e2ee.encryptText(vault.roomKey(7, 1), JSON.stringify(value), { roomId: 7, kind: `msg.${kind}`, keyVersion: 1 });
let nextId = 100;
const row = (body, extra = {}) => ({ id: nextId++, roomId: 7, kind: 'chat', authorId: 1, authorName: 'Dana', keyVersion: 1, body, meta: {}, createdAt: '2026-12-08T01:00:00Z', ...extra });

test('i18n has: 찾는 순서(그 언어 → en → ko)에 글이 있는 키만 참이고, 물려받은 이름·묶음은 없는 키', () => {
  const en = createI18n('en');
  assert.equal(en.has(KEY), true);
  assert.equal(en.has('flow'), false); // 묶음(객체)은 글이 아님
  assert.equal(en.has('flow.nope'), false);
  for (const k of ['common.constructor', 'common.toString', 'flow.__proto__', 'constructor']) assert.equal(en.has(k), false, k);
  assert.equal(en.t('common.constructor'), 'common.constructor'); // 물려받은 함수를 부르지 않음
  assert.equal(en.t.has, en.has);
  assert.equal(typeof t.has, 'function');
  assert.equal(typeof koT.has, 'function');
  assert.equal(has(KEY), true);
  // 등록표 대신 준 사전: ja 에 없는 키는 fallback 사슬(en → ko)에서 찾아요.
  const ja = createI18n('ja', { ja: { a: { x: 'ja-x' } }, en: { a: { x: 'en-x', y: 'en-y' } }, ko: { a: { x: 'ko-x', y: 'ko-y', z: 'ko-z' } } });
  assert.deepEqual(['a.x', 'a.y', 'a.z', 'a.w'].map(ja.has), [true, true, true, false]);
});

test('withL10n: 글과 번역 칸을 함께 만들고, cleanL10n 은 맞는 모양만 남겨요', () => {
  assert.deepEqual(withL10n(KO_TEXT, KEY, PARAMS), { text: KO_TEXT, l10n: { key: KEY, params: PARAMS } });
  assert.deepEqual(withL10n('글', 'a.b'), { text: '글', l10n: { key: 'a.b', params: {} } });
  assert.deepEqual(cleanL10n({ key: KEY, params: PARAMS }), { key: KEY, params: PARAMS });
  assert.deepEqual(cleanL10n({ key: 'a.b' }), { key: 'a.b', params: {} });
  assert.deepEqual(cleanL10n({ key: 'a.b', params: { n: 3, ok: true, s: '', at: 1765155600000 } }), { key: 'a.b', params: { n: 3, ok: true, s: '', at: 1765155600000 } });
  const bad = [
    null, 'flow.assignedLine', [KEY], { params: {} },
    { key: 'Flow.x' }, { key: '1a' }, { key: 'a-b' }, { key: 'a b' }, { key: '' }, { key: 'a'.repeat(81) }, { key: 7 },
    { key: 'a.b', params: [] }, { key: 'a.b', params: 'x' }, { key: 'a.b', params: Object.create({ inherited: 1 }) },
    { key: 'a.b', params: { f: () => 'x' } }, { key: 'a.b', params: { n: Infinity } }, { key: 'a.b', params: { n: NaN } },
    { key: 'a.b', params: { o: { nested: 1 } } }, { key: 'a.b', params: { a: [1] } }, { key: 'a.b', params: { u: undefined } },
    { key: 'a.b', params: { 'bad-name': 1 } }, { key: 'a.b', params: JSON.parse('{"__proto__": "x"}') }, { key: 'a.b', params: { constructor: 'x' } },
    { key: 'a.b', params: { big: 'x'.repeat(L10N_PARAMS_MAX) } },
    Object.assign(Object.create({ key: 'a.b' })), new (class { constructor() { this.key = 'a.b'; } })(),
  ];
  for (const v of bad) assert.equal(cleanL10n(v), null, JSON.stringify(v));
  assert.ok(cleanL10n({ key: 'a'.repeat(80) }));
  // 4KB 는 바이트로 세요(한글 한 글자 3바이트)
  assert.equal(cleanL10n({ key: 'a.b', params: { s: '가'.repeat(1400) } }), null);
  assert.ok(cleanL10n({ key: 'a.b', params: { s: 'a'.repeat(4000) } }));
});

test('renderL10n: 아는 키는 보는 사람 언어, 모르는 키·잘못된 칸·없는 t 는 text', () => {
  const ko = createI18n('ko');
  const en = createI18n('en');
  const content = { text: KO_TEXT, l10n: { key: KEY, params: PARAMS } };
  assert.equal(renderL10n(content, en.t), EN_TEXT);
  assert.equal(renderL10n(content, ko.t), KO_TEXT); // ko 는 보낸 글과 같은 글
  assert.equal(renderL10n(content, koT), KO_TEXT);
  assert.equal(renderL10n({ text: KO_TEXT, l10n: { key: 'flow.fromNewerApp', params: PARAMS } }, en.t), KO_TEXT);
  assert.equal(renderL10n({ text: KO_TEXT, l10n: { key: 'common.constructor' } }, en.t), KO_TEXT);
  assert.equal(renderL10n({ text: KO_TEXT, l10n: { key: KEY, params: { from: () => 'x' } } }, en.t), KO_TEXT);
  assert.equal(renderL10n({ text: KO_TEXT }, en.t), KO_TEXT);
  assert.equal(renderL10n(content, null), KO_TEXT);
  assert.equal(renderL10n(null, en.t), '');
  // t.has 가 없는 번역기(감싼 함수)는 core 의 has 로 키를 봐요
  assert.equal(renderL10n(content, (k, p) => en.t(k, p)), EN_TEXT);
  // 사전 함수가 이상한 params 로 던져도 text
  const boom = Object.assign(() => { throw new Error('x'); }, { has: () => true });
  assert.equal(renderL10n(content, boom), KO_TEXT);
});

test('보내기: l10n 은 잠긴 본문에만 들어가고, 서버로 가는 요청(평문 meta 포함)에는 없음', async () => {
  const vault = vaultWith(7);
  let posted = null;
  const content = new Content({ vault, api: async (method, path, body) => {
    if (method === 'POST' && path === '/api/rooms/7/messages') { posted = body; return { message: { id: 1 } }; }
    return { members: [] };
  } });
  const { text, l10n } = withL10n(KO_TEXT, KEY, PARAMS);
  await content.request('POST', '/api/rooms/7/messages', { kind: 'ai_note', asAi: true, body: text, l10n, meta: { shared: true, l10n } });
  assert.ok(posted);
  assert.deepEqual(posted.meta, { shared: true });
  assert.equal(posted.l10n, undefined);
  const wire = JSON.stringify(posted);
  for (const leak of [KEY, 'Deploy', 'l10n', '분담']) assert.ok(!wire.includes(leak), leak);
  const opened = content.openMessage(row(posted.body, { kind: 'ai_note', authorIsAi: true, meta: { shared: true } }));
  assert.equal(opened.body, KO_TEXT); // 저장·찾기·AI 가 읽는 body 는 한국어 그대로
  assert.deepEqual(opened.l10n, { key: KEY, params: PARAMS });
  assert.equal(messageText(opened, createI18n('en').t), EN_TEXT);
  assert.equal(messageText(opened, createI18n('ko').t), KO_TEXT);
  // 보낼 때 모양이 틀린 칸은 버려요(글은 그대로 감)
  const sent = await content.seal('POST', '/api/rooms/7/messages', { kind: 'chat', body: '안녕', l10n: { key: 'Bad Key' } });
  assert.equal(content.openMessage(row(sent.body)).l10n, undefined);
});

test('풀기: 맞는 l10n 은 남기고, 크거나 틀린 칸은 버리고, 서버가 평문으로 끼운 l10n 은 쓰지 않음', () => {
  const vault = vaultWith(7);
  const content = new Content({ vault, api: async () => ({ members: [] }) });
  const open = (l10n, extra = {}) => content.openMessage(row(sealRaw(vault, { by: 1, mid: `m${nextId}`, rev: 0, text: KO_TEXT, l10n }), extra));
  assert.deepEqual(open({ key: KEY, params: PARAMS }).l10n, { key: KEY, params: PARAMS });
  for (const bad of [
    { key: 'Bad.Key', params: PARAMS }, { key: 'a'.repeat(81) }, { key: KEY, params: { from: 'x'.repeat(5000) } },
    { key: KEY, params: [] }, { key: KEY, params: { from: { nested: true } } }, { key: KEY, params: { from: null } }, 'flow.assignedLine',
  ]) {
    const m = open(bad);
    assert.equal(m.l10n, undefined, JSON.stringify(bad).slice(0, 60));
    assert.equal(m.body, KO_TEXT);
    assert.equal(messageText(m, createI18n('en').t), KO_TEXT);
  }
  // 서버가 줄(평문)에 끼운 l10n·meta.l10n 은 지워요(잠긴 덩어리에서 나온 것만)
  const plain = content.openMessage(row(sealRaw(vault, { by: 1, mid: 'plain-1', rev: 0, text: KO_TEXT }), { l10n: { key: KEY, params: PARAMS }, meta: { l10n: { key: KEY, params: PARAMS } } }));
  assert.equal(plain.l10n, undefined);
  assert.equal(plain.meta.l10n, undefined);
  const sys = content.openMessage({ id: 3, roomId: 7, kind: 'system', authorId: 1, body: '안내', meta: { event: 'x' }, l10n: { key: KEY, params: PARAMS } });
  assert.equal(sys.l10n, undefined);
  // 판정 글(본문이 메모·제목인 글)은 번역 칸을 쓰지 않아요
  const decision = content.openMessage(row(sealRaw(vault, { by: 1, mid: 'dec-1', rev: 0, title: '제목', note: '메모', l10n: { key: KEY, params: PARAMS } }, 'decision'), { kind: 'decision', meta: { outcome: 'approved' } }));
  assert.equal(decision.l10n, undefined);
});

test('고치기: 사람이 고친 글은 l10n 을 떼요', async () => {
  const vault = vaultWith(7);
  const original = row(sealRaw(vault, { by: 1, mid: 'edit-1', rev: 0, text: KO_TEXT, l10n: { key: KEY, params: PARAMS } }), { id: 40 });
  const content = new Content({ vault, api: async (method) => (method === 'GET' ? { message: original } : { members: [] }) });
  assert.deepEqual(content.openMessage(original).l10n, { key: KEY, params: PARAMS });
  const edited = await content.seal('PATCH', '/api/rooms/7/messages/40', { body: '제가 고친 글이에요' });
  const inside = JSON.parse(vault.decryptForRoom(7, 'msg.chat', 1, edited.body));
  assert.equal(inside.l10n, undefined);
  assert.equal(inside.text, '제가 고친 글이에요');
  assert.equal(inside.rev, 1);
  const reopened = new Content({ vault, api: async () => ({ members: [] }) }).openMessage({ ...original, body: edited.body, bodyRev: 1 });
  assert.equal(reopened.l10n, undefined);
  assert.equal(messageText(reopened, createI18n('en').t), '제가 고친 글이에요');
});

test('알림 미리보기(messagePreview): 번역 칸은 이 기기의 지금 언어, 모르는 키는 text', () => {
  const m = { kind: 'ai_note', authorIsAi: true, body: KO_TEXT, l10n: { key: KEY, params: PARAMS }, meta: {} };
  setLocale('en');
  try {
    assert.equal(messagePreview(m), EN_TEXT);
    assert.equal(messagePreview({ ...m, l10n: { key: 'flow.unknownKey' } }), KO_TEXT);
    assert.equal(messagePreview({ ...m, deleted: true }), '');
  } finally { setLocale('ko'); }
  assert.equal(messagePreview(m), KO_TEXT);
  assert.equal(messagePreview(m, createI18n('en').t), EN_TEXT);
});

test('게임 줄 미리보기: en 은 한글 없이, ko 는 지금과 같은 글(저장된 body 는 늘 한국어)', async () => {
  const vault = vaultWith(7);
  const content = new Content({ vault, api: async () => ({ members: [] }) });
  setLocale('ko');
  const sent = await content.seal('POST', '/api/rooms/7/messages', { kind: 'chat', body: '', game: { type: 'dice', title: 'lunch' } });
  const stored = row(sent.body, { id: 50, meta: sent.meta });
  setLocale('en');
  let opened;
  let rooms;
  try {
    opened = content.openMessage(stored);
    rooms = content.open('GET', '/api/rooms', { rooms: [{ id: 7, last: stored }] });
    assert.equal(opened.body, '🎲 주사위: lunch'); // 기기를 떠나는 body 는 한국어
    assert.equal(messagePreview(opened), '🎲 Dice: lunch');
    assert.equal(messageText(rooms.rooms[0].last, t, 90), '🎲 Dice: lunch');
    assert.doesNotMatch(messagePreview(opened), HANGUL);
  } finally { setLocale('ko'); }
  assert.equal(messagePreview(opened), opened.body);
  assert.equal(messageText(opened, t), '🎲 주사위: lunch');
  assert.equal(messageText(rooms.rooms[0].last, t, 90), rooms.rooms[0].last.body);
  assert.equal(rooms.rooms[0].last.body, '🎲 주사위: lunch');
  // 목록 미리보기는 90자로 잘라 둔 body 와 ko 에서 같은 글(긴 돌림판 칸)
  const labels = Array.from({ length: 12 }, (_, i) => `메뉴${i + 1}번`);
  const long = { kind: 'chat', meta: { game: { type: 'wheel', title: '점심', labels } } };
  const full = gameLine(long.meta.game, koT);
  assert.ok(full.length > 90);
  const preview = { ...long, body: full.replace(/\s+/g, ' ').trim().slice(0, 90) };
  assert.equal(messageText(preview, t, 90), preview.body);
});
