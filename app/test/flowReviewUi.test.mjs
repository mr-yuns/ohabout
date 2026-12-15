// 다시 검토 카드(FlowReview.jsx)·협의 요청 카드(ConsultCard.jsx)·고르기 줄의 [다시 검토]·결정 내보내기의 chosen. 순수 그리기 검사(esbuild + renderToStaticMarkup).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createI18n } from '../core/i18n/index.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = fs.mkdtempSync(path.join(here, '.tmp-flow-review-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };

const out = path.join(dir, 'bundle.mjs');
await build({
  stdin: {
    contents: "export { ReviewCard, ReviewSection } from './src/components/FlowReview.jsx'; export { ConsultDraft, ConsultAnswer, consultAnswerArgs, consultAnswerErrorKey, consultErrorKey } from './src/components/ConsultCard.jsx'; export { PickBar } from './src/components/Room.jsx'; export { outcomeLabel, OUTCOME_TONE } from './src/lib/format.js'; export { I18nProvider } from './src/lib/i18n.jsx';",
    resolveDir: path.join(here, '..'), loader: 'js',
  },
  outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.css': 'empty', '.png': 'dataurl' },
});
const { ReviewCard, ReviewSection, ConsultDraft, ConsultAnswer, consultAnswerArgs, consultAnswerErrorKey, consultErrorKey, PickBar, outcomeLabel, OUTCOME_TONE, I18nProvider } = await import(pathToFileURL(out).href);
const ko = createI18n('ko').t;
const en = createI18n('en').t;
const R = (k, p) => ko(`flow.review.${k}`, p);
const C = (k, p) => ko(`flow.consult.${k}`, p);
const wrap = (el, locale = 'ko') => renderToStaticMarkup(React.createElement(I18nProvider, { locale }, el));
const buttons = (html) => (html.match(/<button/g) || []).length;

const stages = [{ id: 's1', label: '기획' }, { id: 's2', label: '개발' }];
const members = [{ userId: 1, name: '김기획', role: '기획' }, { userId: 2, name: '박디자인', role: '디자인' }, { userId: 3, name: '이개발', role: '개발' }];
const flow = { brief: { sources: [{ id: 'S1', kind: 'file', title: '회의록.md' }] } };
const review = {
  status: 'shown', logId: 'L1', at: 1, basis: 'B1', basisAt: '2026-12-07T01:00:00.000Z', picked: 2, newSources: ['https://a.example/x', '회의록.md'],
  changes: [
    { section: 'requirements', op: 'add', before: '', after: '로그인 화면 추가', quotes: [{ src: 'S1', text: '로그인이 필요해요' }], certainty: 'sure' },
    { section: 'decided', op: 'change', before: '두 단계', after: '세 단계', quotes: [], certainty: 'guess' },
    { section: 'gaps', op: 'remove', before: '일정 미정', after: '', quotes: [{ src: 'S1', text: '다음 주에 끝내요' }], certainty: 'sure' },
  ],
  directionDiff: null, none: false, consultId: null, staleTasks: [], solo: false, offer: null,
};
const rc = (props, locale) => wrap(React.createElement(ReviewCard, { roomId: 1, review, flow, stages, members, onToast() {}, ...props }), locale);

test('pick bar shows 다시 검토 only with flow+brief', () => {
  const pb = (p) => wrap(React.createElement(PickBar, { count: 2, aiBlock: '', askBlock: '', onAskAi() {}, onAskPerson() {}, onCopy() {}, onCancel() {}, ...p }));
  const on = pb({ onReview() {}, reviewBlock: '' });
  assert.ok(on.includes(`>${R('pickAction')}<`) || on.includes(R('pickAction')));
  assert.ok(!/<button[^>]*aria-disabled="true"[^>]*>(?:(?!<\/button>).)*다시 검토/.test(on), '켜져 있어요');
  const off = pb({ onReview() {}, reviewBlock: R('pickNote') });
  assert.ok(/aria-disabled="true"[^>]*>(?:(?!<\/button>).)*다시 검토/.test(off));
  assert.ok(off.includes(R('pickNote')), 'pickNote 줄');
  assert.ok(!pb({}).includes(R('pickAction')), '흐름 없는 채널에는 단추 자체가 없어요');
});

test('review card pinned below direction card', () => {
  const src = fs.readFileSync(path.join(here, '../src/components/InfoPanel.jsx'), 'utf8');
  const at = (s) => src.indexOf(s);
  assert.match(src, /<section id="info-review" data-sim-pin>/);
  assert.ok(at('id="info-direction"') > 0 && at('id="info-direction"') < at('id="info-review"') && at('id="info-review"') < at('<FlowStartRow'));
});

test('header and rows show op, source chip, guess; direction diff block', () => {
  const html = rc({});
  for (const s of [R('title'), R('compared', { time: '' }).slice(0, 4), R('picked', { n: 2 }), R('newSources', { n: 2 }), '로그인 화면 추가', '세 단계', '두 단계', '일정 미정', R('added'), R('removed'), R('changed'), R('guess'), '회의록.md']) assert.ok(html.includes(s), s);
  assert.ok(html.includes('>+<') && html.includes('>−<') && html.includes('>~<'), 'op 표시 + − ~');
  assert.equal((html.match(/evidence-chip/g) || []).length >= 2, true, '근거 칩');
  const diff = rc({ review: { ...review, directionDiff: [{ stageId: 's1', field: 'produce', says: '시안 3개', quote: '세 개 보여 줘요', src: 'S1', certainty: 'sure' }] } });
  assert.ok(diff.includes(R('directionDiff')) && diff.includes('시안 3개') && diff.includes('기획'));
  assert.ok(diff.includes(R('askDirection')) && !diff.includes(R('soloDirection')));
  assert.ok(!html.includes(R('directionDiff')), '다른 점이 없으면 블록 없음');
});

test('buttons: accept · askDirection · makeConsult · close', () => {
  const html = rc({ review: { ...review, consultId: 'D1', directionDiff: [{ stageId: 's1', field: 'produce', says: 'x', quote: 'y', certainty: 'guess' }] }, consults: [{ id: 'D1', status: 'draft' }] });
  for (const s of [R('accept'), R('askDirection'), R('makeConsult'), ko('common.close')]) assert.ok(html.includes(`>${s}<`), s);
  const order = [R('accept'), R('askDirection'), R('makeConsult'), ko('common.close')].map((s) => html.indexOf(`>${s}<`));
  assert.ok(order.every((i, n) => n === 0 || i > order[n - 1]), `차례 ${order}`);
});

test('noChange/alreadyIn: one line, no accept', () => {
  for (const [status, key] of [['none', 'noChange'], ['alreadyIn', 'alreadyIn']]) {
    const html = rc({ review: { ...review, status, changes: [], none: true } });
    assert.ok(html.includes(R(key)), key);
    assert.ok(!html.includes(R('accept')) && !html.includes(R('makeConsult')), '받기 없음');
  }
  assert.ok(rc({ review: { ...review, status: 'failed' } }).includes(R('failed')));
  assert.ok(rc({ review: { ...review, status: 'running' } }).includes(R('running')));
});

test('review card has no post control (decision 2)', () => {
  const html = rc({ review: { ...review, consultId: 'D1', directionDiff: [] } });
  assert.ok(!/<textarea|<input/.test(html), '글을 입력하는 칸 없음');
  const src = fs.readFileSync(path.join(here, '../src/components/FlowReview.jsx'), 'utf8');
  assert.ok(!/postMessage|messageSend|sendMessage|'POST'|flowReviewPost/.test(src), '검토 글을 올리는 길 없음');
  assert.ok(!/window\.room\.api\(/.test(src));
});

test('solo shows soloDirection only', () => {
  const diff = [{ stageId: 's1', field: 'produce', says: 'x', quote: 'y', certainty: 'sure' }];
  const html = rc({ review: { ...review, solo: true, directionDiff: diff } });
  assert.ok(html.includes(R('soloDirection')) && !html.includes(R('askDirection')));
  assert.ok(!html.includes(R('makeConsult')), '혼자인 채널에는 협의 요청 없음');
});

test('offer button: 받은 답으로 다시 검토', () => {
  const html = wrap(React.createElement(ReviewSection, { roomId: 1, review: { status: null, offer: { questionId: 5, decisionMsgId: 9 } }, consults: [], flow, stages, members, me: { id: 1 }, onToast() {} }));
  assert.ok(html.includes(`>${R('fromAnswer')}<`));
  assert.equal(wrap(React.createElement(ReviewSection, { roomId: 1, review: null, consults: [], flow, stages, members, me: { id: 1 } })), '');
});

test('stale tasks line', () => {
  assert.ok(rc({ review: { ...review, staleTasks: ['로그인 만들기'] } }).includes('로그인 만들기'));
});

const draft = { id: 'D1', status: 'draft', to: 3, overdue: false, hinted: false, hint: null, named: 3, namedName: '이개발', emptySeat: false, solo: false, noGrounds: false, issue: '화면 수가 달라요', why: '회의록과 다르게 적혀 있어요', options: [{ label: 'A', text: '두 화면', impact: '일정 그대로' }, { label: 'B', text: '세 화면', impact: '하루 늘어요' }], quotes: [{ src: 'S1', text: '두 개면 돼요' }], stageId: 's1', dueAt: null, origin: 'review' };
const cd = (d, p, locale) => wrap(React.createElement(ConsultDraft, { roomId: 1, draft: { ...draft, ...d }, flow, stages, members, me: { id: 1 }, onToast() {}, ...p }), locale);

test('consult draft shows deciderHint; send disabled on empty seat until picked', () => {
  const html = cd({});
  for (const s of [C('draftTitle'), '화면 수가 달라요', '회의록과 다르게 적혀 있어요', C('option', { label: 'A' }), '두 화면', '일정 그대로', '세 화면', C('send'), C('discard'), C('edit'), C('to', { name: '이개발' })]) assert.ok(html.includes(s), s);
  const hinted = cd({ hinted: true, hint: { named: '이개발', decider: '박디자인' }, to: 2 });
  assert.ok(hinted.includes(C('deciderHint', { named: '이개발', decider: '박디자인' })));
  const empty = cd({ emptySeat: true, to: null, namedName: '' });
  assert.ok(empty.includes(C('emptySeat')));
  assert.match(empty, /<button[^>]*disabled=""[^>]*>[^<]*(?:<[^>]+>)*[^<]*보내기/, '빈 자리면 보내기가 꺼져 있어요');
  assert.ok(empty.includes(C('pickToPlaceholder')) && empty.includes('박디자인'), '받을 사람 고르는 목록');
  const sendOf = (h) => /<button([^>]*)>(?:(?!<\/button>).)*?보내기/s.exec(h)[1];
  assert.ok(/disabled/.test(sendOf(empty)) && !/disabled/.test(sendOf(html)));
});

test('solo and self consult drafts: to me, no empty-seat line or picker, send on; an empty seat still blocks', () => {
  const sendOf = (h) => /<button([^>]*)>(?:(?!<\/button>).)*?보내기/s.exec(h)[1];
  const alone = [members[0]];
  for (const [flags, props] of [[{ solo: true }, { members: alone }], [{ self: true }, {}]]) {
    for (const [loc, tr] of [['ko', ko], ['en', en]]) {
      const html = cd({ ...flags, to: null, named: null, namedName: '' }, props, loc);
      const name = JSON.stringify(flags);
      assert.ok(!html.includes(tr('flow.consult.emptySeat')), `${name} ${loc}: no empty-seat line`);
      assert.ok(!html.includes(tr('flow.consult.pickToPlaceholder')) && !/<select/.test(html), `${name} ${loc}: no recipient picker`);
      assert.equal(html.includes(tr('flow.consult.changeTo')), !!flags.self, `${name} ${loc}: [받는 사람 바꾸기] only when someone else is here (M1)`);
      assert.ok(!html.includes(tr('flow.consult.due')) && !/type="date"/.test(html), `${name} ${loc}: no due date for my own list (M4)`);
      assert.ok(html.includes(tr('flow.consult.to', { name: tr('flow.panel.me') })), `${name} ${loc}: says it goes to me`);
      const send = /<button([^>]*)>(?:(?!<\/button>).)*?(?:보내기|Send)/s.exec(html)[1];
      assert.ok(!/disabled/.test(send), `${name} ${loc}: send is on`);
    }
  }
  const empty = cd({ emptySeat: true, to: null, namedName: '' });
  assert.ok(empty.includes(C('emptySeat')) && /disabled/.test(sendOf(empty)) && empty.includes(C('pickToPlaceholder')), 'an empty seat is unchanged');
  assert.ok(cd({}).includes(C('due')), 'a normal draft keeps the due date');
  // M3: an empty seat with nobody else to pick goes to me (the main process takes the solo path for it)
  const lonely = cd({ emptySeat: true, to: null, namedName: '' }, { members: alone });
  assert.ok(!lonely.includes(C('emptySeat')) && !/disabled/.test(sendOf(lonely)) && lonely.includes(C('to', { name: ko('flow.panel.me') })));
  const joined = cd({ solo: true, to: null, named: null, namedName: '' });
  assert.ok(joined.includes(C('pickToPlaceholder')) && /disabled/.test(sendOf(joined)), 'someone joined since the solo draft: pick a member as before');
});

test('noGrounds draft shows the notice and passes noGroundsShown in the send call', () => {
  const html = cd({ noGrounds: true, quotes: [], why: '' });
  assert.ok(html.includes(C('noGrounds')));
  assert.ok(!cd({}).includes(C('noGrounds')));
  const src = fs.readFileSync(path.join(here, '../src/components/ConsultCard.jsx'), 'utf8');
  assert.match(src, /noGroundsShown: true/);
});

test('draft send calls flowConsultSend with the picked seat', async () => {
  // 그리기만으로는 눌러 볼 수 없어, 보내는 함수를 따로 꺼내 검사해요.
  const { consultSendArgs } = await import(pathToFileURL(await (async () => {
    const o = path.join(dir, 'args.mjs');
    await build({ entryPoints: [path.join(here, '../src/components/ConsultCard.jsx')], outfile: o, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.css': 'empty', '.png': 'dataurl' } });
    return o;
  })()).href);
  assert.deepEqual(consultSendArgs({ ...draft, noGrounds: true }, { to: 3, due: '', edits: null }), ['D1', 3, null, { noGroundsShown: true }]);
  assert.deepEqual(consultSendArgs(draft, { to: null, due: '2026-12-20', edits: { issue: '다른 말' } }), ['D1', null, new Date(2026, 11, 20, 23, 59, 59).toISOString(), { issue: '다른 말' }]);
});

const q = (o = {}) => ({ id: 77, kind: 'question', authorId: 1, targetUserId: 2, meta: { needsDecision: true, dueAt: null, consult: { issue: '화면 수가 달라요', why: '', options: [{ label: 'A', text: '두 화면', impact: '일정 그대로' }, { label: 'B', text: '세 화면', impact: '' }], quotes: [], stageId: 's1' } }, ...o });
const ca = (props, locale) => wrap(React.createElement(ConsultAnswer, { roomId: 1, m: q(), user: { id: 2 }, members, state: 'open', onToast() {}, ...props }), locale);

test('answer view only for addressee; other needs reason', () => {
  const mine = ca({});
  for (const s of ['두 화면', '일정 그대로', '세 화면', C('other'), C('sendAnswer')]) assert.ok(mine.includes(s), s);
  assert.equal((mine.match(/type="radio"/g) || []).length, 3, 'A·B·둘 다 아님');
  assert.ok(/<button[^>]*disabled/.test(mine), '고르기 전에는 보내기가 꺼져 있어요');
  assert.ok(!/<textarea/.test(mine), '둘 다 아님을 고르기 전에는 이유 칸 없음');
  const other = ca({ initial: { choice: 'other', note: '' } });
  assert.ok(other.includes(C('otherReason')) && /<button[^>]*disabled[^>]*>[^<]*<?[^>]*>?[^<]*답 보내기/.test(other) || /disabled=""[^>]*>답 보내기/.test(other));
  const withReason = ca({ initial: { choice: 'other', note: '다음 주에 정해요' } });
  assert.ok(!/disabled=""[^>]*>답 보내기/.test(withReason));
  const others = ca({ user: { id: 3 } });
  assert.ok(others.includes(C('waiting', { name: '박디자인' })));
  assert.ok(!others.includes('두 화면') && !others.includes(C('sendAnswer')) && buttons(others) === 0);
  const asker = ca({ user: { id: 1 } });
  assert.ok(asker.includes(C('waiting', { name: '박디자인' })) && buttons(asker) === 0);
});

test('overdue → reask; closed → no buttons', () => {
  const past = q({ meta: { ...q().meta, dueAt: '2020-01-01T00:00:00.000Z' } });
  const asker = ca({ m: past, user: { id: 1 } });
  assert.ok(asker.includes(C('overdue')) && asker.includes(C('reask')));
  assert.ok(!ca({ m: past, user: { id: 3 } }).includes(C('reask')), '다른 사람은 다시 묻지 못해요');
  assert.ok(!ca({ m: past, user: { id: 1 }, state: 'answered' }).includes(C('reask')));
  for (const user of [{ id: 1 }, { id: 2 }, { id: 3 }]) {
    const closed = ca({ user, state: 'closed' });
    assert.ok(closed.includes(C('closed')) && buttons(closed) === 0, `닫힘 ${user.id}`);
  }
  const server = ca({ m: q({ meta: { needsDecision: true, consult: true, closedByServer: true } }), user: { id: 2 }, state: 'open' });
  assert.ok(server.includes(C('closed')) && buttons(server) === 0);
});

test('outcomeLabel/export chosen', async () => {
  assert.equal(outcomeLabel('tech', 'chosen', 'B'), ko('chat.fmt.chosen', { label: 'B' }));
  assert.equal(outcomeLabel('tech', 'chosen'), ko('chat.fmt.chosenPlain'));
  assert.equal(OUTCOME_TONE.chosen, 'ok');
  assert.equal(outcomeLabel('tech', 'approve'), ko('chat.fmt.tech.approve'));
  const { decisionsMarkdown } = await import(pathToFileURL(await (async () => {
    const o = path.join(dir, 'export.mjs');
    await build({ entryPoints: [path.join(here, '../src/lib/exportDecisions.js')], outfile: o, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], logLevel: 'silent' });
    return o;
  })()).href);
  const md = decisionsMarkdown({ room: { title: '채널' }, decisions: [{ decisionKind: 'tech', outcome: 'chosen', choice: 'B', title: '화면 수', decidedByName: '박디자인', createdAt: '2026-12-08T01:00:00.000Z', question: { body: '몇 개로 할까요?', authorName: '김기획', createdAt: '2026-12-08T00:00:00.000Z' }, answer: null }] });
  assert.ok(md.includes(ko('chat.fmt.chosen', { label: 'B' })), md);
});

test('I2: a consult answered "neither" (choice other) never shows the raw token; only A, B or C become an option label', async () => {
  for (const [loc, tr] of [['ko', ko], ['en', en]]) {
    const other = tr('chat.fmt.chosenOther');
    assert.ok(other && other !== 'chat.fmt.chosenOther', loc);
    assert.doesNotMatch(other, /\bother\b|\bAI\b/, loc);
  }
  assert.equal(ko('chat.fmt.chosenOther'), '다른 안으로 정함');
  assert.equal(outcomeLabel('tech', 'chosen', 'other'), ko('chat.fmt.chosenOther'));
  assert.doesNotMatch(outcomeLabel('tech', 'chosen', 'other'), /\bother\b/);
  for (const label of ['A', 'B', 'C']) assert.equal(outcomeLabel('tech', 'chosen', label), ko('chat.fmt.chosen', { label }));
  for (const odd of ['D', 'x', '<b>', 'Other', 7]) assert.equal(outcomeLabel('tech', 'chosen', odd), ko('chat.fmt.chosenPlain'), String(odd));
  const o = path.join(dir, 'export-other.mjs');
  await build({ entryPoints: [path.join(here, '../src/lib/exportDecisions.js')], outfile: o, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], logLevel: 'silent' });
  const { decisionsMarkdown } = await import(pathToFileURL(o).href);
  const md = decisionsMarkdown({ room: { title: '채널' }, decisions: [{ decisionKind: 'tech', outcome: 'chosen', choice: 'other', title: '화면 수', decidedByName: '박디자인', createdAt: '2026-12-08T01:00:00.000Z', question: { body: '몇 개로 할까요?', authorName: '김기획', createdAt: '2026-12-08T00:00:00.000Z' }, answer: null }] });
  assert.ok(md.includes(ko('chat.fmt.chosenOther')) && !/other안|option other/i.test(md), md);
  // Every chip that shows a decided consult goes through outcomeLabel with the stored choice.
  const src = (f) => fs.readFileSync(path.join(here, '..', f), 'utf8');
  assert.match(src('src/components/Message.jsx'), /outcomeLabel\(kind, d\.outcome, d\.choice\)/);
  assert.match(src('src/components/InfoPanel.jsx'), /outcomeLabel\('tech', d\.outcome, d\.choice\)/);
  assert.match(src('src/lib/exportDecisions.js'), /outcomeLabel\(d\.decisionKind, d\.outcome, d\.choice\)/);
});

test('en copy renders; no 괄호 조사 or "AI" in the copy', () => {
  const enHtml = [rc({}, 'en'), cd({}, {}, 'en'), ca({}, 'en')].join('\n');
  assert.ok(enHtml.includes(en('flow.review.title')) && enHtml.includes(en('flow.consult.draftTitle')) && enHtml.includes(en('flow.consult.sendAnswer')));
  for (const locale of ['ko', 'en']) {
    const t = createI18n(locale).t;
    const strings = [];
    for (const k of ['pickAction', 'pickNote', 'title', 'compared', 'picked', 'newSources', 'noChange', 'alreadyIn', 'accept', 'askDirection', 'soloDirection', 'makeConsult', 'fromAnswer', 'staleTask', 'running', 'failed', 'stale', 'directionDiff', 'staleTasks']) strings.push([k, t(`flow.review.${k}`, { n: 1, time: 't', titles: 'x' })]);
    for (const k of ['draftTitle', 'to', 'changeTo', 'deciderHint', 'emptySeat', 'issue', 'why', 'option', 'impact', 'due', 'send', 'edit', 'discard', 'askOptions', 'other', 'otherReason', 'sendAnswer', 'waiting', 'overdue', 'reask', 'closed', 'aiOpinion', 'noGrounds', 'chose', 'pickTo', 'pickToPlaceholder', 'optionText', 'optionImpact', 'addOption', 'removeOption', 'askOptionsHint', 'askOptionsOne', 'askOptionsNeed', 'answerPick', 'reaskTo', 'reaskClosed', 'reaskAnswered', 'answerFailed']) strings.push([k, t(`flow.consult.${k}`, { name: 'x', label: 'A', named: 'x', decider: 'y' })]);
    for (const [k, v] of strings) {
      assert.ok(!/[가-힣]\([가-힣]\)/.test(v), `${locale} ${k}: 괄호 조사 ${v}`);
      assert.ok(!/\bAI\b/.test(v), `${locale} ${k}: AI ${v}`);
      assert.ok(!/\b(key|fingerprint|sealed)\b/i.test(v), `${locale} ${k}: 암호 말 ${v}`);
      if (locale === 'ko') assert.ok(!/새 방|쓸 수 있어요|골라 주세요|고치기/.test(v), `ko ${k}: 쓰지 않는 말 ${v}`);
    }
  }
});

// ---- fix round 1 ----
test('answer forwards the question rev; changed/closed codes map to copy', () => {
  assert.deepEqual(consultAnswerArgs({ id: 77, bodyRev: 3 }, { choice: 'B', note: '메모' }), [77, 'B', '', [], 3]);
  assert.deepEqual(consultAnswerArgs({ id: 77, bodyRev: 0 }, { choice: 'other', note: ' 다음 주 ' }), [77, 'other', '다음 주', [], 0]);
  // The app's own copy lives under flow.consult (the server errors dictionary holds only keys the server sends).
  assert.equal(consultAnswerErrorKey({ code: 'question_changed' }), 'flow.consult.changed');
  assert.equal(consultAnswerErrorKey({ code: 'consult_changed' }), 'flow.consult.changed');
  for (const code of ['consult_not_target', 'decided']) assert.equal(consultAnswerErrorKey({ code }), 'flow.consult.closed');
  assert.equal(consultAnswerErrorKey({ code: 'bad_consult' }), 'flow.consult.answerFailed');
  assert.ok(ko('flow.consult.changed') === '요청이 수정됐어요. 바뀐 내용을 확인하고 다시 선택해 주세요.');
  assert.ok(en('flow.consult.changed').startsWith('The request was edited'));
  assert.equal(ko('errors.consult_changed'), 'errors.consult_changed', 'no longer in the server errors dictionary');
  const src = fs.readFileSync(path.join(here, '../src/components/ConsultCard.jsx'), 'utf8');
  assert.match(src, /flowConsultAnswer\?\.\(roomId, \.\.\.consultAnswerArgs\(/);
  assert.match(src, /onReload\?\.\(\)/);
});

test('recipient opinion shows beside the answer buttons', () => {
  const html = ca({ opinion: { share: '두 화면이 낫다고 봐요', memo: '일정이 짧아요' } });
  assert.ok(html.includes(C('aiOpinion')) && html.includes('두 화면이 낫다고 봐요') && html.includes('일정이 짧아요'));
  assert.ok(html.indexOf('두 화면이 낫다고 봐요') < html.indexOf(C('sendAnswer')));
  assert.ok(!ca({ user: { id: 3 }, opinion: { share: '비밀 의견', memo: '' } }).includes('비밀 의견'), '받는 사람만 봐요');
  const room = fs.readFileSync(path.join(here, '../src/components/Room.jsx'), 'utf8');
  assert.match(room, /consultOpinionOf: \(id\) => latest\.current\.consultOpinions\?\.\[id\]/);
  assert.match(fs.readFileSync(path.join(here, '../src/App.jsx'), 'utf8'), /consultOpinions=\{flowNow\?\.consultOpinions\}/);
});

test('reaskPending keeps the reask button; the offer survives a failed review', () => {
  const past = q({ meta: { ...q().meta, dueAt: '2020-01-01T00:00:00.000Z' } });
  const pending = ca({ m: past, user: { id: 1 }, state: 'closed', reaskPending: true });
  assert.ok(pending.includes(C('reask')) && !pending.includes(C('closed')));
  assert.ok(!ca({ m: past, user: { id: 3 }, state: 'closed', reaskPending: true }).includes(C('reask')));
  const failed = wrap(React.createElement(ReviewSection, { roomId: 1, review: { status: 'failed', offer: { questionId: 5, decisionMsgId: 9 } }, consults: [], flow, stages, members, me: { id: 1 } }));
  assert.ok(failed.includes(R('failed')) && failed.includes(`>${R('fromAnswer')}<`));
});

test('plan items with reviewStale show the stale mark and are kept', () => {
  const src = fs.readFileSync(path.join(here, '../src/components/FlowPanel.jsx'), 'utf8');
  assert.match(src, /it\.reviewStale && <Chip tone="warn">\{t\('flow\.review\.staleTask'\)\}<\/Chip>/);
});

test('M2: a re-ask refused as busy (already handling) shows the "already handling" copy, not a generic failure', () => {
  assert.equal(consultErrorKey({ code: 'busy' }), 'notes.local.flowRun.alreadyHandling');
  for (const [loc, tr] of [['ko', ko], ['en', en]]) {
    const s = tr(consultErrorKey({ code: 'busy' }));
    assert.ok(s && s !== 'notes.local.flowRun.alreadyHandling' && s !== tr('room.info.failedChange'), loc);
  }
  assert.equal(consultErrorKey({ code: 'stale_consult' }), 'flow.consult.closed');
  assert.equal(consultErrorKey({ code: 'something_else' }), 'room.info.failedChange');
  const src = fs.readFileSync(path.join(here, '../src/components/ConsultCard.jsx'), 'utf8');
  assert.match(src, /async function reask\(\) \{[\s\S]*?onToast\?\.\(errorText\(e, t\), null, 'error'\);/);
  assert.match(src, /const errorText = \(e, t\) => t\(consultErrorKey\(e\)\);/);
});
