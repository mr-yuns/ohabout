// 웹훅·서비스 봇 카드(4.3): 한국어 글(text)은 예전과 한 글자도 같고, 번역 칸(l10n)으로 보는 사람 언어로 그려요.
// 프리셋(GitHub·GitLab·Jira·Slack·Gmail·Calendar·범용)마다 대표 이벤트를 영어(한글 없이)·한국어(예전 글)로 그리고, l10nMatches 가 참이고,
// 일정 시각이 보는 사람의 언어로 나오고, 큰 본문은 번역 칸을 버리고 한국어 글로 보이는지 봐요. 입력·예전 글은 test/support/hookCards*.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createI18n, getLocale, koT, setLocale } from '../core/i18n/index.mjs';
import { cleanL10n, l10nMatches, L10N_KEY_PREFIXES, L10N_PARAMS_MAX, messageText, renderL10n, sharedTextIn } from '../core/l10n.mjs';
import { GH_EVENT_LABEL } from '../core/hookPresets/github.mjs';
import { GL_EVENT_LABEL } from '../core/hookPresets/gitlab.mjs';
import { JIRA_EVENT_LABEL } from '../core/hookPresets/jira.mjs';
import { calendarEventText } from '../core/hookPresets/google.mjs';
import { rawCard, rawText } from '../electron/serviceBots/policy.mjs';
import { EVENT_CASES, HOOK_CASES } from './support/hookCards.mjs';

const KO = JSON.parse(readFileSync(new URL('./support/hookCardsKo.json', import.meta.url), 'utf8'));
const HANGUL = /[ㄱ-ㆎ가-힣]/;
const original = getLocale();
after(() => setLocale(original));
const en = createI18n('en').t;
// en 일정 시각: 보는 사람(이 기기)의 시간대·언어
const START = '2026-12-03T01:00:00Z';

// 카드 하나 → { text, l10n }: 웹훅은 toMessage 의 text·l10n, 연결 이벤트는 rawText·rawL10n
const cardOf = (c) => {
  const r = c.card();
  return 'rawText' in r ? { text: r.rawText, l10n: r.rawL10n } : { text: r.text, l10n: r.l10n };
};

test('한국어 글: 예전과 한 글자도 같음(웹훅 카드·연결 이벤트 카드)', () => {
  assert.ok(HOOK_CASES.length >= 25 && EVENT_CASES.length >= 40);
  for (const c of HOOK_CASES) assert.equal(cardOf(c).text, KO.hook[c.id], c.id);
  for (const c of EVENT_CASES) assert.equal(cardOf(c).text, KO.event[c.id], c.id);
});

test('번역 칸: 키는 hooks 영역, 받는 쪽 검사(cleanL10n·l10nMatches)를 통과해요(범용 글만 쓴 사람의 글 그대로라 없음)', () => {
  assert.ok(L10N_KEY_PREFIXES.includes('hooks.'));
  for (const c of [...HOOK_CASES, ...EVENT_CASES]) {
    const { text, l10n } = cardOf(c);
    if (c.id === 'generic') { assert.equal(l10n, undefined, '범용 글은 번역 칸 없음'); continue; }
    assert.ok(l10n?.key.startsWith('hooks.'), c.id);
    assert.deepEqual(cleanL10n(l10n), l10n, `${c.id}: 모양·크기`);
    assert.ok(l10nMatches(l10n, text), `${c.id}: koT(key, params) === text`);
    assert.equal(koT(l10n.key, l10n.params), text, c.id);
  }
});

test('영어: 카드마다 한글 없이(쓴 사람의 글은 그대로) 그려요', () => {
  const seen = [];
  for (const c of [...HOOK_CASES, ...EVENT_CASES]) {
    const { text, l10n } = cardOf(c);
    if (!l10n) continue;
    const out = renderL10n({ text, l10n }, en);
    assert.ok(!HANGUL.test(out), `${c.id}: ${out}`);
    if (HANGUL.test(text)) assert.notEqual(out, text, `${c.id}: 영어는 한국어 글과 달라야 해요`); // 한국어 낱말이 없는 글(push)은 두 언어가 같아요
    seen.push(out);
  }
  assert.ok(seen.length > 60);
});

test('영어 대표 글: 프리셋마다 한 줄씩', () => {
  const say = (list, id) => { const c = list.find((x) => x.id === id); const { text, l10n } = cardOf(c); return renderL10n({ text, l10n }, en); };
  assert.equal(say(HOOK_CASES, 'gh.pr.review_requested'), '🔀 acme/api#12 Fix login\nmona requested a review · reviewer lee · → main\nhttps://github.com/acme/api/pull/12');
  assert.equal(say(HOOK_CASES, 'gh.pr.opened.link-only'), '🔀 acme/api#12\nOpened it · → main\nhttps://github.com/acme/api/pull/12');
  assert.equal(say(HOOK_CASES, 'gl.mr.reviewers'), '🔀 team/app!4 Add search\nReviewers assigned · Han, seo\nhttps://gitlab.com/team/app/-/merge_requests/4');
  assert.equal(say(HOOK_CASES, 'gl.pipeline.failed'), '❌ team/app pipeline #88 failed · main\n!4 Add search\nhttps://gitlab.com/team/app/-/pipelines/88');
  assert.equal(say(HOOK_CASES, 'jira.created'), '📋 OPS-7 [Bug] Disk is full\nPark created it · assignee Lee · status In Progress\nhttps://acme.atlassian.net/browse/OPS-7');
  assert.equal(say(HOOK_CASES, 'jira.assignee.no-people'), '📋 OPS-7 [Bug] Disk is full\nThe assignee changed');
  assert.equal(say(EVENT_CASES, 'gh.tag'), '[GitHub] acme/api tag v1.2 Tag · mona\nhttps://github.com/acme/api/compare/a...b');
  assert.equal(say(EVENT_CASES, 'gh.security'), '[GitHub] acme/api security alert #4 Security alert · Bad package · mona\nhttps://github.com/acme/api/security/dependabot/4');
  assert.equal(say(EVENT_CASES, 'gl.pipeline.mr'), '[GitLab] team/app!4 Pipeline passed · Add search · kim\nhttps://gitlab.com/team/app/-/pipelines/88');
  assert.equal(say(EVENT_CASES, 'jira.transitioned'), '[Jira] OPS-7 [Bug] Status changed · Disk is full · To Do → In Progress · Park\nhttps://acme.atlassian.net/browse/OPS-7');
  assert.equal(say(EVENT_CASES, 'slack.channel'), '[Slack] #dev New message · Choi\ndeploy is ready\nhttps://acme.slack.com/archives/C01/p1');
  assert.equal(say(EVENT_CASES, 'gmail.nosubject'), '[Gmail] New email · Boss <boss@​acme.com>\nSubject: (no subject)');
  assert.equal(say(EVENT_CASES, 'cal.soon'), `[Google Calendar] Starts in 10 minutes · Weekly sync\nThu, Dec 3, 10:00 AM GMT+9\nhttps://calendar.google.com/event?eid=1`);
  assert.equal(say(EVENT_CASES, 'cal.allday'), '[Google Calendar] New invitation · Weekly sync\n2026-12-25 (all day)\nhttps://calendar.google.com/event?eid=1');
});

test('일정 시각: ko·en 모두 봇 주인 Mac 의 시간대로(en 은 시차를 함께 적고, 쓴 언어의 글로 l10nMatches)', () => {
  const ev = { summary: 'Sync', start: { dateTime: START } };
  const card = (tz, minutes = 5) => calendarEventText(ev, { kind: 'soon', tz, minutes });
  const seoul = card('Asia/Seoul');
  const ny = card('America/New_York');
  // en: 봇 주인 Mac 의 시간대와 시차(읽는 기기의 시간대·ICU 와 무관)
  assert.equal(renderL10n({ text: seoul.rawText, l10n: seoul.rawL10n }, en), '[Google Calendar] Starts in 5 minutes · Sync\nThu, Dec 3, 10:00 AM GMT+9');
  assert.equal(renderL10n({ text: ny.rawText, l10n: ny.rawL10n }, en), '[Google Calendar] Starts in 5 minutes · Sync\nWed, Dec 2, 8:00 PM GMT-5');
  assert.equal(en('hooks.when', { ms: Date.parse(START), tz: 'UTC' }), 'Thu, Dec 3, 1:00 AM UTC');
  assert.equal(en('hooks.when', { ms: Date.parse('2026-12-02T18:35:00Z'), tz: 'Asia/Kolkata' }), 'Thu, Dec 3, 12:05 AM GMT+5:30');
  assert.equal(en('hooks.when', { ms: Date.parse('2026-12-03T12:00:00Z'), tz: 'UTC' }), 'Thu, Dec 3, 12:00 PM UTC');
  assert.equal(en('hooks.when', { ms: Date.parse(START), tz: 'Not/AZone' }), '2026-12-03T01:00:00.000Z');
  for (const tz of ['Asia/Seoul', 'America/New_York', 'UTC']) {
    const r = card(tz);
    const w = sharedTextIn('en', r.rawL10n.key, r.rawL10n.params);
    assert.ok(l10nMatches(w.l10n, w.text), `en ${tz}`);
  }
  // ko: 봇 주인 Mac 의 시간대(예전 글 그대로)
  assert.match(seoul.rawText, /\n12\/3\(목\) 10:00$/);
  assert.match(ny.rawText, /\n12\/2\(수\) 20:00$/);
  // 시간대 이름이 잘못이면 ko 는 던지지 않고 ISO 시각(예전과 같음)
  assert.match(card('Not/AZone').rawText, /\n2026-12-03T01:00:00\.000Z$/);
  for (const tz of ['Asia/Seoul', 'America/New_York', 'UTC']) assert.ok(l10nMatches(card(tz).rawL10n, card(tz).rawText), tz);
  const m1 = calendarEventText(ev, { kind: 'soon', tz: 'UTC', minutes: 1 });
  assert.match(renderL10n({ text: m1.rawText, l10n: m1.rawL10n }, en), /Starts in 1 minute ·/);
});

test('ko 일정 시각은 기기·ICU 에 기대지 않고 직접 이어 붙여요(자정·정오·해 넘김·일광절약·반 시간 시간대)', () => {
  const at = (iso, tz) => koT('hooks.when', { ms: Date.parse(iso), tz, day: '' });
  assert.equal(at('2026-12-02T15:05:00Z', 'Asia/Seoul'), '12/3(목) 00:05', '자정 직후는 00 시(24 시 아님)');
  assert.equal(at('2026-12-02T14:59:00Z', 'Asia/Seoul'), '12/2(수) 23:59');
  assert.equal(at('2026-12-03T03:00:00Z', 'Asia/Seoul'), '12/3(목) 12:00', '정오');
  assert.equal(at('2026-12-31T15:00:00Z', 'Asia/Seoul'), '1/1(금) 00:00', '해 넘김');
  assert.equal(at('2026-12-31T23:59:30Z', 'UTC'), '12/31(목) 23:59', '초는 버려요');
  assert.equal(at('2027-01-01T00:00:00Z', 'UTC'), '1/1(금) 00:00');
  assert.equal(at('2026-07-01T03:30:00Z', 'America/New_York'), '6/30(화) 23:30', '일광절약');
  assert.equal(at('2026-12-03T00:00:00Z', 'Asia/Kolkata'), '12/3(목) 05:30', '반 시간 시간대');
  assert.equal(at('2026-12-03T00:00:00Z', 'Pacific/Auckland'), '12/3(목) 13:00');
  assert.equal(at('2026-03-01T00:00:00Z', 'UTC'), '3/1(일) 00:00');
  assert.equal(at('2026-12-03T00:00:00Z', 'Not/AZone'), '2026-12-03T00:00:00.000Z');
});

test('번역 칸 params 에는 한글이 없어요(이름·제목은 쓴 사람의 글, 낱말은 사전이)', () => {
  let n = 0;
  for (const c of [...HOOK_CASES, ...EVENT_CASES]) {
    const { l10n } = cardOf(c);
    if (!l10n) continue;
    for (const [k, v] of Object.entries(l10n.params)) { n += 1; if (typeof v === 'string') assert.ok(!HANGUL.test(v), `${c.id}.${k}: ${v}`); }
  }
  assert.ok(n > 300);
});

test('영어: 번호 없는 GitHub 보안 알림은 "#null" 없이', () => {
  assert.equal(en('hooks.event.github', { label: '', lk: 'security', repo: 'o/r', tail: 'null', event: 'security.alert' }), '[GitHub] o/r security alert Security alert');
  assert.equal(en('hooks.event.github', { label: '', lk: 'security', repo: 'o/r', tail: '4', event: 'security.alert' }), '[GitHub] o/r security alert #4 Security alert');
});

test('큰 본문: 번역 칸이 크기 한도를 넘으면 버리고 한국어 글이 보여요', () => {
  const text = koT('hooks.event.slack', { where: '#dev', who: '', text: 'x'.repeat(L10N_PARAMS_MAX + 10), url: '' });
  const l10n = { key: 'hooks.event.slack', params: { where: '#dev', who: '', text: 'x'.repeat(L10N_PARAMS_MAX + 10), url: '' } };
  assert.equal(cleanL10n(l10n), null);
  const msg = { kind: 'chat', body: text, l10n };
  assert.equal(messageText(msg, en), text, '번역 칸이 없는 것처럼 한국어 글');
  assert.ok(HANGUL.test(text));
  // 한도 안이면 영어로
  const small = { key: 'hooks.event.slack', params: { where: '#dev', who: '', text: 'ok', url: '' } };
  assert.equal(messageText({ kind: 'chat', body: koT(small.key, small.params), l10n: small }, en), '[Slack] #dev New message\nok');
});

test('이름표: 한국어 사전의 이벤트 이름이 hookPresets 의 이름표(화면·확인 창이 씀)와 같아요', () => {
  const card = (key, event, extra = {}) => koT(key, { label: 'x', lk: '', repo: 'x', tail: '', event, title: '', workflow: '', environment: '', labelName: '', who: '', url: '', key: 'K-1', type: '', from: '', to: '', ...extra });
  for (const [event, label] of Object.entries(GH_EVENT_LABEL)) assert.equal(card('hooks.event.github', event), `[GitHub] x ${label}`, event);
  for (const [event, label] of Object.entries(GL_EVENT_LABEL)) assert.equal(card('hooks.event.gitlab', event), `[GitLab] x ${label}`, event);
  for (const [event, label] of Object.entries(JIRA_EVENT_LABEL)) assert.match(card('hooks.event.jira', event), new RegExp(`^\\[Jira\\] K-1 ${label}`), event);
  // 영어 이름표도 모든 이벤트에 있어요(없으면 이벤트 코드가 그대로 보임)
  for (const event of Object.keys(GH_EVENT_LABEL)) assert.ok(!en('hooks.event.github', { label: 'x', event }).includes(event) || event === 'push', event);
  for (const event of Object.keys(GL_EVENT_LABEL)) assert.ok(!en('hooks.event.gitlab', { label: 'x', event }).includes(event) || event === 'push', event);
  for (const event of Object.keys(JIRA_EVENT_LABEL)) assert.ok(!en('hooks.event.jira', { key: 'K-1', event }).includes(event), event);
});

test('모르는 코드·빈 칸은 던지지 않고 그대로 보여요(다른 기기가 보낸 번역 칸)', () => {
  assert.equal(en('hooks.hook.github.pr', { repo: 'o/r', number: 1, title: '', who: '', action: 'zz', reviewer: '', base: '', url: '' }), '🔀 o/r#1\nZz');
  assert.equal(koT('hooks.hook.github.pr', { repo: 'o/r', number: 1, title: '', who: '', action: 'zz', reviewer: '', base: '', url: '' }), '🔀 o/r#1\nzz');
  assert.equal(en('hooks.event.github', { label: 'o/r#1', lk: 'constructor', event: 'toString' }), '[GitHub] o/r#1 toString');
});

test('그대로 올리기(Mac): rawCard 는 text 와 맞는 번역 칸만 함께 줘요', () => {
  const c = EVENT_CASES.find((x) => x.id === 'gh.pr.opened').card();
  const payload = { kind: 'event', rawText: c.rawText, rawL10n: c.rawL10n };
  assert.deepEqual(rawCard(payload), { text: c.rawText, l10n: c.rawL10n });
  assert.equal(rawText(payload), c.rawText);
  // 서버가 만든 본문이라 다시 확인: 글과 다른 번역 칸·모르는 키·잘못된 모양은 버려요
  assert.deepEqual(rawCard({ ...payload, rawText: `${c.rawText}!` }), { text: `${c.rawText}!` });
  assert.deepEqual(rawCard({ ...payload, rawL10n: { key: 'notes.files.count', params: { n: 3 } } }), { text: c.rawText });
  assert.deepEqual(rawCard({ ...payload, rawL10n: { key: 'hooks.event.nope', params: {} } }), { text: c.rawText });
  assert.deepEqual(rawCard({ ...payload, rawL10n: { key: c.rawL10n.key, params: { ...c.rawL10n.params, extra: {} } } }), { text: c.rawText });
  assert.deepEqual(rawCard({ kind: 'event', rawText: 'CI 실패: main' }), { text: 'CI 실패: main' });
  assert.deepEqual(rawCard(null), { text: '' });
  // 웹훅 원본에서(서버가 본문 그대로 넘긴 것): toMessage 의 번역 칸
  const h = HOOK_CASES.find((x) => x.id === 'jira.status');
  const got = rawCard({ source: 'jira', share: h.hook.share, headers: h.headers, body: h.body });
  assert.equal(got.text, KO.hook['jira.status']);
  assert.equal(got.l10n.key, 'hooks.hook.jira.status');
  assert.deepEqual(rawCard({ source: 'generic', body: { text: 'hi' } }), { text: 'hi' });
  assert.deepEqual(rawCard({ source: 'github', headers: { 'x-github-event': 'ping' }, body: {} }), { text: '' });
});
