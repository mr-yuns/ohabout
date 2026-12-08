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
  `export { FlowChecks } from ${JSON.stringify(src('components/FlowPanel.jsx'))};`,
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
    for (const k of ['kindDecide', 'decideQuestions', 'hintDecide', 'answerSave', 'discardDecide']) {
      assert.ok(R(k) && R(k) !== `flow.panel.result.${k}`, `${loc} ${k} exists`);
      for (const part of R(k).split(/(?<=[.!?])\s+/)) assert.ok(html.includes(part), `${loc} shows ${k}`); // the hint is drawn one sentence per line
    }
    for (const k of ['kindAsk', 'hintAsk', 'answerContinue', 'discardTitle', 'areaQuestions']) assert.ok(!html.includes(R(k)), `${loc} hides ${k}`);
    assert.ok(html.includes(tr('flow.consult.why')), `${loc}: the reason is labelled as the grounds`);
    if (loc === 'en') noHangul(html, 'en');
  }
  assert.match(createI18n('ko').t('flow.panel.result.hintDecide'), /다음/);
});

test('a to-do question keeps its card copy', () => {
  const tr = createI18n('ko').t;
  const html = draw('ko', { ...common, flow: flowWith(taskAsk) });
  for (const k of ['kindAsk', 'hintAsk', 'answerContinue']) assert.ok(html.includes(tr(`flow.panel.result.${k}`)), k);
  assert.ok(!html.includes(tr('flow.panel.result.kindDecide')));
});
