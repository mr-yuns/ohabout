// 봇의 진행 카드(S2B-33·36): 채널 카드의 끝난 걸음은 지난 말로, 목록·알림의 한 줄은 그림·개발 용어 없이 봇 이름과 지금 상태만
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createI18n, getLocale, setLocale } from '../core/i18n/index.mjs';
import { l10nMatches, messageText, sharedTextIn } from '../core/l10n.mjs';
import { cardLine, messagePreview, plainPreview } from '../core/notificationPreview.mjs';
import { cardNote } from '../electron/serviceBots/post.mjs';
import { cardOf } from '../src/lib/serviceBots.js';
import { roomPreview as macPreview } from '../src/lib/homeBoard.js';

const ko = createI18n('ko').t, en = createI18n('en').t;
const card = (lang, kind, params = {}, more = {}) => ({ ...sharedTextIn(lang, `notes.svc.card.${kind}`, params), ...more });
const last = (n, more = {}) => ({ id: 9, kind: 'chat', authorName: '나주인', authorIsAi: true, svcName: '저장소 지기', body: n.text.replace(/\s+/g, ' ').trim(), l10n: n.l10n, ...more });
const inLocale = (lang, fn) => { const was = getLocale(); setLocale(lang); try { return fn(); } finally { setLocale(was); } };
const roomPreview = (r, t = ko) => inLocale(t === en ? 'en' : 'ko', () => macPreview(r)); // Mac 목록 줄은 지금 화면 언어로

test('채널 카드: 지금 하는 일만 "~하는 중", 끝난 걸음은 지난 말. 개발 용어와 상태뿐인 걸음은 없어요', () => {
  const n = card('ko', 'running', { step: '@pg:runCommand', s1: '@prepare', s2: '@worktree', s3: '@allowed' });
  const view = inLocale('ko', () => cardOf(n.text, { state: 'running' }, n.l10n));
  assert.deepEqual(view.steps, ['작업 폴더를 만듦', '주인이 허용함']);
  assert.equal(view.step, '명령을 실행하고 있어요');
  const enView = inLocale('en', () => cardOf(n.text, { state: 'running' }, n.l10n));
  assert.deepEqual(enView.steps, ['Created a working folder', "Got the owner's approval"]);
  for (const s of [n.text, ...view.steps, ...enView.steps]) assert.doesNotMatch(s, /worktree/i);
});

test('개발 용어를 뺀 뒤에도 옛 앱이 올린 카드의 번역 칸을 받아요', () => {
  for (const [lang, key, params, now, was] of [
    ['ko', 'running', { step: '@worktree' }, '작업 폴더를 만드는 중', '작업 폴더(worktree)를 만드는 중'],
    ['en', 'running', { step: '@worktree' }, 'Creating a working folder', 'Creating a working folder (worktree)'],
    ['ko', 'needsOwner', { wait: '@gmailSend' }, '이메일 보내기', '이메일 보내기(gmail_send)'],
    ['en', 'needsOwner', { wait: '@gmailSend' }, 'Send email', 'Send email (gmail_send)'],
  ]) {
    const n = card(lang, key, params);
    assert.ok(n.text.includes(now) && !n.text.includes(was), n.text);
    assert.equal(l10nMatches(n.l10n, n.text), true);
    assert.equal(l10nMatches(n.l10n, n.text.replace(now, was)), true, `${lang} 옛 글`);
    assert.equal(l10nMatches(n.l10n, n.text.replace(now, `${was}!`)), false, '비슷한 다른 글은 받지 않아요');
  }
});

test('목록 한 줄: 봇 이름과 상태만. 그림·"서비스 봇"이 없어요(ko·en, 이미 저장된 글도)', () => {
  const room = (m) => ({ id: 1, dm: false, unread: 1, last: m });
  const wait = card('ko', 'needsOwner', { wait: '@pcWork' });
  assert.match(wait.text, /🟠.*서비스 봇 PC 작업/s, '잠근 글은 옛 앱이 읽는 모양 그대로');
  assert.equal(roomPreview(room(last(wait)), ko), '저장소 지기: 주인의 확인을 기다려요');
  assert.equal(roomPreview(room(last(wait)), en), "저장소 지기: Waiting for the owner's approval");
  assert.equal(roomPreview(room(last(wait, { l10n: undefined }))), '저장소 지기: 주인의 확인을 기다려요', '번역 칸이 없는 옛 글');
  const run = card('ko', 'running', { step: '@pg:runCommand', s1: '@worktree' });
  assert.equal(roomPreview(room(last(run)), ko), '저장소 지기: 일하는 중 · 명령을 실행하고 있어요');
  assert.equal(roomPreview(room(last(run, { body: '⏳ 일하는 중 · 작업 폴더(worktree)를 만드는 중 · 준비하는 중', l10n: undefined }))), '저장소 지기: 일하는 중 · 작업 폴더(worktree)를 만드는 중');
  for (const [kind, params] of [['cancelled'], ['requeued'], ['failed', { code: 'run_error' }]]) for (const t of [ko, en]) {
    const line = roomPreview(room(last(card('ko', kind, params))), t);
    assert.match(line, /^저장소 지기: [\p{L}]/u, line);
  }
});

test('봇의 답과 사람의 글은 그림까지 그대로예요', () => {
  const done = card('ko', 'done', { result: '❌ 시험 세 개가 떨어졌어요 · 확인해 주세요' });
  assert.equal(roomPreview({ last: last(done) }, ko), '저장소 지기: ❌ 시험 세 개가 떨어졌어요 · 확인해 주세요');
  const said = '🟠 주인의 확인을 기다려요 · 다들 봐 주세요';
  assert.equal(cardLine({ authorName: '이동료' }, said), said);
  assert.equal(roomPreview({ last: { id: 1, kind: 'chat', authorName: '이동료', body: said } }, ko), `이동료: ${said}`);
  assert.equal(roomPreview({ last: { id: 1, kind: 'chat', authorName: '나주인', authorIsAi: true, authorBotAlias: '도우미', body: '끝' } }, ko), '도우미: 끝');
});

test('알림·스레드 한 줄도 같아요', () => {
  const m = { ...last(card('ko', 'needsOwner', { wait: '@pcWork' })), meta: { svcBot: { id: 4, name: '저장소 지기' } } };
  assert.doesNotMatch(String(messagePreview(m, ko)), /🟠|서비스 봇/);
  assert.match(String(messagePreview(m, ko)), /주인의 확인을 기다려요/);
  assert.equal(plainPreview(cardLine(m, messageText(m, en))), "Waiting for the owner's approval");
});

test('실행기가 만드는 카드 글도 같은 길로 지나가요', () => {
  const n = cardNote({ state: 'needs_owner', waitFor: '@pcWork' });
  assert.equal(cardLine({ svcName: '저장소 지기', l10n: n.l10n }, n.text), '주인의 확인을 기다려요');
});
