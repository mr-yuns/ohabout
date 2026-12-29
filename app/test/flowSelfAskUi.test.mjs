// 혼자·나뿐(self) 협의가 할 일 없이 내 "@나" 질문 카드가 됐을 때의 문구(FlowPanel.jsx ResultCard). 할 일·이어 하기를 약속하지 않아요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { createI18n } from '../core/i18n/index.mjs';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-self-ask-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, [
  `export { I18nProvider } from ${JSON.stringify(src('lib/i18n.jsx'))};`,
  `export { FlowAuto, FlowChecks } from ${JSON.stringify(src('components/FlowPanel.jsx'))};`,
  `export { ownChoiceText } from ${JSON.stringify(src('components/ConsultCard.jsx'))};`,
  `export { setLocale } from ${JSON.stringify(new URL('../core/i18n/index.mjs', import.meta.url).pathname)};`,
].join('\n'));
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl', '.md': 'text' } });
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
const m = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');
const draw = (locale, props) => {
  m.setLocale(locale);
  try { return renderToStaticMarkup(React.createElement(m.I18nProvider, { locale }, React.createElement(m.FlowChecks, props))); } finally { m.setLocale('ko'); }
};
const noHangul = (html, what) => assert.deepEqual(html.match(/.{0,30}[가-힣]+.{0,20}/g), null, what);

const room = { id: 7, kind: 'feature', flow: true, stage: 's1', stageSeq: 1, stages: [{ id: 's1', label: 'Plan', roles: [] }], title: 'Refunds' };
const members = [{ userId: 1, name: 'Mina', role: '', ai: 'claude' }];
const snap = { room, members, tasks: [], me: members[0], passes: [] };
const common = { snap, user: { id: 1, name: 'Mina' }, online: new Set([1]), onFlowState() {}, onFlowReload() {}, onOpenThread() {}, onToast() {} };
const flowWith = (r) => ({ ready: true, wsReady: true, auto: false, running: null, plans: [], answers: [], assigned: [], held: {}, results: [r] });
const decide = { id: 'r1', type: 'result', stageId: 's1', taskId: null, consultId: 'c1', outcome: 'ask', title: 'No web refund screen', share: 'The payment provider only refunds in the app', questions: [{ toName: 'Me', text: 'No web refund screen\nA. App only\nB. Notice on the web' }], status: 'pending', at: '2026-12-09T00:00:00Z' };
const taskAsk = { ...decide, id: 'r2', taskId: 't1', consultId: undefined, title: 'Refund notice' };

test('a consult without a to-do: "to decide" copy, no to-do and no continue promise (ko and en)', () => {
  for (const [loc, tr] of [['ko', createI18n('ko').t], ['en', createI18n('en').t]]) {
    const html = draw(loc, { ...common, flow: flowWith(decide) });
    const R = (k) => tr(`flow.panel.result.${k}`);
    for (const k of ['kindDecide', 'decideQuestions', 'answerSave']) {
      assert.ok(R(k) && R(k) !== `flow.panel.result.${k}`, `${loc} ${k} exists`);
      for (const part of R(k).split(/(?<=[.!?])\s+/)) assert.ok(html.includes(part), `${loc} shows ${k}`); // the hint is drawn one sentence per line
    }
    for (const k of ['kindAsk', 'answerContinue', 'areaQuestions']) assert.ok(!html.includes(R(k)), `${loc} hides ${k}`);
    assert.ok(html.includes(tr('flow.consult.why')), `${loc}: the reason is labelled as the grounds`);
    if (loc === 'en') noHangul(html, 'en');
  }
  assert.equal(createI18n('ko').t('flow.panel.result.answerSave'), '에이전트에게 답하기', '단추 이름이 누구에게 가는지 말해요');
});

test('안이 있는 내가 정할 것: 문단으로 늘어놓지 않고 안을 골라 답해요(ko·en)', () => {
  const options = [{ label: 'A', text: 'Hide it', impact: 'More tickets' }, { label: 'B', text: 'Send to support', impact: '' }];
  for (const loc of ['ko', 'en']) {
    const tr = createI18n(loc).t;
    const html = draw(loc, { ...common, flow: { ...flowWith(decide), consults: [{ id: 'c1', status: 'self', issue: 'No web refund screen', why: 'App only', options }] } });
    assert.equal(html.match(/type="radio"/g)?.length, 3, `${loc}: 안 둘과 "이 중에 없음"`);
    for (const x of ['More tickets', tr('flow.consult.option', { label: 'A' }), tr('flow.consult.other'), tr('flow.panel.result.answerSave')]) assert.ok(html.includes(x), `${loc} ${x}`);
    assert.equal(html.match(/No web refund screen/g)?.length, 1, `${loc}: 질문은 한 번만`);
    assert.doesNotMatch(html, /flow-ask-list|<textarea/, `${loc}: 고르기 전에는 적는 칸이 없어요`);
    assert.equal(m.ownChoiceText(tr, options, 'B'), `${tr('flow.consult.option', { label: 'B' })} · Send to support`);
    if (loc === 'en') noHangul(html, 'en');
  }
  const tr = createI18n('ko').t;
  assert.deepEqual([m.ownChoiceText(tr, options, 'other', ' 7일 안만 '), m.ownChoiceText(tr, options, ''), m.ownChoiceText(tr, options, 'C')], ['7일 안만', '', '']);
});

test('기다림 줄: 나뿐이면 "내"(ko·en)', () => {
  const ko = createI18n('ko').t; const en = createI18n('en').t;
  assert.deepEqual([ko('flow.panel.stage.waitingMe'), ko('flow.panel.stage.waitingOn', { names: '나, 이동료' })], ['내 확인을 기다려요.', '나, 이동료의 확인을 기다려요.']);
  assert.deepEqual([ko('flow.line.resultWait', { me: true, name: '나' }), en('flow.line.resultWait', { me: true, name: 'Me' })], ['내 확인을 기다리는 중', 'Waiting for your review']);
});

test('a to-do question keeps its card copy', () => {
  const tr = createI18n('ko').t;
  const html = draw('ko', { ...common, flow: flowWith(taskAsk) });
  for (const k of ['kindAsk', 'answerContinue']) assert.ok(html.includes(tr(`flow.panel.result.${k}`)), k);
  assert.ok(!html.includes(tr('flow.panel.result.kindDecide')));
});

test('자동 제안 스위치: 이름과 스위치만. 켜도 스스로 제안하지 않는 채널에서는 보이지 않아요(MR-02)', () => {
  for (const loc of ['ko', 'en']) {
    const auto = (flow) => { m.setLocale(loc); try { return renderToStaticMarkup(React.createElement(m.I18nProvider, { locale: loc }, React.createElement(m.FlowAuto, { roomId: 7, flow, onFlowState() {}, onToast() {} }))); } finally { m.setLocale('ko'); } };
    const live = auto({ auto: true });
    assert.match(live, /aria-checked="true"/);
    assert.doesNotMatch(live, /disabled/);
    assert.doesNotMatch(live, /class="hint"/);
  }
  const panel = fs.readFileSync(new URL('../src/components/FlowPanel.jsx', import.meta.url), 'utf8');
  assert.match(panel, /\{canAi && room\.flow && flow && !flow\.autoIdle && <FlowAuto /);
});
