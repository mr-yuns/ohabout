// 8.3a: 공유 글은 쓴 사람의 언어로 저장해요(core/l10n.mjs sharedText·sharedTextIn, l10n.lang).
// en 으로 쓴 글의 왕복, ko 글은 지금과 같은 바이트, lang 없는 옛 자료는 ko, 꾸민 글은 믿지 않음, 저장 글의 결정성(두 프로세스·다른 TZ/언어 환경).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as e2ee from '../electron/e2ee.mjs';
import { KeyVault } from '../electron/keys.mjs';
import { Content } from '../electron/content.mjs';
import { createI18n, getLocale, koT, setLocale } from '../core/i18n/index.mjs';
import { cleanL10n, l10nLang, l10nMatches, messageText, renderL10n, sharedText, sharedTextIn, withL10n } from '../core/l10n.mjs';

const original = getLocale();
after(() => setLocale(original));

const KEY = 'games.omok.note.undoOther';
const PARAMS = { name: 'Dana' };
const KO_TEXT = 'Dana님이 방금 둔 수를 무르자고 해요';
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
  assert.deepEqual(withL10n(KO_TEXT, KEY, PARAMS), { text: KO_TEXT, l10n: { key: KEY, params: PARAMS, lang: 'ko' } });
  assert.deepEqual(withL10n(EN_TEXT, KEY, PARAMS, 'en'), { text: EN_TEXT, l10n: { key: KEY, params: PARAMS, lang: 'en' } });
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
