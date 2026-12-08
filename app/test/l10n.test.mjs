// 메시지 번역 칸(core/l10n.mjs): 모양 검사, 보는 사람 언어로 그리기, 잠긴 본문에만 싣기, 고치면 떼기, 게임 줄 미리보기.
// 화면(Mac Message·목록 미리보기)은 i18nL10nUi.test.mjs, 폰은 mobile/test/i18n-l10n.test.mjs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import * as e2ee from '../electron/e2ee.mjs';
import { KeyVault } from '../electron/keys.mjs';
import { Content } from '../electron/content.mjs';
import { createI18n, getLocale, has, koT, setLocale, t } from '../core/i18n/index.mjs';
import { cleanL10n, l10nMatches, messageText, previewFields, renderL10n, L10N_KEY_PREFIXES, L10N_PARAMS_MAX } from '../core/l10n.mjs';
import { PACKS } from '../core/i18n/packs.mjs';
import { messagePreview } from '../core/notificationPreview.mjs';
import { withoutEditL10n } from '../electron/ipcGuard.mjs';
import { readFileSync } from 'node:fs';
import { gameLine } from '../core/games/index.mjs';

const HANGUL = /[가-힣]/;
const original = getLocale();
after(() => setLocale(original));
// 번역 칸으로 받는 영역(L10N_KEY_PREFIXES)의 글 틀 하나(games.*)로 시험해요.
const KEY = 'games.omok.note.undoOther'; // ko '{name}님이 방금 둔 수를 무르자고 해요' / en '{name} asked to undo the last move'
const PARAMS = { name: 'Dana' };
const KO_TEXT = 'Dana님이 방금 둔 수를 무르자고 해요';
const EN_TEXT = 'Dana asked to undo the last move';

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
  assert.equal(en.has('games'), false); // 묶음(객체)은 글이 아님
  assert.equal(en.has('games.nope'), false);
  for (const k of ['common.constructor', 'common.toString', 'flow.__proto__', 'constructor']) assert.equal(en.has(k), false, k);
  assert.equal(en.t('common.constructor'), 'common.constructor'); // 물려받은 함수를 부르지 않음
  assert.equal(en.t.has, en.has);
  assert.equal(typeof t.has, 'function');
  assert.equal(typeof koT.has, 'function');
  assert.equal(has(KEY), true);
  // 등록표 대신 준 사전: ja 에 없는 키는 fallback 사슬(en → ko)에서 찾아요.
  const ja = createI18n('ja', { ja: { a: { x: 'ja-x' } }, en: { a: { x: 'en-x', y: 'en-y' } }, ko: { a: { x: 'ko-x', y: 'ko-y', z: 'ko-z' } } });
  assert.deepEqual(['a.x', 'a.y', 'a.z', 'a.w'].map(ja.has), [true, true, true, false]);
  // has 와 t 는 같은 규칙(처음 적힌 값): 앞 팩에 묶음이나 null 이 있으면 뒤 팩에 글이 있어도 없는 키
  const odd = createI18n('ja', { ja: { a: { x: { deeper: 'x' }, y: null } }, en: { a: { x: 'en-x', y: 'en-y' } }, ko: { a: { x: 'ko-x', y: 'ko-y' } } });
  assert.deepEqual([odd.has('a.x'), odd.has('a.y')], [false, false]);
  assert.deepEqual([odd.t('a.x'), odd.t('a.y')], ['a.x', 'a.y']);
  // 자리표시자에는 params 에 직접 적힌 값만(물려받은 toString 을 넣지 않음)
  const tpl = createI18n('en', { en: { a: { p: 'v={toString} n={name}' } } });
  assert.equal(tpl.t('a.p', { name: 'x' }), 'v={toString} n=x');
});

test('cleanL10n 은 맞는 모양만 남겨요', () => {
  assert.deepEqual(cleanL10n({ key: KEY, params: PARAMS }), { key: KEY, params: PARAMS });
  assert.deepEqual(cleanL10n({ key: 'games.b' }), { key: 'games.b', params: {} });
  assert.deepEqual(cleanL10n({ key: 'games.b', params: { n: 3, ok: true, s: '', at: 1765155600000 } }), { key: 'games.b', params: { n: 3, ok: true, s: '', at: 1765155600000 } });
  // 허용 영역 밖의 키(앱의 다른 문구)는 받지 않아요
  for (const key of ['flow.assignedLine', 'common.ok', 'settings.title', 'gamesx.a', 'game.a']) assert.equal(cleanL10n({ key }), null, key);
  const bad = [
    null, 'flow.assignedLine', [KEY], { params: {} },
    { key: 'Games.x' }, { key: '1a' }, { key: 'games.a-b' }, { key: 'games.a b' }, { key: '' }, { key: `games.${'a'.repeat(75)}` }, { key: 7 },
    { key: 'games.b', params: [] }, { key: 'games.b', params: 'x' }, { key: 'games.b', params: Object.create({ inherited: 1 }) },
    { key: 'games.b', params: { f: () => 'x' } }, { key: 'games.b', params: { n: Infinity } }, { key: 'games.b', params: { n: NaN } },
    { key: 'games.b', params: { o: { nested: 1 } } }, { key: 'games.b', params: { a: [1] } }, { key: 'games.b', params: { u: undefined } },
    { key: 'games.b', params: { 'bad-name': 1 } }, { key: 'games.b', params: JSON.parse('{"__proto__": "x"}') }, { key: 'games.b', params: { constructor: 'x' } },
    { key: 'games.b', params: { big: 'x'.repeat(L10N_PARAMS_MAX) } },
    Object.assign(Object.create({ key: 'games.b' })), new (class { constructor() { this.key = 'games.b'; } })(),
  ];
  for (const v of bad) assert.equal(cleanL10n(v), null, JSON.stringify(v));
  assert.ok(cleanL10n({ key: `games.${'a'.repeat(74)}` }));
  // 64KB 는 바이트로 세요(한글 한 글자 3바이트): 본문 상한(완료 글 20,264자·카드 12,000자)의 한글도 들어가요
  assert.equal(cleanL10n({ key: 'games.b', params: { s: '가'.repeat(22000) } }), null);
  assert.ok(cleanL10n({ key: 'games.b', params: { s: '가'.repeat(20264) } }));
  assert.ok(cleanL10n({ key: 'games.b', params: { s: 'a'.repeat(60000) } }));
});

test('renderL10n: 아는 키는 보는 사람 언어, 모르는 키·잘못된 칸·없는 t 는 text', () => {
  const ko = createI18n('ko');
  const en = createI18n('en');
  const content = { text: KO_TEXT, l10n: { key: KEY, params: PARAMS } };
  assert.equal(renderL10n(content, en.t), EN_TEXT);
  assert.equal(renderL10n(content, ko.t), KO_TEXT); // ko 는 보낸 글과 같은 글
  assert.equal(renderL10n(content, koT), KO_TEXT);
  assert.equal(renderL10n({ text: KO_TEXT, l10n: { key: 'games.fromNewerApp', params: PARAMS } }, en.t), KO_TEXT);
  assert.equal(renderL10n({ text: KO_TEXT, l10n: { key: 'games.constructor' } }, en.t), KO_TEXT);
  assert.equal(renderL10n({ text: KO_TEXT, l10n: { key: 'common.ok' } }, en.t), KO_TEXT); // 허용 영역 밖
  assert.equal(renderL10n({ text: KO_TEXT, l10n: { key: KEY, params: { name: () => 'x' } } }, en.t), KO_TEXT);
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
  const text = KO_TEXT;
  const l10n = { key: KEY, params: PARAMS, lang: 'ko' };
  await content.request('POST', '/api/rooms/7/messages', { kind: 'ai_note', asAi: true, body: text, l10n, meta: { shared: true, l10n } });
  assert.ok(posted);
  assert.deepEqual(posted.meta, { shared: true });
  assert.equal(posted.l10n, undefined);
  const wire = JSON.stringify(posted);
  for (const leak of [KEY, 'Dana', 'l10n', '무르자고']) assert.ok(!wire.includes(leak), leak);
  const opened = content.openMessage(row(posted.body, { kind: 'ai_note', authorIsAi: true, meta: { shared: true } }));
  assert.equal(opened.body, KO_TEXT); // 저장·찾기·AI 가 읽는 body 는 쓴 사람의 언어(여기서는 ko) 그대로
  assert.deepEqual(opened.l10n, { key: KEY, params: PARAMS, lang: 'ko' });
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
    { key: 'Bad.Key', params: PARAMS }, { key: `games.${'a'.repeat(75)}` }, { key: KEY, params: { name: 'x'.repeat(L10N_PARAMS_MAX) } },
    { key: KEY, params: [] }, { key: KEY, params: { name: { nested: true } } }, { key: KEY, params: { name: null } }, KEY, { key: 'flow.assignedLine', params: PARAMS },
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

test('풀기: 번역 칸은 잠긴 text 와 맞을 때만(ko 사전으로 그린 글 === text). 다른 말을 실으면 칸을 버리고 text 를 보여요', () => {
  const vault = vaultWith(7);
  const content = new Content({ vault, api: async () => ({ members: [] }) });
  const en = createI18n('en').t;
  const open = (text, l10n, extra = {}) => content.openMessage(row(sealRaw(vault, { by: 1, mid: `b${nextId}`, rev: 0, text, l10n }), extra));
  // 맞는 글: 사람 계정의 일반 글이어도 남아요(3.3 의 흐름 메모가 사람 계정으로 올라옴)
  const ok = open(KO_TEXT, { key: KEY, params: PARAMS });
  assert.deepEqual(ok.l10n, { key: KEY, params: PARAMS });
  assert.equal(messageText(ok, en), EN_TEXT);
  // 다른 말: 보이는 글(번역)과 찾기·AI·복사·신고가 읽는 text 가 달라지게 만든 글
  const swapped = open('안녕하세요', { key: KEY, params: { name: '사기 링크 https://bad.example' } });
  assert.equal(swapped.l10n, undefined);
  assert.equal(messageText(swapped, en), '안녕하세요');
  assert.equal(messageText(swapped, createI18n('ko').t), '안녕하세요');
  // 이 기기의 ko 사전에 없는 키(새 앱이 보낸 키)는 맞는지 볼 수 없어 버려요(보이는 글은 그대로 text)
  const newer = open('새 앱의 글', { key: 'games.fromNewerApp', params: {} });
  assert.equal(newer.l10n, undefined);
  assert.equal(l10nMatches({ key: 'games.fromNewerApp', params: {} }, '새 앱의 글'), false);
  assert.equal(l10nMatches(null, KO_TEXT), false);
  assert.equal(messageText(newer, en), '새 앱의 글');
  assert.equal(l10nMatches({ key: KEY, params: PARAMS }, KO_TEXT), true);
  assert.equal(l10nMatches({ key: KEY, params: PARAMS }, `${KO_TEXT}!`), false);
  // 게임 글은 게임 줄이 이겨요(번역 칸을 붙이지 않음)
  assert.deepEqual(previewFields({ kind: 'chat', l10n: { key: KEY, params: PARAMS }, meta: { game: { type: 'dice', title: 'x' } } }), { l10n: { key: KEY, params: PARAMS }, meta: { game: { type: 'dice', title: 'x' } } });
  assert.deepEqual(previewFields({ kind: 'question', meta: { game: { type: 'dice' } } }), {});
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
  // 메인 프로세스가 고치는 앱 카드는 새로 만든 l10n 을 넘길 수 있어요(모양이 틀리면 버림)
  const NEXT = koT(KEY, { name: 'Mina' });
  const card = await content.seal('PATCH', '/api/rooms/7/messages/40', { body: NEXT, l10n: { key: KEY, params: { name: 'Mina' } } });
  assert.deepEqual(JSON.parse(vault.decryptForRoom(7, 'msg.chat', 1, card.body)).l10n, { key: KEY, params: { name: 'Mina' } });
  assert.equal(card.l10n, undefined); // 서버로 가는 고치기 요청에는 없음
  assert.ok(!JSON.stringify(card).includes(KEY));
  const bad = await content.seal('PATCH', '/api/rooms/7/messages/40', { body: NEXT, l10n: { key: 'common.ok' } });
  assert.equal(JSON.parse(vault.decryptForRoom(7, 'msg.chat', 1, bad.body)).l10n, undefined);
});

test('화면(렌더러)이 보낸 글 고치기에서는 l10n 을 떼요(ipcGuard withoutEditL10n, main.mjs api 통로)', () => {
  const body = { body: '고침', l10n: { key: KEY, params: PARAMS }, expectedBodyRev: 0 };
  assert.deepEqual(withoutEditL10n('PATCH', '/api/rooms/7/messages/40', body), { body: '고침', expectedBodyRev: 0 });
  assert.deepEqual(withoutEditL10n('patch', '/api/rooms/7/messages/40?x=1', body), { body: '고침', expectedBodyRev: 0 });
  assert.equal(withoutEditL10n('POST', '/api/rooms/7/messages', body), body);
  assert.equal(withoutEditL10n('PATCH', '/api/rooms/7', body), body);
  const plain = { body: '고침' };
  assert.equal(withoutEditL10n('PATCH', '/api/rooms/7/messages/40', plain), plain);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /handle\('api', async \(rawMethod, rawPath, rawBody\) => \{\n  const \{ method, path \} = checkApi\(rawMethod, rawPath\);\n  let body = withoutEditL10n\(method, path, rawBody\);/);
});

test('허용 영역의 사전 함수는 수 값으로 되풀이하거나 크기를 정하지 않아요(다른 기기가 큰 수를 보내도 가볍게)', () => {
  const huge = new Proxy({}, { get: (_, k) => (typeof k === 'string' ? 1e9 : undefined), has: () => true, getOwnPropertyDescriptor: () => ({ value: 1e9, enumerable: true, configurable: true }) });
  const loops = /\bfor\s*\(|\bwhile\s*\(|\.repeat\(|\bArray\s*\(|new\s+Array|Array\.from|\.fill\(/;
  let checked = 0;
  for (const [code, { dict }] of Object.entries(PACKS)) {
    const i18n = createI18n(code);
    const walk = (node, path) => {
      for (const [k, v] of Object.entries(node)) {
        const key = path ? `${path}.${k}` : k;
        if (v && typeof v === 'object') walk(v, key);
        else if (typeof v === 'function' && L10N_KEY_PREFIXES.some((p) => key.startsWith(p))) {
          checked += 1;
          assert.doesNotMatch(String(v), loops, `${code}:${key}`);
          const start = Date.now();
          const out = i18n.t(key, huge);
          assert.ok(Date.now() - start < 50, `${code}:${key} slow`);
          assert.ok(String(out).length < 2000, `${code}:${key} long`);
        }
      }
    };
    walk(dict, '');
  }
  assert.ok(checked > 0);
});

// 풀 때 맞는지 보는 것(koT(key, params) === text)은 ko 글에 드러나는 params 만 묶어요. 그래서 허용 영역의 글 틀은
// "어느 언어의 글이 바뀌는 params 값이면 ko 글도 바뀐다"를 지켜야 해요(아니면 text 는 같은데 다른 언어 사람에게만 다른 말이 보일 수 있음).
// 예외는 수 값으로 단수·복수만 고르는 params 뿐이고, 아래에 하나하나 적어요(3.3·4.3 이 영역을 넓혀도 이 시험이 새 글 틀을 봐요).
const PLURAL_ONLY = new Set(['games.wordUi.unitWords:n', 'games.wordUi.unitPoints:n', 'games.gameUi.setup.winsUnit:n']);

test('허용 영역의 글 틀: 어느 언어든 글이 바뀌는 params 값이면 ko 글도 바뀌어요(수로 단수·복수만 고르는 칸은 적어 둔 예외)', () => {
  const codes = Object.keys(PACKS);
  const ts = Object.fromEntries(codes.map((c) => [c, createI18n(c).t]));
  const keys = new Set();
  const walk = (node, path) => {
    for (const [k, v] of Object.entries(node)) {
      const key = path ? `${path}.${k}` : k;
      if (v && typeof v === 'object') walk(v, key);
      else if ((typeof v === 'string' || typeof v === 'function') && L10N_KEY_PREFIXES.some((p) => key.startsWith(p))) keys.add(key);
    }
  };
  for (const { dict } of Object.values(PACKS)) walk(dict, '');
  // 어느 팩이든 읽는 params 이름: 글 틀의 {이름}, 함수는 읽는 이름을 기록하는 Proxy 로(값 모양을 바꿔 가며 여러 갈래를 지나게)
  const leafOf = (dict, key) => key.split('.').reduce((n, k) => (n && Object.hasOwn(n, k) ? n[k] : undefined), dict);
  const namesOf = (key) => {
    const names = new Set();
    for (const [code, { dict }] of Object.entries(PACKS)) {
      const v = leafOf(dict, key);
      if (typeof v === 'string') for (const [, name] of v.matchAll(/\{(\w+)\}/g)) names.add(name);
      if (typeof v === 'function') {
        // 실제 t 를 거쳐 불러요(복수형 도우미 같은 둘째 인자를 t 가 넣어 줌)
        for (const sample of ['ZQX', 1, 2, 0, true]) {
          const spy = new Proxy({}, { get: (_, k) => { if (typeof k === 'string') names.add(k); return sample; }, has: () => true, getOwnPropertyDescriptor: () => ({ value: sample, enumerable: true, configurable: true }) });
          try { ts[code](key, spy); } catch { /* 모양이 안 맞는 값은 건너뜀 */ }
        }
      }
    }
    return names;
  };
  const VALUES = ['ZQX-a', 'ZQX-b', '', 0, 1, 2, 5, true, false];
  // notes.* 의 코드 값(원본 답 종류·걸음·실패·결과·덧붙임·보류·작업 폴더·Google·한도·방 종류·판정): 코드로 갈리는 갈래도 지나가게
  const CODES = ['sent', 'held', 'failed', 'googleError', '@work', '@more:1:3', '@prepare', 'secret_withheld', 'run_error', 'mail', 'event', '@suggested', '@noLook', 'pcDenied', 'acpSafe', 'owner', 'outbound', '@secret', 'pushFailed', 'noRemote', '@scope', '@zzz', 'five_hour', 'dm', 'channel', 'tech', 'review', 'approve', 'reject', 'summary'];
  // 다른 params 의 바탕 값: 모두 같은 글, 모두 같은 수, 그리고 이름마다 다른 수(두 params 가 같은지에 기대는 글 틀도 드러나게)
  const BASES = [() => 'ZQX-o', () => 2, (n, i) => 3 + i];
  const render = (code, key, params) => { try { return String(ts[code](key, params)); } catch (e) { return `throw:${e?.message}`; } };
  const found = new Set();
  let pairs = 0;
  for (const key of keys) {
    const names = [...namesOf(key)];
    for (const name of names) {
      for (const base of BASES) {
        const others = Object.fromEntries(names.filter((n) => n !== name).map((n, i) => [n, base(n, i)]));
        const values = key.startsWith('notes.') ? [...VALUES, ...CODES] : VALUES;
        const outs = values.map((v) => Object.fromEntries(codes.map((c) => [c, render(c, key, { ...others, [name]: v })])));
        for (let i = 0; i < values.length; i += 1) {
          for (let j = i + 1; j < values.length; j += 1) {
            pairs += 1;
            if (outs[i].ko !== outs[j].ko) continue;
            const moved = codes.filter((c) => outs[i][c] !== outs[j][c]);
            if (!moved.length) continue;
            const tag = `${key}:${name}`;
            // 단수·복수만 고르는 칸: 바뀐 두 글이 모두 수 값으로 나오는 글(단수형·복수형) 중 하나일 때만 봐줘요
            const pluralOnly = PLURAL_ONLY.has(tag) && moved.every((c) => {
              const forms = new Set([0, 1, 2, 5].map((n) => render(c, key, { ...others, [name]: n })));
              return forms.has(outs[i][c]) && forms.has(outs[j][c]);
            });
            assert.ok(pluralOnly, `${tag}: ${JSON.stringify(values[i])} vs ${JSON.stringify(values[j])} 는 ${moved.join(',')} 글만 바꾸고 ko 글은 그대로`);
            found.add(tag);
          }
        }
      }
    }
  }
  assert.ok(pairs > 1000, String(pairs));
  // 예외 목록은 실제로 필요한 것만(글 틀이 바뀌어 예외가 필요 없어지면 목록에서 빼요)
  assert.deepEqual([...found].sort(), [...PLURAL_ONLY].sort());
});

test('알림 미리보기(messagePreview): 번역 칸은 이 기기의 지금 언어, 모르는 키는 text', () => {
  const m = { kind: 'ai_note', authorIsAi: true, body: KO_TEXT, l10n: { key: KEY, params: PARAMS }, meta: {} };
  setLocale('en');
  try {
    assert.equal(messagePreview(m), EN_TEXT);
    assert.equal(messagePreview({ ...m, l10n: { key: 'games.unknownKey' } }), KO_TEXT);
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

test('extLabelText: 사전 함수가 던져도 저장된 label 로 돌아가요', async () => {
  const { extLabelText } = await import('../core/serviceBotText.mjs');
  const ref = { label: 'saved', l10n: { key: 'hooks.extLabel.mailThread', params: {} } };
  assert.equal(extLabelText(ref, () => { throw new Error('boom'); }), 'saved');
});
