// 확인 카드(FlowPanel.jsx ResultCard 완료·막힘, AnswerCard 받은 질문 답)에 봇이 다시 쓴 글이 보이면 에이전트 원문도 "원문 보기"로 접어 보여요.
// 빠짐 검사는 ⟦n⟧ 표시만 보니, 올리기 전에 사람이 원문과 견줄 수 있어야 해요(final-review I1).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { createI18n } from '../core/i18n/index.mjs';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-relay-review-'));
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

const room = { id: 7, kind: 'feature', flow: true, stage: 's1', stageSeq: 1, stages: [{ id: 's1', label: 'Plan', roles: [] }], title: 'Refunds' };
const members = [{ userId: 1, name: 'Mina', role: '', ai: 'claude' }, { userId: 2, name: 'Jun', role: '', ai: 'none' }];
const snap = { room, members, tasks: [], me: members[0], passes: [] };
const common = { snap, user: { id: 1, name: 'Mina' }, online: new Set([1, 2]), onFlowState() {}, onFlowReload() {}, onOpenThread() {}, onToast() {} };
const flowWith = (extra) => ({ ready: true, wsReady: true, auto: false, running: null, plans: [], answers: [], assigned: [], held: {}, results: [], ...extra });
const ORIGINAL = 'Payment API moved to v2. The refund path is still on v1.';
const REWRITE = 'Jun, the payment API is on v2 now.';
const done = { id: 'r1', type: 'result', stageId: 's1', taskId: 't1', outcome: 'done', title: 'Payment API', share: REWRITE, relayBy: 'bot', original: ORIGINAL, handoff: '', status: 'pending', at: '2026-12-09T00:00:00Z' };
const blocked = { id: 'r2', type: 'result', stageId: 's1', taskId: 't2', outcome: 'blocked', title: 'Button color', share: 'Color is not decided.', questions: [{ to: 2, toName: 'Jun', text: REWRITE }], relayBy: 'bot', original: ORIGINAL, notes: [], status: 'pending', at: '2026-12-09T00:00:00Z' };
const answer = { id: 'a1', type: 'answer', questionId: 9, title: 'Refund path', share: REWRITE, relayBy: 'bot', original: ORIGINAL, status: 'pending', at: '2026-12-09T00:00:00Z' };

for (const [what, flow] of [['done result', flowWith({ results: [done] })], ['blocked question', flowWith({ results: [blocked] })], ['received question answer', flowWith({ answers: [answer] })]]) {
  test(`${what}: the bot rewrite card folds the agent original (ko and en)`, () => {
    for (const loc of ['ko', 'en']) {
      const html = draw(loc, { ...common, flow });
      assert.ok(html.includes(createI18n(loc).t('chat.msg.relayOriginal')), `${loc}: the fold`);
      assert.ok(html.includes(ORIGINAL), `${loc}: the original is there`);
      assert.ok(/<details[^>]*class="relay-original"/.test(html), 'folded');
    }
  });
}

test('no fold when the card shows the original itself (posted as me)', () => {
  const html = draw('en', { ...common, flow: flowWith({ results: [{ ...done, share: ORIGINAL, relayBy: 'me', original: undefined }] }) });
  assert.ok(!html.includes(createI18n('en').t('chat.msg.relayOriginal')));
});

test('the work area answer review card folds the original too', () => {
  const ws = fs.readFileSync(src('components/WorkspacePanel.jsx'), 'utf8');
  assert.match(ws, /maxLength=\{20000\} onChange=\{\(ev\) => edit\('share', ev\.target\.value\)\} \/>\n\s*<RelayOriginalFold entry=\{e\} \/>/);
});
