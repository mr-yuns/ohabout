import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const temp = mkdtempSync(fileURLToPath(new URL('.channel-summary-', import.meta.url)));
after(() => rmSync(temp, { recursive: true, force: true }));
const out = join(temp, 'render.mjs');
await build({
  stdin: { contents: "export { default as Overview } from './src/components/ChannelWorkOverview.jsx'; export { I18nProvider } from './src/lib/i18n.jsx';", resolveDir: fileURLToPath(new URL('..', import.meta.url)) },
  outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform',
});
const { Overview, I18nProvider } = await import(pathToFileURL(out).href);
const snap = {
  room: { kind: 'feature', stage: 'triage', stages: [{ id: 'triage', label: 'Triage', roles: ['Support'] }] },
  me: { userId: 11 }, members: [{ userId: 11, role: 'Support', name: 'Hana' }],
  tasks: [
    { id: 1, status: 'doing', title: 'Check refund policy', ownerId: 11 },
    { id: 2, status: 'done', title: 'Old work', ownerId: 11 },
    { id: 3, status: 'doing', title: 'Hidden work', locked: 'waiting' },
  ],
};
const render = (locale, snapshot = snap) => renderToStaticMarkup(React.createElement(I18nProvider, { locale },
  React.createElement(Overview, { snap: snapshot, waiting: [{ id: 10, meta: { title: 'Which policy applies?' }, targetName: 'Riley' }], onOpen() {}, onJump() {} })));
test('the overview shows the current stage, participating people, active work and the decision recipient', () => {
  const html = render('en');
  for (const text of ['Triage', 'Support', 'Hana', 'Check refund policy', 'Which policy applies?', 'Riley']) assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /Old work|Hidden work|Suggest to-dos/);
  // 작업 공간으로 가는 단추는 없음: 옆 칸의 작업 공간 탭이 같은 일을 해요(같은 입구 두 개를 두지 않음)
  assert.doesNotMatch(html, /View my work area/);
  assert.doesNotMatch(render('ko'), /내 작업 공간 보기/);
});
test('vacant roles are explicit', () => {
  const html = render('en', { ...snap, room: { ...snap.room, archived: true }, members: [] });
  assert.match(html, /Support · Unassigned/);
  assert.doesNotMatch(html, /View my work area/);
});
test('a published question moves from its recipient to the decision owner and clears on resolution', () => {
  const q = { id: 50, kind: 'question', body: 'Can we launch with a limited rollout?', targetUserId: 11, meta: { needsDecision: true }, questionDecisions: [] };
  const request = { id: 57, kind: 'decision_request', targetUserId: 22, targetName: 'Riley', meta: { title: 'Limited rollout', questionId: 50 } };
  const show = (question, requests = [], decisions = []) => renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'en' },
    React.createElement(Overview, { snap: { ...snap, messages: [question], decisions }, waiting: requests, onJump() {}, onOpen() {} })));
  assert.match(show(q), /Can we launch with a limited rollout\?.*Hana/);
  const answered = { ...q, thread: { participants: [11] }, questionDecisions: [{ requestId: 57, targetUserId: 11 }] };
  assert.doesNotMatch(show(answered, [request]), /Can we launch/);
  assert.match(show(answered, [request]), /Limited rollout.*Riley/);
  for (const outcome of ['approve', 'reject', 'closed']) {
    assert.doesNotMatch(show({ ...q, questionDecisions: [{ requestId: 57, targetUserId: 11, outcome }] }), /Can we launch|Decisions pending/);
  }
  assert.doesNotMatch(show({ ...q, meta: { ...q.meta, closedByServer: true } }), /Can we launch/);
  assert.doesNotMatch(show({ ...q, locked: 'waiting' }), /Can we launch/);
});
