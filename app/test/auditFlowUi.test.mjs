// 2026-11-21 전수 점검에서 고친 흐름 화면을 실제로 그려 확인합니다(앱의 컴포넌트를 묶어 서버 쪽 렌더).
// - 할 일 제안의 [승인]이 눌리지 않을 때 까닭을 보임
// - 분담 요청 카드·할 일 줄의 안내가 내 AI 자동 진행 여부와 맞음
// - "내 차례" 창: 읽는 중·실패(다시 시도)·이전 목록을 새로 읽는 중을 구분해 보임
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-ui-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
async function bundle(entry, name) {
  const out = path.join(dir, name);
  await build({ entryPoints: [new URL(entry, import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.svg': 'text', '.png': 'dataurl' } });
  return import(pathToFileURL(out).href);
}
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');
const h = React.createElement;
const { FlowChecks } = await bundle('../src/components/FlowPanel.jsx', 'flow.mjs');
const { default: MyTurnDialog } = await bundle('../src/dialogs/MyTurnDialog.jsx', 'turn.mjs');

const me = { userId: 1, name: '나', role: '백엔드', ai: 'claude' };
const snap = (ai = 'claude') => ({
  room: { id: 7, title: '채널', kind: 'feature', flow: true, stage: 's1', stageSeq: 1, stages: [{ id: 's1', label: '구현', roles: ['백엔드'] }, { id: 's2', label: '검토', roles: ['QA'] }] },
  me: { ...me, ai }, members: [{ ...me, ai }, { userId: 2, name: '동료', role: '백엔드', ai: 'codex' }], tasks: [],
});
const flowState = (over = {}) => ({ auto: true, ready: true, plans: [], results: [], answers: [], assigned: [], held: {}, ...over });
const render = (props) => renderToStaticMarkup(h(FlowChecks, { user: { id: 1, name: '나' }, online: null, onOpenThread() {}, onFlowState() {}, onFlowReload() {}, onToast() {}, ...props }));

test('할 일 제안: 올릴 항목이 없으면 [승인]이 꺼지고 까닭과 다른 길(할 일 없음으로 표시)을 보임', () => {
  const plan = { id: 'p1', type: 'plan', status: 'pending', stageId: 's1', stageLabel: '구현', at: '2026-11-21T00:00:00Z', items: [], questions: [] };
  const html = render({ snap: snap(), flow: flowState({ plans: [plan] }) });
  assert.match(html, /올릴 할 일과 질문이 없어요\. 이 단계에서 할 일이 없으면 ‘할 일 없음으로 표시’를 눌러 주세요\./);
  assert.match(html, /<button type="button" class="btn primary sm" disabled="">승인<\/button>/);
  assert.match(html, /role="group" aria-label="할 일 제안 검토"/);
  const ok = render({ snap: snap(), flow: flowState({ plans: [{ ...plan, items: [{ title: '나눗셈 추가', note: '' }] }] }) });
  assert.doesNotMatch(ok, /올릴 할 일과 질문이 없어요/);
  assert.match(ok, /<button type="button" class="btn primary sm">승인<\/button>/);
});

test('분담 요청: AI·자동 진행 여부와 상관없이 승인 결과 한 줄("승인하면 내 할 일이 돼요.")', () => {
  const assigned = [{ id: 11, type: 'assigned', stageId: 's1', title: '시험 추가', note: '', from: 2, fromName: '동료', at: '2026-11-21T00:00:00Z' }];
  for (const html of [render({ snap: snap(), flow: flowState({ assigned }) }), render({ snap: snap(), flow: flowState({ assigned, auto: false }) }), render({ snap: snap('none'), flow: flowState({ assigned }) })]) {
    assert.match(html, /승인하면 내 할 일이 돼요\./);
  }
});

test('내 차례 창: 처음 읽는 중, 실패하면 까닭과 ↻, 이전 목록을 새로 읽는 중을 구분', () => {
  const base = { flowChecks: {}, rooms: [], onClose() {}, onOpen() {}, onRetry() {} };
  const first = renderToStaticMarkup(h(MyTurnDialog, { ...base, turn: null, loading: true }));
  assert.match(first, /불러오는 중/);
  assert.doesNotMatch(first, /모두 처리했어요/);
  const failed = renderToStaticMarkup(h(MyTurnDialog, { ...base, turn: null, loading: false, error: '연결이 끊겼어요.' }));
  // 실패 글 바로 옆 ↻ 아이콘 단추(이름 '다시 시도', 글자 단추 없음, 2026-12-21 소유자)
  assert.match(failed, /role="alert">연결이 끊겼어요\. <span class="tip-wrap icon-tip retry-tip"><button type="button" class="icon-btn retry-icon" aria-label="다시 시도"><svg [^>]*>[\s\S]*?<\/svg><\/button>/);
  assert.doesNotMatch(failed, />다시 시도<\/button>/);
  // 한 번만 말해요(G8): 실패 줄과 ↻ 만 두고, 묶음마다 "불러오지 못했어요."를 되풀이하지 않음
  assert.doesNotMatch(failed, /불러오지 못했어요\./);
  assert.doesNotMatch(failed, /모두 처리했어요|불러오는 중/);
  const turn = { mine: [], waiting: [] };
  const refreshing = renderToStaticMarkup(h(MyTurnDialog, { ...base, turn, loading: true }));
  // 2026-11 불러오기 표시 통일: 표시 옆 짧은 글은 "~하는 중"(마침표 없음)이고 앞에 작은 스피너(LoadingText)가 붙어요.
  assert.match(refreshing, /<i class="spin sm" aria-hidden="true"><\/i>최신 내용을 불러오는 중</);
  const done = renderToStaticMarkup(h(MyTurnDialog, { ...base, turn, loading: false }));
  assert.match(done, /모두 처리했어요</);
  // 둘 다 비면 묶음 제목·0 배지·묶음마다의 빈 글 없이 빈 상태 하나만(G8)
  assert.doesNotMatch(done, /내가 할 일|기다리는 중|판정하거나 답할 것이 없어요/);
  assert.equal((first.match(/불러오는 중/g) || []).length, 1, '처음 읽는 중에는 표시 하나');
  assert.doesNotMatch(done, /불러오는 중/);
});
