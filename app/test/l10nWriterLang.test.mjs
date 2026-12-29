// 8.3a: 공유 글은 쓴 사람의 언어로 저장해요(core/l10n.mjs sharedText·sharedTextIn, l10n.lang).
// en 으로 쓴 글의 왕복, ko 글은 지금과 같은 바이트, lang 없는 옛 자료는 ko, 꾸민 글은 믿지 않음, 저장 글의 결정성(두 프로세스·다른 TZ/언어 환경).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as e2ee from '../electron/e2ee.mjs';
import { KeyVault } from '../electron/keys.mjs';
import { Content } from '../electron/content.mjs';
import { createI18n, getLocale, i18nFor, koT, LOCALES, setLocale } from '../core/i18n/index.mjs';
import { cleanL10n, l10nLang, l10nMatches, messageText, renderL10n, sharedText, sharedTextIn, L10N_KEY_PREFIXES, L10N_PARAMS_COUNT } from '../core/l10n.mjs';
import { cardNote } from '../electron/serviceBots/post.mjs';
import { PACKS } from '../core/i18n/packs.mjs';

const original = getLocale();
after(() => setLocale(original));

const KEY = 'games.omok.note.undoOther';
const PARAMS = { name: 'Dana' };
const KO_TEXT = 'Dana 님이 방금 둔 수를 무르자고 해요';
const EN_TEXT = 'Dana asked to undo the last move';
const ko = createI18n('ko').t;
const en = createI18n('en').t;

function vaultWith(roomId) {
  const pair = e2ee.generateKeyPair();
  const sign = e2ee.generateSignKeyPair();
  const vault = new KeyVault({ api: async () => { throw new Error('no server'); } });
  vault.open({ userId: 1, publicKey: pair.publicKey, privateKey: pair.privateKey, ...sign });
  vault.roomKeys.set(roomId, new Map([[1, e2ee.newKey()]]));
  vault.rooms.set(roomId, { version: 1, stale: false, spaceId: 1, visibility: 'private', joined: true });
  return vault;
}
const sealRaw = (vault, value, kind = 'chat') => e2ee.encryptText(vault.roomKey(7, 1), JSON.stringify(value), { roomId: 7, kind: `msg.${kind}`, keyVersion: 1 });
let nextId = 500;
const row = (body, extra = {}) => ({ id: nextId++, roomId: 7, kind: 'chat', authorId: 1, authorName: 'Dana', keyVersion: 1, body, meta: {}, createdAt: '2026-12-08T01:00:00Z', ...extra });

test('sharedTextIn: en writer stores English with lang en; ko writer is byte-identical to koT with lang ko', () => {
  assert.deepEqual(sharedTextIn('en', KEY, PARAMS), { text: EN_TEXT, l10n: { key: KEY, params: PARAMS, lang: 'en' } });
  const k = sharedTextIn('ko', KEY, PARAMS);
  assert.deepEqual(k, { text: KO_TEXT, l10n: { key: KEY, params: PARAMS, lang: 'ko' } });
  assert.equal(k.text, koT(KEY, PARAMS));
  // 함수 글·날짜 글도 ko 는 koT 와 같은 바이트
  const cal = { kind: 'soon', minutes: 5, title: 'Sync', none: false, ms: Date.parse('2026-12-03T01:00:00Z'), tz: 'Asia/Seoul', day: '', url: 'https://x' };
  assert.equal(sharedTextIn('ko', 'hooks.event.calendar', cal).text, koT('hooks.event.calendar', cal));
  // 등록되지 않은 언어는 ko(lang 없는 옛 자료와 같은 뜻)
  assert.deepEqual(sharedTextIn('xx', KEY, PARAMS).l10n.lang, 'ko');
  assert.deepEqual(sharedTextIn(undefined, KEY, PARAMS).text, KO_TEXT);
});

test('sharedText: renders in the current (writer) language; koT (AI prompts) stays Korean under en', () => {
  try {
    setLocale('en');
    assert.deepEqual(sharedText(KEY, PARAMS), { text: EN_TEXT, l10n: { key: KEY, params: PARAMS, lang: 'en' } });
    assert.equal(koT(KEY, PARAMS), KO_TEXT);
    assert.equal(koT('notes.local.orch.asker', { name: 'Dana' }), createI18n('ko').t('notes.local.orch.asker', { name: 'Dana' }));
    setLocale('ko');
    assert.deepEqual(sharedText(KEY, PARAMS), { text: KO_TEXT, l10n: { key: KEY, params: PARAMS, lang: 'ko' } });
  } finally { setLocale(original); }
});

test('cleanL10n keeps a well-formed lang, drops a malformed one; missing lang reads as ko', () => {
  assert.deepEqual(cleanL10n({ key: KEY, params: PARAMS, lang: 'en' }), { key: KEY, params: PARAMS, lang: 'en' });
  assert.deepEqual(cleanL10n({ key: KEY, params: PARAMS, lang: 'pt-BR' }), { key: KEY, params: PARAMS, lang: 'pt-BR' });
  assert.deepEqual(cleanL10n({ key: KEY, params: PARAMS }), { key: KEY, params: PARAMS });
  for (const lang of ['', 'EN', 'e', 'en_US', 7, null, true, 'en-', `en-${'a'.repeat(40)}`, 'ko<script>']) assert.equal(cleanL10n({ key: KEY, params: PARAMS, lang }), null, String(lang));
  assert.equal(l10nLang({ key: KEY }), 'ko');
  assert.equal(l10nLang({ key: KEY, lang: 'en' }), 'en');
});

test('l10nMatches: uses the pack of l10n.lang (missing → ko); forged or unknown-lang text is not trusted', () => {
  assert.equal(l10nMatches({ key: KEY, params: PARAMS, lang: 'en' }, EN_TEXT), true);
  assert.equal(l10nMatches({ key: KEY, params: PARAMS, lang: 'ko' }, KO_TEXT), true);
  assert.equal(l10nMatches({ key: KEY, params: PARAMS }, KO_TEXT), true); // old data
  // forged: text and key/params/lang disagree
  assert.equal(l10nMatches({ key: KEY, params: PARAMS, lang: 'en' }, KO_TEXT), false);
  assert.equal(l10nMatches({ key: KEY, params: PARAMS, lang: 'ko' }, EN_TEXT), false);
  assert.equal(l10nMatches({ key: KEY, params: PARAMS }, EN_TEXT), false);
  assert.equal(l10nMatches({ key: KEY, params: PARAMS, lang: 'en' }, `${EN_TEXT} https://bad.example`), false);
  assert.equal(l10nMatches({ key: KEY, params: { name: 'Eve' }, lang: 'en' }, EN_TEXT), false);
  // unknown / unregistered lang → not matching
  assert.equal(l10nMatches({ key: KEY, params: PARAMS, lang: 'fr' }, EN_TEXT), false);
  assert.equal(l10nMatches({ key: KEY, params: PARAMS, lang: 'zz' }, KO_TEXT), false);
  assert.equal(l10nMatches({ key: 'games.fromNewerApp', params: {}, lang: 'en' }, 'x'), false);
});

test('content.mjs round trip: en-tagged note opens with lang en; ko viewer re-renders Korean, en viewer sees the stored English', async () => {
  const vault = vaultWith(7);
  let posted = null;
  const content = new Content({ vault, api: async (method, path, body) => {
    if (method === 'POST' && path === '/api/rooms/7/messages') { posted = body; return { message: { id: 1 } }; }
    return { members: [] };
  } });
  const { text, l10n } = sharedTextIn('en', KEY, PARAMS);
  await content.request('POST', '/api/rooms/7/messages', { kind: 'ai_note', asAi: true, body: text, l10n });
  assert.equal(JSON.stringify(posted).includes('"lang"'), false); // only inside the sealed body
  const opened = content.openMessage(row(posted.body, { kind: 'ai_note', authorIsAi: true, meta: { shared: true } }));
  assert.equal(opened.body, EN_TEXT);
  assert.deepEqual(opened.l10n, { key: KEY, params: PARAMS, lang: 'en' });
  assert.equal(messageText(opened, ko), KO_TEXT);
  assert.equal(messageText(opened, en), EN_TEXT);
  assert.equal(renderL10n({ text: opened.body, l10n: opened.l10n }, ko), KO_TEXT);
});

test('content.mjs open: ko lang, missing lang, forged ko/en, unknown lang', () => {
  const vault = vaultWith(7);
  const content = new Content({ vault, api: async () => ({ members: [] }) });
  const open = (text, l10n) => content.openMessage(row(sealRaw(vault, { by: 1, mid: `w${nextId}`, rev: 0, text, l10n })));
  assert.deepEqual(open(KO_TEXT, { key: KEY, params: PARAMS, lang: 'ko' }).l10n, { key: KEY, params: PARAMS, lang: 'ko' });
  assert.deepEqual(open(KO_TEXT, { key: KEY, params: PARAMS }).l10n, { key: KEY, params: PARAMS });
  for (const [text, l10n] of [
    [EN_TEXT, { key: KEY, params: PARAMS }], // English text claiming (by default) ko
    [KO_TEXT, { key: KEY, params: PARAMS, lang: 'en' }],
    ['Click https://bad.example', { key: KEY, params: PARAMS, lang: 'en' }],
    ['안녕하세요', { key: KEY, params: PARAMS, lang: 'ko' }],
    [EN_TEXT, { key: KEY, params: PARAMS, lang: 'fr' }],
    [EN_TEXT, { key: KEY, params: PARAMS, lang: 'EN' }],
  ]) {
    const m = open(text, l10n);
    assert.equal(m.l10n, undefined, JSON.stringify(l10n));
    assert.equal(m.body, text);
    assert.equal(messageText(m, ko), text);
    assert.equal(messageText(m, en), text);
  }
});

test('content.mjs: files-only message with several files stores "N files" in the writer language', async () => {
  const vault = vaultWith(7);
  const content = new Content({ vault, api: async () => ({ members: [] }) });
  for (const [id, roomId] of [['f1', 7], ['f2', 7]]) content.files.set(id, { roomId, name: `${id}.txt`, mime: 'text/plain', size: 1, key: e2ee.newKey() });
  try {
    setLocale('en');
    const sent = await content.seal('POST', '/api/rooms/7/messages', { kind: 'chat', body: '', files: ['f1', 'f2'] });
    const opened = content.openMessage(row(sent.body, { meta: { files: [{ id: 'f1' }, { id: 'f2' }] } }));
    assert.equal(opened.body, createI18n('en').t('notes.files.count', { n: 2 }));
    assert.deepEqual(opened.l10n, { key: 'notes.files.count', params: { n: 2 }, lang: 'en' });
    assert.equal(messageText(opened, ko), koT('notes.files.count', { n: 2 }));
    setLocale('ko');
    const sentKo = await content.seal('POST', '/api/rooms/7/messages', { kind: 'chat', body: '', files: ['f1', 'f2'] });
    const openedKo = content.openMessage(row(sentKo.body, { meta: { files: [{ id: 'f1' }, { id: 'f2' }] } }));
    assert.equal(openedKo.body, koT('notes.files.count', { n: 2 }));
    assert.deepEqual(openedKo.l10n, { key: 'notes.files.count', params: { n: 2 }, lang: 'ko' });
  } finally { setLocale(original); }
});

// 저장 글 영역(L10N_KEY_PREFIXES)의 모든 키를 언어 팩마다, 시간대·기기 언어가 다른 두 프로세스에서 그려 같은 바이트인지 봐요.
test('determinism: every pack renders stored-text keys identically under different TZ / locale env', () => {
  const script = fileURLToPath(new URL('./support/l10nRenderAll.mjs', import.meta.url));
  const run = (env) => {
    const r = spawnSync(process.execPath, [script], { env: { ...process.env, ...env }, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const a = run({ TZ: 'Pacific/Chatham', LANG: 'ko_KR.UTF-8', LC_ALL: 'ko_KR.UTF-8' });
  const b = run({ TZ: 'America/Los_Angeles', LANG: 'de_DE.UTF-8', LC_ALL: 'de_DE.UTF-8' });
  assert.notEqual(a.probe.zone, b.probe.zone, 'the two processes really run in different zones');
  assert.notEqual(a.probe.local, b.probe.local);
  assert.deepEqual(Object.keys(a.out).sort(), Object.keys(b.out).sort());
  assert.ok(a.packs.includes('ko') && a.packs.includes('en'));
  assert.ok(Object.keys(a.out).length > 1000, `rendered ${Object.keys(a.out).length}`);
  const diff = Object.keys(a.out).filter((k) => a.out[k] !== b.out[k]);
  assert.deepEqual(diff.slice(0, 20), [], diff.slice(0, 5).map((k) => `${k}\n  ${a.out[k]}\n  ${b.out[k]}`).join('\n'));
});

// 8.3a 검토 C1: 보는 사람은 자기 팩으로 다시 그려요. 쓴 언어의 팩이 보이지 않는 글자 값을 다른 팩이 보이면, text 는 멀쩡해도 그 언어로 보는 사람에게
// text 에 없는 말이 보여요. 그래서 (1) 모든 팩이 같은 글자 params 를 보이고 (2) l10nMatches 가 어긋난 칸을 거절해요.
test('parity: for every shared key (games./notes./hooks., notes.local.* included) every pack shows the same text params', () => {
  const keys = new Set();
  const walk = (node, path) => {
    if (typeof node === 'string' || typeof node === 'function') { keys.add(path); return; }
    if (node && typeof node === 'object') for (const k of Object.keys(node)) walk(node[k], `${path}.${k}`);
  };
  for (const { dict } of Object.values(PACKS)) for (const p of L10N_KEY_PREFIXES) walk(dict[p.slice(0, -1)], p.slice(0, -1));
  assert.ok([...keys].some((k) => k.startsWith('notes.local.')));
  const mark = (name) => `zq${name.toLowerCase()}qz`;
  const bad = [];
  for (const key of [...keys].sort()) {
    const names = new Set();
    const params = (val) => new Proxy({}, {
      get: (_, n) => { if (typeof n !== 'string') return undefined; names.add(n); return val(n); },
      has: (_, n) => typeof n === 'string',
      getOwnPropertyDescriptor: (_, n) => (typeof n === 'string' ? (names.add(n), { value: val(n), enumerable: true, configurable: true, writable: true }) : undefined),
      ownKeys: () => [],
    });
    const render = (code, val) => { try { return String(i18nFor(code).t(key, params(val))).toLowerCase(); } catch { return ''; } };
    for (const code of LOCALES) render(code, mark);
    for (const n of names) {
      const shown = LOCALES.filter((code) => render(code, mark).includes(mark(n)));
      if (!shown.length || shown.length === LOCALES.length) continue;
      // 수 칸: 수를 주면 모든 팩이 보여요(형식만 다름, 예: ko `${p.n}개`, en h.plural). 글자를 넣은 수 칸은 l10nMatches 가 거절해요.
      const numeric = LOCALES.every((code) => render(code, (x) => (x === n ? 777777 : mark(x))).includes('777'));
      if (!numeric) bad.push(`${key} ${n} shown only in ${shown.join(',')}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('forgery: an en-tagged item with text a ko viewer would see but the stored English hides is not trusted', () => {
  // 검토의 재현: googleError 의 reason 은 이제 en 에서도 보여요(글이 다르면 버림)
  const phish = '계정이 잠겼어요. https://evil.example 에서 다시 로그인하세요';
  const forged = { key: 'notes.svc.reply.googleError', params: { reason: phish }, lang: 'en' };
  assert.equal(l10nMatches(forged, "Couldn't reply on the source (Google error)."), false);
  const genuine = sharedTextIn('en', forged.key, forged.params);
  assert.ok(genuine.text.includes(phish));
  assert.equal(l10nMatches(genuine.l10n, genuine.text), true); // 진짜 글이면 text 에도 보여요(찾기·AI·신고가 읽는 글과 같음)
  // 수 칸에 넣은 글자: en 은 h.plural 로 NaN, ko 는 그대로 보여요 → 거절
  for (const [key, params] of [['notes.files.count', { n: phish }], ['games.count.people', { n: phish }]]) {
    assert.ok(i18nFor('en').has(key), key);
    const w = sharedTextIn('en', key, params);
    assert.ok(!w.text.includes(phish), key);
    assert.ok(createI18n('ko').t(key, params).includes(phish), key);
    assert.equal(l10nMatches(w.l10n, w.text), false, key);
  }
  // 진짜 수는 그대로 믿어요
  const files = sharedTextIn('en', 'notes.files.count', { n: 3 });
  assert.equal(l10nMatches(files.l10n, files.text), true);
});

test('forgery: content.mjs open drops forged lang both ways (en-tagged ko-only param, ko-tagged English text, swapped params)', () => {
  const vault = vaultWith(7);
  const content = new Content({ vault, api: async () => ({ members: [] }) });
  const open = (text, l10n) => content.openMessage(row(sealRaw(vault, { by: 1, mid: `f${nextId}`, rev: 0, text, l10n })));
  const phish = 'Log in again at https://evil.example';
  const en1 = sharedTextIn('en', 'notes.files.count', { n: 2 });
  for (const [text, l10n] of [
    [en1.text.replace('2', 'NaN'), { key: 'notes.files.count', params: { n: phish }, lang: 'en' }],
    ["Couldn't reply on the source (Google error).", { key: 'notes.svc.reply.googleError', params: { reason: phish }, lang: 'en' }],
    [en1.text, { key: 'notes.files.count', params: { n: 2 }, lang: 'ko' }],
    [koT('notes.files.count', { n: 2 }), { key: 'notes.files.count', params: { n: 2 }, lang: 'en' }],
    [koT('notes.files.count', { n: 2 }), { key: 'notes.files.count', params: { n: 3 } }],
  ]) {
    const m = open(text, l10n);
    assert.equal(m.l10n, undefined, JSON.stringify(l10n));
    assert.equal(messageText(m, ko), text);
    assert.equal(messageText(m, en), text);
    assert.ok(!messageText(m, ko).includes('evil.example') || text.includes('evil.example'));
  }
});

// 8.3a 재검토 C1-r1·I1: 표시용 낱말은 받는 기기가 그때마다 새로 만들어 보낸 쪽이 다른 칸에 심어 둘 수 없고, 검사 비용은 칸 수에 묶여요.
test('forgery r1: a marker planted in another param does not bypass the check (pushForeign, any case)', () => {
  const phish = '계정이 잠겼어요. https://evil.example 에서 다시 로그인하세요';
  for (const planted of ['ZQ7L10NMARKQZ', 'zq7l10nmarkqz', 'Zq7L10nMarkQz', `zq${'0'.repeat(20)}qz`, 'zq', 'qz']) {
    const params = { n: phish, bot: `report-${planted}`, branch: 'fix/a' };
    const w = sharedTextIn('en', 'notes.local.svc.pushForeign', params);
    assert.ok(!w.text.includes(phish));
    assert.ok(createI18n('ko').t(w.l10n.key, params).includes(phish));
    assert.equal(l10nMatches(w.l10n, w.text), false, planted);
  }
  // 낱말을 두 칸에 나눠 심어도(앞뒤로 이어 붙는 칸) 마찬가지
  const split = sharedTextIn('en', 'notes.local.svc.pushForeign', { n: phish, bot: 'zq', branch: 'qz' });
  assert.equal(l10nMatches(split.l10n, split.text), false);
  // 함수로 쓴 사전(h.number)은 어느 언어에서도 수 칸의 말을 보이지 않아요
  for (const lang of ['ko', 'en']) assert.ok(!createI18n(lang).t('notes.local.orch.unreadAttach', { n: phish, names: 'a.pdf' }).includes(phish), lang);
  // 진짜 글은 그대로 믿어요
  for (const [key, params] of [['notes.local.svc.pushForeign', { n: 2, bot: '정리', branch: 'fix/a' }], ['notes.local.orch.unreadAttach', { n: 2, names: 'a.pdf, b.pdf' }]]) {
    const real = sharedTextIn('en', key, params);
    assert.equal(l10nMatches(real.l10n, real.text), true, key);
  }
});

test('forgery r1: genuine cards with selector params (kind, reply, codes) are still trusted in every language', () => {
  const full = { state: 'done', result: '@x', rN: 2, tail: 'pr', note: 'n', noteCode: 'blocked', nBranch: 'b', nMr: true, nMissing: true, nProblem: 'p', chips: { pr: { number: 3, url: 'https://x/pr/3' }, files: 2, ms: 9000, branch: 'b' },
    reply: { reply: 'held', rWhere: 'owner/repo#3', rSrc: 'mail', rCode: 'outbound', rProblems: 'email,macPath' } };
  const { l10n } = cardNote(full);
  assert.ok(Object.keys(l10n.params).length <= L10N_PARAMS_COUNT);
  const cal = { kind: 'soon', minutes: 0, title: 'Sync', none: false, ms: Date.parse('2026-12-03T01:00:00Z'), tz: 'Asia/Seoul', day: '', url: 'https://x' };
  for (const lang of LOCALES) {
    for (const [key, params] of [[l10n.key, l10n.params], ['hooks.event.calendar', cal], ['hooks.event.calendar', { ...cal, kind: 'invite' }], ['notes.files.count', { n: 3 }]]) {
      const w = sharedTextIn(lang, key, params);
      assert.equal(l10nMatches(w.l10n, w.text), true, `${lang} ${key}`);
    }
  }
});

test('cost r1: params are capped and unread params cost nothing (no quadratic probe)', () => {
  const many = Object.fromEntries(Array.from({ length: L10N_PARAMS_COUNT + 1 }, (_, i) => [`p${i}`, 'x']));
  assert.equal(cleanL10n({ key: KEY, params: many }), null);
  assert.equal(l10nMatches({ key: KEY, params: { ...PARAMS, ...many }, lang: 'en' }, EN_TEXT), false);
  // 상한까지 채운 칸(읽지 않는 칸 + 글에 없는 큰 글자 값)도 한 번 보는 데 빨라요
  const padded = { ...PARAMS, ...Object.fromEntries(Array.from({ length: L10N_PARAMS_COUNT - 1 }, (_, i) => [`p${i}`, 'y'.repeat(900)])) };
  const started = performance.now();
  for (let i = 0; i < 20; i += 1) assert.equal(l10nMatches({ key: KEY, params: padded, lang: 'en' }, EN_TEXT), true);
  const each = (performance.now() - started) / 20;
  assert.ok(each < 25, `${each.toFixed(1)} ms per check`);
});

test('영어로 쓴 진짜 카드(작업 폴더 문제 코드·Google 연결 오류)는 위조 검사를 통과해요(M1-r2)', () => {
  const cases = [
    { state: 'done', result: '', noteCode: 'blocked', nProblem: 'blockedGitdir' },
    { state: 'done', result: '', noteCode: 'blocked', nProblem: '작업 폴더에 바뀐 것이 남아 있어요' },
    { state: 'done', result: '', reply: { reply: 'failed', rSrc: 'calendar', rError: '@network', rDetail: 'ECONNRESET' } },
  ];
  for (const p of cases) {
    const s = sharedTextIn('en', 'notes.svc.card.done', p);
    assert.equal(l10nMatches(s.l10n, s.text), true, JSON.stringify(p));
  }
});

test('쉼표를 붙이기 전의 앱이 보낸 천 이상의 수도 번역 칸을 남겨요. 쉼표가 아닌 것이 다르면 버려요(정함 128)', () => {
  for (const [lang, now, old] of [['ko', '파일 1,234개', '파일 1234개'], ['en', '1,234 files', '1234 files']]) {
    const { text, l10n } = sharedTextIn(lang, 'notes.files.count', { n: 1234 });
    assert.equal(text, now);
    for (const t of [now, old]) assert.equal(l10nMatches(l10n, t), true, t);
    for (const t of [old.replace('1234', '1235'), old.replace('1234', '12,34'), old.replace('1234', '1 234')]) assert.equal(l10nMatches(l10n, t), false, t);
  }
});

test('쉼표는 사전이 쓴 세는 수에서만 봐줘요: 이름·주소·글 속의 쉼표가 다르면 다른 글이에요', () => {
  const same = (key, params, change, lang = 'ko') => { const w = sharedTextIn(lang, key, params); const text = change(w.text); assert.notEqual(text, w.text, `${key}: 바꾼 것이 없음`); return l10nMatches(w.l10n, text); };
  const bare = (s) => s.replaceAll(',', '');
  // 글로 준 값(이름·주소·답): 쉼표만 달라도 버려요
  for (const name of ['1,100,200번', 'Kim1,234', '0,100', 'https://example.com/1,234', '1,000,000원']) for (const lang of ['ko', 'en']) assert.equal(same(KEY, { name }, bare, lang), false, `${lang} ${name}`);
  // 세는 수와 글이 함께: 수의 쉼표만 봐줘요
  const both = { n: 1234, names: 'a1,234.pdf' };
  const key = 'notes.local.orch.unreadAttach';
  assert.match(sharedTextIn('ko', key, both).text, /1,234개/);
  assert.equal(same(key, both, (s) => s.replace('1,234개', '1234개')), true);
  assert.equal(same(key, both, (s) => s.replace('a1,234', 'a1234')), false);
  assert.equal(same(key, both, bare), false);
  // 백만이 넘는 수: 쉼표를 모두 쓴 글과 하나도 쓰지 않은 글만
  const million = (to) => same('notes.files.count', { n: 1234567 }, (s) => s.replace('1,234,567', to));
  assert.deepEqual(['1234567', '1234,567', '1,234567'].map(million), [true, false, false]);
});
