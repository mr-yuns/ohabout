// 설정 › 봇 › 안전 실행 상태의 [모두 확인]: 설치된 플랫폼만 차례로 하나씩 확인하고, 끝나면 알림 한 번으로 결과를 알려요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isolationBusy, isolationCheckTargets, isolationSummary } from '../core/botName.mjs';

const src = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('모두 확인 대상: 설치 안 됨·확인하는 중은 빼고 표 차례대로', () => {
  const rows = [
    { id: 'A', name: 'Claude', state: 'ok' },
    { id: 'B', name: 'Kiro', state: 'missing' },
    { id: 'C', name: 'Codex', state: 'checking' },
    { id: 'D', name: 'Gemini', state: 'failed' },
    { id: 'E', name: 'Qwen', state: 'stale' },
  ];
  assert.deepEqual(isolationCheckTargets(rows).map((r) => r.id), ['A', 'E', 'D']);
  assert.deepEqual(isolationCheckTargets(rows)[0], { id: 'A', name: 'Claude' });
  assert.deepEqual(isolationCheckTargets(null), []);
});

test('모두 확인 결과 알림 한 줄', () => {
  assert.equal(isolationSummary([{ name: 'Claude', ok: true }, { name: 'Codex', ok: true }]), '2개 플랫폼의 안전 실행을 확인했어요.');
  assert.equal(isolationSummary([{ name: 'Claude', ok: true }, { name: 'Kiro', ok: false }, { name: 'Codex', ok: true }, { name: 'Gemini', ok: false }]), '4개 중 2개를 확인했어요. 실패: Kiro, Gemini');
  assert.equal(isolationSummary([]), '확인할 플랫폼이 없어요.');
});

test('안전 실행 표: [모두 확인]은 대상을 하나씩 차례로 확인해요(동시에 돌리지 않음)', () => {
  const s = src('src/dialogs/Settings.jsx');
  const table = s.slice(s.indexOf('function IsolationTable'), s.indexOf('// 작업 공간과 봇이 하는 일의 설정'));
  assert.match(table, /모두 확인/);
  assert.match(table, /isolationCheckTargets\(/);
  assert.match(table, /isolationSummary\(/);
  assert.match(table, /for \(const \w+ of targets\) \{\s*const \{ ok, why \} = await check\(/);
  assert.doesNotMatch(table, /Promise\.all/);
});

test('실패 까닭: 첫 실패의 까닭을 둘째 줄에 붙여 왜 실패했는지 알려요', () => {
  assert.equal(isolationSummary([{ name: 'Claude', ok: true }, { name: 'Kiro', ok: false, why: 'Kiro를 설정 › 에이전트 연결에서 먼저 연결해 주세요.' }, { name: 'Gemini', ok: false, why: '다른 까닭' }]),
    '3개 중 1개를 확인했어요. 실패: Kiro, Gemini\nKiro: Kiro를 설정 › 에이전트 연결에서 먼저 연결해 주세요.');
  assert.equal(isolationSummary([{ name: 'Kiro', ok: false }]), '1개 중 0개를 확인했어요. 실패: Kiro');
});

test('다른 확인이 돌고 있으면(줄 단추·다시 연 설정 창) [모두 확인]과 줄 단추를 막아 동시에 돌지 않아요', () => {
  assert.equal(isolationBusy([{ id: 'A', state: 'ok' }, { id: 'B', state: 'checking' }]), true);
  assert.equal(isolationBusy([{ id: 'A', state: 'ok' }, { id: 'B', state: 'missing' }]), false);
  assert.equal(isolationBusy(null), false);
  const s = src('src/dialogs/Settings.jsx');
  const table = s.slice(s.indexOf('function IsolationTable'), s.indexOf('// 작업 공간과 봇이 하는 일의 설정'));
  assert.match(table, /const busy = !!all \|\| isolationBusy\(state\?\.rows\)/);
  assert.match(table, /const canAll = hasTargets && !busy;/);
  // [모두 확인]은 에이전트 연결의 [모두 연결]처럼 표 바로 위 줄 오른쪽(설명 옆)에 둬요(2026-12-16 소유자).
  assert.match(table, /<div className="set-fold-head">[\s\S]*?\{\(hasTargets \|\| all\) && <BusyButton className="btn sm text set-fold-head-act"/, '다른 확인 중에도 단추는 흐리게 남아요');
  assert.match(table, /disabled=\{r\.state === 'checking' \|\| state\.supported === false \|\| busy\}/);
  assert.match(table, /return \{ ok, why \}/, '확인 결과에 까닭을 담아요');
});
