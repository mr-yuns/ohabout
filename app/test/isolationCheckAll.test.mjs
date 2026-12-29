// 설정 › 봇 › 안전 실행 상태의 [모두 확인]: 설치된 플랫폼만 차례로 하나씩 확인하고, 끝나면 알림 한 번으로 결과를 알려요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isolationBusy, isolationCheckTargets, isolationRows, isolationSummary } from '../core/botName.mjs';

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

test('확인하는 동안 줄이 오르내리지 않아요: 처음 보인 차례를 지키고 새 줄만 뒤에(Mac·폰)', () => {
  const at = (states) => Object.entries(states).map(([id, state]) => ({ id, name: id, state }));
  const keep = isolationRows(at({ A: 'unknown', B: 'unknown', C: 'missing', D: 'failed' })).map((r) => r.id);
  assert.deepEqual(keep, ['D', 'A', 'B', 'C']);
  for (const now of [{ A: 'checking', B: 'unknown', C: 'missing', D: 'failed' }, { A: 'failed', B: 'checking', C: 'missing', D: 'failed' }, { A: 'failed', B: 'ok', C: 'missing', D: 'ok' }]) {
    assert.deepEqual(isolationRows(at(now), keep).map((r) => r.id), keep);
  }
  assert.deepEqual(isolationRows(at({ E: 'ok', A: 'ok', B: 'ok', C: 'ok', D: 'ok' }), keep).map((r) => r.id), [...keep, 'E']);
  assert.deepEqual(isolationCheckTargets(at({ A: 'ok', B: 'failed', C: 'missing', D: 'stale' }), keep).map((r) => r.id), ['D', 'A', 'B']);
  assert.match(src('src/dialogs/Settings.jsx'), /const sorted = isolationRows\(state\?\.rows, order\.current\);/);
  assert.match(src('../mobile/src/ui/Me.jsx'), /isolationRows\(isolation\.platforms, isoOrder\.current\)/);
});

test('모두 확인 결과 알림 한 줄', () => {
  assert.equal(isolationSummary([{ name: 'Claude', ok: true }, { name: 'Codex', ok: true }]), '2개 플랫폼의 안전 확인을 마쳤어요.');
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
  assert.match(table, /<MenuItem [^\n]*disabled=\{menu\.row\.state === 'checking' \|\| state\.supported === false \|\| busy\}/, '줄의 ⋯ 메뉴에서도(DM-81)');
  assert.match(table, /return \{ ok, why \}/, '확인 결과에 까닭을 담아요');
});

test('[모두 확인]의 결과는 실패한 이름들 다음 줄에 까닭을 보여요: 한 줄로 이으면 "Kiro Claude Code: …"처럼 이름이 붙어 읽혀요', () => {
  const said = isolationSummary([{ name: 'Claude Code', ok: false, why: '먼저 로그인해 주세요.' }, { name: 'Kiro', ok: false, why: '' }]);
  assert.deepEqual(said.split('\n').map((line) => line.startsWith('Claude Code: ')), [false, true]);
  assert.match(src('src/settingsPage.css'), /\.isolation-said \{[^}]*white-space: pre-line/, '줄바꿈이 화면에서도 남아요');
});
