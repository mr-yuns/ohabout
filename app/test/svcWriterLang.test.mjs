// 8.3c: 서비스 봇이 방·실행 기록에 남기는 글은 쓴 사람(이 Mac)의 언어로 저장해요(lang 을 함께). ko 로 쓰면 예전 글과 한 글자도 같아요.
// 웹훅 그대로 올리기 카드(hookPresets toMessage·rawCard), Gmail·Calendar 곳 이름표, 진행 카드의 칩·걸린 시간·덧붙임 글.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createI18n, getLocale, koT, setLocale, t } from '../core/i18n/index.mjs';
import { cleanL10n, l10nMatches } from '../core/l10n.mjs';
import { toMessage } from '../core/hookPresets/events.mjs';
import { gmailEventText } from '../core/hookPresets/google.mjs';
import { rawCard } from '../electron/serviceBots/policy.mjs';
import { chips, noteText, took } from '../electron/serviceBots/post.mjs';
import { cardOf } from '../src/lib/serviceBots.js';
import en from '../core/i18n/en/agents.mjs';

const original = getLocale();
after(() => setLocale(original));
const HANGUL = /[가-힣]/;
const as = (lang, fn) => { const was = getLocale(); setLocale(lang); try { return fn(); } finally { setLocale(was); } };
const hook = { source: 'github' };
const headers = { 'x-github-event': 'pull_request' };
const body = { action: 'opened', repository: { full_name: 'acme/api' }, sender: { login: 'kim' }, pull_request: { number: 7, title: 'Fix login', html_url: 'https://github.com/acme/api/pull/7', base: { ref: 'main' } } };

test('웹훅 카드: en 으로 쓰면 영어 글 + lang en, ko 로 쓰면 예전 글(koT)과 같아요', async () => {
  const en = as('en', () => toMessage(hook, headers, body));
  assert.equal(en.l10n.lang, 'en');
  assert.doesNotMatch(en.text, HANGUL);
  assert.ok(l10nMatches(cleanL10n(en.l10n), en.text));
  // ko 로 보는 사람은 번역 칸으로 한국어를 다시 그려요
  assert.equal(createI18n('ko').t(en.l10n.key, en.l10n.params), koT(en.l10n.key, en.l10n.params));
  assert.match(koT(en.l10n.key, en.l10n.params), HANGUL);
  const ko = as('ko', () => toMessage(hook, headers, body));
  assert.equal(ko.text, koT(ko.l10n.key, ko.l10n.params));
  assert.equal(ko.l10n.lang, 'ko');
  // 그대로 올리기(policy.rawCard)는 en 으로 잠긴 재료도 맞는 글로 받아 함께 올려요
  const posted = as('en', () => rawCard({ source: 'github', headers, body }));
  assert.equal(posted.text, en.text);
  assert.equal(posted.l10n?.lang, 'en');
  // 서버가 봇 주인 언어(en)로 다시 그려 봉한 이벤트 본문(kind 'event'): 맞는 en 재료는 받아 함께 올려요
  const { sharedTextIn } = await import('../core/l10n.mjs');
  const ev = sharedTextIn('en', 'hooks.event.slack', { where: '#general', who: 'Kim', text: 'build broke', url: '' });
  const evCard = rawCard({ kind: 'event', rawText: ev.text, rawL10n: ev.l10n });
  assert.equal(evCard.text, ev.text);
  assert.deepEqual(evCard.l10n, ev.l10n);
  // 글과 재료가 다르면(꾸민 글) 재료를 버려요
  assert.equal(rawCard({ kind: 'event', rawText: 'forged', rawL10n: en.l10n }).l10n, undefined);
});

test('Gmail 곳 이름표·그대로 올리기 글: 쓴 사람 언어로 저장하고 재료는 그대로', () => {
  const en = as('en', () => gmailEventText({ subject: 'Weekly', from: 'a@b' }));
  assert.equal(en.label, 'Email ‘Weekly’');
  assert.deepEqual(en.labelL10n, { key: 'hooks.extLabel.gmail', params: { subject: 'Weekly', none: false } });
  assert.equal(en.rawL10n.lang, 'en');
  assert.doesNotMatch(en.rawText, HANGUL);
  assert.match(en.text, /보낸 사람/, 'AI 자료는 한국어 그대로'); // hangul-ok: AI 자료 확인
  const ko = as('ko', () => gmailEventText({ subject: 'Weekly', from: 'a@b' }));
  assert.equal(ko.label, '이메일 ‘Weekly’');
  assert.equal(ko.rawText, koT(ko.rawL10n.key, ko.rawL10n.params));
});

test('진행 카드의 칩·걸린 시간·덧붙임: 쓴 사람 언어, ko 는 예전 글 그대로', () => {
  const c = { pr: { number: 12, url: 'https://x/pr/12' }, files: 3, ms: 65000 };
  assert.equal(as('ko', () => chips(c)), koT('notes.svc.chips', { pr: 12, url: 'https://x/pr/12', branch: '', files: 3, ms: 65000 }));
  assert.doesNotMatch(as('en', () => chips(c)), HANGUL);
  assert.equal(as('ko', () => took(65000)), koT('notes.svc.took', { ms: 65000 }));
  assert.doesNotMatch(as('en', () => took(65000)), HANGUL);
  const o = { reply: { reply: 'sent', rSrc: 'mail' } };
  assert.equal(as('ko', () => noteText(o)), '그 이메일에 답했어요.');
  assert.equal(as('en', () => noteText(o)), 'Replied on that email.');
});

test('en 으로 잠근 진행 카드: ko 화면은 번역 칸으로 다시 그려요(글과 재료가 맞는지는 content.mjs openMessage 가 먼저 봐요)', async () => {
  const { cardNote } = await import('../electron/serviceBots/post.mjs');
  const n = as('en', () => cardNote({ state: 'done', result: '@suggested', rN: 2 }));
  assert.equal(n.text, 'Left 2 suggestions.');
  assert.equal(n.l10n.lang, 'en');
  assert.equal(as('ko', () => cardOf(n.text, {}, n.l10n).text), '제안 2개를 남겼어요.');
  assert.ok(l10nMatches(cleanL10n(n.l10n), n.text));
  assert.equal(l10nMatches(cleanL10n(n.l10n), 'Forged'), false);
});

test('진행 줄: 진행 키는 코드로 잠가 보는 사람 언어로 그려요(D-16), 키 없는 글은 그대로', async () => {
  const { progressStep } = await import('../electron/serviceBots/runner.mjs');
  const { cardNote } = await import('../electron/serviceBots/post.mjs');
  const code = as('en', () => progressStep('Writing the answer', { key: 'agents.progress.writing', params: {}, kind: 'status' }));
  assert.equal(code, '@pg:writing:');
  const mcp = as('ko', () => progressStep('x', { key: 'agents.progress.mcpTool', params: { server: 'my:srv' }, kind: 'tool' }));
  assert.equal(mcp, '@pg:mcpTool:my%3Asrv');
  assert.equal(progressStep('옛 글', { key: null, params: {} }), '옛 글');
  assert.equal(progressStep('plain text'), 'plain text');
  // 영어로 쓴 카드를 한국어로 보면 한국어, 쓴 쪽은 영어
  const n = as('en', () => cardNote({ state: 'running', step: mcp, steps: [code] }));
  assert.match(n.text, /Using the my:srv tool/);
  assert.doesNotMatch(n.text, HANGUL);
  assert.ok(l10nMatches(cleanL10n(n.l10n), n.text));
  const view = as('ko', () => cardOf(n.text, { state: 'running' }, n.l10n));
  assert.equal(view.state, 'running');
  assert.match(view.step, /my:srv 도구를 쓰고 있어요/);
  assert.deepEqual(view.steps, [], '상태뿐인 걸음(답을 쓰는 중)은 끝난 일로 보이지 않아요');
  const after = as('en', () => cardNote({ state: 'running', step: code, steps: [mcp] }));
  assert.match(as('ko', () => cardOf(after.text, { state: 'running' }, after.l10n)).steps[0], /my:srv.*사용함/, '끝난 걸음은 지난 말로');
  // 알 수 없는 이름은 빈 줄이 아니라 일반 진행 줄('일하는 중'·'Working')
  assert.equal(as('en', () => t('notes.svc.step', { step: '@pg:nope:' })), 'Working');
  assert.equal(koT('notes.svc.step', { step: '@pg:nope:' }), '일하는 중');
  assert.equal(koT('notes.svc.step', { step: '@pg:writing:' }), '답을 쓰고 있어요');
  // 모든 agents.progress 키가 두 사전에서 @pg 로 같은 글을 줘요(손복사 없이 사전에서 만듦)
  for (const lang of ['en', 'ko']) {
    const tr = createI18n(lang).t;
    for (const k of Object.keys(en.progress)) assert.equal(tr('notes.svc.step', { step: `@pg:${k}:${encodeURIComponent('x:y')}` }), tr(`agents.progress.${k}`, { server: 'x:y', name: 'x:y' }), `${lang} ${k}`);
  }
  // 짝 글자(이모지)가 40자 경계에 걸려도 던지지 않아요
  const emoji = progressStep('x', { key: 'agents.progress.usingTool', params: { name: `${'a'.repeat(39)}😀tail` } });
  assert.match(emoji, /^@pg:usingTool:a{39}%F0%9F%98%80$/);
});

test('번역 칸이 있는 영어 카드는 글자 말풍선이 아니라 카드로 그려요(D-18)', async () => {
  const { cardNote } = await import('../electron/serviceBots/post.mjs');
  const n = as('en', () => cardNote({ state: 'running', step: '@work', steps: ['@prepare'] }));
  assert.doesNotMatch(n.text, HANGUL);
  for (const lang of ['en', 'ko']) {
    const v = as(lang, () => cardOf(n.text, { state: 'running' }, n.l10n));
    assert.equal(v.state, 'running', lang);
    assert.ok(v.step, lang);
  }
  // 번역 칸이 떨어지면(실행 상태도 없을 때) 영어 글은 한국어 표지를 못 읽으므로 안전하게 글자 말풍선
  const lost = as('en', () => cardOf(n.text, null, null));
  assert.equal(lost.state, 'plain');
  assert.equal(lost.text, n.text);
});
